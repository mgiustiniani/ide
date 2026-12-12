use super::*;

#[test]
fn retained_child_can_be_reaped_after_its_supervisor_is_dropped() {
    let supervisor = MetadataSupervisor::default();
    let mut permit = registry::Permit::reserve(&supervisor, token()).unwrap();
    let mut child = std::process::Command::new("/bin/sleep")
        .arg("30")
        .spawn()
        .unwrap();
    let probe = ChildProbe::new(&mut child);
    permit.retain(child);
    drop(permit);
    drop(supervisor);
    let replacement = MetadataSupervisor::default();
    assert_eq!(replacement.pending(), 0);
    assert_eq!(replacement.pending_total(), 1);
    let deadline = Instant::now() + Duration::from_secs(3);
    while !probe.reaped() && Instant::now() < deadline {
        replacement.retry_cleanup();
        thread::sleep(Duration::from_millis(5));
    }
    assert!(
        probe.reaped(),
        "the replacement did not recover and reap the retained child"
    );
    assert_eq!(replacement.pending_total(), 0);
}

#[test]
fn shared_capacity_does_not_share_shutdown_authority() {
    let registry = Arc::new(Mutex::new(Registry::default()));
    let first = MetadataSupervisor::with_registry(Arc::clone(&registry));
    let second = MetadataSupervisor::with_registry(registry);
    let first_token = token();
    let second_token = token();
    let first_permit = registry::Permit::reserve(&first, Arc::clone(&first_token)).unwrap();
    let second_permit = registry::Permit::reserve(&second, Arc::clone(&second_token)).unwrap();
    assert_eq!(first.pending(), 1);
    assert_eq!(second.pending(), 1);
    assert_eq!(second.pending_total(), 2);
    assert!(matches!(
        registry::Permit::reserve(&second, token()),
        Err(Failure::Busy)
    ));
    assert_eq!(first.shutdown(), 1);
    assert!(first_permit.cancelled(&first_token));
    assert!(!second_permit.cancelled(&second_token));
    drop(first_permit);
    let next = registry::Permit::reserve(&second, token()).unwrap();
    assert_eq!(second.pending(), 2);
    drop(next);
    drop(second_permit);
    assert_eq!(second.pending_total(), 0);
}

#[test]
fn shutdown_does_not_cancel_another_supervisors_worker() {
    let registry = Arc::new(Mutex::new(Registry::default()));
    let first = Arc::new(MetadataSupervisor::with_registry(Arc::clone(&registry)));
    let second = Arc::new(MetadataSupervisor::with_registry(registry));
    let first_request = Arc::clone(&first);
    let first_thread = thread::spawn(move || {
        first_request.list(&worker(), 27104, Duration::from_secs(2), token())
    });
    let second_request = Arc::clone(&second);
    let (sender, receiver) = std::sync::mpsc::channel();
    let second_thread = thread::spawn(move || {
        sender
            .send(second_request.list(&worker(), 27104, Duration::from_secs(2), token()))
            .unwrap();
    });
    let deadline = Instant::now() + Duration::from_secs(1);
    while first.pending_total() != 2 && Instant::now() < deadline {
        thread::yield_now();
    }
    assert_eq!(first.pending_total(), 2);
    assert_eq!(first.shutdown(), 1);
    assert_eq!(first_thread.join().unwrap(), Err(Failure::Cancelled));
    assert!(matches!(
        receiver.recv_timeout(Duration::from_millis(100)),
        Err(std::sync::mpsc::RecvTimeoutError::Timeout)
    ));
    assert_eq!(second.pending(), 1);
    assert_eq!(second.shutdown(), 1);
    assert_eq!(
        receiver.recv_timeout(Duration::from_secs(3)).unwrap(),
        Err(Failure::Cancelled)
    );
    second_thread.join().unwrap();
    assert_eq!(second.pending_total(), 0);
}

#[test]
fn retained_children_keep_global_capacity_until_reaped() {
    let registry = Arc::new(Mutex::new(Registry::default()));
    let first = MetadataSupervisor::with_registry(Arc::clone(&registry));
    let second = MetadataSupervisor::with_registry(Arc::clone(&registry));
    let mut one = registry::Permit::reserve(&first, token()).unwrap();
    let mut two = registry::Permit::reserve(&second, token()).unwrap();
    let mut probes = Vec::new();
    for permit in [&mut one, &mut two] {
        let mut child = std::process::Command::new("/bin/sleep")
            .arg("30")
            .spawn()
            .unwrap();
        probes.push(ChildProbe::new(&mut child));
        permit.retain(child);
    }
    drop(one);
    drop(two);
    drop(first);
    drop(second);
    let replacement = MetadataSupervisor::with_registry(registry);
    assert_eq!(replacement.pending_total(), 2);
    assert!(matches!(
        registry::Permit::reserve(&replacement, token()),
        Err(Failure::Busy)
    ));
    let deadline = Instant::now() + Duration::from_secs(3);
    while replacement.retry_cleanup() != 0 && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(replacement.pending_total(), 0);
    assert!(probes.iter().all(ChildProbe::reaped));
    assert!(registry::Permit::reserve(&replacement, token()).is_ok());
}
