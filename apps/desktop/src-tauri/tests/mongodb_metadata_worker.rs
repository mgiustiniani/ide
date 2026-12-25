#![cfg(all(feature = "mongodb-metadata", unix))]

use mongodb::{
    bson::{doc, oid::ObjectId, Document},
    options::{ClientOptions, Collation, CollationStrength, ServerAddress},
    Client,
};
use std::{
    fs,
    io::{BufRead, BufReader},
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

#[cfg(target_os = "linux")]
struct WorkspaceFixture {
    root: PathBuf,
    workspace: PathBuf,
    registry: PathBuf,
}

#[cfg(target_os = "linux")]
impl WorkspaceFixture {
    fn new() -> Self {
        let mut random = [0; 16];
        getrandom::fill(&mut random).unwrap();
        let name: String = random.iter().map(|value| format!("{value:02x}")).collect();
        let root = std::env::temp_dir().join(format!("ide-mongo-workspace-{name}"));
        fs::create_dir(&root).unwrap();
        let workspace = root.join("workspace");
        fs::create_dir(&workspace).unwrap();
        let registry = root.join("registry.json");
        fs::write(
            &registry,
            serde_json::to_vec(&serde_json::json!({
                "version": 1, "currentWorkspaceId": "one",
                "workspaces": [{"id": "one", "name": "Workspace", "rootPath": workspace}]
            }))
            .unwrap(),
        )
        .unwrap();
        Self {
            root,
            workspace,
            registry,
        }
    }
}

#[cfg(target_os = "linux")]
impl Drop for WorkspaceFixture {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.registry);
        let _ = fs::remove_dir(&self.workspace);
        let _ = fs::remove_dir(&self.root);
    }
}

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

fn worker_path() -> PathBuf {
    std::env::var_os("IDE_TEST_MONGODB_WORKER")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_BIN_EXE_ide-mongodb-metadata-worker")))
}

fn worker(request: serde_json::Value) -> Output {
    let child = Command::new(worker_path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut worker = Worker(Some(child));
    let child = worker.0.as_mut().unwrap();
    serde_json::to_writer(child.stdin.take().unwrap(), &request).unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    while child.try_wait().unwrap().is_none() {
        if Instant::now() >= deadline {
            panic!("MongoDB metadata worker exceeded its test deadline");
        }
        thread::sleep(Duration::from_millis(10));
    }
    worker.0.take().unwrap().wait_with_output().unwrap()
}

#[cfg(target_os = "linux")]
async fn verify_exact_document_ids(client: &Client, database: &str, port: u16) {
    let database_handle = client.database(database);
    database_handle
        .create_collection("document_ids")
        .collation(
            Collation::builder()
                .locale("en".to_owned())
                .strength(CollationStrength::Secondary)
                .build(),
        )
        .await
        .unwrap();
    let collection = database_handle.collection::<Document>("document_ids");
    let object_id = ObjectId::parse_str("abcdef1234567890abcdef12").unwrap();
    let string_id = "é{\"$ne\":null}";
    collection
        .insert_many([
            doc! { "_id": object_id, "type": "object" },
            doc! { "_id": string_id, "type": "literal" },
            doc! { "_id": "", "type": "empty" },
            doc! { "_id": 9_007_199_254_740_993_i64, "type": "large integer" },
            doc! { "_id": -37, "type": "small integer" },
            doc! { "_id": 72.0, "type": "double" },
        ])
        .await
        .unwrap();
    assert!(collection
        .find_one(doc! { "_id": "É{\"$ne\":null}" })
        .await
        .unwrap()
        .is_some());

    for (kind, id, expected) in [
        ("objectId", "ABCDEF1234567890ABCDEF12", Some("object")),
        ("string", string_id, Some("literal")),
        ("string", "", Some("empty")),
        ("string", "É{\"$ne\":null}", None),
        ("string", "9007199254740993", None),
        ("integer", "9007199254740993", Some("large integer")),
        ("integer", "-37", Some("small integer")),
        ("integer", "72", None),
    ] {
        let output = worker(serde_json::json!({
            "action": "findDocument", "port": port, "database": database,
            "collection": "document_ids", "lookup": { "kind": kind, "value": id }
        }));
        assert!(
            output.status.success(),
            "{kind} lookup: {:?}",
            output.stderr
        );
        let sample: ide_desktop::commands::mongodb_metadata_supervisor::MongoDocumentSample =
            serde_json::from_slice(&output.stdout).unwrap();
        assert!(!sample.has_more);
        assert_eq!(sample.documents.len(), usize::from(expected.is_some()));
        if let Some(expected) = expected {
            let document: serde_json::Value = serde_json::from_str(&sample.documents[0]).unwrap();
            assert_eq!(document["type"], expected);
        }
    }
    assert_eq!(collection.count_documents(doc! {}).await.unwrap(), 6);

    database_handle
        .create_collection("duplicate_ids")
        .view_on("document_ids".to_owned())
        .pipeline(vec![doc! { "$unionWith": "document_ids" }])
        .await
        .unwrap();
    let matching_documents = database_handle
        .collection::<Document>("duplicate_ids")
        .count_documents(doc! { "_id": { "$eq": -37_i64, "$type": ["int", "long"] } })
        .collation(Collation::builder().locale("simple".to_owned()).build())
        .await
        .unwrap();
    assert_eq!(matching_documents, 2);
    let duplicate = worker(serde_json::json!({
        "action": "findDocument", "port": port, "database": database,
        "collection": "duplicate_ids", "lookup": { "kind": "integer", "value": "-37" }
    }));
    assert!(!duplicate.status.success());
    assert!(duplicate.stdout.is_empty());
}

#[cfg(target_os = "linux")]
async fn verify_index_catalog<'a>(
    collection: &mongodb::Collection<Document>,
    broker: &ide_desktop::commands::mongodb_metadata_supervisor::tickets::MetadataRequestBroker,
    mut request: ide_desktop::commands::mongodb_metadata_supervisor::tickets::MetadataRequest<'a>,
    database: &'a str,
) {
    use ide_desktop::commands::mongodb_metadata_supervisor::{
        tickets::MetadataOperation, workspace::AccessFailure, MongoReadResult,
    };
    use mongodb::{options::IndexOptions, IndexModel};

    collection.create_index(IndexModel::builder()
        .keys(doc! { "z_account": 1, "a_timestamp": -1 })
        .options(IndexOptions::builder()
            .name("compound_for_inspection".to_owned())
            .hidden(true)
            .build())
        .build()).await.unwrap();
    let names = collection.list_index_names().await.unwrap();
    request.database = Some(database);
    request.collection = Some("records");
    request.operation = Some(MetadataOperation::ListIndexes);
    let handle = broker.prepare(request).unwrap();
    let MongoReadResult::Indexes(catalog) = broker.execute(&handle).unwrap() else {
        panic!("Expected a catalog of collection indexes");
    };
    assert_eq!(catalog.indexes.len(), 2);
    let compound = catalog.indexes.iter().find(|index| index.name == "compound_for_inspection").unwrap();
    assert_eq!(serde_json::to_value(&compound.keys).unwrap(), serde_json::json!([
        { "field": "z_account", "kind": 1 }, { "field": "a_timestamp", "kind": -1 }
    ]));
    let options: serde_json::Value = serde_json::from_str(&compound.options).unwrap();
    assert_eq!(options["hidden"], true);
    assert_eq!(collection.list_index_names().await.unwrap(), names);
    assert_eq!(collection.count_documents(doc! {}).await.unwrap(), 21);
    assert_eq!(broker.execute(&handle), Err(AccessFailure::Duplicate));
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
        let output = worker(serde_json::json!({ "action": "listDatabases", "port": port }));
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
                    &worker_path(),
                    port,
                    Duration::from_secs(10),
                    std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)),
                )
                .unwrap();
            assert_eq!(supervised, names);
            assert_eq!(supervisor.pending(), 0);
            use ide_desktop::commands::mongodb_metadata_supervisor::{
                lifecycle::MongoMetadataLifecycle, tickets::MetadataRequest,
                workspace::AccessFailure, MongoDocumentId, MongoReadResult,
            };
            let workspace = WorkspaceFixture::new();
            let application_path = std::env::var_os("IDE_TEST_MONGODB_APPLICATION")
                .map(PathBuf::from)
                .unwrap_or_else(worker_path);
            let lifecycle = MongoMetadataLifecycle::from_executable(Some(&application_path));
            let service = lifecycle.service().unwrap();
            let lease = service
                .capture("one", 1, &workspace.workspace, &workspace.registry)
                .unwrap();
            let first = "00000000-0000-4000-8000-000000000001";
            let second = "00000000-0000-4000-8000-000000000002";
            assert_eq!(service.list(&lease, first, port, true).unwrap(), names);
            assert_eq!(service.cancel(&lease, first), Ok(false));
            assert_eq!(
                service.list(&lease, first, port, true),
                Err(AccessFailure::Duplicate)
            );
            lifecycle.retire().unwrap();
            assert_eq!(
                service.list(&lease, second, port, true),
                Err(AccessFailure::Stale)
            );
            let current = service
                .capture("one", 2, &workspace.workspace, &workspace.registry)
                .unwrap();
            assert_eq!(service.list(&current, second, port, true).unwrap(), names);
            let broker = lifecycle.broker().unwrap();
            let prepare = |id| MetadataRequest {
                workspace_id: "one",
                generation: 2,
                request_id: id,
                port,
                database: None,
                collection: None,
                lookup: None,
                operation: None,
                trusted: true,
                root: &workspace.workspace,
                registry: &workspace.registry,
            };
            let stale = broker
                .prepare(prepare("00000000-0000-4000-8000-000000000003"))
                .unwrap();
            lifecycle.retire().unwrap();
            assert_eq!(broker.execute(&stale), Err(AccessFailure::Stale));
            let ready = broker
                .prepare(prepare("00000000-0000-4000-8000-000000000004"))
                .unwrap();
            assert_eq!(
                broker.execute(&ready).unwrap(),
                MongoReadResult::Names(names.clone())
            );
            assert_eq!(broker.execute(&ready), Err(AccessFailure::Duplicate));
            let mut expected = vec!["records".to_owned()];
            for index in 0..32 {
                let extra = format!("sample_{index:02}");
                client
                    .database(&name)
                    .create_collection(&extra)
                    .await
                    .unwrap();
                expected.push(extra);
            }
            let mut scoped = prepare("00000000-0000-4000-8000-000000000006");
            scoped.database = Some(&name);
            let collections = broker.prepare(scoped).unwrap();
            let MongoReadResult::Names(mut actual) = broker.execute(&collections).unwrap() else {
                panic!("Collection listing returned documents");
            };
            actual.sort_unstable();
            assert_eq!(actual, expected);
            assert_eq!(broker.execute(&collections), Err(AccessFailure::Duplicate));
            let mut invalid = prepare("00000000-0000-4000-8000-000000000007");
            invalid.database = Some("invalid\nname");
            assert_eq!(broker.prepare(invalid), Err(AccessFailure::Invalid));

            let records = client.database(&name).collection::<Document>("records");
            records
                .insert_many((2..=21).map(|id| {
                    doc! {
                        "_id": id, "number": 9_007_199_254_740_993_i64
                    }
                }))
                .await
                .unwrap();
            let mut sample_request = prepare("00000000-0000-4000-8000-000000000008");
            sample_request.database = Some(&name);
            sample_request.collection = Some("records");
            let sample_handle = broker.prepare(sample_request).unwrap();
            let MongoReadResult::Sample(sample) = broker.execute(&sample_handle).unwrap() else {
                panic!("Document sampling returned names");
            };
            assert_eq!(sample.documents.len(), 20);
            assert!(sample.has_more);
            assert!(sample.documents.iter().any(|text| {
                let document: serde_json::Value = serde_json::from_str(text).unwrap();
                document["number"]["$numberLong"] == "9007199254740993"
            }));
            assert_eq!(records.count_documents(doc! {}).await.unwrap(), 21);
            assert_eq!(
                broker.execute(&sample_handle),
                Err(AccessFailure::Duplicate)
            );

            let lookup = MongoDocumentId::Integer("21".into());
            let mut lookup_request = prepare("00000000-0000-4000-8000-000000000009");
            lookup_request.database = Some(&name);
            lookup_request.collection = Some("records");
            lookup_request.lookup = Some(&lookup);
            assert!(sample.documents.iter().all(|text| {
                let document: serde_json::Value = serde_json::from_str(text).unwrap();
                document["_id"]["$numberInt"] != "21"
            }));
            let lookup_handle = broker.prepare(lookup_request).unwrap();
            let MongoReadResult::Sample(found) = broker.execute(&lookup_handle).unwrap() else {
                panic!("Document lookup returned names");
            };
            assert_eq!(found.documents.len(), 1);
            assert!(!found.has_more);
            let found: serde_json::Value = serde_json::from_str(&found.documents[0]).unwrap();
            assert_eq!(found["_id"]["$numberInt"], "21");
            assert_eq!(
                broker.execute(&lookup_handle),
                Err(AccessFailure::Duplicate)
            );
            verify_exact_document_ids(&client, &name, port).await;
            verify_index_catalog(&records, broker, prepare("00000000-0000-4000-8000-000000000010"), &name).await;

            let empty = worker(serde_json::json!({
                "action": "sampleDocuments", "port": port, "database": name,
                "collection": "sample_00"
            }));
            assert!(empty.status.success());
            assert_eq!(
                serde_json::from_slice::<serde_json::Value>(&empty.stdout).unwrap(),
                serde_json::json!({"documents": [], "hasMore": false})
            );

            let large_records = client
                .database(&name)
                .collection::<Document>("large_records");
            large_records
                .insert_one(doc! {"data": "a".repeat(8192)})
                .await
                .unwrap();
            let output = worker(serde_json::json!({
                "action": "sampleDocuments", "port": port, "database": name,
                "collection": "large_records"
            }));
            assert!(!output.status.success());
            assert!(output.stdout.is_empty());
            assert_eq!(large_records.count_documents(doc! {}).await.unwrap(), 1);

            let oversized = format!("{name}_oversized");
            for index in 0..257 {
                client
                    .database(&oversized)
                    .create_collection(format!("records_{index:03}"))
                    .await
                    .unwrap();
            }
            let output = worker(serde_json::json!({
                "action": "listCollections", "port": port, "database": oversized
            }));
            assert!(!output.status.success());
            assert!(output.stdout.is_empty());
            assert_eq!(lifecycle.shutdown(), Ok(0));
            if std::env::var_os("IDE_BENCH_MONGODB_SUPERVISOR").is_some() {
                let mut samples = Vec::new();
                for index in 0..9 {
                    let started = Instant::now();
                    let result = supervisor
                        .list(
                            &worker_path(),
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

#[test]
#[cfg(target_os = "linux")]
fn workspace_cancellation_retires_a_worker_with_a_stalled_peer() {
    workspace_stalled_worker(false);
}

#[test]
#[cfg(target_os = "linux")]
fn workspace_shutdown_retires_a_worker_with_a_stalled_peer() {
    workspace_stalled_worker(true);
}

#[test]
#[cfg(target_os = "linux")]
fn prepared_request_cancellation_closes_a_stalled_worker_connection() {
    use ide_desktop::commands::mongodb_metadata_supervisor::{
        tickets::{MetadataRequest, MetadataRequestBroker, MetadataRequestStatus},
        workspace::{AccessFailure, WorkspaceMetadataService},
    };
    use std::sync::Arc;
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
    let workspace = WorkspaceFixture::new();
    let service =
        Arc::new(WorkspaceMetadataService::new(worker_path(), Duration::from_secs(10)).unwrap());
    let broker = Arc::new(MetadataRequestBroker::new(Arc::clone(&service)));
    let handle = broker
        .prepare(MetadataRequest {
            workspace_id: "one",
            generation: 1,
            request_id: "00000000-0000-4000-8000-000000000005",
            port,
            database: None,
            collection: None,
            lookup: None,
            operation: None,
            trusted: true,
            root: &workspace.workspace,
            registry: &workspace.registry,
        })
        .unwrap();
    assert_eq!(service.pending(), 0);
    let running_broker = Arc::clone(&broker);
    let running_handle = handle.clone();
    let running = thread::spawn(move || running_broker.execute(&running_handle));
    line.clear();
    lines.read_line(&mut line).unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&line).unwrap()["requestObserved"],
        true
    );
    assert_eq!(broker.cancel(&handle), Ok(true));
    line.clear();
    lines.read_line(&mut line).unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&line).unwrap()["socketClosed"],
        true
    );
    assert_eq!(running.join().unwrap(), Err(AccessFailure::Cancelled));
    assert_eq!(broker.status(&handle), Ok(MetadataRequestStatus::Settled));
    assert_eq!(service.pending(), 0);
    assert!(peer.0.as_mut().unwrap().wait().unwrap().success());
    peer.0 = None;
}

#[cfg(target_os = "linux")]
fn workspace_stalled_worker(shutdown: bool) {
    use ide_desktop::commands::mongodb_metadata_supervisor::workspace::{
        AccessFailure, WorkspaceMetadataService,
    };
    use std::sync::Arc;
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
    let workspace = WorkspaceFixture::new();
    let service =
        Arc::new(WorkspaceMetadataService::new(worker_path(), Duration::from_secs(10)).unwrap());
    let lease = service
        .capture("one", 1, &workspace.workspace, &workspace.registry)
        .unwrap();
    let running_lease = lease.clone();
    let running_service = Arc::clone(&service);
    let id = "00000000-0000-4000-8000-000000000003";
    let run = thread::spawn(move || running_service.list(&running_lease, id, port, true));
    line.clear();
    lines.read_line(&mut line).unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&line).unwrap()["requestObserved"],
        true
    );
    if shutdown {
        service.shutdown().unwrap();
    } else {
        assert_eq!(service.cancel(&lease, id), Ok(true));
    }
    line.clear();
    lines.read_line(&mut line).unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&line).unwrap()["socketClosed"],
        true
    );
    assert_eq!(
        run.join().unwrap(),
        Err(if shutdown {
            AccessFailure::Stale
        } else {
            AccessFailure::Cancelled
        })
    );
    if shutdown {
        assert!(matches!(
            service.capture("one", 2, &workspace.workspace, &workspace.registry),
            Err(AccessFailure::Unavailable)
        ));
    } else {
        assert_eq!(service.cancel(&lease, id), Ok(false));
    }
    assert_eq!(service.pending(), 0);
    assert!(peer.0.as_mut().unwrap().wait().unwrap().success());
    peer.0 = None;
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
        operation.list(&worker_path(), port, Duration::from_secs(2), request_cancel)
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
