use super::*;
use std::time::{SystemTime, UNIX_EPOCH};

fn temp_dir(label: &str) -> PathBuf {
    let path = env::temp_dir().join(format!(
        "ide-jdtls-{label}-{}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir_all(&path).unwrap();
    path
}

#[cfg(unix)]
#[test]
fn timed_out_document_notification_is_not_delivered_later() {
    let root = temp_dir("late-document-notification");
    let output = root.join("received");
    let release = root.join("release");
    let mut process = Command::new("/bin/sh")
        .arg("-c")
        .arg("while [ ! -f \"$2\" ]; do sleep 0.01; done; cat > \"$1\"")
        .arg("fixture")
        .arg(&output)
        .arg(&release)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let writer = Arc::new(Mutex::new(process.stdin.take().unwrap()));
    let child = Arc::new(Mutex::new(process));
    let runtime = Arc::new(Mutex::new(RuntimeInfo {
        lifecycle: "initialized".into(),
        capabilities: None,
        detail: None,
        diagnostic_refusals: HashMap::new(),
    }));
    let pending: PendingSemanticRequests = Arc::new(Mutex::new(HashMap::new()));
    let events = Arc::new(Mutex::new(EventQueue::default()));
    let (tx, rx) = mpsc::sync_channel(1);
    reserve_pending_request(&pending, 42, "hover".into(), tx)
        .unwrap()
        .unwrap();
    let owner = NotificationOwner {
        writer: &writer,
        child: &child,
        runtime: &runtime,
        pending: &pending,
        events: &events,
        generation: 3,
        preview_settings_pending: true,
    };
    let started = Instant::now();
    let result = owner.send(
        json!({"jsonrpc":"2.0","method":"textDocument/didChange","params":{"text":"x".repeat(1_000_000)}}),
        Duration::from_millis(50),
    );
    let failure_elapsed = started.elapsed();
    fs::write(&release, "resume").unwrap();
    drop(writer);
    let exited = child.lock().unwrap().wait().unwrap();
    let received = fs::read(&output).unwrap_or_default();
    fs::remove_dir_all(&root).unwrap();
    assert!(result.is_err(), "the blocked write must report a timeout");
    assert!(
        !exited.success(),
        "the uncertain session must be terminated"
    );
    assert_eq!(runtime.lock().unwrap().lifecycle, "failed");
    assert!(runtime
        .lock()
        .unwrap()
        .detail
        .as_deref()
        .unwrap()
        .contains("settings"));
    assert_eq!(
        rx.recv_timeout(Duration::from_secs(1)).unwrap(),
        json!({"__cancelled":true})
    );
    assert_eq!(
        events.lock().unwrap().events.back().unwrap().payload["lifecycle"],
        "failed"
    );
    assert!(
        received.is_empty(),
        "the timed-out notification was delivered later"
    );
    println!(
        "CONTROLLED_NOTIFICATION_FAILURE_MS={}",
        failure_elapsed.as_millis()
    );
}

#[cfg(unix)]
#[test]
fn successful_document_notification_keeps_the_session_available() {
    let root = temp_dir("document-notification");
    let output = root.join("received");
    let mut process = Command::new("/bin/sh")
        .arg("-c")
        .arg("cat > \"$1\"")
        .arg("fixture")
        .arg(&output)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let writer = Arc::new(Mutex::new(process.stdin.take().unwrap()));
    let child = Arc::new(Mutex::new(process));
    let runtime = Arc::new(Mutex::new(RuntimeInfo {
        lifecycle: "initialized".into(),
        capabilities: None,
        detail: None,
        diagnostic_refusals: HashMap::new(),
    }));
    let pending: PendingSemanticRequests = Arc::new(Mutex::new(HashMap::new()));
    let events = Arc::new(Mutex::new(EventQueue::default()));
    let (tx, _rx) = mpsc::sync_channel(1);
    reserve_pending_request(&pending, 42, "hover".into(), tx)
        .unwrap()
        .unwrap();
    let owner = NotificationOwner {
        writer: &writer,
        child: &child,
        runtime: &runtime,
        pending: &pending,
        events: &events,
        generation: 3,
        preview_settings_pending: false,
    };
    owner
        .send(
            json!({"jsonrpc":"2.0","method":"textDocument/didClose","params":{}}),
            Duration::from_secs(2),
        )
        .unwrap();
    drop(writer);
    assert!(child.lock().unwrap().wait().unwrap().success());
    let received = fs::read_to_string(&output).unwrap();
    fs::remove_dir_all(&root).unwrap();
    assert!(received.contains("textDocument/didClose"));
    assert_eq!(runtime.lock().unwrap().lifecycle, "initialized");
    assert_eq!(pending.lock().unwrap().len(), 1);
    assert!(events.lock().unwrap().events.is_empty());
}

#[cfg(unix)]
#[test]
fn broken_document_pipe_marks_the_session_failed() {
    let mut process = Command::new("/bin/true")
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    let writer = Arc::new(Mutex::new(process.stdin.take().unwrap()));
    assert!(process.wait().unwrap().success());
    let child = Arc::new(Mutex::new(process));
    let runtime = Arc::new(Mutex::new(RuntimeInfo {
        lifecycle: "initialized".into(),
        capabilities: None,
        detail: None,
        diagnostic_refusals: HashMap::new(),
    }));
    let pending = Arc::new(Mutex::new(HashMap::new()));
    let events = Arc::new(Mutex::new(EventQueue::default()));
    let owner = NotificationOwner {
        writer: &writer,
        child: &child,
        runtime: &runtime,
        pending: &pending,
        events: &events,
        generation: 3,
        preview_settings_pending: false,
    };
    assert!(owner
        .send(
            json!({"method":"textDocument/didClose"}),
            Duration::from_secs(2)
        )
        .is_err());
    assert_eq!(runtime.lock().unwrap().lifecycle, "failed");
    assert_eq!(
        events.lock().unwrap().events.back().unwrap().payload["lifecycle"],
        "failed"
    );
}

#[cfg(unix)]
#[test]
fn provider_exit_preserves_an_existing_synchronization_failure() {
    let root = temp_dir("document-notification-exit");
    let mut child = Command::new("/bin/cat")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let writer = Arc::new(Mutex::new(child.stdin.take().unwrap()));
    let runtime = Arc::new(Mutex::new(RuntimeInfo {
        lifecycle: "failed".into(),
        capabilities: None,
        detail: Some("Restart the Java language service.".into()),
        diagnostic_refusals: HashMap::new(),
    }));
    let events = Arc::new(Mutex::new(EventQueue::default()));
    let pending = Arc::new(Mutex::new(HashMap::new()));
    let (shutdown_tx, _shutdown_rx) = mpsc::sync_channel(1);
    let context = DispatcherContext {
        workspace_id: "fixture".into(),
        workspace_root: root.clone(),
        settings: json!({}),
        events: Arc::clone(&events),
        runtime: Arc::clone(&runtime),
        shutdown_id: Arc::new(AtomicU64::new(0)),
        shutdown_tx,
        writer: Arc::clone(&writer),
        pending_semantic: pending,
    };
    let (tx, rx) = mpsc::channel();
    tx.send(Incoming::Closed("pipe closed".into())).unwrap();
    drop(tx);
    dispatch_messages(rx, 3, context);
    assert_eq!(
        runtime.lock().unwrap().detail.as_deref(),
        Some("Restart the Java language service.")
    );
    assert!(events.lock().unwrap().events.is_empty());
    drop(writer);
    assert!(child.wait().unwrap().success());
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[ignore = "requires managed JDT LS and a full JDK; run with --test-threads=1"]
fn managed_jdtls_restarts_after_a_stalled_document_notification() {
    struct Cleanup {
        manager: Manager,
        root: PathBuf,
        ide_home: PathBuf,
    }
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = stop_session(&mut self.manager, SHUTDOWN_TIMEOUT, EXIT_TIMEOUT);
            env::remove_var(crate::workspace::WORKSPACE_ROOT_ENV);
            env::remove_var(crate::app_config::IDE_HOME_ENV);
            let _ = fs::remove_dir_all(&self.root);
            let _ = fs::remove_dir_all(&self.ide_home);
        }
    }

    let root = temp_dir("real-stalled-notification-workspace");
    let ide_home = temp_dir("real-stalled-notification-state");
    fs::create_dir_all(root.join("src")).unwrap();
    fs::create_dir_all(root.join(".ide")).unwrap();
    fs::write(
        root.join(".ide/workspace.json"),
        r#"{"id":"jdtls-stalled-notification"}"#,
    )
    .unwrap();
    let source = "class Example { int value; }\n";
    let source_path = root.join("src/Example.java");
    fs::write(&source_path, source).unwrap();
    env::set_var(crate::workspace::WORKSPACE_ROOT_ENV, &root);
    env::set_var(crate::app_config::IDE_HOME_ENV, &ide_home);
    let mut cleanup = Cleanup {
        manager: Manager::default(),
        root,
        ide_home,
    };

    start_session(
        &mut cleanup.manager,
        Duration::from_secs(60),
        None,
        None,
        false,
        "",
        "",
        &[],
        &[],
        None,
        None,
        &[],
        false,
    )
    .unwrap();
    let generation = cleanup.manager.session.as_ref().unwrap().generation;
    let document = |generation| JavaLanguageDocument {
        workspace_id: "jdtls-stalled-notification".into(),
        generation,
        path: "src/Example.java".into(),
        uri: file_uri(&source_path),
        version: 1,
        language_id: Some("java".into()),
        text: Some(source.into()),
    };
    sync_document(&mut cleanup.manager, SyncAction::Open, document(generation)).unwrap();

    let (pid, writer) = {
        let session = cleanup.manager.session.as_ref().unwrap();
        let pid = session.child.lock().unwrap().id();
        (pid, Arc::clone(&session.writer))
    };
    let guard = writer.lock().unwrap();
    let started = Instant::now();
    let mut changed = document(generation);
    changed.version = 2;
    changed.text = Some("class Example { int draft; }\n".into());
    let result = sync_document(&mut cleanup.manager, SyncAction::Change, changed);
    drop(guard);
    assert!(result.is_err());
    println!(
        "REAL_JDTLS_DOCUMENT_FAILURE_MS={}",
        started.elapsed().as_millis()
    );
    assert_eq!(status(&cleanup.manager).unwrap().lifecycle, "failed");
    assert!(sync_document(
        &mut cleanup.manager,
        SyncAction::Close,
        document(generation)
    )
    .is_err());
    #[cfg(target_os = "linux")]
    assert!(!Path::new(&format!("/proc/{pid}")).exists());

    stop_session(&mut cleanup.manager, SHUTDOWN_TIMEOUT, EXIT_TIMEOUT).unwrap();
    start_session(
        &mut cleanup.manager,
        Duration::from_secs(60),
        None,
        None,
        false,
        "",
        "",
        &[],
        &[],
        None,
        None,
        &[],
        false,
    )
    .unwrap();
    let fresh_generation = cleanup.manager.session.as_ref().unwrap().generation;
    assert!(fresh_generation > generation);
    sync_document(
        &mut cleanup.manager,
        SyncAction::Open,
        document(fresh_generation),
    )
    .unwrap();
    sync_document(
        &mut cleanup.manager,
        SyncAction::Close,
        document(fresh_generation),
    )
    .unwrap();
    let state = JavaLanguageServiceState::new(std::mem::take(&mut cleanup.manager));
    let writer = {
        let manager = state.manager.lock().unwrap();
        Arc::clone(&manager.session.as_ref().unwrap().writer)
    };
    let guard = writer.lock().unwrap();
    let started = Instant::now();
    let result = state.notify_workspace_file_saved(JavaLanguageWorkspaceFile {
        workspace_id: "jdtls-stalled-notification".into(),
        generation: fresh_generation,
        path: "src/Example.java".into(),
        uri: file_uri(&source_path),
    });
    drop(guard);
    assert!(result.is_err());
    println!(
        "REAL_JDTLS_SAVED_FILE_FAILURE_MS={}",
        started.elapsed().as_millis()
    );
    assert_eq!(state.service_status().unwrap().lifecycle, "failed");
    {
        let mut manager = state.manager.lock().unwrap();
        stop_session(&mut manager, SHUTDOWN_TIMEOUT, EXIT_TIMEOUT).unwrap();
        start_session(
            &mut manager,
            Duration::from_secs(60),
            None,
            None,
            false,
            "",
            "",
            &[],
            &[],
            None,
            None,
            &[],
            false,
        )
        .unwrap();
        assert!(manager.session.as_ref().unwrap().generation > fresh_generation);
    }
    assert_eq!(fs::read_to_string(&source_path).unwrap(), source);
}
