use super::super::input::{admit, MAX_BYTES};
use super::*;
use std::os::unix::fs::PermissionsExt;
use std::sync::mpsc;

#[test]
fn saturated_pty_does_not_hold_pi_commands() {
    let fixture = TestDirectory::new("input-backpressure");
    let program = fixture.0.join("pi");
    fs::write(
        &program,
        "#!/bin/sh\nstty raw -echo; printf READY; exec /bin/sleep 30\n",
    )
    .unwrap();
    fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
    let (state, _) = test_state("workspace-a", &fixture.0);
    let session = insert_test_session(&state, "workspace-a", &fixture.0);
    let emitter = EventEmitter::new(|_, _, _| {});
    state
        .start_session_with_program(&session, &program, 80, 24, emitter.clone())
        .unwrap();
    let (generation, mut killer) = {
        let mut runtime = session.runtime.lock().unwrap();
        runtime.attached_views.insert(DOCKED_VIEW_ID.into());
        (
            runtime.process_generation,
            runtime.child.as_ref().unwrap().clone_killer(),
        )
    };
    wait_until(|| {
        session
            .runtime
            .lock()
            .unwrap()
            .transcript
            .iter()
            .copied()
            .eq(*b"READY")
    });
    let (done, completed) = mpsc::channel();
    let write = {
        let state = state.clone();
        thread::spawn(move || {
            let result = state.write(
                RendererIdentity::DockedMain,
                "workspace-a",
                generation,
                0,
                &vec![b'x'; MAX_BYTES],
            );
            let _ = done.send(result);
        })
    };
    let result = completed.recv_timeout(Duration::from_secs(2));
    if result.is_err() {
        let _ = killer.kill();
    }
    write.join().unwrap();
    let waiting = admit(
        &state,
        RendererIdentity::DockedMain,
        "workspace-a",
        generation,
        0,
    )
    .unwrap();
    let (done, completed) = mpsc::channel();
    let write = {
        let state = state.clone();
        thread::spawn(move || {
            done.send(waiting.deliver(&state, b"still blocked"))
                .unwrap();
        })
    };
    let stayed_pending = matches!(
        completed.recv_timeout(Duration::from_millis(50)),
        Err(mpsc::RecvTimeoutError::Timeout)
    );
    let control = state.resize(
        RendererIdentity::DockedMain,
        "workspace-a",
        generation,
        0,
        100,
        28,
    );
    let dimensions = session
        .runtime
        .lock()
        .unwrap()
        .master
        .as_ref()
        .unwrap()
        .get_size()
        .unwrap();
    let stop = state.stop(
        RendererIdentity::DockedMain,
        "workspace-a",
        true,
        generation,
        0,
        emitter,
    );
    let retired = completed.recv_timeout(Duration::from_secs(1));
    write.join().unwrap();
    state.shutdown_all();
    let error = result
        .expect("saturated PTY blocked Pi's native write command")
        .unwrap_err();
    assert!(error.contains("timed out"), "{error}");
    let accepted: usize = error
        .split("accepted ")
        .nth(1)
        .unwrap()
        .split(' ')
        .next()
        .unwrap()
        .parse()
        .unwrap();
    assert!((1..MAX_BYTES).contains(&accepted), "{error}");
    assert!(stayed_pending);
    assert!(control.is_ok(), "{control:?}");
    assert_eq!((dimensions.cols, dimensions.rows), (100, 28));
    assert!(stop.is_ok(), "{stop:?}");
    assert!(retired.unwrap().unwrap_err().contains("process changed"));
}

struct FragmentedWriter {
    written: Arc<Mutex<Vec<u8>>>,
    calls: usize,
}

impl Write for FragmentedWriter {
    fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
        self.calls += 1;
        if self.calls == 2 {
            return Err(std::io::ErrorKind::WouldBlock.into());
        }
        let count = if self.calls == 1 { 2 } else { data.len() };
        self.written
            .lock()
            .unwrap()
            .extend_from_slice(&data[..count]);
        Ok(count)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[test]
fn input_retries_only_the_unwritten_suffix() {
    let fixture = TestDirectory::new("input-suffix");
    let (state, _) = test_state("workspace-a", &fixture.0);
    let session = insert_test_session(&state, "workspace-a", &fixture.0);
    let written = Arc::new(Mutex::new(Vec::new()));
    {
        let mut runtime = session.runtime.lock().unwrap();
        runtime.attached_views.insert(DOCKED_VIEW_ID.into());
        runtime.process_state = PiProcessState::Running;
        runtime.writer = Some(Box::new(FragmentedWriter {
            written: written.clone(),
            calls: 0,
        }));
    }
    let bytes = "a😀z".as_bytes();
    state
        .write(RendererIdentity::DockedMain, "workspace-a", 0, 0, bytes)
        .unwrap();
    assert_eq!(&*written.lock().unwrap(), bytes);
}

#[test]
fn admitted_input_is_retired_on_workspace_return_and_releases_the_view() {
    let fixture = TestDirectory::new("input-activation");
    let (state, binding) = test_state("workspace-a", &fixture.0);
    let session = insert_test_session(&state, "workspace-a", &fixture.0);
    let written = Arc::new(Mutex::new(Vec::new()));
    {
        let mut runtime = session.runtime.lock().unwrap();
        runtime.attached_views.insert(DOCKED_VIEW_ID.into());
        runtime.process_state = PiProcessState::Running;
        runtime.writer = Some(Box::new(RecordingWriter(written.clone())));
    }
    let stale = admit(&state, RendererIdentity::DockedMain, "workspace-a", 0, 0).unwrap();
    assert!(admit(&state, RendererIdentity::DockedMain, "workspace-a", 0, 0).is_err());
    set_current(&binding, "workspace-b", &fixture.0);
    set_current(&binding, "workspace-a", &fixture.0);
    let current = admit(&state, RendererIdentity::DockedMain, "workspace-a", 0, 0).unwrap();
    assert_eq!(
        stale.deliver(&state, b"stale").unwrap_err(),
        AUTHORIZATION_ERROR
    );
    assert!(admit(&state, RendererIdentity::DockedMain, "workspace-a", 0, 0).is_err());
    current.deliver(&state, b"current").unwrap();
    assert_eq!(&*written.lock().unwrap(), b"current");
}

#[test]
fn rejected_ipc_payload_leaves_input_and_the_admission_slot_intact() {
    let fixture = TestDirectory::new("input-payload");
    let (state, _) = test_state("workspace-a", &fixture.0);
    let app = authority_app(state.clone());
    let main = WebviewWindowBuilder::new(&app, MAIN_WINDOW_LABEL, Default::default())
        .build()
        .unwrap();
    let session = insert_test_session(&state, "workspace-a", &fixture.0);
    let written = Arc::new(Mutex::new(Vec::new()));
    {
        let mut runtime = session.runtime.lock().unwrap();
        runtime.attached_views.insert(DOCKED_VIEW_ID.into());
        runtime.process_state = PiProcessState::Running;
        runtime.writer = Some(Box::new(RecordingWriter(written.clone())));
    }
    let invoke_write = |data: &str| {
        invoke_from(
            &main,
            "write_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a",
                "expectedProcessGeneration": 0,
                "expectedAttachmentGeneration": 0,
                "dataBase64": data,
            }),
        )
    };
    assert!(invoke_write("???")
        .unwrap_err()
        .to_string()
        .contains("not valid base64"));
    for size in [MAX_BYTES + 1, MAX_BYTES + 4] {
        assert!(invoke_write(&BASE64_STANDARD.encode(vec![b'x'; size]))
            .unwrap_err()
            .to_string()
            .contains("exceeds 64 KiB"));
    }
    assert!(written.lock().unwrap().is_empty());
    invoke_write(&BASE64_STANDARD.encode(b"current")).unwrap();
    assert_eq!(&*written.lock().unwrap(), b"current");
}
