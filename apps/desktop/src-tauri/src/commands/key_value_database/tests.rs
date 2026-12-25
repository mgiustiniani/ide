use super::*;
use crate::commands::workspace_registry::{
    active_workspace_generation, current_workspace_binding_at, ensure_workspace_at,
};
use std::fs;
use std::io::{BufRead, Read};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{mpsc, Arc};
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
                retirement_revision: 0,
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

/// A scripted server stops when the client abandons the conversation. Abandonment is the
/// behaviour under test, so it must not surface as a fixture failure.
fn expect_bytes_or_stop(stream: &mut TcpStream, expected: &[u8]) -> bool {
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let mut actual = vec![0; expected.len()];
    match stream.read_exact(&mut actual) {
        Ok(()) => assert_eq!(actual, expected),
        Err(error)
            if matches!(
                error.kind(),
                std::io::ErrorKind::UnexpectedEof
                    | std::io::ErrorKind::TimedOut
                    | std::io::ErrorKind::NotConnected
            ) =>
        {
            return false;
        }
        Err(error) => panic!("{error}"),
    }
    true
}

fn client_count(observer: &mut BufReader<TcpStream>) -> usize {
    observer
        .get_mut()
        .write_all(b"*2\r\n$6\r\nCLIENT\r\n$4\r\nLIST\r\n")
        .unwrap();
    let mut line = String::new();
    observer.read_line(&mut line).unwrap();
    let length: usize = line.strip_prefix('$').unwrap().trim().parse().unwrap();
    assert!(length < 64 * 1024);
    let mut body = vec![0; length];
    observer.read_exact(&mut body).unwrap();
    let mut end = [0; 2];
    observer.read_exact(&mut end).unwrap();
    assert_eq!(&end, b"\r\n");
    body.iter().filter(|byte| **byte == b'\n').count()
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
fn document_retirement_before_worker_admission_prevents_a_socket_open() {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    listener.set_nonblocking(true).unwrap();
    let state = KeyValueDatabaseState::default();
    let request = fixture.open_request(port);
    let authorized = fixture.authority.clone();
    state.retire_all().unwrap();
    assert!(state.open(authorized, &request).is_err());
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );

    listener.set_nonblocking(false).unwrap();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        stream.write_all(b"+PONG\r\n").unwrap();
        let mut byte = [0];
        assert_eq!(stream.read(&mut byte).unwrap(), 0);
    });
    let fresh = Authority {
        retirement_revision: state.retirement_revision().unwrap(),
        ..fixture.authority.clone()
    };
    let opened = state.open(fresh, &fixture.open_request(port)).unwrap();
    state.close(&fixture.session(&opened.session_id)).unwrap();
    server.join().unwrap();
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
fn scan_pattern_is_a_bounded_argument_and_cannot_change_mid_cursor() {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        stream.write_all(b"+PONG\r\n").unwrap();
        expect_bytes(&mut stream, b"*6\r\n$4\r\nSCAN\r\n$1\r\n0\r\n$5\r\nCOUNT\r\n$2\r\n32\r\n$5\r\nMATCH\r\n$5\r\n\xc3\xa9*\r\n\r\n");
        stream
            .write_all(b"*2\r\n$1\r\n7\r\n*1\r\n$4\r\nkey1\r\n")
            .unwrap();
        expect_bytes(
            &mut stream,
            b"*4\r\n$4\r\nSCAN\r\n$1\r\n0\r\n$5\r\nCOUNT\r\n$2\r\n32\r\n",
        );
        stream.write_all(b"*2\r\n$1\r\n0\r\n*0\r\n").unwrap();
    });
    let state = KeyValueDatabaseState::default();
    let opened = state
        .open(fixture.authority.clone(), &fixture.open_request(port))
        .unwrap();
    let session = fixture.session(&opened.session_id);
    let first = state
        .scan(ScanRequest {
            session: session.clone(),
            restart: false,
            pattern: Some("é*\r\n".into()),
        })
        .unwrap();
    assert!(!first.done);
    assert!(state
        .scan(ScanRequest {
            session: session.clone(),
            restart: false,
            pattern: Some("other*".into())
        })
        .is_err());
    assert!(state
        .scan(ScanRequest {
            session: session.clone(),
            restart: true,
            pattern: Some("é".repeat(129))
        })
        .is_err());
    assert!(
        state
            .scan(ScanRequest {
                session: session.clone(),
                restart: true,
                pattern: None
            })
            .unwrap()
            .done
    );
    state.close(&session).unwrap();
    server.join().unwrap();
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
            restart: false,
            pattern: None,
        })
        .is_err());
    assert!(state
        .scan(ScanRequest {
            session,
            restart: false,
            pattern: None,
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
    state.retire_all().unwrap();
    release_tx.send(()).unwrap();
    assert!(pending.join().unwrap().is_err());
    assert!(state.registry.lock().unwrap().sessions.is_empty());
    assert_eq!(state.registry.lock().unwrap().opening, 0);
    server.join().unwrap();
}

#[test]
fn workspace_drift_during_handshake_releases_the_attached_socket() {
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
        let mut byte = [0];
        assert_eq!(stream.read(&mut byte).unwrap(), 0);
    });
    let state = Arc::new(KeyValueDatabaseState::default());
    let runner = Arc::clone(&state);
    let authority = fixture.authority.clone();
    let request = fixture.open_request(port);
    let id = request.session_id.clone();
    let pending = thread::spawn(move || runner.open(authority, &request));
    seen_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    fs::remove_file(fixture.root.join("registry.json")).unwrap();
    release_tx.send(()).unwrap();
    assert!(pending.join().unwrap().is_err());
    let registry = state.registry.lock().unwrap();
    assert!(registry.sessions.is_empty());
    assert!(registry.identities[&id].connection.is_none());
    drop(registry);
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
            pattern: None,
        })
    });
    seen_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    state.close(&session).unwrap();
    release_tx.send(()).unwrap();
    assert!(pending.join().unwrap().is_err());
    server.join().unwrap();
}

#[test]
fn close_interrupts_an_inflight_scan_socket() {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    let (seen_tx, seen_rx) = mpsc::channel();
    let (result_tx, result_rx) = mpsc::channel();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        stream.write_all(b"+PONG\r\n").unwrap();
        expect_bytes(
            &mut stream,
            b"*4\r\n$4\r\nSCAN\r\n$1\r\n0\r\n$5\r\nCOUNT\r\n$2\r\n32\r\n",
        );
        stream
            .set_read_timeout(Some(Duration::from_millis(750)))
            .unwrap();
        seen_tx.send(()).unwrap();
        let mut byte = [0];
        result_tx
            .send(matches!(stream.read(&mut byte), Ok(0)))
            .unwrap();
    });
    let state = Arc::new(KeyValueDatabaseState::default());
    let opened = state
        .open(fixture.authority.clone(), &fixture.open_request(port))
        .unwrap();
    let session = fixture.session(&opened.session_id);
    let runner = Arc::clone(&state);
    let scan_session = session.clone();
    let pending = thread::spawn(move || {
        runner.scan(ScanRequest {
            session: scan_session,
            restart: false,
            pattern: None,
        })
    });
    seen_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    state.close(&session).unwrap();
    let closed = result_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert!(pending.join().unwrap().is_err());
    server.join().unwrap();
    assert!(
        closed,
        "the server must observe socket closure while the read is blocked"
    );
}

#[test]
fn stale_workspace_discovery_closes_the_socket_without_sending_a_scan() {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    let (result_tx, result_rx) = mpsc::channel();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        stream.write_all(b"+PONG\r\n").unwrap();
        stream
            .set_read_timeout(Some(Duration::from_millis(750)))
            .unwrap();
        let mut byte = [0];
        result_tx
            .send(matches!(stream.read(&mut byte), Ok(0)))
            .unwrap();
    });
    let state = KeyValueDatabaseState::default();
    let opened = state
        .open(fixture.authority.clone(), &fixture.open_request(port))
        .unwrap();
    fs::remove_file(fixture.root.join("registry.json")).unwrap();
    assert!(state
        .scan(ScanRequest {
            session: fixture.session(&opened.session_id),
            restart: false,
            pattern: None,
        })
        .is_err());
    let closed = result_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    server.join().unwrap();
    assert!(
        closed,
        "a detected stale workspace must retire its transport"
    );
}

#[test]
fn failed_preflight_only_retires_the_matching_stale_session() {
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
        stream.write_all(b"*2\r\n$1\r\n0\r\n*0\r\n").unwrap();
        let mut byte = [0];
        assert_eq!(stream.read(&mut byte).unwrap(), 0);
    });
    let state = KeyValueDatabaseState::default();
    let opened = state
        .open(fixture.authority.clone(), &fixture.open_request(port))
        .unwrap();
    let session = fixture.session(&opened.session_id);
    let mut other = session.clone();
    other.workspace_id = "other".into();
    state.retire_stale_request(&other).unwrap();
    state.retire_stale_request(&session).unwrap();
    assert!(
        state
            .scan(ScanRequest {
                session: session.clone(),
                restart: false,
                pattern: None,
            })
            .unwrap()
            .done
    );
    fs::remove_file(fixture.root.join("registry.json")).unwrap();
    state.retire_stale_request(&other).unwrap();
    assert!(state
        .registry
        .lock()
        .unwrap()
        .sessions
        .contains_key(&session.session_id));
    state.retire_stale_request(&session).unwrap();
    assert!(state.registry.lock().unwrap().sessions.is_empty());
    server.join().unwrap();
}

#[test]
fn workspace_drift_during_scan_retires_the_connection_after_the_reply() {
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
        let mut byte = [0];
        assert_eq!(stream.read(&mut byte).unwrap(), 0);
    });
    let state = Arc::new(KeyValueDatabaseState::default());
    let opened = state
        .open(fixture.authority.clone(), &fixture.open_request(port))
        .unwrap();
    let request = fixture.session(&opened.session_id);
    let runner = Arc::clone(&state);
    let pending = thread::spawn(move || {
        runner.scan(ScanRequest {
            session: request,
            restart: false,
            pattern: None,
        })
    });
    seen_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    fs::remove_file(fixture.root.join("registry.json")).unwrap();
    release_tx.send(()).unwrap();
    assert!(pending.join().unwrap().is_err());
    assert!(state.registry.lock().unwrap().sessions.is_empty());
    server.join().unwrap();
}

fn retire_while_connecting(shutdown_all: bool) {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    let (seen_tx, seen_rx) = mpsc::channel();
    let (result_tx, result_rx) = mpsc::channel();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        stream
            .set_read_timeout(Some(Duration::from_millis(750)))
            .unwrap();
        seen_tx.send(()).unwrap();
        let mut byte = [0];
        result_tx
            .send(matches!(stream.read(&mut byte), Ok(0)))
            .unwrap();
    });
    let state = Arc::new(KeyValueDatabaseState::default());
    let request = fixture.open_request(port);
    let session = fixture.session(&request.session_id);
    let runner = Arc::clone(&state);
    let authority = fixture.authority.clone();
    let pending = thread::spawn(move || runner.open(authority, &request));
    seen_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    if shutdown_all {
        state.retire_all().unwrap();
    } else {
        state.close(&session).unwrap();
    }
    let closed = result_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert!(pending.join().unwrap().is_err());
    server.join().unwrap();
    assert!(
        closed,
        "the opening socket must close before a response arrives"
    );
    assert_eq!(state.registry.lock().unwrap().opening, 0);
}

#[test]
fn close_interrupts_a_connection_waiting_for_pong() {
    retire_while_connecting(false);
}

#[test]
fn shutdown_interrupts_a_connection_waiting_for_pong() {
    retire_while_connecting(true);
}

#[test]
fn retirement_before_transport_attachment_prevents_a_late_ping() {
    for shutdown_all in [false, true] {
        let fixture = Fixture::new();
        let (listener, port) = listen();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut byte = [0];
            assert_eq!(
                stream.read(&mut byte).unwrap(),
                0,
                "no PING after retirement"
            );
        });
        let state = KeyValueDatabaseState::default();
        let request = fixture.open_request(port);
        let permit = state.reserve(&fixture.authority, &request).unwrap();
        let stream = Connection::tcp(port).unwrap();
        let cancellation = stream.cancellation().unwrap();
        if shutdown_all {
            state.retire_all().unwrap();
        } else {
            state.close(&fixture.session(&request.session_id)).unwrap();
        }
        assert!(state
            .attach(&permit, &fixture.authority, cancellation)
            .is_err());
        drop(stream);
        drop(permit);
        server.join().unwrap();
    }
}

#[test]
fn failed_handshake_releases_the_attached_transport_and_capacity() {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        stream.write_all(b"+NOT-PONG\r\n").unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let mut byte = [0];
        assert_eq!(stream.read(&mut byte).unwrap(), 0);
    });
    let state = KeyValueDatabaseState::default();
    let request = fixture.open_request(port);
    assert!(state.open(fixture.authority.clone(), &request).is_err());
    let registry = state.registry.lock().unwrap();
    assert_eq!(registry.opening, 0);
    assert!(registry.sessions.is_empty());
    assert!(registry.identities[&request.session_id]
        .connection
        .is_none());
    drop(registry);
    server.join().unwrap();
}

#[test]
fn failed_socket_shutdown_is_reported_and_can_be_retried() {
    let fixture = Fixture::new();
    let (listener, port) = listen();
    let (seen_tx, seen_rx) = mpsc::channel();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        stream.write_all(b"+PONG\r\n").unwrap();
        expect_bytes(
            &mut stream,
            b"*4\r\n$4\r\nSCAN\r\n$1\r\n0\r\n$5\r\nCOUNT\r\n$2\r\n32\r\n",
        );
        seen_tx.send(()).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut byte = [0];
        assert_eq!(stream.read(&mut byte).unwrap(), 0);
    });
    let state = Arc::new(KeyValueDatabaseState::default());
    let opened = state
        .open(fixture.authority.clone(), &fixture.open_request(port))
        .unwrap();
    let session = fixture.session(&opened.session_id);
    let runner = Arc::clone(&state);
    let scan_session = session.clone();
    let pending = thread::spawn(move || {
        runner.scan(ScanRequest {
            session: scan_session,
            restart: false,
            pattern: None,
        })
    });
    seen_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    state.registry.lock().unwrap().identities[&opened.session_id]
        .connection
        .as_ref()
        .unwrap()
        .fail_next_stop();
    assert!(state.close(&session).is_err());
    {
        let registry = state.registry.lock().unwrap();
        assert!(registry.sessions.is_empty());
        assert!(registry.identities[&opened.session_id].cancelled);
        assert!(registry.identities[&opened.session_id].connection.is_some());
    }
    state.registry.lock().unwrap().identities[&opened.session_id]
        .connection
        .as_ref()
        .unwrap()
        .fail_next_stop();
    let (other, other_port) = listen();
    other.set_nonblocking(true).unwrap();
    assert!(state
        .open(fixture.authority.clone(), &fixture.open_request(other_port))
        .is_err());
    assert!(
        other.accept().is_err(),
        "a retained failed cleanup must prevent another connection"
    );
    state.close(&session).unwrap();
    assert!(pending.join().unwrap().is_err());
    assert!(
        state.registry.lock().unwrap().identities[&opened.session_id]
            .connection
            .is_none()
    );
    server.join().unwrap();
}

#[test]
fn closing_one_connection_preserves_another_session() {
    let fixture = Fixture::new();
    let (first_listener, first_port) = listen();
    let (second_listener, second_port) = listen();
    let first = thread::spawn(move || {
        let (mut stream, _) = first_listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        stream.write_all(b"+PONG\r\n").unwrap();
        let mut byte = [0];
        assert_eq!(stream.read(&mut byte).unwrap(), 0);
    });
    let second = thread::spawn(move || {
        let (mut stream, _) = second_listener.accept().unwrap();
        expect_bytes(&mut stream, b"*1\r\n$4\r\nPING\r\n");
        stream.write_all(b"+PONG\r\n").unwrap();
        expect_bytes(
            &mut stream,
            b"*4\r\n$4\r\nSCAN\r\n$1\r\n0\r\n$5\r\nCOUNT\r\n$2\r\n32\r\n",
        );
        stream.write_all(b"*2\r\n$1\r\n0\r\n*0\r\n").unwrap();
        let mut byte = [0];
        assert_eq!(stream.read(&mut byte).unwrap(), 0);
    });
    let state = KeyValueDatabaseState::default();
    let a = state
        .open(fixture.authority.clone(), &fixture.open_request(first_port))
        .unwrap();
    let b = state
        .open(
            fixture.authority.clone(),
            &fixture.open_request(second_port),
        )
        .unwrap();
    state.close(&fixture.session(&a.session_id)).unwrap();
    let second_session = fixture.session(&b.session_id);
    assert!(
        state
            .scan(ScanRequest {
                session: second_session.clone(),
                restart: false,
                pattern: None,
            })
            .unwrap()
            .done
    );
    state.close(&second_session).unwrap();
    first.join().unwrap();
    second.join().unwrap();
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
            pattern: None,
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
            pattern: None,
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
    scripted_inspection(b"+string\r\n", b"*2\r\n$3\r\nGET\r\n$1\r\na\r\n", reply)
}

fn scripted_inspection(
    kind: &'static [u8],
    command: &'static [u8],
    reply: &'static [u8],
) -> Result<InspectResult, String> {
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
        stream.write_all(kind).unwrap();
        expect_bytes(&mut stream, b"*2\r\n$4\r\nPTTL\r\n$1\r\na\r\n");
        stream.write_all(b":-1\r\n").unwrap();
        expect_bytes(&mut stream, command);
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
            pattern: None,
        })
        .unwrap();
    let result = state.inspect(InspectRequest {
        session: session.clone(),
        key_base64: BASE64.encode("a"),
    });
    if result.is_err() {
        assert!(state.lookup(&session).is_err());
    }
    server.join().unwrap();
    result
}

#[test]
fn collection_inspection_preserves_binary_pairs_and_falls_back_when_unsupported() {
    const FIELD_SAMPLE: &[u8] =
        b"*4\r\n$10\r\nHRANDFIELD\r\n$1\r\na\r\n$2\r\n17\r\n$10\r\nWITHVALUES\r\n";
    let result = scripted_inspection(
        b"+hash\r\n",
        FIELD_SAMPLE,
        b"*2\r\n$1\r\n\xff\r\n$0\r\n\r\n",
    )
    .unwrap();
    assert_eq!(result.value_status, "sampled");
    assert_eq!(
        serde_json::to_value(result.collection_sample).unwrap(),
        serde_json::json!({
            "kind": "hash", "limited": false, "entries": [["/w==", ""]]
        })
    );
    for reply in [
        b"-ERR unknown command 'HRANDFIELD'\r\n".as_slice(),
        b"-NOPERM permission denied\r\n",
    ] {
        let result = scripted_inspection(b"+hash\r\n", FIELD_SAMPLE, reply).unwrap();
        assert_eq!(result.value_status, "unsupported");
        assert!(result.collection_sample.is_none());
    }
    for reply in [
        b"*1\r\n$1\r\na\r\n".as_slice(),
        b"*36\r\n",
        b"-WRONGTYPE key changed\r\n",
    ] {
        assert!(scripted_inspection(b"+hash\r\n", FIELD_SAMPLE, reply).is_err());
    }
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
        // Each step waits for its request, delays, then answers. The delays exceed the one
        // connection deadline shared by the three inspection commands, so the client abandons
        // the conversation partway and the scripted server stops instead of failing on it.
        let steps: [(&[u8], &[u8], Duration); 5] = [
            (b"*1\r\n$4\r\nPING\r\n", b"+PONG\r\n", Duration::ZERO),
            (
                b"*4\r\n$4\r\nSCAN\r\n$1\r\n0\r\n$5\r\nCOUNT\r\n$2\r\n32\r\n",
                b"*2\r\n$1\r\n0\r\n*1\r\n$1\r\na\r\n",
                Duration::ZERO,
            ),
            (
                b"*2\r\n$4\r\nTYPE\r\n$1\r\na\r\n",
                b"+string\r\n",
                Duration::from_secs(1),
            ),
            (
                b"*2\r\n$4\r\nPTTL\r\n$1\r\na\r\n",
                b":-1\r\n",
                Duration::from_secs(1),
            ),
            (
                b"*2\r\n$3\r\nGET\r\n$1\r\na\r\n",
                b"$-1\r\n",
                Duration::from_secs(2),
            ),
        ];
        for (request, response, delay) in steps {
            if !expect_bytes_or_stop(&mut stream, request) {
                return;
            }
            thread::sleep(delay);
            if stream.write_all(response).is_err() {
                return;
            }
        }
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
            pattern: None,
        })
        .unwrap();
    let started = std::time::Instant::now();
    let error = match state.inspect(InspectRequest {
        session,
        key_base64: BASE64.encode("a"),
    }) {
        Ok(_) => panic!("the shared connection deadline must refuse the inspection"),
        Err(error) => error,
    };
    assert_eq!(error, "The local database did not respond.");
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
    let prefix = format!("ide-test-{}-", token().unwrap());
    let mut key = prefix.as_bytes().to_vec();
    key.extend_from_slice(&[0, 0xff, b'x']);
    let mut seed = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
    write!(seed, "*3\r\n$3\r\nSET\r\n${}\r\n", key.len()).unwrap();
    seed.write_all(&key).unwrap();
    seed.write_all(b"\r\n$3\r\n\0\xffx\r\n").unwrap();
    expect_bytes(&mut seed, b"+OK\r\n");
    let monitor = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
    monitor
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let mut monitor = BufReader::new(monitor);
    let before = client_count(&mut monitor);
    let state = KeyValueDatabaseState::default();
    let request = fixture.open_request(port);
    let opened = state.open(fixture.authority.clone(), &request).unwrap();
    assert_eq!(client_count(&mut monitor), before + 1);
    let session = fixture.session(&opened.session_id);
    let mut found = false;
    let mut complete = false;
    for _ in 0..100 {
        let page = state
            .scan(ScanRequest {
                session: session.clone(),
                restart: false,
                pattern: None,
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
                pattern: None,
            })
            .unwrap();
        elapsed.push(started.elapsed().as_micros());
    }
    elapsed.sort_unstable();
    println!(
        "Local Valkey restart-scan median: {} microseconds (10 samples, small fixture)",
        elapsed[5]
    );
    let pattern = format!("{prefix}*");
    let mut filtered_elapsed = Vec::new();
    for _ in 0..10 {
        let started = std::time::Instant::now();
        let page = state
            .scan(ScanRequest {
                session: session.clone(),
                restart: true,
                pattern: Some(pattern.clone()),
            })
            .unwrap();
        filtered_elapsed.push(started.elapsed().as_micros());
        assert_eq!(page.pattern, pattern);
        assert!(page.done);
        assert!(page
            .keys_base64
            .iter()
            .any(|encoded| BASE64.decode(encoded).unwrap() == key));
    }
    filtered_elapsed.sort_unstable();
    println!(
        "Local Valkey filtered restart-scan median: {} microseconds (10 samples, small fixture)",
        filtered_elapsed[5]
    );
    state.close(&session).unwrap();
    let mut after = client_count(&mut monitor);
    for _ in 0..50 {
        if after == before {
            break;
        }
        thread::sleep(Duration::from_millis(20));
        after = client_count(&mut monitor);
    }
    assert_eq!(
        after, before,
        "the dedicated server no longer retains the browser connection"
    );
    assert!(state
        .scan(ScanRequest {
            session,
            restart: false,
            pattern: None,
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
