//! Fail-closed SOCKS5h (RFC 1928 + RFC 1929) dialer for Tor-isolated IDE windows (ADR 0049).
//!
//! Guarantees:
//! - Always sends domain names (`ATYP = 0x03`) to the proxy so DNS resolution
//!   happens remotely over Tor (no local DNS leaks for clearnet or `.onion` hosts).
//! - Supports per-window stream isolation via deterministic RFC 1929 credentials
//!   derived from `(window_id, profile_id)`.
//! - Refuses loopback/private/link-local targets unless `allow_lan_destinations`
//!   is explicitly enabled.
//! - Fails closed if the proxy is unreachable, rejects auth, or returns any
//!   non-zero SOCKS5 reply code — never falls back to direct clearnet TCP.

use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream, ToSocketAddrs};
use std::time::Duration;

const SOCKS5_VERSION: u8 = 0x05;
const AUTH_NONE: u8 = 0x00;
const AUTH_USER_PASS: u8 = 0x02;
const AUTH_NO_ACCEPTABLE: u8 = 0xFF;
const RFC1929_VERSION: u8 = 0x01;
const CMD_CONNECT: u8 = 0x01;
const ATYP_IPV4: u8 = 0x01;
const ATYP_DOMAIN: u8 = 0x03;
const ATYP_IPV6: u8 = 0x04;
const MAX_DOMAIN_LEN: usize = 255;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TorSocks5Config {
    pub proxy_host: String,
    pub proxy_port: u16,
    pub isolate_stream: bool,
    pub window_id: String,
    pub profile_id: String,
    pub allow_lan_destinations: bool,
    pub connect_timeout: Duration,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Socks5Error {
    InvalidTarget(String),
    LanDestinationRefused(String),
    ProxyUnreachable(String),
    ProtocolError(String),
    AuthFailed,
    ConnectRefused { reply_code: u8 },
}

impl std::fmt::Display for Socks5Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidTarget(msg) => write!(f, "invalid target: {msg}"),
            Self::LanDestinationRefused(host) => {
                write!(f, "refused LAN/loopback destination '{host}' under Tor policy")
            }
            Self::ProxyUnreachable(msg) => write!(f, "Tor SOCKS5 proxy unreachable: {msg}"),
            Self::ProtocolError(msg) => write!(f, "Tor SOCKS5 protocol error: {msg}"),
            Self::AuthFailed => write!(f, "Tor SOCKS5 stream-isolation authentication failed"),
            Self::ConnectRefused { reply_code } => {
                write!(f, "Tor SOCKS5 proxy refused CONNECT (reply 0x{reply_code:02x})")
            }
        }
    }
}

impl std::error::Error for Socks5Error {}

fn is_non_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
        }
        IpAddr::V6(v6) => {
            let octets = v6.octets();
            let is_ula = (octets[0] & 0xfe) == 0xfc;
            let is_link_local = octets[0] == 0xfe && (octets[1] & 0xc0) == 0x80;
            v6.is_loopback() || v6.is_unspecified() || v6.is_multicast() || is_ula || is_link_local
        }
    }
}

fn validate_target_host(host: &str, allow_lan: bool) -> Result<String, Socks5Error> {
    let trimmed = host.trim();
    if trimmed.is_empty()
        || trimmed.len() > MAX_DOMAIN_LEN
        || trimmed.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err(Socks5Error::InvalidTarget(
            "host must be 1..=255 printable non-whitespace characters".into(),
        ));
    }
    if !allow_lan {
        if trimmed.eq_ignore_ascii_case("localhost")
            || trimmed.to_ascii_lowercase().ends_with(".local")
        {
            return Err(Socks5Error::LanDestinationRefused(trimmed.to_owned()));
        }
        if let Ok(ip) = trimmed.parse::<IpAddr>() {
            if is_non_public_ip(ip) {
                return Err(Socks5Error::LanDestinationRefused(trimmed.to_owned()));
            }
        }
    }
    Ok(trimmed.to_owned())
}

/// Deterministic SOCKS5 credentials used by Tor `IsolateSOCKSAuth` so each
/// `(window_id, profile_id)` pair gets a separate circuit without storing secrets.
pub fn stream_isolation_credentials(window_id: &str, profile_id: &str) -> (String, String) {
    let sanitize = |s: &str| -> String {
        s.chars()
            .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
            .take(64)
            .collect()
    };
    let user = format!("ide-win-{}", sanitize(window_id));
    let pass = format!("profile-{}", sanitize(profile_id));
    (user, pass)
}

fn connect_proxy(host: &str, port: u16, timeout: Duration) -> Result<TcpStream, Socks5Error> {
    let addrs: Vec<SocketAddr> = (host, port)
        .to_socket_addrs()
        .map_err(|e| Socks5Error::ProxyUnreachable(e.to_string()))?
        .collect();
    let Some(first) = addrs.first() else {
        return Err(Socks5Error::ProxyUnreachable("proxy address resolved to nothing".into()));
    };
    let stream = TcpStream::connect_timeout(first, timeout)
        .map_err(|e| Socks5Error::ProxyUnreachable(e.to_string()))?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    Ok(stream)
}

/// Connects to `target_host:target_port` strictly through the configured SOCKS5h proxy.
/// Always sends `ATYP = 0x03` (domain name) so DNS resolution is performed remotely.
pub fn dial_socks5h(
    config: &TorSocks5Config,
    target_host: &str,
    target_port: u16,
) -> Result<TcpStream, Socks5Error> {
    if target_port == 0 {
        return Err(Socks5Error::InvalidTarget("port must be 1..=65535".into()));
    }
    if config.proxy_port == 0 {
        return Err(Socks5Error::ProxyUnreachable("proxy port must be 1..=65535".into()));
    }
    let host = validate_target_host(target_host, config.allow_lan_destinations)?;
    let mut stream = connect_proxy(&config.proxy_host, config.proxy_port, config.connect_timeout)?;

    // 1. Greeting: offer USER/PASS if stream isolation is requested, else NO AUTH.
    let methods: &[u8] = if config.isolate_stream {
        &[SOCKS5_VERSION, 2, AUTH_USER_PASS, AUTH_NONE]
    } else {
        &[SOCKS5_VERSION, 1, AUTH_NONE]
    };
    stream
        .write_all(methods)
        .map_err(|e| Socks5Error::ProtocolError(e.to_string()))?;

    let mut method_choice = [0u8; 2];
    stream
        .read_exact(&mut method_choice)
        .map_err(|e| Socks5Error::ProtocolError(e.to_string()))?;
    if method_choice[0] != SOCKS5_VERSION {
        return Err(Socks5Error::ProtocolError("unexpected SOCKS version in greeting".into()));
    }
    match method_choice[1] {
        AUTH_NONE => {}
        AUTH_USER_PASS if config.isolate_stream => {
            let (user, pass) = stream_isolation_credentials(&config.window_id, &config.profile_id);
            let mut auth_req = Vec::with_capacity(3 + user.len() + pass.len());
            auth_req.push(RFC1929_VERSION);
            auth_req.push(user.len() as u8);
            auth_req.extend_from_slice(user.as_bytes());
            auth_req.push(pass.len() as u8);
            auth_req.extend_from_slice(pass.as_bytes());
            stream
                .write_all(&auth_req)
                .map_err(|e| Socks5Error::ProtocolError(e.to_string()))?;
            let mut auth_resp = [0u8; 2];
            stream
                .read_exact(&mut auth_resp)
                .map_err(|e| Socks5Error::ProtocolError(e.to_string()))?;
            if auth_resp[0] != RFC1929_VERSION || auth_resp[1] != 0x00 {
                return Err(Socks5Error::AuthFailed);
            }
        }
        AUTH_NO_ACCEPTABLE => return Err(Socks5Error::AuthFailed),
        _ => {
            return Err(Socks5Error::ProtocolError(
                "proxy selected unsupported authentication method".into(),
            ));
        }
    }

    // 2. CONNECT using ATYP_DOMAIN (0x03) — remote DNS resolution (socks5h).
    let host_bytes = host.as_bytes();
    let mut req = Vec::with_capacity(7 + host_bytes.len());
    req.push(SOCKS5_VERSION);
    req.push(CMD_CONNECT);
    req.push(0x00); // RSV
    req.push(ATYP_DOMAIN);
    req.push(host_bytes.len() as u8);
    req.extend_from_slice(host_bytes);
    req.extend_from_slice(&target_port.to_be_bytes());
    stream
        .write_all(&req)
        .map_err(|e| Socks5Error::ProtocolError(e.to_string()))?;

    // 3. Read reply header + bound address.
    let mut header = [0u8; 4];
    stream
        .read_exact(&mut header)
        .map_err(|e| Socks5Error::ProtocolError(e.to_string()))?;
    if header[0] != SOCKS5_VERSION {
        return Err(Socks5Error::ProtocolError("unexpected SOCKS version in reply".into()));
    }
    if header[1] != 0x00 {
        return Err(Socks5Error::ConnectRefused {
            reply_code: header[1],
        });
    }
    let skip_len = match header[3] {
        ATYP_IPV4 => 4 + 2,
        ATYP_IPV6 => 16 + 2,
        ATYP_DOMAIN => {
            let mut len = [0u8; 1];
            stream
                .read_exact(&mut len)
                .map_err(|e| Socks5Error::ProtocolError(e.to_string()))?;
            (len[0] as usize) + 2
        }
        _ => {
            return Err(Socks5Error::ProtocolError(
                "unsupported ATYP in SOCKS5 reply".into(),
            ));
        }
    };
    let mut tail = vec![0u8; skip_len];
    stream
        .read_exact(&mut tail)
        .map_err(|e| Socks5Error::ProtocolError(e.to_string()))?;
    let _ = Ipv4Addr::LOCALHOST;
    let _ = Ipv6Addr::LOCALHOST;
    Ok(stream)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::thread;

    #[test]
    fn refuses_lan_and_loopback_targets_when_disallowed() {
        let cfg = TorSocks5Config {
            proxy_host: "127.0.0.1".into(),
            proxy_port: 1,
            isolate_stream: true,
            window_id: "main".into(),
            profile_id: "tor-1".into(),
            allow_lan_destinations: false,
            connect_timeout: Duration::from_millis(200),
        };
        for target in ["127.0.0.1", "192.168.1.10", "10.0.0.5", "localhost", "printer.local", "::1", "fe80::1"] {
            let err = dial_socks5h(&cfg, target, 443).unwrap_err();
            assert!(matches!(err, Socks5Error::LanDestinationRefused(_)), "{target}: {err}");
        }
    }

    #[test]
    fn performs_rfc1928_and_rfc1929_stream_isolated_socks5h_connect_for_onion() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let onion = "abcdefghijklmnopqrstuvwxyz234567abcdefghijklmnopqrstuvwx.onion";

        let server = thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            let mut greet_head = [0u8; 2];
            conn.read_exact(&mut greet_head).unwrap();
            assert_eq!(greet_head[0], SOCKS5_VERSION);
            let mut methods = vec![0u8; greet_head[1] as usize];
            conn.read_exact(&mut methods).unwrap();
            assert!(methods.contains(&AUTH_USER_PASS));
            conn.write_all(&[SOCKS5_VERSION, AUTH_USER_PASS]).unwrap();

            // RFC 1929 auth
            let mut ver_ulen = [0u8; 2];
            conn.read_exact(&mut ver_ulen).unwrap();
            assert_eq!(ver_ulen[0], RFC1929_VERSION);
            let mut user = vec![0u8; ver_ulen[1] as usize];
            conn.read_exact(&mut user).unwrap();
            let mut plen = [0u8; 1];
            conn.read_exact(&mut plen).unwrap();
            let mut pass = vec![0u8; plen[0] as usize];
            conn.read_exact(&mut pass).unwrap();
            assert_eq!(String::from_utf8(user).unwrap(), "ide-win-main");
            assert_eq!(String::from_utf8(pass).unwrap(), "profile-tor-research");
            conn.write_all(&[RFC1929_VERSION, 0x00]).unwrap();

            // CONNECT with ATYP_DOMAIN (0x03)
            let mut req_head = [0u8; 5];
            conn.read_exact(&mut req_head).unwrap();
            assert_eq!(req_head[0], SOCKS5_VERSION);
            assert_eq!(req_head[1], CMD_CONNECT);
            assert_eq!(req_head[3], ATYP_DOMAIN);
            let mut host = vec![0u8; req_head[4] as usize];
            conn.read_exact(&mut host).unwrap();
            let mut target_port = [0u8; 2];
            conn.read_exact(&mut target_port).unwrap();
            assert_eq!(String::from_utf8(host).unwrap(), onion);
            assert_eq!(u16::from_be_bytes(target_port), 8443);

            conn.write_all(&[SOCKS5_VERSION, 0x00, 0x00, ATYP_IPV4, 0, 0, 0, 0, 0, 0])
                .unwrap();
            conn.write_all(b"pong").unwrap();
        });

        let cfg = TorSocks5Config {
            proxy_host: "127.0.0.1".into(),
            proxy_port: port,
            isolate_stream: true,
            window_id: "main".into(),
            profile_id: "tor-research".into(),
            allow_lan_destinations: false,
            connect_timeout: Duration::from_secs(2),
        };
        let mut client = dial_socks5h(&cfg, onion, 8443).expect("SOCKS5h connect should succeed");
        let mut buf = [0u8; 4];
        client.read_exact(&mut buf).unwrap();
        assert_eq!(&buf, b"pong");
        server.join().unwrap();
    }

    #[test]
    fn fails_closed_when_proxy_is_unreachable() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let closed_port = listener.local_addr().unwrap().port();
        drop(listener);

        let cfg = TorSocks5Config {
            proxy_host: "127.0.0.1".into(),
            proxy_port: closed_port,
            isolate_stream: true,
            window_id: "main".into(),
            profile_id: "tor-1".into(),
            allow_lan_destinations: false,
            connect_timeout: Duration::from_millis(200),
        };
        let err = dial_socks5h(&cfg, "example.com", 443).unwrap_err();
        assert!(matches!(err, Socks5Error::ProxyUnreachable(_)));
    }
}
