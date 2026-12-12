#![cfg(all(feature = "mongodb-metadata", unix))]

use mongodb::{
    bson::{doc, Document},
    options::{ClientOptions, ServerAddress},
    Client,
};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    path::PathBuf,
    process::{Child, Command, Output, Stdio},
    thread,
    time::{Duration, Instant},
};

struct Fixture {
    root: PathBuf,
    server: Option<Child>,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        if let Some(server) = self.server.as_mut() {
            stop(server);
        }
        let _ = fs::remove_dir_all(&self.root);
    }
}

struct Worker(Option<Child>);

impl Drop for Worker {
    fn drop(&mut self) {
        if let Some(worker) = self.0.as_mut() {
            stop(worker);
        }
    }
}

fn stop(child: &mut Child) {
    if matches!(child.try_wait(), Ok(None)) {
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn fixture() -> (Fixture, u16) {
    let server = std::env::var_os("IDE_TEST_MONGOD")
        .expect("set IDE_TEST_MONGOD to the MongoDB server executable");
    let mut random = [0; 16];
    getrandom::fill(&mut random).unwrap();
    let name: String = random.iter().map(|value| format!("{value:02x}")).collect();
    let root = std::env::temp_dir().join(format!("imw-{name}"));
    fs::create_dir(&root).unwrap();
    let mut fixture = Fixture { root, server: None };
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(&fixture.root, fs::Permissions::from_mode(0o700)).unwrap();
    let reservation = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = reservation.local_addr().unwrap().port();
    drop(reservation);
    let child = Command::new(server)
        .args([
            "--bind_ip",
            "127.0.0.1",
            "--port",
            &port.to_string(),
            "--dbpath",
        ])
        .arg(&fixture.root)
        .arg("--unixSocketPrefix")
        .arg(&fixture.root)
        .arg("--logpath")
        .arg(fixture.root.join("server.log"))
        .args([
            "--quiet",
            "--setParameter",
            "diagnosticDataCollectionEnabled=false",
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    fixture.server = Some(child);
    (fixture, port)
}

fn worker(port: u16) -> Output {
    let child = Command::new(env!("CARGO_BIN_EXE_ide-mongodb-metadata-worker"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut worker = Worker(Some(child));
    let child = worker.0.as_mut().unwrap();
    write!(
        child.stdin.take().unwrap(),
        "{{\"action\":\"listDatabases\",\"port\":{port}}}"
    )
    .unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    while child.try_wait().unwrap().is_none() {
        if Instant::now() >= deadline {
            panic!("MongoDB metadata worker exceeded its test deadline");
        }
        thread::sleep(Duration::from_millis(10));
    }
    worker.0.take().unwrap().wait_with_output().unwrap()
}

#[test]
#[ignore = "requires IDE_TEST_MONGOD and permission to bind a local test server"]
fn real_local_server_returns_database_names_without_modifying_fixture() {
    let (mut fixture, port) = fixture();
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async {
        let socket = fixture.root.join(format!("mongodb-{port}.sock"));
        let options = ClientOptions::builder()
            .hosts(vec![ServerAddress::Unix { path: socket }])
            .direct_connection(true)
            .retry_reads(false)
            .retry_writes(false)
            .server_selection_timeout(Duration::from_secs(10))
            .build();
        let client = Client::with_options(options).unwrap();
        let name = format!(
            "ide_{}",
            fixture
                .root
                .file_name()
                .unwrap()
                .to_string_lossy()
                .replace('-', "_")
        );
        let collection = client.database(&name).collection::<Document>("records");
        collection
            .insert_one(doc! { "_id": 1, "value": "unchanged" })
            .await
            .unwrap();
        let before = collection
            .find_one(doc! { "_id": 1 })
            .await
            .unwrap()
            .unwrap();
        assert!(fixture
            .server
            .as_mut()
            .unwrap()
            .try_wait()
            .unwrap()
            .is_none());
        let output = worker(port);
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let names: Vec<String> = serde_json::from_slice(&output.stdout).unwrap();
        assert!(names.iter().any(|database| database == &name));
        #[cfg(target_os = "linux")]
        {
            let supervisor =
                ide_desktop::commands::mongodb_metadata_supervisor::MetadataSupervisor::default();
            let supervised = supervisor
                .list(
                    std::path::Path::new(env!("CARGO_BIN_EXE_ide-mongodb-metadata-worker")),
                    port,
                    Duration::from_secs(10),
                    std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)),
                )
                .unwrap();
            assert_eq!(supervised, names);
            assert_eq!(supervisor.pending(), 0);
            if std::env::var_os("IDE_BENCH_MONGODB_SUPERVISOR").is_some() {
                let mut samples = Vec::new();
                for index in 0..9 {
                    let started = Instant::now();
                    let result = supervisor
                        .list(
                            std::path::Path::new(env!("CARGO_BIN_EXE_ide-mongodb-metadata-worker")),
                            port,
                            Duration::from_secs(10),
                            std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)),
                        )
                        .unwrap();
                    assert_eq!(result, names);
                    if index >= 2 {
                        samples.push(started.elapsed().as_micros());
                    }
                }
                samples.sort_unstable();
                eprintln!(
                    "supervised MongoDB worker microseconds: {samples:?}; median={}",
                    samples[3]
                );
            }
        }
        assert_eq!(
            collection
                .find_one(doc! { "_id": 1 })
                .await
                .unwrap()
                .unwrap(),
            before
        );
        drop(collection);
        client.shutdown().await;
    });
    let server = fixture.server.as_mut().unwrap();
    unsafe {
        libc::kill(server.id() as i32, libc::SIGTERM);
    }
    let status = server.wait().unwrap();
    fixture.server = None;
    assert!(status.success());
}

#[test]
#[cfg(target_os = "linux")]
fn supervisor_times_out_a_real_worker_and_closes_its_stalled_connection() {
    stalled_worker(false);
}

#[test]
#[cfg(target_os = "linux")]
fn supervisor_cancels_a_real_worker_and_closes_its_stalled_connection() {
    stalled_worker(true);
}

#[cfg(target_os = "linux")]
fn stalled_worker(cancel_requested: bool) {
    use ide_desktop::commands::mongodb_metadata_supervisor::{Failure, MetadataSupervisor};
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };
    let peer = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../tests/story/support/mongodb-stalled-peer.py");
    let child = Command::new("python3")
        .arg(peer)
        .args(["unused", "serve-only"])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut peer = Worker(Some(child));
    let mut lines = BufReader::new(peer.0.as_mut().unwrap().stdout.take().unwrap());
    let mut line = String::new();
    lines.read_line(&mut line).unwrap();
    let port = serde_json::from_str::<serde_json::Value>(&line).unwrap()["port"]
        .as_u64()
        .unwrap() as u16;
    let supervisor = Arc::new(MetadataSupervisor::default());
    let operation = Arc::clone(&supervisor);
    let cancel = Arc::new(AtomicBool::new(false));
    let request_cancel = Arc::clone(&cancel);
    let run = thread::spawn(move || {
        operation.list(
            std::path::Path::new(env!("CARGO_BIN_EXE_ide-mongodb-metadata-worker")),
            port,
            Duration::from_secs(2),
            request_cancel,
        )
    });
    line.clear();
    lines.read_line(&mut line).unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&line).unwrap()["requestObserved"],
        true
    );
    if cancel_requested {
        cancel.store(true, Ordering::Release);
    }
    line.clear();
    lines.read_line(&mut line).unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&line).unwrap()["socketClosed"],
        true
    );
    assert_eq!(
        run.join().unwrap(),
        Err(if cancel_requested {
            Failure::Cancelled
        } else {
            Failure::Timeout
        })
    );
    assert_eq!(supervisor.pending(), 0);
    assert!(peer.0.as_mut().unwrap().wait().unwrap().success());
    peer.0 = None;
}
