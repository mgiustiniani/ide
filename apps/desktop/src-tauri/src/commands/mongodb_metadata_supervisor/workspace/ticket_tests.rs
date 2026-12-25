use super::{tests::Fixture, *};
use crate::commands::mongodb_metadata_supervisor::tickets::{
    MetadataRequest, MetadataRequestBroker, MetadataRequestStatus,
};
use std::{sync::mpsc, thread};

const FIRST: &str = "00000000-0000-4000-8000-000000000001";
const SECOND: &str = "00000000-0000-4000-8000-000000000002";
const OLD_DOCUMENT: &str = "10000000-0000-4000-8000-000000000001";
const NEW_DOCUMENT: &str = "10000000-0000-4000-8000-000000000002";

fn request<'a>(fixture: &'a Fixture, id: &'a str) -> MetadataRequest<'a> {
    MetadataRequest {
        workspace_id: "one",
        generation: 1,
        request_id: id,
        port: 27101,
        database: None,
        collection: None,
        lookup: None,
        operation: None,
        trusted: true,
        root: &fixture.workspace,
        registry: &fixture.registry,
    }
}

#[test]
fn document_attestation_rejects_a_delayed_old_page_and_accepts_the_current_page() {
    let fixture = Fixture::new();
    let broker = MetadataRequestBroker::new(Arc::clone(&fixture.service));
    let evaluate_current = |callback: Box<dyn Fn(String) + Send>| {
        callback(format!("\"{NEW_DOCUMENT}\""));
        Ok(())
    };
    assert_eq!(
        broker.prepare_with_document(
            request(&fixture, FIRST),
            OLD_DOCUMENT,
            workspace_authority_revision(),
            Duration::from_secs(1),
            evaluate_current
        ),
        Err(AccessFailure::Stale)
    );
    assert_eq!(fixture.service.pending(), 0);
    let handle = broker
        .prepare_with_document(
            request(&fixture, FIRST),
            NEW_DOCUMENT,
            workspace_authority_revision(),
            Duration::from_secs(1),
            evaluate_current,
        )
        .unwrap();
    assert_eq!(broker.execute(&handle), Err(AccessFailure::Stale));
    assert_eq!(
        broker.execute_with_document(&handle, OLD_DOCUMENT, |callback| {
            callback(format!("\"{OLD_DOCUMENT}\""));
            Ok(())
        }),
        Err(AccessFailure::Stale)
    );
    assert_eq!(
        broker.execute_with_document(&handle, NEW_DOCUMENT, |callback| {
            callback(format!("\"{OLD_DOCUMENT}\""));
            Ok(())
        }),
        Err(AccessFailure::Stale)
    );
    assert_eq!(broker.status(&handle), Ok(MetadataRequestStatus::Prepared));
    assert_eq!(fixture.service.pending(), 0);
    assert_eq!(
        broker.execute_with_document(&handle, NEW_DOCUMENT, |callback| {
            callback(format!("\"{NEW_DOCUMENT}\""));
            Ok(())
        }),
        Ok(MongoReadResult::Names(vec!["alpha".into()]))
    );
}

#[test]
fn document_attestation_rechecks_the_workspace_after_the_callback() {
    let fixture = Fixture::new();
    let broker = MetadataRequestBroker::new(Arc::clone(&fixture.service));
    let result = broker.prepare_with_document(
        request(&fixture, FIRST),
        OLD_DOCUMENT,
        workspace_authority_revision(),
        Duration::from_secs(1),
        |callback| {
            fixture.service.retire().unwrap();
            callback(format!("\"{OLD_DOCUMENT}\""));
            Ok(())
        },
    );
    assert_eq!(result, Err(AccessFailure::Stale));
    assert_eq!(fixture.service.pending(), 0);
    let handle = broker
        .prepare_with_document(
            request(&fixture, FIRST),
            NEW_DOCUMENT,
            workspace_authority_revision(),
            Duration::from_secs(1),
            |callback| {
                callback(format!("\"{NEW_DOCUMENT}\""));
                Ok(())
            },
        )
        .unwrap();
    assert_eq!(broker.execute(&handle), Err(AccessFailure::Stale));
    assert_eq!(
        broker.execute_with_document(&handle, NEW_DOCUMENT, |callback| {
            callback(format!("\"{NEW_DOCUMENT}\""));
            Ok(())
        }),
        Ok(MongoReadResult::Names(vec!["alpha".into()]))
    );
}

#[test]
fn document_attestation_rejects_an_old_workspace_activation_after_aba() {
    let fixture = Fixture::new();
    let broker = MetadataRequestBroker::new(Arc::clone(&fixture.service));
    let old_activation = workspace_authority_revision();
    with_root_activation(|| {
        crate::commands::workspace_registry::begin_workspace_authority_transition_for_test();
        crate::commands::workspace_registry::begin_workspace_authority_transition_for_test();
        Ok(())
    })
    .unwrap();
    let mut evaluated = false;
    let old = broker.prepare_with_document(
        request(&fixture, FIRST),
        OLD_DOCUMENT,
        old_activation,
        Duration::from_secs(1),
        |_| {
            evaluated = true;
            Ok(())
        },
    );
    assert_eq!(old, Err(AccessFailure::Stale));
    assert!(!evaluated);
    assert_eq!(fixture.service.pending(), 0);
    let handle = broker
        .prepare_with_document(
            request(&fixture, FIRST),
            OLD_DOCUMENT,
            workspace_authority_revision(),
            Duration::from_secs(1),
            |callback| {
                callback(format!("\"{OLD_DOCUMENT}\""));
                Ok(())
            },
        )
        .unwrap();
    assert_eq!(broker.execute(&handle), Err(AccessFailure::Stale));
    assert_eq!(
        broker.execute_with_document(&handle, OLD_DOCUMENT, |callback| {
            callback(format!("\"{OLD_DOCUMENT}\""));
            Ok(())
        }),
        Ok(MongoReadResult::Names(vec!["alpha".into()]))
    );
}

#[test]
fn failed_transition_revokes_prior_document_authority_before_any_switch() {
    let fixture = Fixture::new();
    let broker = MetadataRequestBroker::new(Arc::clone(&fixture.service));
    let previous_revision = workspace_authority_revision();
    let lease = fixture.capture();
    with_root_activation(|| {
        crate::commands::workspace_registry::begin_workspace_authority_transition_for_test();
        Ok(())
    })
    .unwrap();
    assert_eq!(
        fixture.service.list(&lease, FIRST, 27101, true),
        Err(AccessFailure::Stale)
    );
    let mut evaluated = false;
    assert_eq!(
        broker.prepare_with_document(
            request(&fixture, FIRST),
            OLD_DOCUMENT,
            previous_revision,
            Duration::from_secs(1),
            |_| {
                evaluated = true;
                Ok(())
            }
        ),
        Err(AccessFailure::Stale)
    );
    assert!(!evaluated);
    assert_eq!(fixture.service.pending(), 0);
}

#[test]
fn document_attestation_fails_closed_on_missing_callback_and_invalid_result() {
    let fixture = Fixture::new();
    let broker = MetadataRequestBroker::new(Arc::clone(&fixture.service));
    let mut delayed = None;
    let result = broker.prepare_with_document(
        request(&fixture, FIRST),
        OLD_DOCUMENT,
        workspace_authority_revision(),
        Duration::from_millis(10),
        |callback| {
            delayed = Some(callback);
            Ok(())
        },
    );
    assert_eq!(result, Err(AccessFailure::Unavailable));
    delayed.unwrap()(format!("\"{OLD_DOCUMENT}\""));
    assert_eq!(
        broker.prepare_with_document(
            request(&fixture, FIRST),
            OLD_DOCUMENT,
            workspace_authority_revision(),
            Duration::from_secs(1),
            |callback| {
                callback("null".into());
                Ok(())
            }
        ),
        Err(AccessFailure::Stale)
    );
    assert_eq!(fixture.service.pending(), 0);
    let handle = broker.prepare(request(&fixture, FIRST)).unwrap();
    assert_eq!(broker.cancel(&handle), Ok(true));
}

#[test]
fn preparation_is_read_only_and_authorization_is_single_use() {
    let fixture = Fixture::new();
    let broker = MetadataRequestBroker::new(Arc::clone(&fixture.service));
    let mut untrusted = request(&fixture, FIRST);
    untrusted.trusted = false;
    assert_eq!(broker.prepare(untrusted), Err(AccessFailure::Invalid));
    let handle = broker.prepare(request(&fixture, FIRST)).unwrap();
    assert_eq!(broker.status(&handle), Ok(MetadataRequestStatus::Prepared));
    assert_eq!(fixture.service.pending(), 0);
    assert_eq!(
        broker.prepare(request(&fixture, FIRST)),
        Err(AccessFailure::Duplicate)
    );
    assert_eq!(
        broker.execute(&handle),
        Ok(MongoReadResult::Names(vec!["alpha".into()]))
    );
    assert_eq!(broker.execute(&handle), Err(AccessFailure::Duplicate));
    assert_eq!(broker.cancel(&handle), Ok(false));
    assert_eq!(fixture.service.pending(), 0);
}

#[test]
fn cancellation_before_execution_does_not_start_a_worker() {
    let fixture = Fixture::new();
    let broker = MetadataRequestBroker::new(Arc::clone(&fixture.service));
    let handle = broker.prepare(request(&fixture, FIRST)).unwrap();
    assert_eq!(broker.cancel(&handle), Ok(true));
    assert_eq!(broker.status(&handle), Ok(MetadataRequestStatus::Settled));
    assert_eq!(broker.cancel(&handle), Ok(false));
    assert_eq!(broker.execute(&handle), Err(AccessFailure::Cancelled));
    assert_eq!(fixture.service.pending(), 0);
}

#[test]
fn cancellation_does_not_wait_for_workspace_activation() {
    let fixture = Fixture::new();
    let broker = Arc::new(MetadataRequestBroker::new(Arc::clone(&fixture.service)));
    let handle = broker.prepare(request(&fixture, FIRST)).unwrap();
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
    let cancelling = Arc::clone(&broker);
    let cancelling_handle = handle.clone();
    let (done_tx, done_rx) = mpsc::channel();
    let cancellation =
        thread::spawn(move || done_tx.send(cancelling.cancel(&cancelling_handle)).unwrap());
    let early = done_rx.recv_timeout(Duration::from_millis(300));
    release_tx.send(()).unwrap();
    activation.join().unwrap();
    cancellation.join().unwrap();
    assert_eq!(early.unwrap(), Ok(true));
    assert_eq!(broker.execute(&handle), Err(AccessFailure::Cancelled));
}

#[test]
fn cancellation_between_admission_and_worker_start_is_observed() {
    let fixture = Fixture::new();
    let worker_path = fixture.workspace.join("worker.sh");
    let marker = fixture.workspace.join("worker-started");
    std::fs::write(
        &worker_path,
        b"#!/bin/sh\nprintf spawned > \"${0%/*}/worker-started\"\n",
    )
    .unwrap();
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&worker_path, std::fs::Permissions::from_mode(0o700)).unwrap();
    let service = Arc::new(
        WorkspaceMetadataService::new(worker_path.clone(), Duration::from_secs(3)).unwrap(),
    );
    let broker = Arc::new(MetadataRequestBroker::new(Arc::clone(&service)));
    let handle = broker.prepare(request(&fixture, FIRST)).unwrap();
    let worker_broker = Arc::clone(&broker);
    let worker_handle = handle.clone();
    let running_service = Arc::clone(&service);
    let (ready_tx, ready_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let thread = thread::spawn(move || {
        worker_broker.execute_using(&worker_handle, |lease, id, request, token| {
            ready_tx.send(()).unwrap();
            release_rx.recv().unwrap();
            running_service.read_with_cancellation(lease, id, request, token)
        })
    });
    ready_rx.recv_timeout(Duration::from_secs(3)).unwrap();
    assert_eq!(broker.status(&handle), Ok(MetadataRequestStatus::Running));
    assert_eq!(broker.cancel(&handle), Ok(true));
    assert_eq!(
        broker.retry_cleanup(&handle),
        Ok(MetadataRequestStatus::Cancelling)
    );
    release_tx.send(()).unwrap();
    assert_eq!(thread.join().unwrap(), Err(AccessFailure::Cancelled));
    assert_eq!(broker.status(&handle), Ok(MetadataRequestStatus::Settled));
    assert_eq!(service.pending(), 0);
    assert!(!marker.exists(), "a cancelled request started the worker");
    let positive = broker.prepare(request(&fixture, SECOND)).unwrap();
    assert_eq!(
        broker.execute(&positive),
        Err(AccessFailure::Worker(Failure::Output))
    );
    assert!(
        marker.exists(),
        "the uncancelled control did not start the worker"
    );
    std::fs::remove_file(marker).unwrap();
    std::fs::remove_file(worker_path).unwrap();
}

#[test]
fn cancellation_before_publication_preserves_cleanup_failure() {
    let fixture = Fixture::new();
    let broker = Arc::new(MetadataRequestBroker::new(Arc::clone(&fixture.service)));
    let handle = broker.prepare(request(&fixture, FIRST)).unwrap();
    let worker_broker = Arc::clone(&broker);
    let worker_handle = handle.clone();
    let (ready_tx, ready_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let thread = thread::spawn(move || {
        worker_broker.execute_using(&worker_handle, |_, _, _, _| {
            ready_tx.send(()).unwrap();
            release_rx.recv().unwrap();
            Err(AccessFailure::Worker(Failure::CleanupPending))
        })
    });
    ready_rx.recv_timeout(Duration::from_secs(3)).unwrap();
    assert_eq!(broker.cancel(&handle), Ok(true));
    release_tx.send(()).unwrap();
    assert_eq!(
        thread.join().unwrap(),
        Err(AccessFailure::Worker(Failure::CleanupPending))
    );
    assert_eq!(
        broker.status(&handle),
        Ok(MetadataRequestStatus::CleanupPending)
    );
    assert_eq!(
        broker.retry_cleanup(&handle),
        Ok(MetadataRequestStatus::Settled)
    );
    assert_eq!(broker.cancel(&handle), Ok(false));
}

#[test]
fn cleanup_reconciliation_does_not_ignore_owned_workers() {
    let fixture = Fixture::new();
    let lease = fixture.capture();
    let service = Arc::clone(&fixture.service);
    let running_lease = lease.clone();
    let worker = thread::spawn(move || service.list(&running_lease, SECOND, 27104, true));
    let deadline = std::time::Instant::now() + Duration::from_secs(3);
    while fixture.service.pending() == 0 && std::time::Instant::now() < deadline {
        thread::yield_now();
    }
    assert_eq!(fixture.service.pending(), 1);
    let broker = MetadataRequestBroker::new(Arc::clone(&fixture.service));
    let handle = broker.prepare(request(&fixture, FIRST)).unwrap();
    assert_eq!(
        broker.execute_using(&handle, |_, _, _, _| Err(AccessFailure::Worker(
            Failure::CleanupPending
        ))),
        Err(AccessFailure::Worker(Failure::CleanupPending))
    );
    assert_eq!(
        broker.retry_cleanup(&handle),
        Ok(MetadataRequestStatus::CleanupPending)
    );
    assert_eq!(fixture.service.cancel(&lease, SECOND), Ok(true));
    assert_eq!(worker.join().unwrap(), Err(AccessFailure::Cancelled));
    assert_eq!(
        broker.retry_cleanup(&handle),
        Ok(MetadataRequestStatus::Settled)
    );
}

#[test]
fn cleanup_failure_is_not_hidden_when_broker_state_becomes_unavailable() {
    let fixture = Fixture::new();
    let broker = Arc::new(MetadataRequestBroker::new(Arc::clone(&fixture.service)));
    let handle = broker.prepare(request(&fixture, FIRST)).unwrap();
    let poison = Arc::clone(&broker);
    let result = broker.execute_using(&handle, move |_, _, _, _| {
        assert!(thread::spawn(move || poison.poison_state_for_test())
            .join()
            .is_err());
        Err(AccessFailure::Worker(Failure::CleanupPending))
    });
    assert_eq!(result, Err(AccessFailure::Worker(Failure::CleanupPending)));
}

#[test]
fn cancellation_before_publication_discards_a_ready_result() {
    let fixture = Fixture::new();
    let broker = Arc::new(MetadataRequestBroker::new(Arc::clone(&fixture.service)));
    let handle = broker.prepare(request(&fixture, FIRST)).unwrap();
    let worker_broker = Arc::clone(&broker);
    let worker_handle = handle.clone();
    let (ready_tx, ready_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let thread = thread::spawn(move || {
        worker_broker.execute_using(&worker_handle, |_, _, _, _| {
            ready_tx.send(()).unwrap();
            release_rx.recv().unwrap();
            Ok(MongoReadResult::Names(vec!["alpha".into()]))
        })
    });
    ready_rx.recv_timeout(Duration::from_secs(3)).unwrap();
    assert_eq!(broker.cancel(&handle), Ok(true));
    release_tx.send(()).unwrap();
    assert_eq!(thread.join().unwrap(), Err(AccessFailure::Cancelled));
    assert_eq!(broker.cancel(&handle), Ok(false));
}

#[test]
fn workspace_retirement_invalidates_prepared_authority() {
    let fixture = Fixture::new();
    let broker = MetadataRequestBroker::new(Arc::clone(&fixture.service));
    let old = broker.prepare(request(&fixture, FIRST)).unwrap();
    fixture.service.retire().unwrap();
    assert_eq!(broker.execute(&old), Err(AccessFailure::Stale));
    let current = broker.prepare(request(&fixture, SECOND)).unwrap();
    assert_eq!(
        broker.execute(&current),
        Ok(MongoReadResult::Names(vec!["alpha".into()]))
    );
}

#[test]
fn retirement_before_registration_refuses_the_captured_workspace() {
    let fixture = Fixture::new();
    let broker = MetadataRequestBroker::new(Arc::clone(&fixture.service));
    let captured = fixture.capture();
    fixture.service.retire().unwrap();
    assert_eq!(
        broker.prepare_captured(request(&fixture, FIRST), captured),
        Err(AccessFailure::Stale)
    );
    assert_eq!(fixture.service.pending(), 0);
    let current = broker.prepare(request(&fixture, FIRST)).unwrap();
    assert_eq!(
        broker.execute(&current),
        Ok(MongoReadResult::Names(vec!["alpha".into()]))
    );
}

#[test]
fn native_lifecycle_invalidates_prepared_requests_and_blocks_new_ones_after_exit() {
    let fixture = Fixture::new();
    let lifecycle =
        super::super::lifecycle::MongoMetadataLifecycle::with_service(Arc::clone(&fixture.service));
    let broker = lifecycle.broker().unwrap();
    let old = broker.prepare(request(&fixture, FIRST)).unwrap();
    lifecycle.retire().unwrap();
    assert_eq!(broker.execute(&old), Err(AccessFailure::Stale));
    let current = broker.prepare(request(&fixture, SECOND)).unwrap();
    assert_eq!(
        broker.execute(&current),
        Ok(MongoReadResult::Names(vec!["alpha".into()]))
    );
    lifecycle.shutdown().unwrap();
    let third = "00000000-0000-4000-8000-000000000003";
    assert_eq!(
        broker.prepare(request(&fixture, third)),
        Err(AccessFailure::Unavailable)
    );
}

#[test]
fn invalid_handles_and_bounded_authorization_storage_fail_closed() {
    let fixture = Fixture::new();
    let broker = MetadataRequestBroker::new(Arc::clone(&fixture.service));
    assert_eq!(broker.execute("bad"), Err(AccessFailure::Invalid));
    assert_eq!(
        broker.cancel("00000000000000000000000000000000"),
        Err(AccessFailure::Stale)
    );
    for index in 1..=4096 {
        let id = format!("00000000-0000-4000-8000-{index:012x}");
        broker.prepare(request(&fixture, &id)).unwrap();
    }
    let id = "00000000-0000-4000-8000-000000001001";
    assert_eq!(
        broker.prepare(request(&fixture, id)),
        Err(AccessFailure::Exhausted)
    );
    assert_eq!(fixture.service.pending(), 0);
}

#[test]
fn panic_does_not_make_an_authorization_reusable() {
    let fixture = Fixture::new();
    let broker = MetadataRequestBroker::new(Arc::clone(&fixture.service));
    let handle = broker.prepare(request(&fixture, FIRST)).unwrap();
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _ = broker.execute_using(&handle, |_, _, _, _| panic!("controlled provider panic"));
    }));
    assert!(result.is_err());
    assert_eq!(
        broker.status(&handle),
        Ok(MetadataRequestStatus::CleanupPending)
    );
    assert_eq!(
        broker.retry_cleanup(&handle),
        Ok(MetadataRequestStatus::Settled)
    );
    assert_eq!(broker.execute(&handle), Err(AccessFailure::Duplicate));
    assert_eq!(broker.cancel(&handle), Ok(false));
}
