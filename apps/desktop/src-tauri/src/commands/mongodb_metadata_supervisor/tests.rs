use super::*;
use std::{path::PathBuf, sync::atomic::Ordering, thread, time::Instant};

mod child_probe;
mod shared_registry;
use child_probe::ChildProbe;

fn worker() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/mongodb-supervisor-worker.sh")
}
fn token() -> Arc<AtomicBool> {
    Arc::new(AtomicBool::new(false))
}

#[test]
fn validates_worker_results_and_rejects_excess_output() {
    let supervisor = MetadataSupervisor::isolated();
    let path = worker();
    assert_eq!(
        supervisor
            .list(&path, 27101, Duration::from_secs(3), token())
            .unwrap(),
        ["alpha"]
    );
    assert_eq!(
        supervisor.list(&path, 27102, Duration::from_secs(3), token()),
        Err(Failure::Output)
    );
    assert_eq!(
        supervisor.list(&path, 27103, Duration::from_secs(3), token()),
        Err(Failure::Output)
    );
    assert_eq!(supervisor.pending(), 0);
}

#[test]
fn timeout_and_pre_cancel_refuse_results_without_leaving_admitted_workers() {
    let supervisor = MetadataSupervisor::isolated();
    let waiting = worker();
    let cancelled = token();
    cancelled.store(true, Ordering::Release);
    assert_eq!(
        supervisor.list(&waiting, 27104, Duration::from_secs(1), cancelled),
        Err(Failure::Cancelled)
    );
    assert_eq!(
        supervisor.list(&waiting, 27104, Duration::from_millis(100), token()),
        Err(Failure::Timeout)
    );
    assert_eq!(supervisor.pending(), 0);
}

#[test]
fn caps_concurrent_workers_and_shutdown_cancels_admitted_requests() {
    let supervisor = Arc::new(MetadataSupervisor::isolated());
    let waiting = worker();
    let threads: Vec<_> = (0..2)
        .map(|_| {
            let supervisor = Arc::clone(&supervisor);
            let path = waiting.clone();
            thread::spawn(move || supervisor.list(&path, 27104, Duration::from_secs(10), token()))
        })
        .collect();
    let deadline = Instant::now() + Duration::from_secs(3);
    while supervisor.pending() != 2 && Instant::now() < deadline {
        thread::yield_now();
    }
    assert_eq!(supervisor.pending(), 2);
    assert_eq!(
        supervisor.list(&waiting, 27104, Duration::from_secs(1), token()),
        Err(Failure::Busy)
    );
    assert_eq!(supervisor.shutdown(), 2);
    for handle in threads {
        assert_eq!(handle.join().unwrap(), Err(Failure::Cancelled));
    }
    assert_eq!(supervisor.retry_cleanup(), 0);
    assert_eq!(
        supervisor.list(&waiting, 27104, Duration::from_secs(1), token()),
        Err(Failure::Shutdown)
    );
}

#[test]
fn caller_cannot_clear_shutdown_cancellation() {
    let supervisor = MetadataSupervisor::isolated();
    let external = token();
    let permit = registry::Permit::reserve(&supervisor, Arc::clone(&external)).unwrap();
    assert_eq!(supervisor.shutdown(), 1);
    external.store(false, Ordering::Release);
    assert!(permit.cancelled(&external));
    drop(permit);
    assert_eq!(supervisor.pending(), 0);
}

#[test]
fn retained_child_keeps_its_slot_until_cleanup_is_confirmed() {
    let supervisor = MetadataSupervisor::isolated();
    let mut permit = registry::Permit::reserve(&supervisor, token()).unwrap();
    let mut child = std::process::Command::new("/bin/sleep")
        .arg("30")
        .spawn()
        .unwrap();
    let probe = ChildProbe::new(&mut child);
    permit.retain(child);
    drop(permit);
    assert_eq!(supervisor.pending(), 1);
    let deadline = Instant::now() + Duration::from_secs(3);
    while supervisor.retry_cleanup() != 0 && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(supervisor.pending(), 0);
    assert!(probe.reaped());
}

#[test]
fn unwinding_retires_only_the_owned_child() {
    let supervisor = MetadataSupervisor::isolated();
    let permit = registry::Permit::reserve(&supervisor, token()).unwrap();
    let mut child = std::process::Command::new("/bin/sleep")
        .arg("30")
        .spawn()
        .unwrap();
    let probe = ChildProbe::new(&mut child);
    let mut other = std::process::Command::new("/bin/sleep")
        .arg("30")
        .spawn()
        .unwrap();
    let unwind = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _owned = process::OwnedWorker::new(child, permit);
        panic!("controlled interruption after spawn");
    }));
    let other_alive = other.try_wait().unwrap().is_none();
    if other_alive {
        other.kill().unwrap();
    }
    other.wait().unwrap();
    assert!(unwind.is_err());
    assert!(probe.reaped(), "owned child was not already reaped");
    assert!(other_alive);
    assert_eq!(supervisor.pending(), 0);
}
