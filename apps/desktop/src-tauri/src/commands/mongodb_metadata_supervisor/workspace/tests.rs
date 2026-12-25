use super::*;
use std::{fs, sync::mpsc, thread, time::Instant};

const FIRST: &str = "00000000-0000-4000-8000-000000000001";
const SECOND: &str = "00000000-0000-4000-8000-000000000002";

pub(super) struct Fixture {
    root: PathBuf,
    pub(super) workspace: PathBuf,
    pub(super) registry: PathBuf,
    pub(super) service: Arc<WorkspaceMetadataService>,
}

impl Fixture {
    pub(super) fn new() -> Self {
        let mut random = [0; 16];
        getrandom::fill(&mut random).unwrap();
        let id: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
        let root = std::env::temp_dir().join(format!("ide-mongo-access-{id}"));
        fs::create_dir(&root).unwrap();
        let workspace = root.join("workspace");
        fs::create_dir(&workspace).unwrap();
        let registry = root.join("registry.json");
        fs::write(
            &registry,
            serde_json::to_vec(&serde_json::json!({
                "version": 1, "currentWorkspaceId": "one",
                "workspaces": [{ "id": "one", "name": "Workspace", "rootPath": workspace }]
            }))
            .unwrap(),
        )
        .unwrap();
        let worker = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/mongodb-supervisor-worker.sh");
        let service = Arc::new(WorkspaceMetadataService {
            owner: Arc::new(()),
            worker,
            timeout: Duration::from_secs(3),
            supervisor: MetadataSupervisor::isolated(),
            ledger: Mutex::new(Ledger::default()),
        });
        Self {
            root,
            workspace,
            registry,
            service,
        }
    }

    pub(super) fn capture(&self) -> WorkspaceLease {
        self.service
            .capture("one", 1, &self.workspace, &self.registry)
            .unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = self.service.retire();
        let _ = fs::remove_file(&self.registry);
        let _ = fs::remove_dir(&self.workspace);
        let _ = fs::remove_dir(&self.root);
    }
}

#[test]
fn rejects_invalid_context_and_untrusted_requests_before_reservation() {
    let fixture = Fixture::new();
    assert!(matches!(
        fixture
            .service
            .capture("other", 1, &fixture.workspace, &fixture.registry),
        Err(AccessFailure::Stale)
    ));
    assert!(matches!(
        fixture
            .service
            .capture("one", 0, &fixture.workspace, &fixture.registry),
        Err(AccessFailure::Invalid)
    ));
    let lease = fixture.capture();
    assert_eq!(
        fixture.service.list(&lease, FIRST, 27101, false),
        Err(AccessFailure::Invalid)
    );
    assert_eq!(
        fixture.service.list(&lease, FIRST, 0, true),
        Err(AccessFailure::Invalid)
    );
    assert_eq!(
        fixture.service.list(&lease, "not-an-id", 27101, true),
        Err(AccessFailure::Invalid)
    );
    assert!(fixture.service.ledger.lock().unwrap().identities.is_empty());
    assert_eq!(fixture.service.supervisor.pending(), 0);
}

#[test]
fn early_cancellation_and_completed_requests_cannot_be_reused() {
    let fixture = Fixture::new();
    let lease = fixture.capture();
    assert_eq!(fixture.service.cancel(&lease, FIRST), Ok(true));
    assert_eq!(
        fixture.service.list(&lease, FIRST, 27101, true),
        Err(AccessFailure::Cancelled)
    );
    assert_eq!(
        fixture.service.list(&lease, SECOND, 27101, true),
        Ok(vec!["alpha".into()])
    );
    assert_eq!(fixture.service.cancel(&lease, SECOND), Ok(false));
    assert_eq!(
        fixture.service.list(&lease, SECOND, 27101, true),
        Err(AccessFailure::Duplicate)
    );
    assert_eq!(fixture.service.supervisor.pending(), 0);
}

#[test]
fn accepted_cancellation_before_publication_refuses_a_ready_result() {
    let fixture = Fixture::new();
    let lease = fixture.capture();
    let service = Arc::clone(&fixture.service);
    let running_lease = lease.clone();
    let (ready_tx, ready_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let worker = thread::spawn(move || {
        service.execute(&running_lease, FIRST, 27101, true, |_token| {
            ready_tx.send(()).unwrap();
            release_rx.recv().unwrap();
            Ok(vec!["alpha".into()])
        })
    });
    ready_rx.recv_timeout(Duration::from_secs(3)).unwrap();
    assert_eq!(fixture.service.cancel(&lease, FIRST), Ok(true));
    release_tx.send(()).unwrap();
    assert_eq!(worker.join().unwrap(), Err(AccessFailure::Cancelled));
    assert_eq!(fixture.service.cancel(&lease, FIRST), Ok(false));
}

#[test]
fn retiring_a_lease_cancels_the_owned_worker_and_rejects_late_admission() {
    let fixture = Fixture::new();
    let lease = fixture.capture();
    let service = Arc::clone(&fixture.service);
    let running_lease = lease.clone();
    let worker = thread::spawn(move || service.list(&running_lease, FIRST, 27104, true));
    let deadline = Instant::now() + Duration::from_secs(3);
    while fixture.service.supervisor.pending() == 0 && Instant::now() < deadline {
        thread::yield_now();
    }
    assert_eq!(fixture.service.supervisor.pending(), 1);
    fixture.service.retire().unwrap();
    assert_eq!(worker.join().unwrap(), Err(AccessFailure::Stale));
    assert_eq!(fixture.service.supervisor.pending(), 0);
    assert_eq!(
        fixture.service.list(&lease, SECOND, 27101, true),
        Err(AccessFailure::Stale)
    );
    let current = fixture.capture();
    assert_eq!(
        fixture.service.list(&current, SECOND, 27101, true),
        Ok(vec!["alpha".into()])
    );
    assert_eq!(
        fixture.service.list(&current, FIRST, 27101, true),
        Err(AccessFailure::Duplicate)
    );
}

#[test]
fn external_registry_change_refuses_a_completed_result() {
    let fixture = Fixture::new();
    let lease = fixture.capture();
    let service = Arc::clone(&fixture.service);
    let (ready_tx, ready_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let worker = thread::spawn(move || {
        service.execute(&lease, FIRST, 27101, true, |_token| {
            ready_tx.send(()).unwrap();
            release_rx.recv().unwrap();
            Ok(vec!["alpha".into()])
        })
    });
    ready_rx.recv_timeout(Duration::from_secs(3)).unwrap();
    fs::write(
        &fixture.registry,
        br#"{"version":1,"currentWorkspaceId":"other","workspaces":[]}"#,
    )
    .unwrap();
    release_tx.send(()).unwrap();
    assert_eq!(worker.join().unwrap(), Err(AccessFailure::Stale));
}

#[test]
fn a_lease_cannot_authorize_another_service_instance() {
    let fixture = Fixture::new();
    let lease = fixture.capture();
    let other = Arc::new(WorkspaceMetadataService {
        owner: Arc::new(()),
        worker: fixture.service.worker.clone(),
        timeout: Duration::from_secs(3),
        supervisor: MetadataSupervisor::with_registry(Arc::clone(
            &fixture.service.supervisor.registry,
        )),
        ledger: Mutex::new(Ledger::default()),
    });
    assert_eq!(other.cancel(&lease, FIRST), Err(AccessFailure::Stale));
    assert_eq!(
        other.list(&lease, FIRST, 27101, true),
        Err(AccessFailure::Stale)
    );
    assert!(other.ledger.lock().unwrap().identities.is_empty());
    assert_eq!(
        fixture.service.list(&lease, FIRST, 27101, true),
        Ok(vec!["alpha".into()])
    );
}

#[test]
fn cleanup_failure_is_not_hidden_by_a_retired_workspace() {
    let fixture = Fixture::new();
    let lease = fixture.capture();
    let service = Arc::clone(&fixture.service);
    let (ready_tx, ready_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let worker = thread::spawn(move || {
        service.execute(&lease, FIRST, 27101, true, |_token| {
            ready_tx.send(()).unwrap();
            release_rx.recv().unwrap();
            Err(Failure::CleanupPending)
        })
    });
    ready_rx.recv_timeout(Duration::from_secs(3)).unwrap();
    fixture.service.retire().unwrap();
    release_tx.send(()).unwrap();
    assert_eq!(
        worker.join().unwrap(),
        Err(AccessFailure::Worker(Failure::CleanupPending))
    );
}

#[test]
fn terminal_shutdown_rejects_late_work_and_preserves_an_independent_service() {
    let fixture = Fixture::new();
    let lease = fixture.capture();
    let service = Arc::clone(&fixture.service);
    let running_lease = lease.clone();
    let running = thread::spawn(move || service.list(&running_lease, FIRST, 27104, true));
    let deadline = Instant::now() + Duration::from_secs(3);
    while fixture.service.pending() == 0 && Instant::now() < deadline {
        thread::yield_now();
    }
    assert_eq!(fixture.service.pending(), 1);

    let other = Arc::new(WorkspaceMetadataService {
        owner: Arc::new(()),
        worker: fixture.service.worker.clone(),
        timeout: Duration::from_secs(3),
        supervisor: MetadataSupervisor::with_registry(Arc::clone(
            &fixture.service.supervisor.registry,
        )),
        ledger: Mutex::new(Ledger::default()),
    });
    let other_lease = other
        .capture("one", 1, &fixture.workspace, &fixture.registry)
        .unwrap();
    let other_service = Arc::clone(&other);
    let other_running_lease = other_lease.clone();
    let other_running =
        thread::spawn(move || other_service.list(&other_running_lease, FIRST, 27104, true));
    let deadline = Instant::now() + Duration::from_secs(3);
    while other.pending() == 0 && Instant::now() < deadline {
        thread::yield_now();
    }
    assert_eq!(other.pending(), 1);
    fixture.service.shutdown().unwrap();
    assert_eq!(running.join().unwrap(), Err(AccessFailure::Stale));
    assert_eq!(fixture.service.pending(), 0);
    assert_eq!(other.pending(), 1);
    assert_eq!(other.cancel(&other_lease, FIRST), Ok(true));
    assert_eq!(other_running.join().unwrap(), Err(AccessFailure::Cancelled));
    assert_eq!(
        fixture.service.list(&lease, SECOND, 27101, true),
        Err(AccessFailure::Stale)
    );
    assert!(matches!(
        fixture
            .service
            .capture("one", 1, &fixture.workspace, &fixture.registry),
        Err(AccessFailure::Unavailable)
    ));
    assert_eq!(
        other.list(&other_lease, SECOND, 27101, true),
        Ok(vec!["alpha".into()])
    );
    assert_eq!(fixture.service.shutdown(), Ok(0));
}

#[test]
fn terminal_shutdown_closes_supervisor_even_when_ledger_is_poisoned() {
    let fixture = Fixture::new();
    let lease = fixture.capture();
    let running_service = Arc::clone(&fixture.service);
    let running = thread::spawn(move || running_service.list(&lease, FIRST, 27104, true));
    let deadline = Instant::now() + Duration::from_secs(3);
    while fixture.service.pending() == 0 && Instant::now() < deadline {
        thread::yield_now();
    }
    assert_eq!(fixture.service.pending(), 1);
    let service = Arc::clone(&fixture.service);
    assert!(thread::spawn(move || {
        let _ledger = service.ledger.lock().unwrap();
        panic!("simulate a failed request while holding the ledger");
    })
    .join()
    .is_err());
    let result = fixture.service.shutdown();
    let closed = fixture.service.supervisor.closed.load(Ordering::Acquire);
    fixture.service.supervisor.shutdown();
    assert_eq!(result, Err(AccessFailure::Unavailable));
    assert!(closed);
    assert_eq!(running.join().unwrap(), Err(AccessFailure::Unavailable));
    assert_eq!(fixture.service.pending(), 0);
}

#[test]
fn cleanup_failure_survives_a_failure_to_recheck_workspace_authority() {
    let fixture = Fixture::new();
    let lease = fixture.capture();
    let service = Arc::clone(&fixture.service);
    let result = fixture
        .service
        .execute(&lease, FIRST, 27101, true, move |_| {
            assert!(thread::spawn(move || {
                let _ledger = service.ledger.lock().unwrap();
                panic!("controlled admission state failure");
            })
            .join()
            .is_err());
            Err(Failure::CleanupPending)
        });
    assert_eq!(result, Err(AccessFailure::Worker(Failure::CleanupPending)));
}

#[test]
fn retiring_the_service_does_not_wait_for_workspace_activation() {
    let fixture = Fixture::new();
    let lease = fixture.capture();
    let (locked_tx, locked_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let activation = thread::spawn(move || {
        with_root_activation(|| {
            locked_tx.send(()).unwrap();
            release_rx.recv().unwrap();
            Ok(())
        })
        .unwrap();
    });
    locked_rx.recv_timeout(Duration::from_secs(3)).unwrap();
    let service = Arc::clone(&fixture.service);
    let (done_tx, done_rx) = mpsc::channel();
    let retire = thread::spawn(move || {
        done_tx.send(service.retire()).unwrap();
    });
    let early = done_rx.recv_timeout(Duration::from_millis(300));
    release_tx.send(()).unwrap();
    activation.join().unwrap();
    retire.join().unwrap();
    assert_eq!(early.unwrap(), Ok(()));
    assert_eq!(
        fixture.service.list(&lease, FIRST, 27101, true),
        Err(AccessFailure::Stale)
    );
}

#[test]
fn native_lifecycle_retires_during_activation_and_closes_on_exit() {
    let fixture = Fixture::new();
    let lifecycle =
        super::super::lifecycle::MongoMetadataLifecycle::with_service(Arc::clone(&fixture.service));
    let old = fixture.capture();
    with_root_activation(|| lifecycle.retire().map_err(|error| format!("{error:?}"))).unwrap();
    assert_eq!(
        fixture.service.list(&old, FIRST, 27101, true),
        Err(AccessFailure::Stale)
    );
    let current = fixture.capture();
    assert_eq!(
        fixture.service.list(&current, FIRST, 27101, true),
        Ok(vec!["alpha".into()])
    );
    assert_eq!(lifecycle.shutdown(), Ok(0));
    assert!(matches!(
        fixture
            .service
            .capture("one", 1, &fixture.workspace, &fixture.registry),
        Err(AccessFailure::Unavailable)
    ));
}
