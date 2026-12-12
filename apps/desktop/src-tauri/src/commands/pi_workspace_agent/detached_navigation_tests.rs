use super::super::{PiCurrentWorkspaceBinding, WorkspaceSession, DETACHED_VIEW_ID, DOCKED_VIEW_ID};
use super::*;
use std::fs;

struct Fixture {
    root: std::path::PathBuf,
    pi: PiWorkspaceAgentState,
    binding: Arc<Mutex<PiCurrentWorkspaceBinding>>,
    session: Arc<WorkspaceSession>,
    requests: DetachedPiNavigationState,
}
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!(
            "ide-detached-navigation-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("source.txt"), "source\n").unwrap();
        let root = root.canonicalize().unwrap();
        let binding = Arc::new(Mutex::new(PiCurrentWorkspaceBinding {
            workspace_id: "a".into(),
            workspace_name: "A".into(),
            canonical_root: root.clone(),
            activation_generation: 0,
        }));
        let current = binding.clone();
        let session = Arc::new(WorkspaceSession::new("a".into(), "A".into(), root.clone()));
        session
            .runtime
            .lock()
            .unwrap()
            .attached_views
            .insert(DETACHED_VIEW_ID.into());
        let pi = PiWorkspaceAgentState {
            sessions: Arc::new(Mutex::new(BTreeMap::from([("a".into(), session.clone())]))),
            detached_workspace_id: Arc::new(Mutex::new(Some("a".into()))),
            current_workspace_binding: Arc::new(move || Ok(current.lock().unwrap().clone())),
            start_lifecycle: Arc::default(),
        };
        Self {
            root,
            pi,
            binding,
            session,
            requests: DetachedPiNavigationState::default(),
        }
    }
    fn enqueue(&self) -> (u64, mpsc::Receiver<&'static str>) {
        let authority = self
            .pi
            .detached_review_authority(RendererIdentity::DetachedPiAgent, "a")
            .unwrap();
        self.requests
            .enqueue(&self.pi, authority, "source.txt".into(), 1, 2)
            .unwrap()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

#[test]
fn navigation_requires_a_claim_and_current_workspace_before_success() {
    let f = Fixture::new();
    let (id, result) = f.enqueue();
    assert!(f
        .requests
        .claim(&f.pi, RendererIdentity::DetachedPiAgent, id)
        .is_err());
    assert!(f
        .requests
        .validate(&f.pi, RendererIdentity::DockedMain, id)
        .is_err());
    let target = f
        .requests
        .claim(&f.pi, RendererIdentity::DockedMain, id)
        .unwrap();
    assert_eq!(target.path, "source.txt");
    assert!(f
        .requests
        .claim(&f.pi, RendererIdentity::DockedMain, id)
        .is_err());
    assert!(f
        .requests
        .validate(&f.pi, RendererIdentity::DockedMain, id)
        .is_ok());
    f.requests
        .complete(&f.pi, RendererIdentity::DockedMain, id, "opened")
        .unwrap();
    assert_eq!(result.try_recv().unwrap(), "opened");
    assert!(f
        .requests
        .validate(&f.pi, RendererIdentity::DockedMain, id)
        .is_err());
}

#[test]
fn navigation_rejects_stale_workspace_and_attachment_without_success() {
    let f = Fixture::new();
    let (id, result) = f.enqueue();
    f.requests
        .claim(&f.pi, RendererIdentity::DockedMain, id)
        .unwrap();
    f.binding.lock().unwrap().workspace_id = "b".into();
    assert!(f
        .requests
        .complete(&f.pi, RendererIdentity::DockedMain, id, "opened")
        .is_err());
    assert_eq!(result.try_recv().unwrap(), "unavailable");
    let (id, result) = f.enqueue();
    f.requests
        .claim(&f.pi, RendererIdentity::DockedMain, id)
        .unwrap();
    f.session
        .runtime
        .lock()
        .unwrap()
        .detached_attachment_generation += 1;
    assert!(f
        .requests
        .complete(&f.pi, RendererIdentity::DockedMain, id, "unavailable")
        .is_err());
    assert_eq!(result.try_recv().unwrap(), "unavailable");
    f.binding.lock().unwrap().workspace_id = "a".into();
    let (id, result) = f.enqueue();
    f.session
        .runtime
        .lock()
        .unwrap()
        .detached_attachment_generation += 1;
    assert!(f
        .requests
        .claim(&f.pi, RendererIdentity::DockedMain, id)
        .is_err());
    assert_eq!(result.try_recv().unwrap(), "unavailable");
}

#[test]
fn navigation_rejects_paths_and_reports_a_blocked_switch() {
    let f = Fixture::new();
    let authority =
        f.pi.detached_review_authority(RendererIdentity::DetachedPiAgent, "a")
            .unwrap();
    assert!(f
        .requests
        .enqueue(&f.pi, authority, "../source.txt".into(), 1, 1)
        .is_err());
    let (id, result) = f.enqueue();
    f.requests
        .claim(&f.pi, RendererIdentity::DockedMain, id)
        .unwrap();
    f.binding.lock().unwrap().workspace_id = "b".into();
    f.requests
        .complete(&f.pi, RendererIdentity::DockedMain, id, "blocked")
        .unwrap();
    assert_eq!(result.try_recv().unwrap(), "blocked");
}

#[test]
fn pending_navigation_is_bounded_and_expired_requests_cannot_be_claimed() {
    let f = Fixture::new();
    let mut ids = Vec::new();
    for _ in 0..MAX_PENDING {
        ids.push(f.enqueue().0);
    }
    let authority =
        f.pi.detached_review_authority(RendererIdentity::DetachedPiAgent, "a")
            .unwrap();
    assert!(f
        .requests
        .enqueue(&f.pi, authority.clone(), "source.txt".into(), 1, 1)
        .is_err());
    f.requests
        .pending
        .lock()
        .unwrap()
        .get_mut(&ids[0])
        .unwrap()
        .deadline = Instant::now();
    assert!(f
        .requests
        .claim(&f.pi, RendererIdentity::DockedMain, ids[0])
        .is_err());
    assert!(f
        .requests
        .enqueue(&f.pi, authority, "source.txt".into(), 1, 1)
        .is_ok());
}

#[test]
fn application_shutdown_releases_pending_request_waiters() {
    let f = Fixture::new();
    let (id, result) = f.enqueue();
    f.requests.shutdown();
    assert_eq!(result.try_recv().unwrap(), "unavailable");
    assert!(f
        .requests
        .claim(&f.pi, RendererIdentity::DockedMain, id)
        .is_err());
    let authority =
        f.pi.detached_review_authority(RendererIdentity::DetachedPiAgent, "a")
            .unwrap();
    assert!(f
        .requests
        .enqueue(&f.pi, authority, "source.txt".into(), 1, 1)
        .is_err());
}

#[test]
fn missing_detached_window_releases_the_waiting_request() {
    let f = Fixture::new();
    let app = tauri::test::mock_builder()
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    let (id, result) = f.enqueue();
    assert!(require_detached_window(app.handle(), &f.requests, id).is_err());
    assert_eq!(result.try_recv().unwrap(), "unavailable");
    let _window = tauri::WebviewWindowBuilder::new(&app, DETACHED_WINDOW_LABEL, Default::default())
        .build()
        .unwrap();
    let (id, _) = f.enqueue();
    assert!(require_detached_window(app.handle(), &f.requests, id).is_ok());
}

#[test]
fn retiring_detached_renderer_releases_requests_without_stopping_pi() {
    let f = Fixture::new();
    {
        let mut runtime = f.session.runtime.lock().unwrap();
        runtime.attached_views.insert(DOCKED_VIEW_ID.into());
        runtime.process_generation = 7;
    }
    let old =
        f.pi.detached_review_authority(RendererIdentity::DetachedPiAgent, "a")
            .unwrap();
    let (claimed, first) = f.enqueue();
    f.requests
        .claim(&f.pi, RendererIdentity::DockedMain, claimed)
        .unwrap();
    let (unclaimed, second) = f.enqueue();
    let app = tauri::test::mock_builder()
        .manage(f.pi.clone())
        .manage(f.requests.clone())
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();

    retire_detached_renderer(app.handle());

    assert_eq!(first.try_recv().unwrap(), "unavailable");
    assert_eq!(second.try_recv().unwrap(), "unavailable");
    assert!(f
        .requests
        .validate(&f.pi, RendererIdentity::DockedMain, claimed)
        .is_err());
    assert!(f
        .requests
        .claim(&f.pi, RendererIdentity::DockedMain, unclaimed)
        .is_err());
    {
        let mut runtime = f.session.runtime.lock().unwrap();
        assert_eq!(runtime.process_generation, 7);
        assert!(runtime.attached_views.contains(DOCKED_VIEW_ID));
        assert!(!runtime.attached_views.contains(DETACHED_VIEW_ID));
        runtime.detached_attachment_generation += 1;
        runtime.attached_views.insert(DETACHED_VIEW_ID.into());
    }
    assert!(f.pi.require_detached_review_authority(&old).is_err());
    let (id, _) = f.enqueue();
    assert!(f
        .requests
        .claim(&f.pi, RendererIdentity::DockedMain, id)
        .is_ok());
}

#[test]
fn retiring_stale_requests_preserves_a_new_attachment() {
    let f = Fixture::new();
    let (_, old_result) = f.enqueue();
    f.session
        .runtime
        .lock()
        .unwrap()
        .detached_attachment_generation += 1;
    let (fresh, fresh_result) = f.enqueue();

    f.requests.retire_stale(&f.pi);

    assert_eq!(old_result.try_recv().unwrap(), "unavailable");
    assert!(fresh_result.try_recv().is_err());
    assert!(f
        .requests
        .claim(&f.pi, RendererIdentity::DockedMain, fresh)
        .is_ok());
}
