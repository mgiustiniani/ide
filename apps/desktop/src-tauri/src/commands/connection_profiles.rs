//! Window-scoped dedicated connection profile persistence and read-only
//! OS transport probing (ADR 0049: VPN, Thunderbolt, and Tor).
//!
//! Stores profiles and per-window assignments atomically under
//! `<ide_home>/connection-profiles.json`. Never mutates OS routes, VPN
//! credentials, Thunderbolt bridges, or Tor daemon configuration.

use crate::app_config::{ensure_parent_dir, ide_home_dir};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

pub const CONNECTION_PROFILE_SCHEMA_VERSION: u32 = 1;
const MAX_PROFILES: usize = 64;
const MAX_ASSIGNMENTS: usize = 64;
const TOR_PROBE_TIMEOUT: Duration = Duration::from_millis(400);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ConnectionTransportKind {
    Direct,
    LanMdns,
    Vpn,
    Thunderbolt,
    Tor,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ConnectionTransportAvailability {
    Available,
    Unavailable,
    Unverified,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum VpnBackendHint {
    Wireguard,
    Openvpn,
    Tailscale,
    MacosNe,
    SystemNm,
    Unspecified,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowConnectionPolicy {
    pub fail_closed: bool,
    pub allow_mdns_discovery: bool,
    pub remote_dns_only: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VpnConnectionOptions {
    pub profile_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub interface_name: Option<String>,
    pub backend_hint: VpnBackendHint,
    pub require_connected: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThunderboltConnectionOptions {
    pub interface_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub peer_address: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ipv6_zone_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mtu_hint: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TorConnectionOptions {
    pub socks_host: String,
    pub socks_port: u16,
    pub isolate_stream: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub onion_endpoint: Option<String>,
    pub allow_lan_destinations: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowConnectionProfile {
    pub schema_version: u32,
    pub id: String,
    pub label: String,
    pub transport: ConnectionTransportKind,
    pub policy: WindowConnectionPolicy,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vpn: Option<VpnConnectionOptions>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thunderbolt: Option<ThunderboltConnectionOptions>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tor: Option<TorConnectionOptions>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowConnectionAssignment {
    pub window_id: String,
    pub profile_id: String,
    pub effective_transport: ConnectionTransportKind,
    pub fail_closed: bool,
    pub availability: ConnectionTransportAvailability,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransportAvailabilityReport {
    pub transport: ConnectionTransportKind,
    pub availability: ConnectionTransportAvailability,
    pub platform: String,
    pub detected_interfaces: Vec<String>,
    pub detected_profiles: Vec<String>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ConnectionProfileStore {
    #[serde(default)]
    profiles: Vec<WindowConnectionProfile>,
    #[serde(default)]
    window_assignments: BTreeMap<String, String>,
}

fn has_control_chars(value: &str) -> bool {
    value.chars().any(|c| c.is_control())
}

fn is_valid_profile_id(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.is_empty() || bytes.len() > 63 {
        return false;
    }
    let first = bytes[0];
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        return false;
    }
    bytes.iter().all(|b| {
        b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-')
    })
}

fn is_valid_interface_name(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.is_empty() || bytes.len() > 64 {
        return false;
    }
    if !bytes[0].is_ascii_alphanumeric() {
        return false;
    }
    bytes.iter().all(|b| {
        b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-')
    })
}

fn is_valid_onion_host(raw: &str) -> bool {
    let trimmed = raw.trim();
    let (host, port_part) = match trimmed.rsplit_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (trimmed, None),
    };
    let Some(stem) = host
        .strip_suffix(".onion")
        .or_else(|| host.strip_suffix(".ONION"))
    else {
        return false;
    };
    if !matches!(stem.len(), 16 | 56) {
        return false;
    }
    if !stem
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_uppercase() || (b'2'..=b'7').contains(&b))
    {
        return false;
    }
    match port_part {
        None => true,
        Some(p) => p.parse::<u16>().is_ok_and(|port| port >= 1),
    }
}

pub fn validate_profile(mut profile: WindowConnectionProfile) -> Result<WindowConnectionProfile, String> {
    if profile.schema_version != CONNECTION_PROFILE_SCHEMA_VERSION {
        return Err(format!(
            "Unsupported connection profile schema version: {}.",
            profile.schema_version
        ));
    }
    profile.id = profile.id.trim().to_owned();
    if !is_valid_profile_id(&profile.id) {
        return Err(
            "Connection profile id must use lowercase letters, digits, '.', '_', or '-'.".into(),
        );
    }
    profile.label = profile.label.trim().to_owned();
    if profile.label.is_empty() || profile.label.len() > 120 || has_control_chars(&profile.label) {
        return Err("Connection profile label must be 1 to 120 printable characters.".into());
    }

    match profile.transport {
        ConnectionTransportKind::Vpn => {
            let vpn = profile
                .vpn
                .as_ref()
                .ok_or("VPN connection profile requires vpn options.")?;
            let name = vpn.profile_name.trim();
            if name.is_empty() || name.len() > 128 || has_control_chars(name) {
                return Err("VPN profile name must be 1 to 128 printable characters.".into());
            }
            if let Some(iface) = vpn.interface_name.as_deref() {
                if !is_valid_interface_name(iface.trim()) {
                    return Err("VPN interface name contains unsupported characters.".into());
                }
            }
        }
        ConnectionTransportKind::Thunderbolt => {
            let tb = profile
                .thunderbolt
                .as_ref()
                .ok_or("Thunderbolt connection profile requires thunderbolt options.")?;
            if !is_valid_interface_name(tb.interface_name.trim()) {
                return Err("Thunderbolt interface name contains unsupported characters.".into());
            }
            if let Some(addr) = tb.peer_address.as_deref() {
                let addr = addr.trim();
                if addr.is_empty() || has_control_chars(addr) {
                    return Err(
                        "Thunderbolt peer address must be non-empty without control characters."
                            .into(),
                    );
                }
                if is_valid_onion_host(addr) {
                    return Err(".onion endpoints are only valid on Tor connection profiles.".into());
                }
                if addr.to_ascii_lowercase().starts_with("fe80:")
                    && tb.ipv6_zone_id.as_deref().is_none_or(|z| z.trim().is_empty())
                {
                    return Err(
                        "Link-local IPv6 Thunderbolt addresses require an explicit ipv6ZoneId."
                            .into(),
                    );
                }
            }
            if let Some(mtu) = tb.mtu_hint {
                if !(1280..=65535).contains(&mtu) {
                    return Err(
                        "Thunderbolt MTU hint must be an integer between 1280 and 65535.".into(),
                    );
                }
            }
        }
        ConnectionTransportKind::Tor => {
            let tor = profile
                .tor
                .as_ref()
                .ok_or("Tor connection profile requires tor options.")?;
            if !profile.policy.remote_dns_only {
                return Err(
                    "Tor connection profiles must enforce remoteDnsOnly to prevent DNS leaks."
                        .into(),
                );
            }
            if profile.policy.allow_mdns_discovery {
                return Err("Tor connection profiles must disable allowMdnsDiscovery.".into());
            }
            let host = tor.socks_host.trim();
            if host.is_empty() || has_control_chars(host) {
                return Err("Tor SOCKS host must be non-empty without control characters.".into());
            }
            if tor.socks_port == 0 {
                return Err("Tor SOCKS port must be between 1 and 65535.".into());
            }
            if let Some(onion) = tor.onion_endpoint.as_deref() {
                if !is_valid_onion_host(onion) {
                    return Err(
                        "Tor onionEndpoint must be a valid v2/v3 .onion host (optional :port)."
                            .into(),
                    );
                }
            }
        }
        ConnectionTransportKind::Direct | ConnectionTransportKind::LanMdns => {}
    }

    if profile.transport != ConnectionTransportKind::Tor
        && profile
            .tor
            .as_ref()
            .and_then(|t| t.onion_endpoint.as_deref())
            .is_some()
    {
        return Err(".onion endpoints are only valid on Tor connection profiles.".into());
    }

    Ok(profile)
}

fn store_path(ide_home: &Path) -> PathBuf {
    ide_home.join("connection-profiles.json")
}

fn read_store(path: &Path) -> Result<ConnectionProfileStore, String> {
    if !path.exists() {
        return Ok(ConnectionProfileStore::default());
    }
    let bytes = fs::read(path).map_err(|_| "Failed to read connection profiles store.")?;
    let store: ConnectionProfileStore =
        serde_json::from_slice(&bytes).map_err(|_| "Connection profiles store is invalid JSON.")?;
    Ok(store)
}

fn write_store_atomic(path: &Path, store: &ConnectionProfileStore) -> Result<(), String> {
    ensure_parent_dir(path).map_err(|_| "Failed to create connection profiles directory.")?;
    let encoded = serde_json::to_vec_pretty(store)
        .map_err(|_| "Failed to serialize connection profiles.")?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, encoded).map_err(|_| "Failed to write temporary connection profiles file.")?;
    fs::rename(&tmp, path).map_err(|_| "Failed to replace connection profiles file.")?;
    Ok(())
}

fn save_profile_at(
    path: &Path,
    profile: WindowConnectionProfile,
) -> Result<WindowConnectionProfile, String> {
    let validated = validate_profile(profile)?;
    let mut store = read_store(path)?;
    if let Some(existing) = store.profiles.iter_mut().find(|p| p.id == validated.id) {
        *existing = validated.clone();
    } else {
        if store.profiles.len() >= MAX_PROFILES {
            return Err(format!("Maximum number of connection profiles ({MAX_PROFILES}) reached."));
        }
        store.profiles.push(validated.clone());
    }
    write_store_atomic(path, &store)?;
    Ok(validated)
}

fn remove_profile_at(path: &Path, profile_id: &str) -> Result<(), String> {
    let mut store = read_store(path)?;
    let before = store.profiles.len();
    store.profiles.retain(|p| p.id != profile_id);
    if store.profiles.len() == before {
        return Ok(());
    }
    store.window_assignments.retain(|_, assigned| assigned != profile_id);
    write_store_atomic(path, &store)
}

fn is_vpn_interface_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.starts_with("tun")
        || lower.starts_with("tap")
        || lower.starts_with("wg")
        || lower.starts_with("utun")
        || lower.starts_with("tailscale")
        || lower.starts_with("ppp")
}

fn is_thunderbolt_interface_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.starts_with("thunderbolt")
        || lower.starts_with("tb")
        || lower.starts_with("bridge")
}

fn list_sysfs_interfaces() -> Vec<String> {
    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir("/sys/class/net") else {
        return out;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.is_empty() && name != "lo" {
            out.push(name);
        }
    }
    out.sort();
    out
}

fn list_nmcli_vpn_profiles() -> Vec<String> {
    let Ok(output) = Command::new("nmcli")
        .args(["-t", "-f", "NAME,TYPE", "connection", "show"])
        .output()
    else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let mut profiles = Vec::new();
    for line in text.lines() {
        if let Some((name, kind)) = line.rsplit_once(':') {
            if matches!(kind.trim(), "vpn" | "wireguard") && !name.trim().is_empty() {
                profiles.push(name.trim().to_owned());
            }
        }
    }
    profiles.sort();
    profiles
}

fn parse_scutil_nc_list(output: &str) -> Vec<String> {
    let mut profiles = Vec::new();
    for line in output.lines() {
        let Some(first_quote) = line.find('"') else {
            continue;
        };
        let rest = &line[first_quote + 1..];
        let Some(end_quote) = rest.find('"') else {
            continue;
        };
        let name = rest[..end_quote].trim();
        if !name.is_empty() {
            profiles.push(name.to_owned());
        }
    }
    profiles.sort();
    profiles.dedup();
    profiles
}

#[cfg(target_os = "macos")]
fn list_macos_vpn_profiles() -> Vec<String> {
    let Ok(output) = Command::new("scutil").args(["--nc", "list"]).output() else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    parse_scutil_nc_list(&String::from_utf8_lossy(&output.stdout))
}

fn current_platform() -> &'static str {
    if cfg!(target_os = "linux") {
        "linux"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "unknown"
    }
}

fn probe_tor_loopback(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, TOR_PROBE_TIMEOUT).is_ok()
}

pub fn probe_transport(transport: ConnectionTransportKind) -> TransportAvailabilityReport {
    let platform = current_platform().to_owned();
    match transport {
        ConnectionTransportKind::Direct => TransportAvailabilityReport {
            transport,
            availability: ConnectionTransportAvailability::Available,
            platform,
            detected_interfaces: Vec::new(),
            detected_profiles: Vec::new(),
            reason: Some("Direct host networking is available (no isolation).".into()),
        },
        ConnectionTransportKind::LanMdns => TransportAvailabilityReport {
            transport,
            availability: ConnectionTransportAvailability::Unverified,
            platform,
            detected_interfaces: Vec::new(),
            detected_profiles: Vec::new(),
            reason: Some(
                "Use Settings -> Local Discovery to probe libsynapse-mdns availability.".into(),
            ),
        },
        ConnectionTransportKind::Vpn => {
            if cfg!(target_os = "linux") {
                let interfaces: Vec<String> = list_sysfs_interfaces()
                    .into_iter()
                    .filter(|name| is_vpn_interface_name(name))
                    .collect();
                let profiles = list_nmcli_vpn_profiles();
                let availability = if !interfaces.is_empty() || !profiles.is_empty() {
                    ConnectionTransportAvailability::Available
                } else {
                    ConnectionTransportAvailability::Unavailable
                };
                let reason = match (interfaces.is_empty(), profiles.is_empty()) {
                    (false, false) => Some(format!(
                        "Detected {} active tunnel interface(s) and {} NetworkManager VPN profile(s).",
                        interfaces.len(),
                        profiles.len()
                    )),
                    (false, true) => Some(format!(
                        "Detected {} tunnel interface(s). Per-window OS route binding is not yet active.",
                        interfaces.len()
                    )),
                    (true, false) => Some(format!(
                        "Detected {} NetworkManager VPN profile(s), none currently active.",
                        profiles.len()
                    )),
                    (true, true) => Some(
                        "No VPN tunnel interfaces or NetworkManager VPN profiles were detected."
                            .into(),
                    ),
                };
                TransportAvailabilityReport {
                    transport,
                    availability,
                    platform,
                    detected_interfaces: interfaces,
                    detected_profiles: profiles,
                    reason,
                }
            } else if cfg!(target_os = "macos") {
                #[cfg(target_os = "macos")]
                let profiles = list_macos_vpn_profiles();
                #[cfg(not(target_os = "macos"))]
                let profiles: Vec<String> = Vec::new();
                let availability = if profiles.is_empty() {
                    ConnectionTransportAvailability::Unavailable
                } else {
                    ConnectionTransportAvailability::Available
                };
                TransportAvailabilityReport {
                    transport,
                    availability,
                    platform,
                    detected_interfaces: Vec::new(),
                    detected_profiles: profiles.clone(),
                    reason: Some(if profiles.is_empty() {
                        "No macOS VPN services were returned by `scutil --nc list`.".into()
                    } else {
                        format!(
                            "Detected {} macOS VPN service(s). Per-window OS route binding is not yet active.",
                            profiles.len()
                        )
                    }),
                }
            } else {
                TransportAvailabilityReport {
                    transport,
                    availability: ConnectionTransportAvailability::Unavailable,
                    platform,
                    detected_interfaces: Vec::new(),
                    detected_profiles: Vec::new(),
                    reason: Some(
                        "OS VPN probing for this platform is not yet implemented in this build."
                            .into(),
                    ),
                }
            }
        }
        ConnectionTransportKind::Thunderbolt => {
            if cfg!(target_os = "linux") {
                let interfaces: Vec<String> = list_sysfs_interfaces()
                    .into_iter()
                    .filter(|name| is_thunderbolt_interface_name(name))
                    .collect();
                let availability = if interfaces.is_empty() {
                    ConnectionTransportAvailability::Unavailable
                } else {
                    ConnectionTransportAvailability::Available
                };
                let reason = if interfaces.is_empty() {
                    "No Thunderbolt or bridge interfaces were detected in /sys/class/net.".into()
                } else {
                    format!(
                        "Detected {} candidate Thunderbolt/bridge interface(s). Peer pairing is still required.",
                        interfaces.len()
                    )
                };
                TransportAvailabilityReport {
                    transport,
                    availability,
                    platform,
                    detected_interfaces: interfaces,
                    detected_profiles: Vec::new(),
                    reason: Some(reason),
                }
            } else {
                TransportAvailabilityReport {
                    transport,
                    availability: ConnectionTransportAvailability::Unavailable,
                    platform,
                    detected_interfaces: Vec::new(),
                    detected_profiles: Vec::new(),
                    reason: Some(
                        "Thunderbolt interface probing for this platform is not yet implemented."
                            .into(),
                    ),
                }
            }
        }
        ConnectionTransportKind::Tor => {
            let reachable = probe_tor_loopback(9050) || probe_tor_loopback(9150);
            TransportAvailabilityReport {
                transport,
                availability: if reachable {
                    ConnectionTransportAvailability::Available
                } else {
                    ConnectionTransportAvailability::Unavailable
                },
                platform,
                detected_interfaces: Vec::new(),
                detected_profiles: Vec::new(),
                reason: Some(if reachable {
                    "Local Tor SOCKS5 proxy responded on loopback (9050 or 9150). Dialing adapter is pending.".into()
                } else {
                    "No local Tor SOCKS5 proxy responded on 127.0.0.1:9050 or 9150. Tor profiles fail closed.".into()
                }),
            }
        }
    }
}

fn build_assignment(window_id: String, profile: &WindowConnectionProfile) -> WindowConnectionAssignment {
    let report = match profile.transport {
        ConnectionTransportKind::Tor => {
            let port = profile.tor.as_ref().map(|t| t.socks_port).unwrap_or(9050);
            let is_loopback = profile
                .tor
                .as_ref()
                .is_some_and(|t| matches!(t.socks_host.trim(), "127.0.0.1" | "::1" | "localhost"));
            if is_loopback {
                let reachable = probe_tor_loopback(port);
                TransportAvailabilityReport {
                    transport: ConnectionTransportKind::Tor,
                    availability: if reachable {
                        ConnectionTransportAvailability::Available
                    } else {
                        ConnectionTransportAvailability::Unavailable
                    },
                    platform: current_platform().to_owned(),
                    detected_interfaces: Vec::new(),
                    detected_profiles: Vec::new(),
                    reason: Some(if reachable {
                        format!("Local Tor SOCKS5 proxy responded on loopback port {port}.")
                    } else {
                        format!("Tor SOCKS5 proxy on loopback port {port} is unreachable (fail-closed).")
                    }),
                }
            } else {
                TransportAvailabilityReport {
                    transport: ConnectionTransportKind::Tor,
                    availability: ConnectionTransportAvailability::Unverified,
                    platform: current_platform().to_owned(),
                    detected_interfaces: Vec::new(),
                    detected_profiles: Vec::new(),
                    reason: Some("Non-loopback Tor SOCKS5 proxy is not probed automatically.".into()),
                }
            }
        }
        other => probe_transport(other),
    };
    WindowConnectionAssignment {
        window_id,
        profile_id: profile.id.clone(),
        effective_transport: profile.transport,
        fail_closed: profile.policy.fail_closed,
        availability: report.availability,
        reason: report.reason,
    }
}

fn validate_window_id(window_id: &str) -> Result<String, String> {
    let trimmed = window_id.trim();
    if trimmed.is_empty() || trimmed.len() > 64 || !is_valid_interface_name(trimmed) {
        return Err("Invalid window identifier.".into());
    }
    Ok(trimmed.to_owned())
}

#[tauri::command]
pub async fn list_connection_profiles() -> Result<Vec<WindowConnectionProfile>, String> {
    super::blocking::run(|| {
        let path = store_path(&ide_home_dir()?);
        Ok(read_store(&path)?.profiles)
    })
    .await
}

#[tauri::command]
pub async fn save_connection_profile(
    profile: WindowConnectionProfile,
) -> Result<WindowConnectionProfile, String> {
    super::blocking::run(move || {
        let path = store_path(&ide_home_dir()?);
        save_profile_at(&path, profile)
    })
    .await
}

#[tauri::command]
pub async fn remove_connection_profile(profile_id: String) -> Result<(), String> {
    super::blocking::run(move || {
        let path = store_path(&ide_home_dir()?);
        remove_profile_at(&path, &profile_id)
    })
    .await
}

#[tauri::command]
pub async fn get_window_connection_assignment(
    window_id: String,
) -> Result<Option<WindowConnectionAssignment>, String> {
    super::blocking::run(move || {
        let win = validate_window_id(&window_id)?;
        let path = store_path(&ide_home_dir()?);
        let store = read_store(&path)?;
        let Some(profile_id) = store.window_assignments.get(&win) else {
            return Ok(None);
        };
        let Some(profile) = store.profiles.iter().find(|p| &p.id == profile_id) else {
            return Ok(None);
        };
        Ok(Some(build_assignment(win, profile)))
    })
    .await
}

#[tauri::command]
pub async fn assign_window_connection_profile(
    window_id: String,
    profile_id: String,
) -> Result<WindowConnectionAssignment, String> {
    super::blocking::run(move || {
        let win = validate_window_id(&window_id)?;
        let path = store_path(&ide_home_dir()?);
        let mut store = read_store(&path)?;
        let profile = store
            .profiles
            .iter()
            .find(|p| p.id == profile_id)
            .cloned()
            .ok_or("Connection profile not found.")?;
        if !store.window_assignments.contains_key(&win)
            && store.window_assignments.len() >= MAX_ASSIGNMENTS
        {
            return Err(format!(
                "Maximum number of window assignments ({MAX_ASSIGNMENTS}) reached."
            ));
        }
        store.window_assignments.insert(win.clone(), profile.id.clone());
        write_store_atomic(&path, &store)?;
        Ok(build_assignment(win, &profile))
    })
    .await
}

#[tauri::command]
pub async fn probe_connection_transport(
    transport: ConnectionTransportKind,
) -> Result<TransportAvailabilityReport, String> {
    super::blocking::run(move || Ok(probe_transport(transport))).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_store_path(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir()
            .join(format!("ide-conn-profiles-{tag}-{}-{nanos}", std::process::id()))
            .join("connection-profiles.json")
    }

    #[test]
    fn validates_and_persists_profiles_atomically() {
        let path = temp_store_path("persist");
        let profile = WindowConnectionProfile {
            schema_version: CONNECTION_PROFILE_SCHEMA_VERSION,
            id: "tor-main".into(),
            label: "Tor Isolated".into(),
            transport: ConnectionTransportKind::Tor,
            policy: WindowConnectionPolicy {
                fail_closed: true,
                allow_mdns_discovery: false,
                remote_dns_only: true,
            },
            vpn: None,
            thunderbolt: None,
            tor: Some(TorConnectionOptions {
                socks_host: "127.0.0.1".into(),
                socks_port: 9050,
                isolate_stream: true,
                onion_endpoint: Some(
                    "abcdefghijklmnopqrstuvwxyz234567abcdefghijklmnopqrstuvwx.onion:443".into(),
                ),
                allow_lan_destinations: false,
            }),
        };

        let saved = save_profile_at(&path, profile).expect("valid Tor profile should save");
        assert_eq!(saved.id, "tor-main");
        let loaded = read_store(&path).expect("store should read back");
        assert_eq!(loaded.profiles.len(), 1);

        remove_profile_at(&path, "tor-main").expect("remove should succeed");
        let after = read_store(&path).expect("store should read after delete");
        assert!(after.profiles.is_empty());

        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn rejects_tor_dns_leak_and_mdns_leak() {
        let leak_dns = WindowConnectionProfile {
            schema_version: CONNECTION_PROFILE_SCHEMA_VERSION,
            id: "bad-tor".into(),
            label: "Bad Tor".into(),
            transport: ConnectionTransportKind::Tor,
            policy: WindowConnectionPolicy {
                fail_closed: true,
                allow_mdns_discovery: false,
                remote_dns_only: false,
            },
            vpn: None,
            thunderbolt: None,
            tor: Some(TorConnectionOptions {
                socks_host: "127.0.0.1".into(),
                socks_port: 9050,
                isolate_stream: true,
                onion_endpoint: None,
                allow_lan_destinations: false,
            }),
        };
        assert!(validate_profile(leak_dns).is_err());

        let leak_mdns = WindowConnectionProfile {
            schema_version: CONNECTION_PROFILE_SCHEMA_VERSION,
            id: "bad-tor-mdns".into(),
            label: "Bad Tor mDNS".into(),
            transport: ConnectionTransportKind::Tor,
            policy: WindowConnectionPolicy {
                fail_closed: true,
                allow_mdns_discovery: true,
                remote_dns_only: true,
            },
            vpn: None,
            thunderbolt: None,
            tor: Some(TorConnectionOptions {
                socks_host: "127.0.0.1".into(),
                socks_port: 9050,
                isolate_stream: true,
                onion_endpoint: None,
                allow_lan_destinations: false,
            }),
        };
        assert!(validate_profile(leak_mdns).is_err());
    }

    #[test]
    fn classifies_vpn_and_thunderbolt_interfaces() {
        assert!(is_vpn_interface_name("wg0"));
        assert!(is_vpn_interface_name("utun4"));
        assert!(is_vpn_interface_name("tun0"));
        assert!(is_vpn_interface_name("tailscale0"));
        assert!(!is_vpn_interface_name("eth0"));

        assert!(is_thunderbolt_interface_name("thunderbolt0"));
        assert!(is_thunderbolt_interface_name("bridge0"));
        assert!(!is_thunderbolt_interface_name("wlan0"));
    }

    #[test]
    fn parses_macos_scutil_vpn_service_names() {
        let sample = "\
Available network connection services in the current set (*=enabled):\n\
* (Connected)      1234-ABCD IPSec \"Corporate VPN\"                   [IPSec]\n\
* (Disconnected)   5678-EF01 VPN (com.wireguard) \"Home WireGuard\"    [VPN:com.wireguard]\n";
        assert_eq!(
            parse_scutil_nc_list(sample),
            vec!["Corporate VPN".to_owned(), "Home WireGuard".to_owned()]
        );
    }
}
