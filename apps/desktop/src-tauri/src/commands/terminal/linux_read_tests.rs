use super::tests::Fixture;
use super::*;

#[test]
#[ignore = "Starts eight real PTYs to verify the native session limit and cleanup"]
fn native_session_capacity_refuses_ninth_without_affecting_existing_shells() {
    let fixture = Fixture::new();
    let sessions: Vec<_> = (0..8).map(|_| fixture.start()).collect();
    let ninth = fixture.sessions.start(
        fixture.binding.clone(),
        StartRequest {
            context: fixture.request("").context,
            trusted: true,
            cwd: ".".into(),
            shell: Some("/bin/bash".into()),
            harness: None,
            harness_discovery_id: None,
            local_model: None,
            launch_id: None,
            recovery_id: None,
            cols: 80,
            rows: 24,
        },
    );
    assert!(matches!(ninth, Err(ref error) if error.contains("at most eight")));
    for session in &sessions {
        assert!(process_identity(session.pid as i32).is_some());
        assert!(fixture
            .sessions
            .read(&fixture.binding, &fixture.request(&session.session_id))
            .is_ok());
    }
    let pids: Vec<_> = sessions.iter().map(|session| session.pid as i32).collect();
    drop(fixture);
    for pid in pids {
        let deadline = Instant::now() + Duration::from_secs(3);
        while process_identity(pid).is_some() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
        assert!(
            process_identity(pid).is_none(),
            "owned PTY process {pid} survived cleanup"
        );
    }
}

#[test]
fn stalled_snapshot_does_not_hold_workspace_authority_for_another_terminal() {
    use std::sync::mpsc;
    let fixture = Fixture::new();
    let first = fixture.start();
    let second = fixture.start();
    let held_session = fixture
        .sessions
        .get(&fixture.binding, &fixture.request(&first.session_id))
        .unwrap();
    let held_runtime = held_session.runtime.lock().unwrap();
    let sessions = fixture.sessions.clone();
    let binding = fixture.binding.clone();
    let request = fixture.request(&first.session_id);
    let (entered_tx, entered_rx) = mpsc::channel();
    let blocked = thread::spawn(move || {
        sessions.read_authorized(&request, || {
            let _ = entered_tx.send(());
            Ok(binding.clone())
        })
    });
    entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    let sessions = fixture.sessions.clone();
    let binding = fixture.binding.clone();
    let request = fixture.request(&second.session_id);
    let (done_tx, done_rx) = mpsc::channel();
    let other = thread::spawn(move || {
        let result = sessions.read_authorized(&request, || Ok(binding.clone()));
        let _ = done_tx.send(result.map(|snapshot| snapshot.session_id));
    });
    let result = done_rx.recv_timeout(Duration::from_secs(5));
    drop(held_runtime);
    blocked.join().unwrap().unwrap();
    other.join().unwrap();
    assert_eq!(result.unwrap().unwrap(), second.session_id);
}
#[test]
fn workspace_aba_retires_a_snapshot_even_if_the_binding_matches_again() {
    use std::sync::mpsc;
    let fixture = Fixture::new();
    let first = fixture.start();
    let session = fixture
        .sessions
        .get(&fixture.binding, &fixture.request(&first.session_id))
        .unwrap();
    let held_runtime = session.runtime.lock().unwrap();
    let sessions = fixture.sessions.clone();
    let binding = fixture.binding.clone();
    let mut request = fixture.request(&first.session_id);
    request.cursor = u64::MAX;
    let (entered_tx, entered_rx) = mpsc::channel();
    let blocked = thread::spawn(move || {
        sessions.read_authorized(&request, || {
            let _ = entered_tx.send(());
            Ok(binding.clone())
        })
    });
    entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    let (changed_tx, changed_rx) = mpsc::channel();
    let activation = thread::spawn(move || {
        let result = with_root_activation(|| {
            crate::commands::workspace_registry::advance_workspace_generation_for_test();
            crate::commands::workspace_registry::advance_workspace_generation_for_test();
            Ok(())
        });
        let _ = changed_tx.send(result);
    });
    let changed = changed_rx.recv_timeout(Duration::from_secs(5));
    drop(held_runtime);
    activation.join().unwrap();
    let result = blocked.join().unwrap();
    assert!(changed.unwrap().is_ok());
    assert!(matches!(result, Err(ref error) if error.contains("stale workspace session")));
}
#[test]
fn replacement_session_with_the_same_id_cannot_receive_an_old_snapshot() {
    use std::sync::mpsc;
    let fixture = Fixture::new();
    let first = fixture.start();
    let second = fixture.start();
    let first_session = fixture
        .sessions
        .get(&fixture.binding, &fixture.request(&first.session_id))
        .unwrap();
    let second_session = fixture
        .sessions
        .get(&fixture.binding, &fixture.request(&second.session_id))
        .unwrap();
    let held_runtime = first_session.runtime.lock().unwrap();
    let sessions = fixture.sessions.clone();
    let binding = fixture.binding.clone();
    let request = fixture.request(&first.session_id);
    let (entered_tx, entered_rx) = mpsc::channel();
    let blocked = thread::spawn(move || {
        sessions.read_authorized(&request, || {
            let _ = entered_tx.send(());
            Ok(binding.clone())
        })
    });
    entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    let (changed_tx, changed_rx) = mpsc::channel();
    let sessions = fixture.sessions.clone();
    let id = first.session_id.clone();
    let replacement = thread::spawn(move || {
        let result = with_root_activation(|| {
            sessions
                .0
                .lock()
                .unwrap()
                .sessions
                .insert(id, second_session);
            Ok(())
        });
        let _ = changed_tx.send(result);
    });
    let changed = changed_rx.recv_timeout(Duration::from_secs(5));
    drop(held_runtime);
    replacement.join().unwrap();
    let result = blocked.join().unwrap();
    fixture
        .sessions
        .0
        .lock()
        .unwrap()
        .sessions
        .insert(first.session_id, first_session);
    assert!(changed.unwrap().is_ok());
    assert!(matches!(result, Err(ref error) if error.contains("stale workspace session")));
}
#[test]
#[ignore = "Local timing comparison with a real PTY and workspace registry"]
fn measure_authorized_terminal_snapshot_overhead() {
    let fixture = Fixture::new();
    let session = fixture.start();
    let request = fixture.request(&session.session_id);
    let binding = || current_workspace_binding_at(&fixture.root, &fixture.registry);
    let mut baseline = Vec::new();
    let mut candidate = Vec::new();
    for iteration in 0..340 {
        let start = Instant::now();
        with_root_activation(|| fixture.sessions.read(&binding()?, &request)).unwrap();
        let old = start.elapsed().as_micros();
        let start = Instant::now();
        fixture.sessions.read_authorized(&request, binding).unwrap();
        let new = start.elapsed().as_micros();
        if iteration >= 40 {
            baseline.push(old);
            candidate.push(new);
        }
    }
    baseline.sort_unstable();
    candidate.sort_unstable();
    println!(
        "microseconds: baseline median={} p95={}; candidate median={} p95={}",
        baseline[150], baseline[285], candidate[150], candidate[285]
    );
}
