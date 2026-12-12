use super::*;
use crate::commands::workspace_registry::ensure_workspace_at;
use std::fs;
use std::io::{BufRead, Read};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

struct Fixture {
    root: PathBuf,
    authority: Authority,
    workspace_id: String,
}
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("ide-key-browser-{}", token().unwrap()));
        let workspace = root.join("workspace");
        fs::create_dir_all(&workspace).unwrap();
        let registry = root.join("registry.json");
        let info = ensure_workspace_at(&workspace, &registry).unwrap();
        let binding = current_workspace_binding_at(&workspace, &registry).unwrap();
        Self {
            root,
            workspace_id: info.id,
            authority: Authority {
                binding,
                activation: active_workspace_generation(),
                generation: 1,
            },
        }
    }
    fn open_request(&self, port: u16) -> OpenRequest {
        OpenRequest {
            workspace_id: self.workspace_id.clone(),
            generation: 1,
            request_id: "open".into(),
            session_id: token().unwrap(),
            port,
            trusted: true,
        }
    }
    fn session(&self, id: &str) -> SessionRequest {
        SessionRequest {
            workspace_id: self.workspace_id.clone(),
            generation: 1,
            request_id: "scan".into(),
            session_id: id.into(),
        }
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn listen() -> (TcpListener, u16) {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = server.local_addr().unwrap().port();
    (server, port)
}
fn expect_bytes(stream: &mut TcpStream, expected: &[u8]) {
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let mut actual = vec![0; expected.len()];
    stream.read_exact(&mut actual).unwrap();
    assert_eq!(actual, expected);
}

#[test]
fn close_before_open_prevents_the_late_connection() {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    listener.set_nonblocking(true).unwrap();
    let state = KeyValueDatabaseState::default();
    let request = fixture.open_request(port);
    let session = fixture.session(&request.session_id);
    state.close(&session).unwrap();
    assert!(state.open(fixture.authority.clone(), &request).is_err());
    assert!(listener.accept().is_err());
}

#[test]
fn untrusted_connection_does_not_contact_the_server() {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    listener.set_nonblocking(true).unwrap();
    let mut request = fixture.open_request(port);
    request.trusted = false;
    assert!(KeyValueDatabaseState::default()
        .open(fixture.authority.clone(), &request)
        .is_err());
    assert!(listener.accept().is_err());
}

#[test]
fn oversized_page_retires_the_session_without_returning_partial_results() {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        stream.write_all(b"+PONG\r\n").unwrap();
        expect_bytes(
            &mut stream,
            b"*4\r\n$4\r\nSCAN\r\n$1\r\n0\r\n$5\r\nCOUNT\r\n$2\r\n32\r\n",
        );
        stream.write_all(b"*2\r\n$1\r\n0\r\n*257\r\n").unwrap();
    });
    let state = KeyValueDatabaseState::default();
    let opened = state
        .open(fixture.authority.clone(), &fixture.open_request(port))
        .unwrap();
    let session = fixture.session(&opened.session_id);
    assert!(state
        .scan(ScanRequest {
            session: session.clone(),
            restart: false
        })
        .is_err());
    assert!(state
        .scan(ScanRequest {
            session,
            restart: false
        })
        .is_err());
    server.join().unwrap();
}

#[test]
fn slow_server_cannot_extend_the_connection_deadline() {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        for byte in b"+PONG\r\n" {
            if stream.write_all(&[*byte]).is_err() {
                break;
            }
            thread::sleep(Duration::from_millis(700));
        }
    });
    let state = KeyValueDatabaseState::default();
    let started = std::time::Instant::now();
    assert!(state
        .open(fixture.authority.clone(), &fixture.open_request(port))
        .is_err());
    assert!(started.elapsed() < Duration::from_secs(5));
    server.join().unwrap();
}

#[test]
fn closing_while_connecting_prevents_publication() {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    let (seen_tx, seen_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        seen_tx.send(()).unwrap();
        release_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        stream.write_all(b"+PONG\r\n").unwrap();
    });
    let state = Arc::new(KeyValueDatabaseState::default());
    let request = fixture.open_request(port);
    let session = fixture.session(&request.session_id);
    let runner = Arc::clone(&state);
    let authority = fixture.authority.clone();
    let pending = thread::spawn(move || runner.open(authority, &request));
    seen_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    let mut other = session.clone();
    other.workspace_id = "other".into();
    assert!(state.close(&other).is_err());
    state.close(&session).unwrap();
    release_tx.send(()).unwrap();
    assert!(pending.join().unwrap().is_err());
    assert!(state.registry.lock().unwrap().sessions.is_empty());
    server.join().unwrap();
}

#[test]
fn shutdown_during_connection_cannot_publish_a_late_session() {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    let (seen_tx, seen_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        seen_tx.send(()).unwrap();
        release_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        stream.write_all(b"+PONG\r\n").unwrap();
    });
    let state = Arc::new(KeyValueDatabaseState::default());
    let runner = Arc::clone(&state);
    let authority = fixture.authority.clone();
    let request = fixture.open_request(port);
    let pending = thread::spawn(move || runner.open(authority, &request));
    seen_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    state.shutdown_all();
    release_tx.send(()).unwrap();
    assert!(pending.join().unwrap().is_err());
    assert!(state.registry.lock().unwrap().sessions.is_empty());
    assert_eq!(state.registry.lock().unwrap().opening, 0);
    server.join().unwrap();
}

#[test]
fn closing_during_scan_rejects_the_late_page() {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    let (seen_tx, seen_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        stream.write_all(b"+PONG\r\n").unwrap();
        expect_bytes(
            &mut stream,
            b"*4\r\n$4\r\nSCAN\r\n$1\r\n0\r\n$5\r\nCOUNT\r\n$2\r\n32\r\n",
        );
        seen_tx.send(()).unwrap();
        release_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        stream.write_all(b"*2\r\n$1\r\n0\r\n*0\r\n").unwrap();
    });
    let state = Arc::new(KeyValueDatabaseState::default());
    let opened = state
        .open(fixture.authority.clone(), &fixture.open_request(port))
        .unwrap();
    let session = fixture.session(&opened.session_id);
    let runner = Arc::clone(&state);
    let request = session.clone();
    let pending = thread::spawn(move || {
        runner.scan(ScanRequest {
            session: request,
            restart: false,
        })
    });
    seen_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    state.close(&session).unwrap();
    release_tx.send(()).unwrap();
    assert!(pending.join().unwrap().is_err());
    server.join().unwrap();
}

#[test]
fn closing_during_inspection_stops_further_reads_and_rejects_the_result() {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    let (seen_tx, seen_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        stream.write_all(b"+PONG\r\n").unwrap();
        expect_bytes(
            &mut stream,
            b"*4\r\n$4\r\nSCAN\r\n$1\r\n0\r\n$5\r\nCOUNT\r\n$2\r\n32\r\n",
        );
        stream
            .write_all(b"*2\r\n$1\r\n0\r\n*1\r\n$1\r\na\r\n")
            .unwrap();
        expect_bytes(&mut stream, b"*2\r\n$4\r\nTYPE\r\n$1\r\na\r\n");
        seen_tx.send(()).unwrap();
        release_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        stream.write_all(b"+string\r\n").unwrap();
        let mut byte = [0];
        assert_eq!(
            stream.read(&mut byte).unwrap(),
            0,
            "no PTTL or GET after retirement"
        );
    });
    let state = Arc::new(KeyValueDatabaseState::default());
    let opened = state
        .open(fixture.authority.clone(), &fixture.open_request(port))
        .unwrap();
    let session = fixture.session(&opened.session_id);
    state
        .scan(ScanRequest {
            session: session.clone(),
            restart: false,
        })
        .unwrap();
    assert!(state
        .inspect(InspectRequest {
            session: session.clone(),
            key_base64: BASE64.encode("other")
        })
        .is_err());
    let runner = Arc::clone(&state);
    let request = session.clone();
    let pending = thread::spawn(move || {
        runner.inspect(InspectRequest {
            session: request,
            key_base64: BASE64.encode("a"),
        })
    });
    seen_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    state.close(&session).unwrap();
    release_tx.send(()).unwrap();
    assert!(pending.join().unwrap().is_err());
    server.join().unwrap();
}

#[test]
fn closing_while_reading_expiry_prevents_the_value_request() {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    let (seen_tx, seen_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        stream.write_all(b"+PONG\r\n").unwrap();
        expect_bytes(
            &mut stream,
            b"*4\r\n$4\r\nSCAN\r\n$1\r\n0\r\n$5\r\nCOUNT\r\n$2\r\n32\r\n",
        );
        stream
            .write_all(b"*2\r\n$1\r\n0\r\n*1\r\n$1\r\na\r\n")
            .unwrap();
        expect_bytes(&mut stream, b"*2\r\n$4\r\nTYPE\r\n$1\r\na\r\n");
        stream.write_all(b"+string\r\n").unwrap();
        expect_bytes(&mut stream, b"*2\r\n$4\r\nPTTL\r\n$1\r\na\r\n");
        seen_tx.send(()).unwrap();
        release_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        stream.write_all(b":-1\r\n").unwrap();
        let mut byte = [0];
        assert_eq!(
            stream.read(&mut byte).unwrap(),
            0,
            "no GET after retirement"
        );
    });
    let state = Arc::new(KeyValueDatabaseState::default());
    let opened = state
        .open(fixture.authority.clone(), &fixture.open_request(port))
        .unwrap();
    let session = fixture.session(&opened.session_id);
    state
        .scan(ScanRequest {
            session: session.clone(),
            restart: false,
        })
        .unwrap();
    let runner = Arc::clone(&state);
    let request = session.clone();
    let pending = thread::spawn(move || {
        runner.inspect(InspectRequest {
            session: request,
            key_base64: BASE64.encode("a"),
        })
    });
    seen_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    state.close(&session).unwrap();
    release_tx.send(()).unwrap();
    assert!(pending.join().unwrap().is_err());
    server.join().unwrap();
}

fn scripted_string_inspection(reply: &'static [u8]) -> Result<InspectResult, String> {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        stream.write_all(b"+PONG\r\n").unwrap();
        expect_bytes(
            &mut stream,
            b"*4\r\n$4\r\nSCAN\r\n$1\r\n0\r\n$5\r\nCOUNT\r\n$2\r\n32\r\n",
        );
        stream
            .write_all(b"*2\r\n$1\r\n0\r\n*1\r\n$1\r\na\r\n")
            .unwrap();
        expect_bytes(&mut stream, b"*2\r\n$4\r\nTYPE\r\n$1\r\na\r\n");
        stream.write_all(b"+string\r\n").unwrap();
        expect_bytes(&mut stream, b"*2\r\n$4\r\nPTTL\r\n$1\r\na\r\n");
        stream.write_all(b":-1\r\n").unwrap();
        expect_bytes(&mut stream, b"*2\r\n$3\r\nGET\r\n$1\r\na\r\n");
        stream.write_all(reply).unwrap();
    });
    let state = KeyValueDatabaseState::default();
    let opened = state
        .open(fixture.authority.clone(), &fixture.open_request(port))
        .unwrap();
    let session = fixture.session(&opened.session_id);
    state
        .scan(ScanRequest {
            session: session.clone(),
            restart: false,
        })
        .unwrap();
    let result = state.inspect(InspectRequest {
        session,
        key_base64: BASE64.encode("a"),
    });
    server.join().unwrap();
    result
}

#[test]
fn inspection_reports_disappearance_and_refuses_changed_type_or_oversized_value() {
    let missing = scripted_string_inspection(b"$-1\r\n").unwrap();
    assert_eq!(missing.value_status, "missing");
    assert!(missing.value_base64.is_none());
    assert!(scripted_string_inspection(b"-WRONGTYPE changed\r\n").is_err());
    assert!(scripted_string_inspection(b"$65537\r\n").is_err());
}

#[test]
fn inspection_shares_one_network_budget_across_all_three_commands() {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        stream.write_all(b"+PONG\r\n").unwrap();
        expect_bytes(
            &mut stream,
            b"*4\r\n$4\r\nSCAN\r\n$1\r\n0\r\n$5\r\nCOUNT\r\n$2\r\n32\r\n",
        );
        stream
            .write_all(b"*2\r\n$1\r\n0\r\n*1\r\n$1\r\na\r\n")
            .unwrap();
        expect_bytes(&mut stream, b"*2\r\n$4\r\nTYPE\r\n$1\r\na\r\n");
        thread::sleep(Duration::from_secs(1));
        stream.write_all(b"+string\r\n").unwrap();
        expect_bytes(&mut stream, b"*2\r\n$4\r\nPTTL\r\n$1\r\na\r\n");
        thread::sleep(Duration::from_secs(1));
        stream.write_all(b":-1\r\n").unwrap();
        expect_bytes(&mut stream, b"*2\r\n$3\r\nGET\r\n$1\r\na\r\n");
        thread::sleep(Duration::from_secs(2));
        let _ = stream.write_all(b"$-1\r\n");
    });
    let state = KeyValueDatabaseState::default();
    let opened = state
        .open(fixture.authority.clone(), &fixture.open_request(port))
        .unwrap();
    let session = fixture.session(&opened.session_id);
    state
        .scan(ScanRequest {
            session: session.clone(),
            restart: false,
        })
        .unwrap();
    let started = std::time::Instant::now();
    assert!(state
        .inspect(InspectRequest {
            session,
            key_base64: BASE64.encode("a")
        })
        .is_err());
    assert!(started.elapsed() < Duration::from_secs(5));
    server.join().unwrap();
}

#[test]
#[ignore = "requires IDE_KEY_VALUE_TEST_PORT for a dedicated local Valkey server"]
fn real_valkey_browses_binary_keys_without_mutating_them() {
    let port: u16 = std::env::var("IDE_KEY_VALUE_TEST_PORT")
        .unwrap()
        .parse()
        .unwrap();
    let fixture = Fixture::new();
    let mut key = format!("ide-test-{}-", token().unwrap()).into_bytes();
    key.extend_from_slice(&[0, 0xff, b'x']);
    let mut seed = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
    write!(seed, "*3\r\n$3\r\nSET\r\n${}\r\n", key.len()).unwrap();
    seed.write_all(&key).unwrap();
    seed.write_all(b"\r\n$3\r\n\0\xffx\r\n").unwrap();
    expect_bytes(&mut seed, b"+OK\r\n");
    let state = KeyValueDatabaseState::default();
    let request = fixture.open_request(port);
    let opened = state.open(fixture.authority.clone(), &request).unwrap();
    let session = fixture.session(&opened.session_id);
    let mut found = false;
    let mut complete = false;
    for _ in 0..100 {
        let page = state
            .scan(ScanRequest {
                session: session.clone(),
                restart: false,
            })
            .unwrap();
        found |= page
            .keys_base64
            .iter()
            .any(|encoded| BASE64.decode(encoded).unwrap() == key);
        if page.done {
            complete = true;
            break;
        }
    }
    assert!(found);
    assert!(complete);
    let detail = state
        .inspect(InspectRequest {
            session: session.clone(),
            key_base64: BASE64.encode(&key),
        })
        .unwrap();
    assert_eq!(detail.key_type, "string");
    assert!(matches!(detail.expiry, KeyExpiry::Persistent));
    assert_eq!(detail.value_status, "available");
    assert_eq!(
        BASE64.decode(detail.value_base64.unwrap()).unwrap(),
        b"\0\xffx"
    );
    let mut inspection_times = Vec::new();
    for _ in 0..10 {
        let started = std::time::Instant::now();
        state
            .inspect(InspectRequest {
                session: session.clone(),
                key_base64: BASE64.encode(&key),
            })
            .unwrap();
        inspection_times.push(started.elapsed().as_micros());
    }
    inspection_times.sort_unstable();
    println!(
        "Local Valkey inspection median: {} microseconds (10 samples, small fixture)",
        inspection_times[5]
    );
    let mut elapsed = Vec::new();
    for _ in 0..10 {
        let started = std::time::Instant::now();
        state
            .scan(ScanRequest {
                session: session.clone(),
                restart: true,
            })
            .unwrap();
        elapsed.push(started.elapsed().as_micros());
    }
    elapsed.sort_unstable();
    println!(
        "Local Valkey restart-scan median: {} microseconds (10 samples, small fixture)",
        elapsed[5]
    );
    state.close(&session).unwrap();
    assert!(state
        .scan(ScanRequest {
            session,
            restart: false
        })
        .is_err());
    write!(seed, "*2\r\n$3\r\nGET\r\n${}\r\n", key.len()).unwrap();
    seed.write_all(&key).unwrap();
    seed.write_all(b"\r\n").unwrap();
    expect_bytes(&mut seed, b"$3\r\n\0\xffx\r\n");
    write!(seed, "*2\r\n$3\r\nDEL\r\n${}\r\n", key.len()).unwrap();
    seed.write_all(&key).unwrap();
    seed.write_all(b"\r\n").unwrap();
    let mut line = String::new();
    BufReader::new(seed).read_line(&mut line).unwrap();
    assert_eq!(line, ":1\r\n");
}
