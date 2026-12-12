#![cfg(all(feature = "mongodb-metadata", unix))]

use mongodb::{
    bson::{doc, Document},
    options::{ClientOptions, ServerAddress},
    Client,
};
use std::{
    fs,
    io::Write,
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
