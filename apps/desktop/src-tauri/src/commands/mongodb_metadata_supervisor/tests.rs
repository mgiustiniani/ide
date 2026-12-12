use super::*;
use std::{
    fs, os::unix::fs::PermissionsExt, path::PathBuf, sync::atomic::Ordering, thread, time::Instant,
};

struct Script {
    path: PathBuf,
    root: PathBuf,
}
impl Script {
    fn new(body: &str) -> Self {
        let mut bytes = [0; 16];
        getrandom::fill(&mut bytes).unwrap();
        let name: String = bytes.iter().map(|value| format!("{value:02x}")).collect();
        let root = std::env::temp_dir().join(format!("ide-mongo-supervisor-{name}"));
        fs::create_dir(&root).unwrap();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700)).unwrap();
        let path = root.join("worker");
        fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        Self { path, root }
    }
}
impl Drop for Script {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
        let _ = fs::remove_dir(&self.root);
    }
}
fn token() -> Arc<AtomicBool> {
    Arc::new(AtomicBool::new(false))
}

#[test]
fn validates_worker_results_and_rejects_excess_output() {
    let supervisor = MetadataSupervisor::default();
    let valid = Script::new("read line || true; printf '[\"alpha\"]'");
    assert_eq!(
        supervisor
            .list(&valid.path, 27017, Duration::from_secs(3), token())
            .unwrap(),
        ["alpha"]
    );
    let invalid = Script::new("read line || true; printf '[\"same\",\"same\"]'");
    assert_eq!(
        supervisor.list(&invalid.path, 27017, Duration::from_secs(3), token()),
        Err(Failure::Output)
    );
    let excess = Script::new(
        "read line || true; i=0; while [ $i -lt 20000 ]; do printf 'xxxxxxxx'; i=$((i+1)); done",
    );
    assert_eq!(
        supervisor.list(&excess.path, 27017, Duration::from_secs(3), token()),
        Err(Failure::Output)
    );
    assert_eq!(supervisor.pending(), 0);
}

#[test]
fn timeout_and_pre_cancel_refuse_results_without_leaving_admitted_workers() {
    let supervisor = MetadataSupervisor::default();
    let waiting = Script::new("read line || true; exec /bin/sleep 30");
    let cancelled = token();
    cancelled.store(true, Ordering::Release);
    assert_eq!(
        supervisor.list(&waiting.path, 27017, Duration::from_secs(1), cancelled),
        Err(Failure::Cancelled)
    );
    assert_eq!(
        supervisor.list(&waiting.path, 27017, Duration::from_millis(100), token()),
        Err(Failure::Timeout)
    );
    assert_eq!(supervisor.pending(), 0);
}

#[test]
fn caps_concurrent_workers_and_shutdown_cancels_admitted_requests() {
    let supervisor = Arc::new(MetadataSupervisor::default());
    let waiting = Script::new("read line || true; exec /bin/sleep 30");
    let threads: Vec<_> = (0..2)
        .map(|_| {
            let supervisor = Arc::clone(&supervisor);
            let path = waiting.path.clone();
            thread::spawn(move || supervisor.list(&path, 27017, Duration::from_secs(10), token()))
        })
        .collect();
    let deadline = Instant::now() + Duration::from_secs(3);
    while supervisor.pending() != 2 && Instant::now() < deadline {
        thread::yield_now();
    }
    assert_eq!(supervisor.pending(), 2);
    assert_eq!(
        supervisor.list(&waiting.path, 27017, Duration::from_secs(1), token()),
        Err(Failure::Busy)
    );
    assert_eq!(supervisor.shutdown(), 2);
    for handle in threads {
        assert_eq!(handle.join().unwrap(), Err(Failure::Cancelled));
    }
    assert_eq!(supervisor.retry_cleanup(), 0);
    assert_eq!(
        supervisor.list(&waiting.path, 27017, Duration::from_secs(1), token()),
        Err(Failure::Shutdown)
    );
}

#[test]
fn caller_cannot_clear_shutdown_cancellation() {
    let supervisor = MetadataSupervisor::default();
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
    let supervisor = MetadataSupervisor::default();
    let mut permit = registry::Permit::reserve(&supervisor, token()).unwrap();
    let child = std::process::Command::new("/bin/sleep")
        .arg("30")
        .spawn()
        .unwrap();
    let pid = child.id();
    permit.retain(child);
    drop(permit);
    assert_eq!(supervisor.pending(), 1);
    let deadline = Instant::now() + Duration::from_secs(3);
    while supervisor.retry_cleanup() != 0 && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(supervisor.pending(), 0);
    assert!(!PathBuf::from(format!("/proc/{pid}")).exists());
}

#[test]
fn unwinding_retires_only_the_owned_child() {
    let supervisor = MetadataSupervisor::default();
    let permit = registry::Permit::reserve(&supervisor, token()).unwrap();
    let child = std::process::Command::new("/bin/sleep")
        .arg("30")
        .spawn()
        .unwrap();
    let pid = child.id() as libc::pid_t;
    let mut other = std::process::Command::new("/bin/sleep")
        .arg("30")
        .spawn()
        .unwrap();
    let unwind = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _owned = process::OwnedWorker::new(child, permit);
        panic!("controlled interruption after spawn");
    }));
    let mut status = 0;
    let wait = unsafe { libc::waitpid(pid, &mut status, libc::WNOHANG) };
    let already_reaped =
        wait == -1 && std::io::Error::last_os_error().raw_os_error() == Some(libc::ECHILD);
    if wait == 0 {
        unsafe {
            libc::kill(pid, libc::SIGKILL);
            libc::waitpid(pid, &mut status, 0);
        }
    }
    let other_alive = other.try_wait().unwrap().is_none();
    if other_alive {
        other.kill().unwrap();
    }
    other.wait().unwrap();
    assert!(unwind.is_err());
    assert!(already_reaped, "owned child was not already reaped");
    assert!(other_alive);
    assert_eq!(supervisor.pending(), 0);
}
