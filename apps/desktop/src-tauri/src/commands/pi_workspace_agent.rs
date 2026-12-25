use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use git2::{Repository, Status, StatusOptions};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{
    AppHandle, Emitter, Manager, Runtime, State, Webview, WebviewUrl, WebviewWindowBuilder,
};

use crate::app_config::{now_rfc3339, workspace_registry_path};
use crate::workspace::workspace_root;

use super::ai_agent::{
    find_workspace_pi, list_pi_agent_commands_at, pi_rpc_session_id_for_workspace_id,
    PI_EXECUTABLE_UNAVAILABLE,
};
use super::workspace_registry::{active_workspace_generation, current_workspace_binding_at};

pub mod detached_navigation;
pub use detached_navigation::DetachedPiNavigationState;
mod input;

pub const PI_WORKSPACE_AGENT_OUTPUT_EVENT: &str = "pi-workspace-agent-output";
pub const PI_WORKSPACE_AGENT_STATUS_EVENT: &str = "pi-workspace-agent-status";
const MAIN_WINDOW_LABEL: &str = "main";
const DETACHED_WINDOW_LABEL: &str = "pi-agent";
const DOCKED_VIEW_ID: &str = "docked:main";
const DETACHED_VIEW_ID: &str = "detached:pi-agent";
const AUTHORIZATION_ERROR: &str =
    "Pi Agent command is not authorized for this renderer and workspace";
const PROTOCOL_VERSION: u8 = 6;
const TRANSCRIPT_CAP_BYTES: usize = 1024 * 1024;
const ACTIVITY_CAP: usize = 200;
const START_SHUTDOWN_WAIT: Duration = Duration::from_secs(5);
const CHANGE_CAP: usize = 1000;
const DEFAULT_COLS: u16 = 80;
const DEFAULT_ROWS: u16 = 24;
const MIN_TERMINAL_DIMENSION: u16 = 2;
const MAX_TERMINAL_DIMENSION: u16 = 500;
const PACKAGE_OUTPUT_CAP: usize = 512 * 1024;
const PACKAGE_DISCOVERY_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum PiProcessState {
    Starting,
    Running,
    Exited,
    Stopped,
    Failed,
}

#[derive(Clone, Copy)]
struct ExpectedStart {
    renderer: RendererIdentity,
    process_generation: u64,
    attachment_generation: u64,
    process_state: PiProcessState,
    workspace_activation: Option<u64>,
}

/// Owns a spawned process until the session adopts it.
struct PendingPiChild(Option<Box<dyn Child + Send + Sync>>);

impl PendingPiChild {
    fn new(child: Box<dyn Child + Send + Sync>) -> Self {
        Self(Some(child))
    }

    fn take(&mut self) -> Box<dyn Child + Send + Sync> {
        self.0.take().expect("pending Pi child already adopted")
    }

    fn retire(&mut self) -> Result<(), String> {
        let Some(child) = self.0.as_mut() else {
            return Ok(());
        };
        if matches!(child.try_wait(), Ok(Some(_))) {
            self.0.take();
            return Ok(());
        }
        if let Err(error) = child.kill() {
            if matches!(child.try_wait(), Ok(Some(_))) {
                self.0.take();
                return Ok(());
            }
            let identity = child
                .process_id()
                .map_or_else(String::new, |pid| format!(" (pid {pid})"));
            return Err(format!(
                "Cannot terminate unadopted Pi process{identity}: {error}"
            ));
        }
        let identity = child
            .process_id()
            .map_or_else(String::new, |pid| format!(" (pid {pid})"));
        child
            .wait()
            .map_err(|error| format!("Cannot reap unadopted Pi process{identity}: {error}"))?;
        self.0.take();
        Ok(())
    }
}

impl Drop for PendingPiChild {
    fn drop(&mut self) {
        let _ = self.retire();
    }
}

fn retire_failed_start(mut child: PendingPiChild, failure: String) -> String {
    match child.retire() {
        Ok(()) => failure,
        Err(cleanup) => format!("{failure}; {cleanup}"),
    }
}

fn terminate_adopted_pi(child: &mut (dyn Child + Send + Sync)) -> Result<(), String> {
    if matches!(child.try_wait(), Ok(Some(_))) {
        return Ok(());
    }
    let identity = child
        .process_id()
        .map_or_else(String::new, |pid| format!(" (pid {pid})"));
    if let Err(error) = child.kill() {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return Ok(());
        }
        return Err(format!(
            "Cannot terminate Pi{identity} during shutdown: {error}"
        ));
    }
    child
        .wait()
        .map_err(|error| format!("Cannot reap Pi{identity} during shutdown: {error}"))?;
    Ok(())
}

fn is_cleanup_failure(failure: &str) -> bool {
    failure.contains("Cannot terminate unadopted Pi process")
        || failure.contains("Cannot reap unadopted Pi process")
}

fn record_cleanup_failure(runtime: &mut SessionRuntime, failure: &str) {
    if is_cleanup_failure(failure) {
        push_activity(runtime, "cleanup-failed", failure.to_string(), None);
    }
}

struct SpawnedPiProcess {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    reader: Box<dyn Read + Send>,
    child: PendingPiChild,
    process_id: Option<u32>,
}

fn prepare_spawned_process(
    master: Box<dyn MasterPty + Send>,
    child: Box<dyn Child + Send + Sync>,
) -> Result<SpawnedPiProcess, String> {
    let process_id = child.process_id();
    let mut child = PendingPiChild::new(child);
    let reader = match prepare_pi_reader(&*master) {
        Ok(reader) => reader,
        Err(error) => return Err(retire_failed_start(child, error)),
    };
    let writer = master.take_writer().map_err(|error| {
        let failure = format!("Cannot write Pi pseudoterminal: {error}");
        match child.retire() {
            Ok(()) => failure,
            Err(cleanup) => format!("{failure}; {cleanup}"),
        }
    })?;
    Ok(SpawnedPiProcess {
        master,
        writer,
        reader,
        child,
        process_id,
    })
}

fn prepare_pi_reader(master: &dyn MasterPty) -> Result<Box<dyn Read + Send>, String> {
    #[cfg(target_os = "linux")]
    return super::pty_io::nonblocking_reader(master)
        .map(|fd| Box::new(super::pty_io::PollingReader(fd)) as Box<dyn Read + Send>)
        .map_err(|error| format!("Cannot configure nonblocking Pi pseudoterminal: {error}"));
    #[cfg(not(target_os = "linux"))]
    return master
        .try_clone_reader()
        .map_err(|error| format!("Cannot read Pi pseudoterminal: {error}"));
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiWorkspaceAgentSessionSnapshot {
    pub workspace_id: String,
    pub workspace_name: String,
    pub root_path: String,
    pub session_id: String,
    pub process_state: PiProcessState,
    pub process_generation: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub process_id: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    pub last_activity_at: String,
    pub attached_view_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiWorkspaceAgentSessionSummary {
    pub workspace_id: String,
    pub workspace_name: String,
    pub session_id: String,
    pub process_state: PiProcessState,
    pub process_generation: u64,
    pub last_activity_at: String,
    pub attached_view_count: usize,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiWorkspaceAgentActivity {
    pub sequence: u64,
    pub event_type: String,
    pub timestamp: String,
    pub detail: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub view_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiWorkspaceAgentAttachment {
    pub protocol_version: u8,
    pub attachment_generation: u64,
    pub session: PiWorkspaceAgentSessionSnapshot,
    pub transcript_base64: String,
    pub transcript_sequence: u64,
    pub transcript_truncated: bool,
    pub activities: Vec<PiWorkspaceAgentActivity>,
    pub sessions: Vec<PiWorkspaceAgentSessionSummary>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiWorkspaceAgentOutputEvent {
    pub protocol_version: u8,
    pub workspace_id: String,
    pub process_generation: u64,
    pub sequence: u64,
    pub data_base64: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiWorkspaceAgentStatusEvent {
    pub protocol_version: u8,
    pub session: PiWorkspaceAgentSessionSnapshot,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiWorkspaceAgentResource {
    pub kind: String,
    pub name: String,
    pub scope: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiWorkspaceAgentChange {
    pub path: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiWorkspaceAgentAccessories {
    pub protocol_version: u8,
    pub workspace_id: String,
    pub changes: Vec<PiWorkspaceAgentChange>,
    pub resources: Vec<PiWorkspaceAgentResource>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiWorkspaceAgentDetachedBinding {
    pub protocol_version: u8,
    pub workspace_id: String,
    pub workspace_name: String,
}

type EventCallback = dyn Fn(&str, &str, Value) + Send + Sync;

#[derive(Clone)]
struct EventEmitter(Arc<EventCallback>);

impl EventEmitter {
    fn from_app<R: Runtime>(app: AppHandle<R>) -> Self {
        Self(Arc::new(move |target, event, payload| {
            let _ = app.emit_to(target, event, payload);
        }))
    }

    #[cfg(test)]
    fn new(callback: impl Fn(&str, &str, Value) + Send + Sync + 'static) -> Self {
        Self(Arc::new(callback))
    }

    fn emit_to<T: Serialize>(&self, target: &str, event: &str, payload: &T) {
        if let Ok(value) = serde_json::to_value(payload) {
            (self.0)(target, event, value);
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RendererIdentity {
    DockedMain,
    DetachedPiAgent,
}

impl RendererIdentity {
    fn from_window_label(label: &str) -> Result<Self, String> {
        match label {
            MAIN_WINDOW_LABEL => Ok(Self::DockedMain),
            DETACHED_WINDOW_LABEL => Ok(Self::DetachedPiAgent),
            _ => Err(AUTHORIZATION_ERROR.to_string()),
        }
    }

    fn window_label(self) -> &'static str {
        match self {
            Self::DockedMain => MAIN_WINDOW_LABEL,
            Self::DetachedPiAgent => DETACHED_WINDOW_LABEL,
        }
    }

    fn view_id(self) -> &'static str {
        match self {
            Self::DockedMain => DOCKED_VIEW_ID,
            Self::DetachedPiAgent => DETACHED_VIEW_ID,
        }
    }

    fn verify_claimed_view_id(self, claimed_view_id: &str) -> Result<(), String> {
        if claimed_view_id == self.view_id() {
            Ok(())
        } else {
            Err(AUTHORIZATION_ERROR.to_string())
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct PiCurrentWorkspaceBinding {
    workspace_id: String,
    workspace_name: String,
    canonical_root: PathBuf,
    activation_generation: u64,
}

type CurrentWorkspaceBindingResolver =
    dyn Fn() -> Result<PiCurrentWorkspaceBinding, String> + Send + Sync;

#[derive(Default)]
struct PiStartLifecycle {
    state: Mutex<PiStartLifecycleState>,
    idle: Condvar,
    shutdown: Mutex<()>,
}

#[derive(Default)]
struct PiStartLifecycleState {
    closing: bool,
    active: usize,
}

struct PiStartPermit(Arc<PiStartLifecycle>);

impl PiStartLifecycle {
    fn begin(self: &Arc<Self>) -> Result<PiStartPermit, String> {
        let mut state = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if state.closing {
            return Err("Pi is shutting down".to_string());
        }
        state.active = state
            .active
            .checked_add(1)
            .ok_or_else(|| "Too many Pi starts".to_string())?;
        Ok(PiStartPermit(self.clone()))
    }

    fn is_closing(&self) -> bool {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .closing
    }

    fn close(&self) {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .closing = true;
    }

    fn wait_until_idle(&self, timeout: Duration) -> bool {
        let state = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let (state, _) = self
            .idle
            .wait_timeout_while(state, timeout, |state| state.active != 0)
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        state.active == 0
    }
}

impl Drop for PiStartPermit {
    fn drop(&mut self) {
        let mut state = self
            .0
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        state.active -= 1;
        if state.active == 0 {
            self.0.idle.notify_all();
        }
    }
}

struct SessionRuntime {
    process_state: PiProcessState,
    process_generation: u64,
    process_id: Option<u32>,
    exit_code: Option<u32>,
    started_at: Option<String>,
    last_activity_at: String,
    last_error: Option<String>,
    master: Option<Box<dyn MasterPty + Send>>,
    writer: Option<Box<dyn Write + Send>>,
    input_lane: Arc<input::InputLane>,
    child: Option<Box<dyn Child + Send + Sync>>,
    attached_views: BTreeSet<String>,
    main_attachment_generation: u64,
    detached_attachment_generation: u64,
    transcript: VecDeque<u8>,
    transcript_sequence: u64,
    transcript_truncated: bool,
    activities: VecDeque<PiWorkspaceAgentActivity>,
    next_activity_sequence: u64,
}

struct WorkspaceSession {
    workspace_id: String,
    workspace_name: String,
    root: PathBuf,
    session_id: String,
    runtime: Mutex<SessionRuntime>,
}

impl WorkspaceSession {
    fn new(workspace_id: String, workspace_name: String, root: PathBuf) -> Self {
        let session_id = pi_rpc_session_id_for_workspace_id(&workspace_id);
        Self {
            workspace_id,
            workspace_name,
            root,
            session_id,
            runtime: Mutex::new(SessionRuntime {
                process_state: PiProcessState::Stopped,
                process_generation: 0,
                process_id: None,
                exit_code: None,
                started_at: None,
                last_activity_at: now_rfc3339(),
                last_error: None,
                master: None,
                writer: None,
                input_lane: Arc::default(),
                child: None,
                attached_views: BTreeSet::new(),
                main_attachment_generation: 0,
                detached_attachment_generation: 0,
                transcript: VecDeque::new(),
                transcript_sequence: 0,
                transcript_truncated: false,
                activities: VecDeque::new(),
                next_activity_sequence: 1,
            }),
        }
    }

    fn snapshot(&self) -> PiWorkspaceAgentSessionSnapshot {
        let runtime = self
            .runtime
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        self.snapshot_with_runtime(&runtime)
    }

    fn snapshot_with_runtime(&self, runtime: &SessionRuntime) -> PiWorkspaceAgentSessionSnapshot {
        PiWorkspaceAgentSessionSnapshot {
            workspace_id: self.workspace_id.clone(),
            workspace_name: self.workspace_name.clone(),
            root_path: self.root.to_string_lossy().to_string(),
            session_id: self.session_id.clone(),
            process_state: runtime.process_state,
            process_generation: runtime.process_generation,
            process_id: runtime.process_id,
            exit_code: runtime.exit_code,
            started_at: runtime.started_at.clone(),
            last_activity_at: runtime.last_activity_at.clone(),
            attached_view_count: runtime.attached_views.len(),
            last_error: runtime.last_error.clone(),
        }
    }

    fn summary(&self) -> PiWorkspaceAgentSessionSummary {
        let runtime = self
            .runtime
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        PiWorkspaceAgentSessionSummary {
            workspace_id: self.workspace_id.clone(),
            workspace_name: self.workspace_name.clone(),
            session_id: self.session_id.clone(),
            process_state: runtime.process_state,
            process_generation: runtime.process_generation,
            last_activity_at: runtime.last_activity_at.clone(),
            attached_view_count: runtime.attached_views.len(),
        }
    }
}

fn resolve_current_workspace_binding() -> Result<PiCurrentWorkspaceBinding, String> {
    let activation_generation = active_workspace_generation();
    if activation_generation == u64::MAX {
        return Err("Workspace activation generation is exhausted".to_string());
    }
    let root = workspace_root()?;
    let registry_path = workspace_registry_path()?;
    let binding = current_workspace_binding_at(&root, &registry_path)?;
    if active_workspace_generation() != activation_generation {
        return Err(AUTHORIZATION_ERROR.to_string());
    }
    let workspace_name = binding
        .canonical_root
        .file_name()
        .map(|name| non_empty_workspace_name(&name.to_string_lossy(), &binding.workspace_id))
        .unwrap_or_else(|| binding.workspace_id.clone());
    Ok(PiCurrentWorkspaceBinding {
        workspace_id: binding.workspace_id,
        workspace_name,
        canonical_root: binding.canonical_root,
        activation_generation,
    })
}

#[derive(Clone)]
pub struct PiWorkspaceAgentState {
    sessions: Arc<Mutex<BTreeMap<String, Arc<WorkspaceSession>>>>,
    detached_workspace_id: Arc<Mutex<Option<String>>>,
    current_workspace_binding: Arc<CurrentWorkspaceBindingResolver>,
    start_lifecycle: Arc<PiStartLifecycle>,
}

impl Default for PiWorkspaceAgentState {
    fn default() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(BTreeMap::new())),
            detached_workspace_id: Arc::new(Mutex::new(None)),
            current_workspace_binding: Arc::new(resolve_current_workspace_binding),
            start_lifecycle: Arc::default(),
        }
    }
}

impl PiWorkspaceAgentState {
    fn session(&self, workspace_id: &str) -> Result<Arc<WorkspaceSession>, String> {
        self.sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .get(workspace_id)
            .cloned()
            .ok_or_else(|| format!("Pi has not been attached to workspace '{workspace_id}'"))
    }

    fn sessions_summary(&self) -> Vec<PiWorkspaceAgentSessionSummary> {
        self.sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .values()
            .map(|session| session.summary())
            .collect()
    }

    fn current_binding(&self) -> Result<PiCurrentWorkspaceBinding, String> {
        (self.current_workspace_binding)()
    }

    fn main_binding_for_workspace(
        &self,
        workspace_id: &str,
    ) -> Result<PiCurrentWorkspaceBinding, String> {
        validate_workspace_id(workspace_id)?;
        let binding = self.current_binding()?;
        if binding.workspace_id != workspace_id {
            return Err(AUTHORIZATION_ERROR.to_string());
        }
        Ok(binding)
    }

    fn detached_workspace(&self) -> Option<String> {
        self.detached_workspace_id
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    fn retire_detached_renderer(&self, emitter: &EventEmitter) {
        let sessions: Vec<_> = self
            .sessions
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .values()
            .cloned()
            .collect();
        for session in sessions {
            let removed = session
                .runtime
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .attached_views
                .remove(DETACHED_VIEW_ID);
            if removed {
                self.emit_status(&session, emitter);
            }
        }
    }

    fn session_has_attachment(session: &WorkspaceSession, renderer: RendererIdentity) -> bool {
        session
            .runtime
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .attached_views
            .contains(renderer.view_id())
    }

    fn authorize_session(
        &self,
        renderer: RendererIdentity,
        workspace_id: &str,
        require_attachment: bool,
    ) -> Result<Arc<WorkspaceSession>, String> {
        validate_workspace_id(workspace_id)?;
        match renderer {
            RendererIdentity::DockedMain => {
                let binding = self.main_binding_for_workspace(workspace_id)?;
                let session = self.session(workspace_id)?;
                if session.root != binding.canonical_root
                    || (require_attachment && !Self::session_has_attachment(&session, renderer))
                    || self.current_binding()? != binding
                {
                    return Err(AUTHORIZATION_ERROR.to_string());
                }
                Ok(session)
            }
            RendererIdentity::DetachedPiAgent => {
                let pinned_workspace = self.detached_workspace();
                if pinned_workspace.as_deref() != Some(workspace_id) {
                    return Err(AUTHORIZATION_ERROR.to_string());
                }
                let session = self.session(workspace_id)?;
                if (require_attachment && !Self::session_has_attachment(&session, renderer))
                    || self.detached_workspace() != pinned_workspace
                {
                    return Err(AUTHORIZATION_ERROR.to_string());
                }
                Ok(session)
            }
        }
    }

    fn renderer_workspace_is_authorized(
        &self,
        renderer: RendererIdentity,
        session: &WorkspaceSession,
    ) -> bool {
        match renderer {
            RendererIdentity::DockedMain => self.current_binding().is_ok_and(|binding| {
                binding.workspace_id == session.workspace_id
                    && binding.canonical_root == session.root
            }),
            RendererIdentity::DetachedPiAgent => {
                self.detached_workspace().as_deref() == Some(session.workspace_id.as_str())
            }
        }
    }

    fn emit_to_authorized_renderers<T: Serialize>(
        &self,
        session: &WorkspaceSession,
        emitter: &EventEmitter,
        event: &str,
        payload: &T,
    ) {
        for renderer in [
            RendererIdentity::DockedMain,
            RendererIdentity::DetachedPiAgent,
        ] {
            let runtime = session
                .runtime
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if runtime.attached_views.contains(renderer.view_id())
                && self.renderer_workspace_is_authorized(renderer, session)
            {
                // Keep the attachment lock through native targeted emission so detach cannot
                // complete between the final attachment check and delivery.
                emitter.emit_to(renderer.window_label(), event, payload);
            }
        }
    }

    fn emit_status(&self, session: &WorkspaceSession, emitter: &EventEmitter) {
        self.emit_to_authorized_renderers(
            session,
            emitter,
            PI_WORKSPACE_AGENT_STATUS_EVENT,
            &PiWorkspaceAgentStatusEvent {
                protocol_version: PROTOCOL_VERSION,
                session: session.snapshot(),
            },
        );
    }

    fn emit_output(
        &self,
        session: &WorkspaceSession,
        emitter: &EventEmitter,
        event: &PiWorkspaceAgentOutputEvent,
    ) {
        self.emit_to_authorized_renderers(session, emitter, PI_WORKSPACE_AGENT_OUTPUT_EVENT, event);
    }

    fn ensure_main_session(&self, workspace_id: &str) -> Result<Arc<WorkspaceSession>, String> {
        let binding = self.main_binding_for_workspace(workspace_id)?;
        if let Some(existing) = self
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .get(workspace_id)
            .cloned()
        {
            if existing.root != binding.canonical_root || self.current_binding()? != binding {
                return Err(AUTHORIZATION_ERROR.to_string());
            }
            return Ok(existing);
        }

        let session = Arc::new(WorkspaceSession::new(
            workspace_id.to_string(),
            binding.workspace_name.clone(),
            binding.canonical_root.clone(),
        ));
        if self.current_binding()? != binding {
            return Err(AUTHORIZATION_ERROR.to_string());
        }
        let inserted = self
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .entry(workspace_id.to_string())
            .or_insert_with(|| session.clone())
            .clone();
        if inserted.root != binding.canonical_root
            || !self
                .current_binding()
                .is_ok_and(|current| current == binding)
        {
            let mut sessions = self
                .sessions
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            // The map and these two local handles must be the only owners; another attach
            // may already be using the same session even if it has no view yet.
            if Arc::ptr_eq(&inserted, &session)
                && sessions
                    .get(workspace_id)
                    .is_some_and(|current| Arc::ptr_eq(current, &inserted))
                && Arc::strong_count(&inserted) == 3
            {
                let runtime = inserted
                    .runtime
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                if runtime.process_generation == 0 && runtime.attached_views.is_empty() {
                    sessions.remove(workspace_id);
                }
            }
            return Err(AUTHORIZATION_ERROR.to_string());
        }
        Ok(inserted)
    }

    fn attach(
        &self,
        renderer: RendererIdentity,
        workspace_id: &str,
        _workspace_name: &str,
        cols: u16,
        rows: u16,
        emitter: EventEmitter,
    ) -> Result<PiWorkspaceAgentAttachment, String> {
        let _permit = self.start_lifecycle.begin()?;
        validate_size(cols, rows)?;
        let workspace_activation = match renderer {
            RendererIdentity::DockedMain => Some(
                self.main_binding_for_workspace(workspace_id)?
                    .activation_generation,
            ),
            RendererIdentity::DetachedPiAgent => None,
        };
        let session = match renderer {
            RendererIdentity::DockedMain => self.ensure_main_session(workspace_id)?,
            RendererIdentity::DetachedPiAgent => {
                self.authorize_session(renderer, workspace_id, false)?
            }
        };

        let (attachment_generation, should_start) = {
            let mut runtime = session
                .runtime
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if self.start_lifecycle.is_closing()
                || !self.renderer_workspace_is_authorized(renderer, &session)
                || !self.workspace_activation_is_current(workspace_activation)
            {
                return Err(AUTHORIZATION_ERROR.to_string());
            }
            if let Some(master) = runtime.master.as_ref() {
                master
                    .resize(pty_size(cols, rows))
                    .map_err(|error| format!("Cannot resize Pi pseudoterminal: {error}"))?;
            }
            let attachment_generation = match renderer {
                RendererIdentity::DockedMain => &mut runtime.main_attachment_generation,
                RendererIdentity::DetachedPiAgent => &mut runtime.detached_attachment_generation,
            };
            *attachment_generation = attachment_generation
                .checked_add(1)
                .ok_or_else(|| "Pi attachment generation is exhausted".to_string())?;
            let attachment_generation = *attachment_generation;
            runtime
                .attached_views
                .insert(renderer.view_id().to_string());
            push_activity(
                &mut runtime,
                "attached",
                format!(
                    "Renderer view '{}' attached without owning the Pi process",
                    renderer.view_id()
                ),
                Some(renderer.view_id().to_string()),
            );
            (attachment_generation, runtime.process_generation == 0)
        };
        if should_start {
            let expected = ExpectedStart {
                renderer,
                process_generation: 0,
                attachment_generation,
                process_state: PiProcessState::Stopped,
                workspace_activation,
            };
            let result = find_workspace_pi(&session.root).and_then(|program| {
                self.start_session_with_authority(
                    &session,
                    &program,
                    cols,
                    rows,
                    Some(expected),
                    emitter.clone(),
                )
            });
            if let Err(error) = result {
                let runtime = session
                    .runtime
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                let current_generation = match renderer {
                    RendererIdentity::DockedMain => runtime.main_attachment_generation,
                    RendererIdentity::DetachedPiAgent => runtime.detached_attachment_generation,
                };
                let other_start = current_generation == attachment_generation
                    && runtime.attached_views.contains(renderer.view_id())
                    && self.renderer_workspace_is_authorized(renderer, &session)
                    && self.workspace_activation_is_current(workspace_activation)
                    && !is_cleanup_failure(&error)
                    && matches!(
                        runtime.process_state,
                        PiProcessState::Starting | PiProcessState::Running
                    );
                drop(runtime);
                if !other_start {
                    if self.retire_attachment(&session, renderer, attachment_generation) {
                        self.emit_status(&session, &emitter);
                    }
                    return Err(error);
                }
            }
        }
        self.emit_status(&session, &emitter);
        let result = self
            .authorize_session(renderer, workspace_id, true)
            .and_then(|session| {
                let snapshot = self.attachment_snapshot(&session, renderer);
                if snapshot.attachment_generation != attachment_generation {
                    return Err(
                        "Pi terminal attachment changed; review the current terminal.".to_string(),
                    );
                }
                self.authorize_session(renderer, workspace_id, true)?;
                if !self.attachment_is_current(&session, renderer, attachment_generation) {
                    return Err(
                        "Pi terminal attachment changed; review the current terminal.".to_string(),
                    );
                }
                if !self.workspace_activation_is_current(workspace_activation) {
                    return Err(AUTHORIZATION_ERROR.to_string());
                }
                Ok(snapshot)
            });
        if result.is_err() && self.retire_attachment(&session, renderer, attachment_generation) {
            self.emit_status(&session, &emitter);
        }
        result
    }

    fn workspace_activation_is_current(&self, activation: Option<u64>) -> bool {
        activation.is_none_or(|expected| {
            self.current_binding()
                .is_ok_and(|binding| binding.activation_generation == expected)
        })
    }

    fn attachment_is_current(
        &self,
        session: &WorkspaceSession,
        renderer: RendererIdentity,
        generation: u64,
    ) -> bool {
        let runtime = session
            .runtime
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let current = match renderer {
            RendererIdentity::DockedMain => runtime.main_attachment_generation,
            RendererIdentity::DetachedPiAgent => runtime.detached_attachment_generation,
        };
        !self.start_lifecycle.is_closing()
            && current == generation
            && runtime.attached_views.contains(renderer.view_id())
            && self.renderer_workspace_is_authorized(renderer, session)
    }

    fn retire_attachment(
        &self,
        session: &WorkspaceSession,
        renderer: RendererIdentity,
        generation: u64,
    ) -> bool {
        let mut runtime = session
            .runtime
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let current = match renderer {
            RendererIdentity::DockedMain => runtime.main_attachment_generation,
            RendererIdentity::DetachedPiAgent => runtime.detached_attachment_generation,
        };
        current == generation && runtime.attached_views.remove(renderer.view_id())
    }

    fn attachment_snapshot(
        &self,
        session: &WorkspaceSession,
        renderer: RendererIdentity,
    ) -> PiWorkspaceAgentAttachment {
        let (
            current_snapshot,
            attachment_generation,
            transcript,
            transcript_sequence,
            transcript_truncated,
            activities,
        ) = {
            let runtime = session
                .runtime
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            (
                session.snapshot_with_runtime(&runtime),
                match renderer {
                    RendererIdentity::DockedMain => runtime.main_attachment_generation,
                    RendererIdentity::DetachedPiAgent => runtime.detached_attachment_generation,
                },
                runtime.transcript.iter().copied().collect::<Vec<u8>>(),
                runtime.transcript_sequence,
                runtime.transcript_truncated,
                runtime.activities.iter().cloned().collect(),
            )
        };
        PiWorkspaceAgentAttachment {
            protocol_version: PROTOCOL_VERSION,
            attachment_generation,
            session: current_snapshot,
            transcript_base64: BASE64_STANDARD.encode(transcript),
            transcript_sequence,
            transcript_truncated,
            activities,
            sessions: self.sessions_summary(),
        }
    }

    fn start(
        &self,
        renderer: RendererIdentity,
        workspace_id: &str,
        cols: u16,
        rows: u16,
        expected: ExpectedStart,
        emitter: EventEmitter,
    ) -> Result<PiWorkspaceAgentAttachment, String> {
        validate_size(cols, rows)?;
        let session = self.authorize_session(renderer, workspace_id, true)?;
        let program = find_workspace_pi(&session.root)?;
        self.start_session_with_authority(&session, &program, cols, rows, Some(expected), emitter)?;
        let session = self.authorize_session(renderer, workspace_id, true)?;
        Ok(self.attachment_snapshot(&session, renderer))
    }

    #[cfg(test)]
    fn start_session_with_program(
        &self,
        session: &Arc<WorkspaceSession>,
        program: &Path,
        cols: u16,
        rows: u16,
        emitter: EventEmitter,
    ) -> Result<(), String> {
        self.start_session_with_authority(session, program, cols, rows, None, emitter)
    }

    fn start_session_with_authority(
        &self,
        session: &Arc<WorkspaceSession>,
        program: &Path,
        cols: u16,
        rows: u16,
        expected: Option<ExpectedStart>,
        emitter: EventEmitter,
    ) -> Result<(), String> {
        let _permit = self.start_lifecycle.begin()?;
        let generation = {
            let mut runtime = session
                .runtime
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if self.start_lifecycle.is_closing() {
                return Err("Pi is shutting down".to_string());
            }
            if let Some(expected) = expected {
                self.require_process_authority(
                    session,
                    &runtime,
                    expected.renderer,
                    expected.process_generation,
                    expected.attachment_generation,
                )?;
                if !self.workspace_activation_is_current(expected.workspace_activation) {
                    return Err(AUTHORIZATION_ERROR.to_string());
                }
                if runtime.process_state != expected.process_state
                    || !matches!(
                        expected.process_state,
                        PiProcessState::Stopped | PiProcessState::Exited | PiProcessState::Failed
                    )
                {
                    return Err(
                        "Pi process state changed; review the current terminal.".to_string()
                    );
                }
            }
            if matches!(
                runtime.process_state,
                PiProcessState::Starting | PiProcessState::Running
            ) {
                return Ok(());
            }
            runtime.process_generation = runtime
                .process_generation
                .checked_add(1)
                .ok_or_else(|| "Pi process generation exhausted".to_string())?;
            runtime.process_state = PiProcessState::Starting;
            runtime.exit_code = None;
            runtime.last_error = None;
            runtime.process_id = None;
            runtime.writer = None;
            runtime.master = None;
            runtime.child = None;
            push_activity(
                &mut runtime,
                "starting",
                "Starting the fixed Pi executable in the workspace pseudoterminal".to_string(),
                None,
            );
            runtime.process_generation
        };
        self.emit_status(session, &emitter);

        if self.start_lifecycle.is_closing() {
            return Err("Pi is shutting down".to_string());
        }

        let spawn_result = (|| {
            let pair = native_pty_system()
                .openpty(pty_size(cols, rows))
                .map_err(|error| format!("Cannot open Pi pseudoterminal: {error}"))?;
            let mut command = CommandBuilder::new(program);
            command.cwd(&session.root);
            command.arg("--session-id");
            command.arg(&session.session_id);
            command.env("TERM", "xterm-256color");
            command.env("COLORTERM", "truecolor");
            let child = pair
                .slave
                .spawn_command(command)
                .map_err(|error| format!("Cannot start Pi in pseudoterminal: {error}"))?;
            prepare_spawned_process(pair.master, child)
        })();

        let SpawnedPiProcess {
            master,
            writer,
            child,
            reader,
            process_id,
        } = match spawn_result {
            Ok(handles) => handles,
            Err(error) => {
                let mut runtime = session
                    .runtime
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                record_cleanup_failure(&mut runtime, &error);
                if runtime.process_generation == generation {
                    runtime.process_state = PiProcessState::Failed;
                    runtime.last_error = Some(error.clone());
                    push_activity(&mut runtime, "failed", error.clone(), None);
                }
                drop(runtime);
                self.emit_status(session, &emitter);
                return Err(error);
            }
        };

        if let Err(error) = self.adopt_started_process(
            session, generation, expected, master, writer, child, process_id,
        ) {
            self.emit_status(session, &emitter);
            return Err(error);
        }
        self.emit_status(session, &emitter);
        spawn_reader(self.clone(), session.clone(), generation, reader, emitter);
        Ok(())
    }

    fn adopt_started_process(
        &self,
        session: &WorkspaceSession,
        generation: u64,
        expected: Option<ExpectedStart>,
        master: Box<dyn MasterPty + Send>,
        writer: Box<dyn Write + Send>,
        mut child: PendingPiChild,
        process_id: Option<u32>,
    ) -> Result<(), String> {
        let mut runtime = session
            .runtime
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if self.start_lifecycle.is_closing() {
            drop(runtime);
            let failure = retire_failed_start(child, "Pi is shutting down".to_string());
            let mut runtime = session
                .runtime
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            record_cleanup_failure(&mut runtime, &failure);
            return Err(failure);
        }
        if runtime.process_generation != generation {
            drop(runtime);
            let failure = retire_failed_start(child, "Pi start was superseded".to_string());
            let mut runtime = session
                .runtime
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            record_cleanup_failure(&mut runtime, &failure);
            return Err(failure);
        }
        if let Some(expected) = expected {
            let authority = self
                .require_process_authority(
                    session,
                    &runtime,
                    expected.renderer,
                    generation,
                    expected.attachment_generation,
                )
                .and_then(|_| {
                    if self.workspace_activation_is_current(expected.workspace_activation) {
                        Ok(())
                    } else {
                        Err(AUTHORIZATION_ERROR.to_string())
                    }
                });
            if let Err(error) = authority {
                runtime.process_generation = runtime.process_generation.saturating_add(1);
                runtime.last_error = Some(error.clone());
                push_activity(&mut runtime, "start-cancelled", error.clone(), None);
                let cancelled_generation = runtime.process_generation;
                drop(runtime);
                let failure = retire_failed_start(child, error);
                let mut runtime = session
                    .runtime
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                record_cleanup_failure(&mut runtime, &failure);
                if runtime.process_generation == cancelled_generation
                    && runtime.process_state == PiProcessState::Starting
                {
                    runtime.process_state = PiProcessState::Failed;
                    runtime.last_error = Some(failure.clone());
                }
                return Err(failure);
            }
        }
        if runtime.process_state != PiProcessState::Starting {
            drop(runtime);
            let failure = retire_failed_start(child, "Pi start was superseded".to_string());
            let mut runtime = session
                .runtime
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            record_cleanup_failure(&mut runtime, &failure);
            return Err(failure);
        }
        runtime.master = Some(master);
        runtime.writer = Some(writer);
        runtime.input_lane = Arc::default();
        runtime.child = Some(child.take());
        runtime.process_id = process_id;
        runtime.started_at = Some(now_rfc3339());
        runtime.process_state = PiProcessState::Running;
        push_activity(
            &mut runtime,
            "started",
            format!(
                "Pi process started in '{}' with deterministic session '{}'",
                session.root.display(),
                session.session_id
            ),
            None,
        );
        Ok(())
    }

    fn require_process_authority(
        &self,
        session: &WorkspaceSession,
        runtime: &SessionRuntime,
        renderer: RendererIdentity,
        process_generation: u64,
        attachment_generation: u64,
    ) -> Result<(), String> {
        if self.start_lifecycle.is_closing() {
            return Err("Pi is shutting down".to_string());
        }
        if !runtime.attached_views.contains(renderer.view_id())
            || !self.renderer_workspace_is_authorized(renderer, session)
        {
            return Err(AUTHORIZATION_ERROR.to_string());
        }
        if runtime.process_generation != process_generation {
            return Err("Pi process changed; review the current terminal.".to_string());
        }
        let current_attachment = match renderer {
            RendererIdentity::DockedMain => runtime.main_attachment_generation,
            RendererIdentity::DetachedPiAgent => runtime.detached_attachment_generation,
        };
        if current_attachment != attachment_generation {
            return Err("Pi terminal attachment changed; review the current terminal.".to_string());
        }
        Ok(())
    }

    #[cfg(test)]
    fn write(
        &self,
        renderer: RendererIdentity,
        workspace_id: &str,
        expected_process_generation: u64,
        expected_attachment_generation: u64,
        data: &[u8],
    ) -> Result<(), String> {
        input::admit(
            self,
            renderer,
            workspace_id,
            expected_process_generation,
            expected_attachment_generation,
        )?
        .deliver(self, data)
    }

    fn resize(
        &self,
        renderer: RendererIdentity,
        workspace_id: &str,
        expected_process_generation: u64,
        expected_attachment_generation: u64,
        cols: u16,
        rows: u16,
    ) -> Result<(), String> {
        validate_size(cols, rows)?;
        let session = self.authorize_session(renderer, workspace_id, true)?;
        let runtime = session
            .runtime
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        self.require_process_authority(
            &session,
            &runtime,
            renderer,
            expected_process_generation,
            expected_attachment_generation,
        )?;
        let Some(master) = runtime.master.as_ref() else {
            return Ok(());
        };
        master
            .resize(pty_size(cols, rows))
            .map_err(|error| format!("Cannot resize Pi pseudoterminal: {error}"))
    }

    fn detach(
        &self,
        renderer: RendererIdentity,
        workspace_id: &str,
        expected_attachment_generation: u64,
        emitter: EventEmitter,
    ) -> Result<(), String> {
        validate_workspace_id(workspace_id)?;
        let session = match renderer {
            // Main cleanup deliberately does not require the current registry binding: after a
            // switch it must still be able to remove only its stale, native-derived attachment.
            RendererIdentity::DockedMain => self.session(workspace_id)?,
            RendererIdentity::DetachedPiAgent => {
                self.authorize_session(renderer, workspace_id, false)?
            }
        };
        let removed = {
            let mut runtime = session
                .runtime
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let current = match renderer {
                RendererIdentity::DockedMain => runtime.main_attachment_generation,
                RendererIdentity::DetachedPiAgent => runtime.detached_attachment_generation,
            };
            if current != expected_attachment_generation {
                return Err(
                    "Pi terminal attachment changed; review the current terminal.".to_string(),
                );
            }
            let removed = runtime.attached_views.remove(renderer.view_id());
            if removed {
                push_activity(
                    &mut runtime,
                    "detached",
                    format!(
                        "Renderer view '{}' detached; no EOF or termination signal was sent",
                        renderer.view_id()
                    ),
                    Some(renderer.view_id().to_string()),
                );
            }
            removed
        };
        if removed {
            self.emit_status(&session, &emitter);
        }
        Ok(())
    }

    fn stop(
        &self,
        renderer: RendererIdentity,
        workspace_id: &str,
        confirmed: bool,
        expected_process_generation: u64,
        expected_attachment_generation: u64,
        emitter: EventEmitter,
    ) -> Result<PiWorkspaceAgentAttachment, String> {
        let session = self.authorize_session(renderer, workspace_id, true)?;
        if !confirmed {
            return Err("Stopping Pi requires explicit confirmation".to_string());
        }
        {
            let mut runtime = session
                .runtime
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            self.require_process_authority(
                &session,
                &runtime,
                renderer,
                expected_process_generation,
                expected_attachment_generation,
            )?;
            if !matches!(
                runtime.process_state,
                PiProcessState::Running | PiProcessState::Starting
            ) {
                return Err("Pi is no longer running; review the current terminal.".to_string());
            }
            if matches!(
                runtime.process_state,
                PiProcessState::Running | PiProcessState::Starting
            ) {
                if let Some(child) = runtime.child.as_mut() {
                    child
                        .kill()
                        .map_err(|error| format!("Cannot stop Pi process: {error}"))?;
                    runtime.exit_code = child
                        .try_wait()
                        .ok()
                        .flatten()
                        .map(|status| status.exit_code());
                }
            }
            runtime.process_generation = runtime
                .process_generation
                .checked_add(1)
                .ok_or_else(|| "Pi process generation exhausted".to_string())?;
            runtime.process_state = PiProcessState::Stopped;
            runtime.process_id = None;
            runtime.last_error = None;
            runtime.writer = None;
            runtime.master = None;
            runtime.child = None;
            push_activity(
                &mut runtime,
                "stopped",
                "Pi was terminated by the separately confirmed Stop Pi action".to_string(),
                None,
            );
        }
        self.emit_status(&session, &emitter);
        let session = self.authorize_session(renderer, workspace_id, true)?;
        Ok(self.attachment_snapshot(&session, renderer))
    }

    fn snapshot(
        &self,
        renderer: RendererIdentity,
        workspace_id: &str,
    ) -> Result<PiWorkspaceAgentAttachment, String> {
        let session = self.authorize_session(renderer, workspace_id, true)?;
        let snapshot = self.attachment_snapshot(&session, renderer);
        self.authorize_session(renderer, workspace_id, true)?;
        Ok(snapshot)
    }

    fn accessories(
        &self,
        renderer: RendererIdentity,
        workspace_id: &str,
    ) -> Result<PiWorkspaceAgentAccessories, String> {
        let session = self.authorize_session(renderer, workspace_id, true)?;
        let accessories = discover_accessories(&session);
        self.authorize_session(renderer, workspace_id, true)?;
        Ok(accessories)
    }

    fn detached_review_authority(
        &self,
        renderer: RendererIdentity,
        workspace_id: &str,
    ) -> Result<DetachedReviewAuthority, String> {
        if renderer != RendererIdentity::DetachedPiAgent {
            return Err(AUTHORIZATION_ERROR.to_string());
        }
        let session = self.authorize_session(renderer, workspace_id, true)?;
        let generation = {
            let runtime = session.runtime.lock().unwrap_or_else(|p| p.into_inner());
            if !runtime.attached_views.contains(DETACHED_VIEW_ID) {
                return Err(AUTHORIZATION_ERROR.to_string());
            }
            runtime.detached_attachment_generation
        };
        let authority = DetachedReviewAuthority {
            workspace_id: workspace_id.to_string(),
            session,
            generation,
        };
        self.require_detached_review_authority(&authority)?;
        Ok(authority)
    }

    fn require_detached_review_authority(
        &self,
        authority: &DetachedReviewAuthority,
    ) -> Result<(), String> {
        let current = self.authorize_session(
            RendererIdentity::DetachedPiAgent,
            &authority.workspace_id,
            true,
        )?;
        let runtime = current.runtime.lock().unwrap_or_else(|p| p.into_inner());
        if !Arc::ptr_eq(&authority.session, &current)
            || !runtime.attached_views.contains(DETACHED_VIEW_ID)
            || runtime.detached_attachment_generation != authority.generation
        {
            return Err(AUTHORIZATION_ERROR.to_string());
        }
        Ok(())
    }

    fn review_detached_changes(
        &self,
        authority: &DetachedReviewAuthority,
        review: impl FnOnce(&Path) -> Result<Value, String>,
    ) -> Result<Value, String> {
        self.require_detached_review_authority(authority)?;
        let result = review(&authority.session.root)?;
        self.require_detached_review_authority(authority)?;
        Ok(result)
    }

    #[cfg(test)]
    fn detached_changes_review(
        &self,
        renderer: RendererIdentity,
        workspace_id: &str,
        review: impl FnOnce(&Path) -> Result<Value, String>,
    ) -> Result<Value, String> {
        let authority = self.detached_review_authority(renderer, workspace_id)?;
        self.review_detached_changes(&authority, review)
    }

    pub(crate) fn shutdown_all(&self) {
        if !self.shutdown_with_timeout(START_SHUTDOWN_WAIT) {
            eprintln!("Pi shutdown timed out waiting for an in-flight start or attachment");
        }
    }

    fn shutdown_with_timeout(&self, timeout: Duration) -> bool {
        let _shutdown = self
            .start_lifecycle
            .shutdown
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        self.start_lifecycle.close();
        let sessions: Vec<Arc<WorkspaceSession>> = self
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .values()
            .cloned()
            .collect();
        for session in sessions {
            let mut child = {
                let mut runtime = session
                    .runtime
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                runtime.process_generation = runtime.process_generation.saturating_add(1);
                runtime.writer = None;
                runtime.master = None;
                runtime.child.take()
            };
            let failure = child
                .as_mut()
                .and_then(|child| terminate_adopted_pi(child.as_mut()).err());
            let mut runtime = session
                .runtime
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some(error) = failure {
                eprintln!("{error}");
                runtime.process_state = PiProcessState::Failed;
                runtime.last_error = Some(error.clone());
                runtime.child = child;
                push_activity(&mut runtime, "shutdown-failed", error, None);
            } else {
                runtime.process_state = PiProcessState::Stopped;
                runtime.process_id = None;
                runtime.last_error = None;
            }
        }
        self.start_lifecycle.wait_until_idle(timeout)
    }
}

#[derive(Clone)]
struct DetachedReviewAuthority {
    workspace_id: String,
    session: Arc<WorkspaceSession>,
    generation: u64,
}

fn spawn_reader(
    state: PiWorkspaceAgentState,
    session: Arc<WorkspaceSession>,
    generation: u64,
    mut reader: Box<dyn Read + Send>,
    emitter: EventEmitter,
) {
    thread::spawn(move || {
        let mut buffer = [0_u8; 8192];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(length) => {
                    let event = {
                        let mut runtime = session
                            .runtime
                            .lock()
                            .unwrap_or_else(|poisoned| poisoned.into_inner());
                        if runtime.process_generation != generation {
                            return;
                        }
                        append_transcript(&mut runtime, &buffer[..length]);
                        runtime.transcript_sequence = runtime.transcript_sequence.saturating_add(1);
                        runtime.last_activity_at = now_rfc3339();
                        PiWorkspaceAgentOutputEvent {
                            protocol_version: PROTOCOL_VERSION,
                            workspace_id: session.workspace_id.clone(),
                            process_generation: generation,
                            sequence: runtime.transcript_sequence,
                            data_base64: BASE64_STANDARD.encode(&buffer[..length]),
                        }
                    };
                    state.emit_output(&session, &emitter, &event);
                }
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }

        {
            let mut runtime = session
                .runtime
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if runtime.process_generation != generation
                || runtime.process_state == PiProcessState::Stopped
            {
                return;
            }
            runtime.exit_code = runtime
                .child
                .as_mut()
                .and_then(|child| child.try_wait().ok().flatten())
                .map(|status| status.exit_code());
            runtime.process_state = PiProcessState::Exited;
            runtime.process_id = None;
            runtime.writer = None;
            runtime.master = None;
            push_activity(
                &mut runtime,
                "exited",
                "Pi process exited; its deterministic session remains available for restart"
                    .to_string(),
                None,
            );
        }
        state.emit_status(&session, &emitter);
    });
}

fn append_transcript(runtime: &mut SessionRuntime, bytes: &[u8]) {
    if bytes.len() >= TRANSCRIPT_CAP_BYTES {
        runtime.transcript.clear();
        runtime
            .transcript
            .extend(bytes[bytes.len() - TRANSCRIPT_CAP_BYTES..].iter().copied());
        runtime.transcript_truncated = true;
        return;
    }
    let overflow = runtime
        .transcript
        .len()
        .saturating_add(bytes.len())
        .saturating_sub(TRANSCRIPT_CAP_BYTES);
    if overflow > 0 {
        runtime.transcript.drain(..overflow);
        runtime.transcript_truncated = true;
    }
    runtime.transcript.extend(bytes.iter().copied());
}

fn push_activity(
    runtime: &mut SessionRuntime,
    event_type: &str,
    detail: String,
    view_id: Option<String>,
) {
    let timestamp = now_rfc3339();
    runtime.last_activity_at = timestamp.clone();
    runtime.activities.push_back(PiWorkspaceAgentActivity {
        sequence: runtime.next_activity_sequence,
        event_type: event_type.to_string(),
        timestamp,
        detail,
        view_id,
    });
    runtime.next_activity_sequence = runtime.next_activity_sequence.saturating_add(1);
    while runtime.activities.len() > ACTIVITY_CAP {
        runtime.activities.pop_front();
    }
}

fn pty_size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn validate_size(cols: u16, rows: u16) -> Result<(), String> {
    if !(MIN_TERMINAL_DIMENSION..=MAX_TERMINAL_DIMENSION).contains(&cols)
        || !(MIN_TERMINAL_DIMENSION..=MAX_TERMINAL_DIMENSION).contains(&rows)
    {
        return Err(format!(
            "Pi terminal size must be between {MIN_TERMINAL_DIMENSION} and {MAX_TERMINAL_DIMENSION}"
        ));
    }
    Ok(())
}

fn validate_workspace_id(workspace_id: &str) -> Result<(), String> {
    if workspace_id.is_empty()
        || workspace_id.len() > 128
        || !workspace_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
    {
        return Err("Invalid Pi Agent workspace id".to_string());
    }
    Ok(())
}

fn non_empty_workspace_name(workspace_name: &str, workspace_id: &str) -> String {
    let sanitized: String = workspace_name
        .trim()
        .chars()
        .filter(|character| !character.is_control())
        .take(200)
        .collect();
    if sanitized.is_empty() {
        workspace_id.to_string()
    } else {
        sanitized
    }
}

fn terminal_command_error(message: String) -> Value {
    if message == PI_EXECUTABLE_UNAVAILABLE {
        serde_json::json!({ "code": "agentExecutableUnavailable", "message": message })
    } else {
        Value::String(message)
    }
}

#[tauri::command]
pub fn attach_pi_workspace_agent<R: Runtime>(
    workspace_id: String,
    workspace_name: String,
    view_id: String,
    cols: Option<u16>,
    rows: Option<u16>,
    state: State<'_, PiWorkspaceAgentState>,
    webview: Webview<R>,
) -> Result<PiWorkspaceAgentAttachment, Value> {
    let renderer = RendererIdentity::from_window_label(webview.label())?;
    renderer.verify_claimed_view_id(&view_id)?;
    state.attach(
        renderer,
        &workspace_id,
        &workspace_name,
        cols.unwrap_or(DEFAULT_COLS),
        rows.unwrap_or(DEFAULT_ROWS),
        EventEmitter::from_app(webview.app_handle().clone()),
    )
    .map_err(terminal_command_error)
}

#[tauri::command]
pub fn detach_pi_workspace_agent<R: Runtime>(
    workspace_id: String,
    view_id: String,
    expected_attachment_generation: u64,
    state: State<'_, PiWorkspaceAgentState>,
    webview: Webview<R>,
) -> Result<(), String> {
    let renderer = RendererIdentity::from_window_label(webview.label())?;
    renderer.verify_claimed_view_id(&view_id)?;
    state.detach(
        renderer,
        &workspace_id,
        expected_attachment_generation,
        EventEmitter::from_app(webview.app_handle().clone()),
    )
}

#[tauri::command]
pub async fn write_pi_workspace_agent<R: Runtime>(
    workspace_id: String,
    expected_process_generation: u64,
    expected_attachment_generation: u64,
    data_base64: String,
    state: State<'_, PiWorkspaceAgentState>,
    webview: Webview<R>,
) -> Result<(), String> {
    let renderer = RendererIdentity::from_window_label(webview.label())?;
    let pending = input::admit(
        &state,
        renderer,
        &workspace_id,
        expected_process_generation,
        expected_attachment_generation,
    )?;
    if data_base64.len() > input::MAX_BYTES.div_ceil(3) * 4 {
        return Err("Pi terminal input exceeds 64 KiB.".into());
    }
    let data = BASE64_STANDARD
        .decode(data_base64)
        .map_err(|_| "Pi terminal input is not valid base64".to_string())?;
    if data.len() > input::MAX_BYTES {
        return Err("Pi terminal input exceeds 64 KiB.".into());
    }
    let state = state.inner().clone();
    super::blocking::run(move || pending.deliver(&state, &data)).await
}

#[tauri::command]
pub fn resize_pi_workspace_agent<R: Runtime>(
    workspace_id: String,
    cols: u16,
    rows: u16,
    expected_process_generation: u64,
    expected_attachment_generation: u64,
    state: State<'_, PiWorkspaceAgentState>,
    webview: Webview<R>,
) -> Result<(), String> {
    let renderer = RendererIdentity::from_window_label(webview.label())?;
    state.resize(
        renderer,
        &workspace_id,
        expected_process_generation,
        expected_attachment_generation,
        cols,
        rows,
    )
}

#[tauri::command]
pub fn start_pi_workspace_agent<R: Runtime>(
    workspace_id: String,
    cols: Option<u16>,
    rows: Option<u16>,
    expected_process_generation: u64,
    expected_attachment_generation: u64,
    expected_process_state: PiProcessState,
    state: State<'_, PiWorkspaceAgentState>,
    webview: Webview<R>,
) -> Result<PiWorkspaceAgentAttachment, Value> {
    let renderer = RendererIdentity::from_window_label(webview.label())?;
    state.start(
        renderer,
        &workspace_id,
        cols.unwrap_or(DEFAULT_COLS),
        rows.unwrap_or(DEFAULT_ROWS),
        ExpectedStart {
            renderer,
            process_generation: expected_process_generation,
            attachment_generation: expected_attachment_generation,
            process_state: expected_process_state,
            workspace_activation: None,
        },
        EventEmitter::from_app(webview.app_handle().clone()),
    )
    .map_err(terminal_command_error)
}

#[tauri::command]
pub fn stop_pi_workspace_agent<R: Runtime>(
    workspace_id: String,
    confirmed: bool,
    expected_process_generation: u64,
    expected_attachment_generation: u64,
    state: State<'_, PiWorkspaceAgentState>,
    webview: Webview<R>,
) -> Result<PiWorkspaceAgentAttachment, String> {
    let renderer = RendererIdentity::from_window_label(webview.label())?;
    state.stop(
        renderer,
        &workspace_id,
        confirmed,
        expected_process_generation,
        expected_attachment_generation,
        EventEmitter::from_app(webview.app_handle().clone()),
    )
}

#[tauri::command]
pub fn get_pi_workspace_agent_snapshot<R: Runtime>(
    workspace_id: String,
    state: State<'_, PiWorkspaceAgentState>,
    webview: Webview<R>,
) -> Result<PiWorkspaceAgentAttachment, String> {
    let renderer = RendererIdentity::from_window_label(webview.label())?;
    state.snapshot(renderer, &workspace_id)
}

#[tauri::command]
pub fn get_pi_workspace_agent_accessories<R: Runtime>(
    workspace_id: String,
    state: State<'_, PiWorkspaceAgentState>,
    webview: Webview<R>,
) -> Result<PiWorkspaceAgentAccessories, String> {
    let renderer = RendererIdentity::from_window_label(webview.label())?;
    state.accessories(renderer, &workspace_id)
}

#[tauri::command]
pub fn open_pi_workspace_agent_window<R: Runtime>(
    workspace_id: String,
    state: State<'_, PiWorkspaceAgentState>,
    webview: Webview<R>,
) -> Result<PiWorkspaceAgentDetachedBinding, String> {
    let renderer = RendererIdentity::from_window_label(webview.label())?;
    if renderer != RendererIdentity::DockedMain {
        return Err(AUTHORIZATION_ERROR.to_string());
    }
    let requested = state.authorize_session(renderer, &workspace_id, true)?;
    let app = webview.app_handle().clone();
    if let Some(window) = app.get_webview_window(DETACHED_WINDOW_LABEL) {
        window
            .show()
            .and_then(|_| window.set_focus())
            .map_err(|error| format!("Cannot focus detached Pi Agent window: {error}"))?;
        let pinned_id = {
            let mut pinned = state
                .detached_workspace_id
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            pinned
                .get_or_insert_with(|| requested.workspace_id.clone())
                .clone()
        };
        let pinned = state.session(&pinned_id)?;
        if state.detached_workspace().as_deref() != Some(pinned_id.as_str()) {
            return Err(AUTHORIZATION_ERROR.to_string());
        }
        state.authorize_session(renderer, &workspace_id, true)?;
        return Ok(detached_binding(&pinned));
    }

    state.authorize_session(renderer, &workspace_id, true)?;
    *state
        .detached_workspace_id
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(requested.workspace_id.clone());
    let title = format!("Pi Agent — {}", requested.workspace_name);
    WebviewWindowBuilder::new(
        &app,
        DETACHED_WINDOW_LABEL,
        WebviewUrl::App("index.html?view=pi-agent".into()),
    )
    .title(title)
    .inner_size(1100.0, 800.0)
    .min_inner_size(700.0, 500.0)
    .resizable(true)
    .build()
    .map_err(|error| format!("Cannot open detached Pi Agent window: {error}"))?;
    state.authorize_session(renderer, &workspace_id, true)?;
    Ok(detached_binding(&requested))
}

#[tauri::command]
pub fn get_pi_workspace_agent_detached_binding<R: Runtime>(
    state: State<'_, PiWorkspaceAgentState>,
    webview: Webview<R>,
) -> Result<PiWorkspaceAgentDetachedBinding, String> {
    let renderer = RendererIdentity::from_window_label(webview.label())?;
    if renderer != RendererIdentity::DetachedPiAgent {
        return Err(AUTHORIZATION_ERROR.to_string());
    }
    let workspace_id = state
        .detached_workspace()
        .ok_or_else(|| "Detached Pi Agent window has no pinned workspace".to_string())?;
    let session = state.authorize_session(renderer, &workspace_id, false)?;
    if state.detached_workspace().as_deref() != Some(workspace_id.as_str()) {
        return Err(AUTHORIZATION_ERROR.to_string());
    }
    Ok(detached_binding(&session))
}

#[tauri::command]
pub async fn review_detached_pi_changes<R: Runtime>(
    workspace_id: String,
    file_path: String,
    state: State<'_, PiWorkspaceAgentState>,
    webview: Webview<R>,
) -> Result<Value, String> {
    let renderer = RendererIdentity::from_window_label(webview.label())?;
    let authority = state.detached_review_authority(renderer, &workspace_id)?;
    let state = state.inner().clone();
    super::blocking::run(move || {
        state.review_detached_changes(&authority, |root| {
            super::git_diff_review::diff_in_root(root, &file_path)
        })
    })
    .await
}

fn detached_binding(session: &WorkspaceSession) -> PiWorkspaceAgentDetachedBinding {
    PiWorkspaceAgentDetachedBinding {
        protocol_version: PROTOCOL_VERSION,
        workspace_id: session.workspace_id.clone(),
        workspace_name: session.workspace_name.clone(),
    }
}

fn discover_accessories(session: &WorkspaceSession) -> PiWorkspaceAgentAccessories {
    let mut warnings = Vec::new();
    let changes = match discover_changes(&session.root) {
        Ok(changes) => changes,
        Err(error) => {
            warnings.push(error);
            Vec::new()
        }
    };
    let mut resources = match discover_packages(&session.root) {
        Ok(packages) => packages,
        Err(error) => {
            warnings.push(error);
            Vec::new()
        }
    };
    match list_pi_agent_commands_at(session.root.clone()) {
        Ok(response) => resources.extend(command_resources(&response)),
        Err(error) => warnings.push(format!("Pi command discovery unavailable: {error}")),
    }
    resources.sort_by(|left, right| {
        left.kind
            .cmp(&right.kind)
            .then_with(|| left.name.cmp(&right.name))
    });
    resources.dedup_by(|left, right| {
        left.kind == right.kind && left.name == right.name && left.scope == right.scope
    });

    PiWorkspaceAgentAccessories {
        protocol_version: PROTOCOL_VERSION,
        workspace_id: session.workspace_id.clone(),
        changes,
        resources,
        warnings,
    }
}

fn discover_packages(root: &Path) -> Result<Vec<PiWorkspaceAgentResource>, String> {
    let pi = find_workspace_pi(root)?;
    let mut child = Command::new(pi)
        .args(["list", "--no-approve"])
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Cannot list installed Pi packages: {error}"))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Pi package discovery stdout is unavailable".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "Pi package discovery stderr is unavailable".to_string())?;
    let stdout_reader = thread::spawn(move || read_capped(stdout, PACKAGE_OUTPUT_CAP));
    let stderr_reader = thread::spawn(move || read_capped(stderr, PACKAGE_OUTPUT_CAP));
    let deadline = Instant::now() + PACKAGE_DISCOVERY_TIMEOUT;
    let status = loop {
        if let Some(status) = child
            .try_wait()
            .map_err(|error| format!("Cannot poll Pi package discovery: {error}"))?
        {
            break status;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!(
                "Pi package discovery timed out after {} seconds",
                PACKAGE_DISCOVERY_TIMEOUT.as_secs()
            ));
        }
        thread::sleep(Duration::from_millis(20));
    };
    let (stdout, stdout_truncated) = stdout_reader
        .join()
        .map_err(|_| "Pi package stdout reader failed".to_string())??;
    let (stderr, stderr_truncated) = stderr_reader
        .join()
        .map_err(|_| "Pi package stderr reader failed".to_string())??;
    if stdout_truncated || stderr_truncated {
        return Err("Pi package discovery output exceeded its fixed cap".to_string());
    }
    if !status.success() {
        return Err(format!(
            "Pi package discovery failed: {}",
            String::from_utf8_lossy(&stderr).trim()
        ));
    }
    parse_package_list(&String::from_utf8_lossy(&stdout))
}

fn read_capped(mut reader: impl Read, cap: usize) -> Result<(Vec<u8>, bool), String> {
    let mut output = Vec::with_capacity(cap.min(8192));
    let mut buffer = [0_u8; 8192];
    let mut truncated = false;
    loop {
        let length = reader
            .read(&mut buffer)
            .map_err(|error| format!("Cannot read Pi discovery output: {error}"))?;
        if length == 0 {
            break;
        }
        let remaining = cap.saturating_sub(output.len());
        output.extend_from_slice(&buffer[..length.min(remaining)]);
        if length > remaining {
            truncated = true;
        }
    }
    Ok((output, truncated))
}

fn parse_package_list(output: &str) -> Result<Vec<PiWorkspaceAgentResource>, String> {
    let mut resources = Vec::new();
    let mut scope: Option<&str> = None;
    let mut pending_name: Option<String> = None;

    for raw_line in output.lines() {
        let line = raw_line.trim_end();
        match line {
            "User packages:" => {
                scope = Some("user");
                pending_name = None;
            }
            "Project packages:" => {
                scope = Some("project");
                pending_name = None;
            }
            _ if line.starts_with("  ") && !line.starts_with("    ") => {
                pending_name = Some(line.trim().to_string());
            }
            _ if line.starts_with("    ") => {
                if let (Some(package_scope), Some(name)) = (scope, pending_name.take()) {
                    resources.push(PiWorkspaceAgentResource {
                        kind: "package".to_string(),
                        name: name.clone(),
                        scope: package_scope.to_string(),
                        source: Some(name),
                        path: Some(line.trim().to_string()),
                        description: None,
                    });
                }
            }
            _ if line.trim().is_empty() => {}
            _ => {
                pending_name = None;
            }
        }
    }
    if resources.len() > 10_000 {
        return Err("Pi package list exceeded its fixed entry cap".to_string());
    }
    Ok(resources)
}

fn command_resources(response: &Value) -> Vec<PiWorkspaceAgentResource> {
    response
        .get("commands")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|command| {
            let name = command.get("name")?.as_str()?.trim();
            if name.is_empty() {
                return None;
            }
            Some(PiWorkspaceAgentResource {
                kind: "command".to_string(),
                name: name.to_string(),
                scope: "effective".to_string(),
                source: command
                    .get("source")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                path: command
                    .get("path")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                description: command
                    .get("description")
                    .and_then(Value::as_str)
                    .map(str::to_string),
            })
        })
        .take(10_000)
        .collect()
}

fn discover_changes(root: &Path) -> Result<Vec<PiWorkspaceAgentChange>, String> {
    let repository = match Repository::discover(root) {
        Ok(repository) => repository,
        Err(error) if error.code() == git2::ErrorCode::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(format!("Cannot inspect workspace changes: {error}")),
    };
    let workdir = repository
        .workdir()
        .ok_or_else(|| "Workspace changes are unavailable for a bare repository".to_string())?;
    let canonical_workdir = workdir
        .canonicalize()
        .map_err(|error| format!("Cannot resolve Git worktree: {error}"))?;
    let canonical_root = root
        .canonicalize()
        .map_err(|error| format!("Cannot resolve Pi workspace root: {error}"))?;
    let workspace_prefix = canonical_root
        .strip_prefix(&canonical_workdir)
        .map_err(|_| "Discovered Git worktree does not contain the Pi workspace".to_string())?;

    let mut options = StatusOptions::new();
    options
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .renames_head_to_index(true)
        .renames_index_to_workdir(true);
    let statuses = repository
        .statuses(Some(&mut options))
        .map_err(|error| format!("Cannot read workspace Git status: {error}"))?;
    let mut changes = Vec::new();
    for entry in statuses.iter() {
        let Some(repository_path) = entry.path().map(Path::new) else {
            continue;
        };
        let Ok(workspace_path) = repository_path.strip_prefix(workspace_prefix) else {
            continue;
        };
        let path = workspace_path.to_string_lossy().replace('\\', "/");
        if path.is_empty() {
            continue;
        }
        changes.push(PiWorkspaceAgentChange {
            path,
            status: status_label(entry.status()).to_string(),
        });
        if changes.len() >= CHANGE_CAP {
            break;
        }
    }
    changes.sort_by(|left, right| left.path.cmp(&right.path));
    Ok(changes)
}

fn status_label(status: Status) -> &'static str {
    if status.intersects(Status::CONFLICTED) {
        "conflicted"
    } else if status.intersects(Status::WT_NEW | Status::INDEX_NEW) {
        "added"
    } else if status.intersects(Status::WT_DELETED | Status::INDEX_DELETED) {
        "deleted"
    } else if status.intersects(Status::WT_RENAMED | Status::INDEX_RENAMED) {
        "renamed"
    } else if status.intersects(Status::WT_TYPECHANGE | Status::INDEX_TYPECHANGE) {
        "type-changed"
    } else {
        "modified"
    }
}

#[cfg(test)]
mod tests {
    #[cfg(target_os = "linux")]
    mod input;

    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{Duration, Instant};
    use tauri::Listener;

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(1);

    #[derive(Debug, Clone)]
    struct RefusingChild;
    impl portable_pty::ChildKiller for RefusingChild {
        fn kill(&mut self) -> std::io::Result<()> {
            Err(std::io::Error::other("termination refused"))
        }
        fn clone_killer(&self) -> Box<dyn portable_pty::ChildKiller + Send + Sync> {
            Box::new(self.clone())
        }
    }
    impl Child for RefusingChild {
        fn try_wait(&mut self) -> std::io::Result<Option<portable_pty::ExitStatus>> {
            Ok(None)
        }
        fn wait(&mut self) -> std::io::Result<portable_pty::ExitStatus> {
            panic!("a child that refused termination must not be awaited")
        }
        fn process_id(&self) -> Option<u32> {
            Some(12345)
        }
        #[cfg(windows)]
        fn as_raw_handle(&self) -> Option<std::os::windows::io::RawHandle> {
            None
        }
    }

    struct TestDirectory(PathBuf);

    impl TestDirectory {
        fn new(label: &str) -> Self {
            let suffix = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "ide-pi-workspace-agent-{label}-{}-{suffix}",
                std::process::id()
            ));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn wait_until(mut condition: impl FnMut() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            if condition() {
                return;
            }
            thread::sleep(Duration::from_millis(20));
        }
        panic!("condition was not met before timeout");
    }

    type MutableBinding = Arc<Mutex<PiCurrentWorkspaceBinding>>;

    fn test_state(workspace_id: &str, root: &Path) -> (PiWorkspaceAgentState, MutableBinding) {
        let binding = Arc::new(Mutex::new(PiCurrentWorkspaceBinding {
            workspace_id: workspace_id.to_string(),
            workspace_name: workspace_id.to_string(),
            canonical_root: root.to_path_buf(),
            activation_generation: 0,
        }));
        let current = binding.clone();
        (
            PiWorkspaceAgentState {
                sessions: Arc::new(Mutex::new(BTreeMap::new())),
                detached_workspace_id: Arc::new(Mutex::new(None)),
                current_workspace_binding: Arc::new(move || {
                    Ok(current
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner())
                        .clone())
                }),
                start_lifecycle: Arc::default(),
            },
            binding,
        )
    }

    fn set_current(binding: &MutableBinding, workspace_id: &str, root: &Path) {
        let mut current = binding
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let activation_generation = current.activation_generation + 1;
        *current = PiCurrentWorkspaceBinding {
            workspace_id: workspace_id.to_string(),
            canonical_root: root.to_path_buf(),
            workspace_name: workspace_id.to_string(),
            activation_generation,
        };
    }

    fn insert_test_session(
        state: &PiWorkspaceAgentState,
        workspace_id: &str,
        root: &Path,
    ) -> Arc<WorkspaceSession> {
        let session = Arc::new(WorkspaceSession::new(
            workspace_id.to_string(),
            workspace_id.to_string(),
            root.to_path_buf(),
        ));
        state
            .sessions
            .lock()
            .unwrap()
            .insert(workspace_id.to_string(), session.clone());
        session
    }

    fn mark_running(session: &WorkspaceSession) {
        let mut runtime = session.runtime.lock().unwrap();
        runtime.process_state = PiProcessState::Running;
        runtime.process_generation = 1;
    }

    fn authority_app(state: PiWorkspaceAgentState) -> tauri::App<tauri::test::MockRuntime> {
        tauri::test::mock_builder()
            .manage(state)
            .invoke_handler(tauri::generate_handler![
                attach_pi_workspace_agent,
                detach_pi_workspace_agent,
                write_pi_workspace_agent,
                resize_pi_workspace_agent,
                start_pi_workspace_agent,
                stop_pi_workspace_agent,
                get_pi_workspace_agent_snapshot,
                get_pi_workspace_agent_accessories,
                open_pi_workspace_agent_window,
                get_pi_workspace_agent_detached_binding,
                review_detached_pi_changes,
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap()
    }

    fn invoke_from(
        window: &tauri::WebviewWindow<tauri::test::MockRuntime>,
        command: &str,
        body: Value,
    ) -> Result<Value, Value> {
        tauri::test::get_ipc_response(
            window,
            tauri::webview::InvokeRequest {
                cmd: command.into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: body.into(),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.to_string(),
            },
        )
        .map(|response| response.deserialize::<Value>().unwrap())
    }

    fn invoke_snapshot_from(
        window: &tauri::WebviewWindow<tauri::test::MockRuntime>,
        workspace_id: &str,
    ) -> Result<Value, Value> {
        invoke_from(
            window,
            "get_pi_workspace_agent_snapshot",
            serde_json::json!({ "workspaceId": workspace_id }),
        )
    }

    fn assert_denied(result: Result<Value, Value>) {
        let error = result.expect_err("command unexpectedly succeeded");
        assert_eq!(error.as_str(), Some(AUTHORIZATION_ERROR), "{error}");
    }

    #[test]
    fn detached_git_review_rejects_detach_and_reattach_during_read() {
        let fixture = TestDirectory::new("detached-review-reattach");
        let (state, _) = test_state("workspace-a", &fixture.0);
        let session = insert_test_session(&state, "workspace-a", &fixture.0);
        mark_running(&session);
        session
            .runtime
            .lock()
            .unwrap()
            .attached_views
            .insert(DETACHED_VIEW_ID.into());
        *state.detached_workspace_id.lock().unwrap() = Some("workspace-a".into());
        let emitter = EventEmitter::new(|_, _, _| {});
        let result =
            state.detached_changes_review(RendererIdentity::DetachedPiAgent, "workspace-a", |_| {
                state.detach(
                    RendererIdentity::DetachedPiAgent,
                    "workspace-a",
                    0,
                    emitter.clone(),
                )?;
                state.attach(
                    RendererIdentity::DetachedPiAgent,
                    "workspace-a",
                    "A",
                    80,
                    24,
                    emitter,
                )?;
                Ok(serde_json::json!({"kind": "ok"}))
            });
        assert!(
            result.is_err(),
            "a review from the previous attachment must be retired"
        );
        let captured = state
            .detached_review_authority(RendererIdentity::DetachedPiAgent, "workspace-a")
            .unwrap();
        let emitter = EventEmitter::new(|_, _, _| {});
        state
            .detach(
                RendererIdentity::DetachedPiAgent,
                "workspace-a",
                1,
                emitter.clone(),
            )
            .unwrap();
        state
            .attach(
                RendererIdentity::DetachedPiAgent,
                "workspace-a",
                "A",
                80,
                24,
                emitter,
            )
            .unwrap();
        assert!(state
            .review_detached_changes(&captured, |_| {
                panic!("a queued review from the previous attachment must not run")
            })
            .is_err());
        let captured = state
            .detached_review_authority(RendererIdentity::DetachedPiAgent, "workspace-a")
            .unwrap();
        state
            .attach(
                RendererIdentity::DetachedPiAgent,
                "workspace-a",
                "A",
                80,
                24,
                EventEmitter::new(|_, _, _| {}),
            )
            .unwrap();
        assert!(state
            .review_detached_changes(&captured, |_| {
                panic!("a replacement attachment must retire the previous review")
            })
            .is_err());
        let current = state
            .detached_review_authority(RendererIdentity::DetachedPiAgent, "workspace-a")
            .unwrap();
        state
            .attach(
                RendererIdentity::DockedMain,
                "workspace-a",
                "A",
                80,
                24,
                EventEmitter::new(|_, _, _| {}),
            )
            .unwrap();
        assert!(state
            .review_detached_changes(&current, |_| Ok(Value::Null))
            .is_ok());
    }

    #[test]
    fn detached_git_review_rechecks_its_pinned_attached_session() {
        let fixture = TestDirectory::new("detached-review-authority");
        let root_a = fixture.0.join("a");
        let root_b = fixture.0.join("b");
        fs::create_dir_all(&root_a).unwrap();
        fs::create_dir_all(&root_b).unwrap();
        let (state, binding) = test_state("workspace-a", &root_a);
        let a = insert_test_session(&state, "workspace-a", &root_a);
        let b = insert_test_session(&state, "workspace-b", &root_b);
        a.runtime
            .lock()
            .unwrap()
            .attached_views
            .insert(DETACHED_VIEW_ID.into());
        b.runtime
            .lock()
            .unwrap()
            .attached_views
            .insert(DETACHED_VIEW_ID.into());
        *state.detached_workspace_id.lock().unwrap() = Some("workspace-a".into());
        set_current(&binding, "workspace-b", &root_b);
        let review = |root: &Path| Ok(serde_json::json!({"root": root}));
        assert_eq!(
            state
                .detached_changes_review(RendererIdentity::DetachedPiAgent, "workspace-a", review)
                .unwrap()["root"],
            root_a.to_str().unwrap()
        );
        assert!(state
            .detached_changes_review(RendererIdentity::DockedMain, "workspace-a", review)
            .is_err());
        assert!(state
            .detached_changes_review(RendererIdentity::DetachedPiAgent, "workspace-b", review)
            .is_err());
        a.runtime
            .lock()
            .unwrap()
            .attached_views
            .remove(DETACHED_VIEW_ID);
        assert!(state
            .detached_changes_review(RendererIdentity::DetachedPiAgent, "workspace-a", |_| {
                panic!("a detached renderer must attach before accessing a review")
            })
            .is_err());
        a.runtime
            .lock()
            .unwrap()
            .attached_views
            .insert(DETACHED_VIEW_ID.into());
        let detached_during_read =
            state.detached_changes_review(RendererIdentity::DetachedPiAgent, "workspace-a", |_| {
                a.runtime
                    .lock()
                    .unwrap()
                    .attached_views
                    .remove(DETACHED_VIEW_ID);
                Ok(serde_json::json!({"secret": "a"}))
            });
        assert!(detached_during_read.is_err());
        a.runtime
            .lock()
            .unwrap()
            .attached_views
            .insert(DETACHED_VIEW_ID.into());
        let changed_pin =
            state.detached_changes_review(RendererIdentity::DetachedPiAgent, "workspace-a", |_| {
                *state.detached_workspace_id.lock().unwrap() = Some("workspace-b".into());
                Ok(serde_json::json!({"secret": "a"}))
            });
        assert!(changed_pin.is_err());
        *state.detached_workspace_id.lock().unwrap() = Some("workspace-a".into());
        let changed_session =
            state.detached_changes_review(RendererIdentity::DetachedPiAgent, "workspace-a", |_| {
                insert_test_session(&state, "workspace-a", &root_a)
                    .runtime
                    .lock()
                    .unwrap()
                    .attached_views
                    .insert(DETACHED_VIEW_ID.into());
                Ok(serde_json::json!({"secret": "a"}))
            });
        assert!(changed_session.is_err());
    }

    #[test]
    fn detached_git_review_uses_the_pinned_repository() {
        let fixture = TestDirectory::new("detached-review-git");
        let root = fixture.0.join("repo");
        fs::create_dir_all(&root).unwrap();
        let repo = Repository::init(&root).unwrap();
        fs::write(root.join("file.txt"), "baseline\n").unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("file.txt")).unwrap();
        index.write().unwrap();
        let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
        let author = git2::Signature::now("Test", "test@example.invalid").unwrap();
        repo.commit(Some("HEAD"), &author, &author, "baseline", &tree, &[])
            .unwrap();
        fs::write(root.join("file.txt"), "modified\n").unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let session = insert_test_session(&state, "workspace-a", &root);
        session
            .runtime
            .lock()
            .unwrap()
            .attached_views
            .insert(DETACHED_VIEW_ID.into());
        *state.detached_workspace_id.lock().unwrap() = Some("workspace-a".into());
        let result = state
            .detached_changes_review(RendererIdentity::DetachedPiAgent, "workspace-a", |root| {
                super::super::git_diff_review::diff_in_root(root, "file.txt")
            })
            .unwrap();
        assert_eq!(result["kind"], "ok");
        assert!(result.to_string().contains("baseline"));
        assert!(result.to_string().contains("modified"));
        assert_eq!(
            fs::read_to_string(root.join("file.txt")).unwrap(),
            "modified\n"
        );
    }

    struct RecordingWriter(Arc<Mutex<Vec<u8>>>);

    impl Write for RecordingWriter {
        fn write(&mut self, buffer: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(buffer);
            Ok(buffer.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn terminal_write_rejects_an_earlier_process_generation() {
        let fixture = TestDirectory::new("write-generation");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let app = authority_app(state.clone());
        let main = WebviewWindowBuilder::new(&app, MAIN_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let session = insert_test_session(&state, "workspace-a", &root);
        let written = Arc::new(Mutex::new(Vec::new()));
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.process_state = PiProcessState::Running;
            runtime.process_generation = 3;
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
            runtime.writer = Some(Box::new(RecordingWriter(written.clone())));
        }
        let stale = invoke_from(
            &main,
            "write_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "expectedProcessGeneration": 1,
                "expectedAttachmentGeneration": 0,
                "dataBase64": BASE64_STANDARD.encode(b"stale input")
            }),
        );
        assert!(
            stale.is_err(),
            "earlier generation unexpectedly wrote input"
        );
        assert!(written.lock().unwrap().is_empty());
        let legacy = invoke_from(
            &main,
            "write_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "dataBase64": BASE64_STANDARD.encode(b"legacy input")
            }),
        );
        assert!(
            legacy.is_err(),
            "unversioned terminal input must be refused"
        );
        assert!(written.lock().unwrap().is_empty());
        let incomplete = invoke_from(
            &main,
            "write_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "expectedProcessGeneration": 3,
                "dataBase64": BASE64_STANDARD.encode(b"incomplete input")
            }),
        );
        assert!(
            incomplete.is_err(),
            "input without an attachment must be refused"
        );
        assert!(written.lock().unwrap().is_empty());
        invoke_from(
            &main,
            "write_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "expectedProcessGeneration": 3,
                "expectedAttachmentGeneration": 0,
                "dataBase64": BASE64_STANDARD.encode(b"current input")
            }),
        )
        .unwrap();
        assert_eq!(&*written.lock().unwrap(), b"current input");
    }

    #[test]
    fn terminal_stop_rejects_stale_process_and_attachment() {
        let fixture = TestDirectory::new("stop-generation");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let app = authority_app(state.clone());
        let main = WebviewWindowBuilder::new(&app, MAIN_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let session = insert_test_session(&state, "workspace-a", &root);
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.process_state = PiProcessState::Running;
            runtime.process_generation = 3;
            runtime.main_attachment_generation = 2;
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
        }
        for (process, attachment) in [(1, 2), (3, 1)] {
            let result = invoke_from(
                &main,
                "stop_pi_workspace_agent",
                serde_json::json!({
                    "workspaceId": "workspace-a", "confirmed": true,
                    "expectedProcessGeneration": process, "expectedAttachmentGeneration": attachment
                }),
            );
            assert!(
                result.is_err(),
                "a stale confirmation stopped the current process"
            );
            assert_eq!(session.snapshot().process_state, PiProcessState::Running);
        }
        assert!(
            invoke_from(
                &main,
                "stop_pi_workspace_agent",
                serde_json::json!({
                    "workspaceId": "workspace-a", "confirmed": true
                })
            )
            .is_err(),
            "a version 2 stop must be refused"
        );
        assert_eq!(session.snapshot().process_state, PiProcessState::Running);
        invoke_from(
            &main,
            "stop_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "confirmed": true,
                "expectedProcessGeneration": 3, "expectedAttachmentGeneration": 2
            }),
        )
        .unwrap();
        assert_eq!(session.snapshot().process_state, PiProcessState::Stopped);
    }

    #[test]
    fn stale_resize_cannot_change_the_current_pty() {
        let fixture = TestDirectory::new("resize-stale-generation");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let app = authority_app(state.clone());
        let main = WebviewWindowBuilder::new(&app, MAIN_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let session = insert_test_session(&state, "workspace-a", &root);
        let pair = native_pty_system().openpty(pty_size(80, 24)).unwrap();
        let other_root = fixture.0.join("other");
        fs::create_dir_all(&other_root).unwrap();
        let other = insert_test_session(&state, "workspace-b", &other_root);
        other.runtime.lock().unwrap().master = Some(
            native_pty_system()
                .openpty(pty_size(70, 20))
                .unwrap()
                .master,
        );
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.process_state = PiProcessState::Running;
            runtime.process_generation = 3;
            runtime.main_attachment_generation = 2;
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
            runtime.master = Some(pair.master);
        }
        for (process, attachment) in [(2, 2), (3, 1)] {
            let stale = invoke_from(
                &main,
                "resize_pi_workspace_agent",
                serde_json::json!({
                    "workspaceId": "workspace-a", "cols": 100, "rows": 30,
                    "expectedProcessGeneration": process, "expectedAttachmentGeneration": attachment
                }),
            );
            assert!(stale.is_err(), "a stale resize was accepted");
            let runtime = session.runtime.lock().unwrap();
            let size = runtime.master.as_ref().unwrap().get_size().unwrap();
            assert_eq!((size.cols, size.rows), (80, 24));
        }
        assert!(
            invoke_from(
                &main,
                "resize_pi_workspace_agent",
                serde_json::json!({
                    "workspaceId": "workspace-a", "cols": 100, "rows": 30
                })
            )
            .is_err(),
            "a version 5 resize must be refused"
        );
        invoke_from(
            &main,
            "resize_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "cols": 110, "rows": 35,
                "expectedProcessGeneration": 3, "expectedAttachmentGeneration": 2
            }),
        )
        .unwrap();
        let runtime = session.runtime.lock().unwrap();
        let size = runtime.master.as_ref().unwrap().get_size().unwrap();
        assert_eq!((size.cols, size.rows), (110, 35));
        let other_runtime = other.runtime.lock().unwrap();
        let other_size = other_runtime.master.as_ref().unwrap().get_size().unwrap();
        assert_eq!((other_size.cols, other_size.rows), (70, 20));
    }

    #[test]
    fn stale_detach_does_not_remove_a_newer_attachment() {
        let fixture = TestDirectory::new("detach-stale-generation");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let app = authority_app(state.clone());
        let main = WebviewWindowBuilder::new(&app, MAIN_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let session = insert_test_session(&state, "workspace-a", &root);
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.process_state = PiProcessState::Running;
            runtime.process_generation = 3;
            runtime.main_attachment_generation = 2;
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
            runtime.detached_attachment_generation = 4;
            runtime.attached_views.insert(DETACHED_VIEW_ID.to_string());
        }
        let result = invoke_from(
            &main,
            "detach_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "viewId": DOCKED_VIEW_ID, "expectedAttachmentGeneration": 1
            }),
        );
        assert!(result.is_err(), "an old detach was accepted");
        {
            let mut runtime = session.runtime.lock().unwrap();
            assert!(runtime.attached_views.contains(DOCKED_VIEW_ID));
            assert!(runtime.attached_views.contains(DETACHED_VIEW_ID));
            runtime.process_generation = 4;
        }
        assert_eq!(session.snapshot().process_state, PiProcessState::Running);
        assert!(
            invoke_from(
                &main,
                "detach_pi_workspace_agent",
                serde_json::json!({
                    "workspaceId": "workspace-a", "viewId": DOCKED_VIEW_ID
                })
            )
            .is_err(),
            "a version 4 detach must be refused"
        );
        invoke_from(&main, "detach_pi_workspace_agent", serde_json::json!({
            "workspaceId": "workspace-a", "viewId": DOCKED_VIEW_ID, "expectedAttachmentGeneration": 2
        })).unwrap();
        let runtime = session.runtime.lock().unwrap();
        assert!(!runtime.attached_views.contains(DOCKED_VIEW_ID));
        assert!(runtime.attached_views.contains(DETACHED_VIEW_ID));
        assert_eq!(runtime.process_state, PiProcessState::Running);
    }

    #[cfg(unix)]
    #[test]
    fn attach_that_loses_workspace_authority_does_not_leave_a_view_attached() {
        let fixture = TestDirectory::new("attach-stale-workspace");
        let root_a = fixture.0.join("a");
        let root_b = fixture.0.join("b");
        fs::create_dir_all(&root_a).unwrap();
        fs::create_dir_all(&root_b).unwrap();
        let (state, binding) = test_state("workspace-a", &root_a);
        let session = insert_test_session(&state, "workspace-a", &root_a);
        mark_running(&session);
        let current = Command::new("/bin/sleep").arg("30").spawn().unwrap();
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.process_id = Some(current.id());
            runtime.child = Some(Box::new(current));
        }
        let emitter =
            EventEmitter::new(move |_, _, _| set_current(&binding, "workspace-b", &root_b));
        let result = state.attach(
            RendererIdentity::DockedMain,
            "workspace-a",
            "A",
            80,
            24,
            emitter,
        );
        let mut current = session.runtime.lock().unwrap().child.take().unwrap();
        let current_alive = current.try_wait().unwrap().is_none();
        current.kill().unwrap();
        current.wait().unwrap();
        assert!(result.is_err());
        assert!(current_alive, "the already-running process was terminated");
        assert!(
            !session
                .runtime
                .lock()
                .unwrap()
                .attached_views
                .contains(DOCKED_VIEW_ID),
            "a refused attach left a view attached"
        );
        assert_eq!(session.snapshot().process_state, PiProcessState::Running);
    }

    #[test]
    fn stale_attach_cleanup_preserves_a_newer_attachment() {
        let fixture = TestDirectory::new("attach-cleanup-generation");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let session = insert_test_session(&state, "workspace-a", &root);
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.main_attachment_generation = 2;
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
        }
        state.retire_attachment(&session, RendererIdentity::DockedMain, 1);
        assert!(session
            .runtime
            .lock()
            .unwrap()
            .attached_views
            .contains(DOCKED_VIEW_ID));
        state.retire_attachment(&session, RendererIdentity::DockedMain, 2);
        assert!(!session
            .runtime
            .lock()
            .unwrap()
            .attached_views
            .contains(DOCKED_VIEW_ID));
    }

    #[test]
    fn stale_initial_binding_does_not_leave_an_unattached_session() {
        use std::sync::atomic::AtomicUsize;
        let fixture = TestDirectory::new("attach-stale-session");
        let root_a = fixture.0.join("a");
        let root_b = fixture.0.join("b");
        fs::create_dir_all(&root_a).unwrap();
        fs::create_dir_all(&root_b).unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let resolver_calls = calls.clone();
        let state = PiWorkspaceAgentState {
            sessions: Arc::new(Mutex::new(BTreeMap::new())),
            detached_workspace_id: Arc::new(Mutex::new(None)),
            current_workspace_binding: Arc::new(move || {
                let stale = resolver_calls.fetch_add(1, Ordering::SeqCst) >= 3;
                Ok(PiCurrentWorkspaceBinding {
                    workspace_id: if stale { "workspace-b" } else { "workspace-a" }.to_string(),
                    workspace_name: if stale { "B" } else { "A" }.to_string(),
                    canonical_root: if stale {
                        root_b.clone()
                    } else {
                        root_a.clone()
                    },
                    activation_generation: if stale { 1 } else { 0 },
                })
            }),
            start_lifecycle: Arc::default(),
        };
        let result = state.attach(
            RendererIdentity::DockedMain,
            "workspace-a",
            "A",
            80,
            24,
            EventEmitter::new(|_, _, _| {}),
        );
        assert!(result.is_err());
        assert!(
            !state.sessions.lock().unwrap().contains_key("workspace-a"),
            "a failed initial attach left an unused session"
        );
    }

    #[test]
    fn stale_initial_binding_preserves_a_session_another_attach_has_acquired() {
        use std::sync::atomic::AtomicUsize;
        let fixture = TestDirectory::new("attach-session-in-use");
        let root_a = fixture.0.join("a");
        let root_b = fixture.0.join("b");
        fs::create_dir_all(&root_a).unwrap();
        fs::create_dir_all(&root_b).unwrap();
        let sessions: Arc<Mutex<BTreeMap<String, Arc<WorkspaceSession>>>> = Arc::default();
        let other_owner: Arc<Mutex<Option<Arc<WorkspaceSession>>>> = Arc::default();
        let calls = Arc::new(AtomicUsize::new(0));
        let resolver_sessions = sessions.clone();
        let resolver_owner = other_owner.clone();
        let state = PiWorkspaceAgentState {
            sessions,
            detached_workspace_id: Arc::new(Mutex::new(None)),
            current_workspace_binding: Arc::new(move || {
                let stale = calls.fetch_add(1, Ordering::SeqCst) >= 3;
                if stale {
                    *resolver_owner.lock().unwrap() = resolver_sessions
                        .lock()
                        .unwrap()
                        .get("workspace-a")
                        .cloned();
                }
                Ok(PiCurrentWorkspaceBinding {
                    workspace_id: if stale { "workspace-b" } else { "workspace-a" }.to_string(),
                    workspace_name: if stale { "B" } else { "A" }.to_string(),
                    canonical_root: if stale {
                        root_b.clone()
                    } else {
                        root_a.clone()
                    },
                    activation_generation: if stale { 1 } else { 0 },
                })
            }),
            start_lifecycle: Arc::default(),
        };
        let result = state.attach(
            RendererIdentity::DockedMain,
            "workspace-a",
            "A",
            80,
            24,
            EventEmitter::new(|_, _, _| {}),
        );
        assert!(result.is_err());
        let owner = other_owner.lock().unwrap().clone().unwrap();
        assert!(Arc::ptr_eq(
            &owner,
            state.sessions.lock().unwrap().get("workspace-a").unwrap()
        ));
    }

    #[test]
    fn stale_initial_binding_cannot_remove_a_replacement_session() {
        use std::sync::atomic::AtomicUsize;
        let fixture = TestDirectory::new("attach-session-replaced");
        let root_a = fixture.0.join("a");
        let root_b = fixture.0.join("b");
        fs::create_dir_all(&root_a).unwrap();
        fs::create_dir_all(&root_b).unwrap();
        let sessions: Arc<Mutex<BTreeMap<String, Arc<WorkspaceSession>>>> = Arc::default();
        let previous: Arc<Mutex<Option<Arc<WorkspaceSession>>>> = Arc::default();
        let replacement = Arc::new(WorkspaceSession::new(
            "workspace-a".to_string(),
            "A".to_string(),
            root_a.clone(),
        ));
        let resolver_sessions = sessions.clone();
        let resolver_previous = previous.clone();
        let resolver_replacement = replacement.clone();
        let calls = Arc::new(AtomicUsize::new(0));
        let state = PiWorkspaceAgentState {
            sessions,
            detached_workspace_id: Arc::new(Mutex::new(None)),
            current_workspace_binding: Arc::new(move || {
                let stale = calls.fetch_add(1, Ordering::SeqCst) >= 3;
                if stale {
                    *resolver_previous.lock().unwrap() = resolver_sessions
                        .lock()
                        .unwrap()
                        .insert("workspace-a".to_string(), resolver_replacement.clone());
                }
                Ok(PiCurrentWorkspaceBinding {
                    workspace_id: if stale { "workspace-b" } else { "workspace-a" }.to_string(),
                    workspace_name: if stale { "B" } else { "A" }.to_string(),
                    canonical_root: if stale {
                        root_b.clone()
                    } else {
                        root_a.clone()
                    },
                    activation_generation: if stale { 1 } else { 0 },
                })
            }),
            start_lifecycle: Arc::default(),
        };
        let result = state.attach(
            RendererIdentity::DockedMain,
            "workspace-a",
            "A",
            80,
            24,
            EventEmitter::new(|_, _, _| {}),
        );
        assert!(result.is_err());
        assert!(previous.lock().unwrap().is_some());
        assert!(Arc::ptr_eq(
            &replacement,
            state.sessions.lock().unwrap().get("workspace-a").unwrap()
        ));
    }

    #[test]
    fn initial_attach_cleans_up_if_workspace_changes_during_start() {
        let fixture = TestDirectory::new("attach-bootstrap-stale");
        let root_a = fixture.0.join("a");
        let root_b = fixture.0.join("b");
        fs::create_dir_all(&root_a).unwrap();
        fs::create_dir_all(&root_b).unwrap();
        for return_to_a in [false, true] {
            let (state, binding) = test_state("workspace-a", &root_a);
            let event_root_a = root_a.clone();
            let event_root_b = root_b.clone();
            let emitter = EventEmitter::new(move |_, _, event| {
                if event["session"]["processState"] == "starting" {
                    set_current(&binding, "workspace-b", &event_root_b);
                    if return_to_a {
                        set_current(&binding, "workspace-a", &event_root_a);
                    }
                }
            });
            let result = state.attach(
                RendererIdentity::DockedMain,
                "workspace-a",
                "A",
                80,
                24,
                emitter,
            );
            let session = state.session("workspace-a").unwrap();
            let runtime = session.runtime.lock().unwrap();
            assert_eq!(result.unwrap_err(), AUTHORIZATION_ERROR);
            assert_eq!(runtime.process_state, PiProcessState::Failed);
            assert!(runtime.child.is_none());
            assert!(!runtime.attached_views.contains(DOCKED_VIEW_ID));
            assert!(runtime
                .activities
                .iter()
                .any(|entry| entry.event_type == "start-cancelled"));
        }
    }

    #[test]
    fn detached_initial_attach_is_not_retired_by_main_workspace_switch() {
        let fixture = TestDirectory::new("detached-bootstrap");
        let root_a = fixture.0.join("a");
        let root_b = fixture.0.join("b");
        fs::create_dir_all(&root_a).unwrap();
        fs::create_dir_all(&root_b).unwrap();
        let (state, binding) = test_state("workspace-a", &root_a);
        let session = insert_test_session(&state, "workspace-a", &root_a);
        *state.detached_workspace_id.lock().unwrap() = Some("workspace-a".to_string());
        let emitter = EventEmitter::new(move |_, _, event| {
            if event["session"]["processState"] == "starting" {
                set_current(&binding, "workspace-b", &root_b);
            }
        });
        let result = state.attach(
            RendererIdentity::DetachedPiAgent,
            "workspace-a",
            "A",
            80,
            24,
            emitter.clone(),
        );
        let running = session.snapshot();
        let stopped = state.stop(
            RendererIdentity::DetachedPiAgent,
            "workspace-a",
            true,
            running.process_generation,
            1,
            emitter,
        );
        assert!(result.is_ok());
        assert_eq!(running.process_state, PiProcessState::Running);
        assert!(stopped.is_ok());
    }

    #[test]
    fn simultaneous_initial_views_share_one_bootstrap() {
        use std::sync::mpsc;
        let fixture = TestDirectory::new("attach-concurrent-bootstrap");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        insert_test_session(&state, "workspace-a", &root);
        *state.detached_workspace_id.lock().unwrap() = Some("workspace-a".to_string());
        let (started_tx, started_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let release_rx = Arc::new(Mutex::new(release_rx));
        let emitter = EventEmitter::new(move |_, _, event| {
            if event["session"]["processState"] == "starting" {
                started_tx.send(()).unwrap();
                release_rx
                    .lock()
                    .unwrap()
                    .recv_timeout(Duration::from_secs(5))
                    .unwrap();
            }
        });
        let first_state = state.clone();
        let first = thread::spawn(move || {
            first_state.attach(
                RendererIdentity::DockedMain,
                "workspace-a",
                "A",
                80,
                24,
                emitter,
            )
        });
        started_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        let (attempt_tx, attempt_rx) = mpsc::channel();
        let second_state = state.clone();
        let second = thread::spawn(move || {
            attempt_tx.send(()).unwrap();
            second_state.attach(
                RendererIdentity::DetachedPiAgent,
                "workspace-a",
                "A",
                80,
                24,
                EventEmitter::new(|_, _, _| {}),
            )
        });
        attempt_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        release_tx.send(()).unwrap();
        let first = first.join().unwrap();
        let second = second.join().unwrap();
        let session = state.session("workspace-a").unwrap();
        let running = session.snapshot();
        let stopped = state.stop(
            RendererIdentity::DockedMain,
            "workspace-a",
            true,
            running.process_generation,
            1,
            EventEmitter::new(|_, _, _| {}),
        );
        assert!(first.is_ok());
        assert!(second.is_ok());
        assert_eq!(running.process_generation, 1);
        assert_eq!(running.attached_view_count, 2);
        assert!(stopped.is_ok());
    }

    #[test]
    fn terminal_start_rejects_stale_process_and_attachment() {
        let fixture = TestDirectory::new("start-generation");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let app = authority_app(state.clone());
        let main = WebviewWindowBuilder::new(&app, MAIN_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let session = insert_test_session(&state, "workspace-a", &root);
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.process_state = PiProcessState::Stopped;
            runtime.process_generation = 3;
            runtime.main_attachment_generation = 2;
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
        }
        let result = invoke_from(
            &main,
            "start_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "cols": 80, "rows": 24,
                "expectedProcessGeneration": 1, "expectedAttachmentGeneration": 2,
                "expectedProcessState": "stopped"
            }),
        );
        let after = session.snapshot();
        if after.process_state == PiProcessState::Running {
            let _ = state.stop(
                RendererIdentity::DockedMain,
                "workspace-a",
                true,
                after.process_generation,
                2,
                EventEmitter::new(|_, _, _| {}),
            );
        }
        assert!(result.is_err(), "a stale start launched a later process");
        assert_eq!(after.process_state, PiProcessState::Stopped);
        assert_eq!(after.process_generation, 3);
        for (generation, attachment, status) in [(3, 1, "stopped"), (3, 2, "exited")] {
            let refused = invoke_from(
                &main,
                "start_pi_workspace_agent",
                serde_json::json!({
                    "workspaceId": "workspace-a", "cols": 80, "rows": 24,
                    "expectedProcessGeneration": generation, "expectedAttachmentGeneration": attachment,
                    "expectedProcessState": status
                }),
            );
            assert!(refused.is_err());
            assert_eq!(session.snapshot().process_state, PiProcessState::Stopped);
            assert_eq!(session.snapshot().process_generation, 3);
        }
        assert!(invoke_from(
            &main,
            "start_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "cols": 80, "rows": 24
            })
        )
        .is_err());
        let fresh = serde_json::json!({
            "workspaceId": "workspace-a", "cols": 80, "rows": 24,
            "expectedProcessGeneration": 3, "expectedAttachmentGeneration": 2,
            "expectedProcessState": "stopped"
        });
        let started = invoke_from(&main, "start_pi_workspace_agent", fresh.clone());
        let duplicate = invoke_from(&main, "start_pi_workspace_agent", fresh);
        let running = session.snapshot();
        let already_running = invoke_from(
            &main,
            "start_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "cols": 80, "rows": 24,
                "expectedProcessGeneration": running.process_generation, "expectedAttachmentGeneration": 2,
                "expectedProcessState": "running"
            }),
        );
        let stopped = state.stop(
            RendererIdentity::DockedMain,
            "workspace-a",
            true,
            running.process_generation,
            2,
            EventEmitter::new(|_, _, _| {}),
        );
        assert!(started.is_ok());
        assert!(duplicate.is_err());
        assert!(already_running.is_err());
        assert_eq!(running.process_generation, 4);
        assert!(stopped.is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn superseded_pty_spawn_is_reaped_without_touching_the_current_process() {
        let fixture = TestDirectory::new("spawn-superseded");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let session = insert_test_session(&state, "workspace-a", &root);
        let current = Command::new("/bin/sleep").arg("30").spawn().unwrap();
        let current_pid = current.id();
        let pair = native_pty_system().openpty(pty_size(80, 24)).unwrap();
        let mut program = CommandBuilder::new("/bin/sh");
        program.arg("-c");
        program.arg("trap '' HUP; printf READY; while :; do :; done");
        let child = pair.slave.spawn_command(program).unwrap();
        let pid = child.process_id().unwrap() as libc::pid_t;
        let mut reader = pair.master.try_clone_reader().unwrap();
        let mut ready = [0; 5];
        reader.read_exact(&mut ready).unwrap();
        assert_eq!(&ready, b"READY");
        let writer = pair.master.take_writer().unwrap();
        drop(pair.slave);
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.process_generation = 2;
            runtime.process_state = PiProcessState::Running;
            runtime.process_id = Some(current_pid);
            runtime.child = Some(Box::new(current));
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
            runtime.main_attachment_generation = 2;
        }
        let result = state.adopt_started_process(
            &session,
            1,
            None,
            pair.master,
            writer,
            PendingPiChild::new(child),
            Some(pid as u32),
        );
        let old_alive = unsafe { libc::kill(pid, 0) == 0 };
        let mut current = session.runtime.lock().unwrap().child.take().unwrap();
        let current_alive = current.try_wait().unwrap().is_none();
        if old_alive {
            unsafe {
                libc::kill(pid, libc::SIGKILL);
                libc::waitpid(pid, std::ptr::null_mut(), 0);
            }
        }
        current.kill().unwrap();
        current.wait().unwrap();
        assert!(result.is_err());
        assert!(
            !old_alive,
            "the superseded child survived after its handle was dropped"
        );
        assert!(
            current_alive,
            "cleanup touched an unrelated current process"
        );
        assert_eq!(session.snapshot().process_generation, 2);
        assert_eq!(session.snapshot().process_state, PiProcessState::Running);
    }

    #[cfg(unix)]
    #[test]
    fn shutdown_refuses_and_reaps_a_pty_child_not_yet_adopted() {
        let fixture = TestDirectory::new("spawn-after-shutdown");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let session = insert_test_session(&state, "workspace-a", &root);
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.process_generation = 1;
            runtime.process_state = PiProcessState::Starting;
        }
        let pair = native_pty_system().openpty(pty_size(80, 24)).unwrap();
        let mut program = CommandBuilder::new("/bin/sleep");
        program.arg("30");
        let child = pair.slave.spawn_command(program).unwrap();
        let pid = child.process_id().unwrap() as libc::pid_t;
        let writer = pair.master.take_writer().unwrap();
        state.shutdown_all();
        let result = state.adopt_started_process(
            &session,
            1,
            None,
            pair.master,
            writer,
            PendingPiChild::new(child),
            Some(pid as u32),
        );
        if let Some(mut accidentally_adopted) = session.runtime.lock().unwrap().child.take() {
            let _ = accidentally_adopted.kill();
            let _ = accidentally_adopted.wait();
        }
        let alive = unsafe { libc::kill(pid, 0) == 0 };
        if alive {
            unsafe {
                libc::kill(pid, libc::SIGKILL);
                libc::waitpid(pid, std::ptr::null_mut(), 0);
            }
        }
        assert!(
            result.is_err(),
            "shutdown allowed a child to be adopted afterwards"
        );
        assert!(!alive);
    }

    #[cfg(unix)]
    #[test]
    fn shutdown_waits_for_an_inflight_spawn_to_retire_its_child() {
        use std::sync::mpsc;
        let fixture = TestDirectory::new("shutdown-inflight-spawn");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let session = insert_test_session(&state, "workspace-a", &root);
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.process_generation = 1;
            runtime.process_state = PiProcessState::Starting;
        }
        let permit = state.start_lifecycle.begin().unwrap();
        let pair = native_pty_system().openpty(pty_size(80, 24)).unwrap();
        let mut program = CommandBuilder::new("/bin/sleep");
        program.arg("30");
        let child = pair.slave.spawn_command(program).unwrap();
        let pid = child.process_id().unwrap() as libc::pid_t;
        let writer = pair.master.take_writer().unwrap();
        let shutdown_state = state.clone();
        let (finished_tx, finished_rx) = mpsc::channel();
        let shutdown = thread::spawn(move || {
            shutdown_state.shutdown_all();
            finished_tx.send(()).unwrap();
        });
        wait_until(|| state.start_lifecycle.is_closing());
        let returned_early = finished_rx.try_recv().is_ok();
        let rejected_new_start = state.start_lifecycle.begin().is_err();
        let result = state.adopt_started_process(
            &session,
            1,
            None,
            pair.master,
            writer,
            PendingPiChild::new(child),
            Some(pid as u32),
        );
        let alive = unsafe { libc::kill(pid, 0) == 0 };
        if alive {
            unsafe {
                libc::kill(pid, libc::SIGKILL);
                libc::waitpid(pid, std::ptr::null_mut(), 0);
            }
        }
        drop(permit);
        shutdown.join().unwrap();
        assert!(
            !returned_early,
            "shutdown returned while a start still owned a child"
        );
        assert!(rejected_new_start);
        assert!(result.is_err());
        assert!(!alive);
        assert_eq!(session.snapshot().process_state, PiProcessState::Stopped);
    }

    #[cfg(unix)]
    #[test]
    fn shutdown_during_starting_prevents_the_later_spawn() {
        use std::os::unix::fs::PermissionsExt;
        use std::sync::mpsc;
        let fixture = TestDirectory::new("shutdown-before-spawn");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let program = fixture.0.join("pi");
        fs::write(
            &program,
            "#!/bin/sh\nprintf started > spawned-marker\nexec /bin/sleep 30\n",
        )
        .unwrap();
        fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let session = insert_test_session(&state, "workspace-a", &root);
        session
            .runtime
            .lock()
            .unwrap()
            .attached_views
            .insert(DOCKED_VIEW_ID.to_string());
        let (ready_tx, ready_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let release_rx = Arc::new(Mutex::new(release_rx));
        let emitter = EventEmitter::new(move |_, _, event| {
            if event["session"]["processState"] == "starting" {
                ready_tx.send(()).unwrap();
                release_rx
                    .lock()
                    .unwrap()
                    .recv_timeout(Duration::from_secs(5))
                    .unwrap();
            }
        });
        let starting_state = state.clone();
        let starting_session = session.clone();
        let start = thread::spawn(move || {
            starting_state.start_session_with_program(&starting_session, &program, 80, 24, emitter)
        });
        ready_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        let shutdown_state = state.clone();
        let shutdown = thread::spawn(move || shutdown_state.shutdown_all());
        wait_until(|| state.start_lifecycle.is_closing());
        release_tx.send(()).unwrap();
        let result = start.join().unwrap();
        shutdown.join().unwrap();
        assert!(result.is_err());
        assert!(!root.join("spawned-marker").exists());
        assert_eq!(session.snapshot().process_state, PiProcessState::Stopped);
        assert!(state.start_lifecycle.begin().is_err());
    }

    #[test]
    fn shutdown_wait_is_bounded_and_late_starts_are_refused() {
        let lifecycle = Arc::new(PiStartLifecycle::default());
        let permit = lifecycle.begin().unwrap();
        lifecycle.close();
        assert!(!lifecycle.wait_until_idle(Duration::from_millis(20)));
        assert!(lifecycle.begin().is_err());
        drop(permit);
        assert!(lifecycle.wait_until_idle(Duration::from_millis(20)));
    }

    #[test]
    fn shutdown_rejects_a_new_start_at_the_tauri_boundary() {
        let fixture = TestDirectory::new("shutdown-reject-start");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let session = insert_test_session(&state, "workspace-a", &root);
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.main_attachment_generation = 1;
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
        }
        let app = authority_app(state.clone());
        let main = WebviewWindowBuilder::new(&app, MAIN_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        state.shutdown_all();
        let result = invoke_from(
            &main,
            "start_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "cols": 80, "rows": 24,
                "expectedProcessGeneration": session.snapshot().process_generation,
                "expectedAttachmentGeneration": 1, "expectedProcessState": "stopped"
            }),
        );
        assert_eq!(result.unwrap_err().as_str(), Some("Pi is shutting down"));
        assert!(session.runtime.lock().unwrap().child.is_none());
    }

    #[test]
    fn shutdown_uses_the_declared_wait_when_an_operation_stays_pending() {
        let state = PiWorkspaceAgentState::default();
        let permit = state.start_lifecycle.begin().unwrap();
        let started = Instant::now();
        state.shutdown_all();
        let elapsed = started.elapsed();
        drop(permit);
        assert!(elapsed >= START_SHUTDOWN_WAIT.saturating_sub(Duration::from_millis(100)));
        println!("Pi shutdown wait: {} ms", elapsed.as_millis());
        assert!(state.start_lifecycle.begin().is_err());
    }

    #[test]
    fn shutdown_retains_and_reports_a_child_that_refuses_termination() {
        let fixture = TestDirectory::new("shutdown-kill-refused");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let session = insert_test_session(&state, "workspace-a", &root);
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.process_generation = 1;
            runtime.process_state = PiProcessState::Running;
            runtime.process_id = Some(12345);
            runtime.child = Some(Box::new(RefusingChild));
        }
        state.shutdown_all();
        let runtime = session.runtime.lock().unwrap();
        assert_eq!(runtime.process_state, PiProcessState::Failed);
        assert_eq!(runtime.process_id, Some(12345));
        assert!(runtime.child.is_some());
        assert!(runtime
            .last_error
            .as_ref()
            .unwrap()
            .contains("termination refused"));
        assert!(runtime.last_error.as_ref().unwrap().contains("pid 12345"));
        assert!(runtime
            .activities
            .iter()
            .any(|entry| entry.event_type == "shutdown-failed"));
    }

    #[test]
    fn concurrent_shutdown_waits_for_the_first_child_cleanup() {
        use std::sync::mpsc;
        #[derive(Debug, Clone)]
        struct BlockingChild {
            entered: mpsc::Sender<()>,
            release: Arc<Mutex<mpsc::Receiver<()>>>,
        }
        impl portable_pty::ChildKiller for BlockingChild {
            fn kill(&mut self) -> std::io::Result<()> {
                self.entered.send(()).unwrap();
                self.release
                    .lock()
                    .unwrap()
                    .recv_timeout(Duration::from_secs(5))
                    .unwrap();
                Ok(())
            }
            fn clone_killer(&self) -> Box<dyn portable_pty::ChildKiller + Send + Sync> {
                Box::new(self.clone())
            }
        }
        impl Child for BlockingChild {
            fn try_wait(&mut self) -> std::io::Result<Option<portable_pty::ExitStatus>> {
                Ok(None)
            }
            fn wait(&mut self) -> std::io::Result<portable_pty::ExitStatus> {
                Ok(portable_pty::ExitStatus::with_exit_code(0))
            }
            fn process_id(&self) -> Option<u32> {
                None
            }
            #[cfg(windows)]
            fn as_raw_handle(&self) -> Option<std::os::windows::io::RawHandle> {
                None
            }
        }
        let fixture = TestDirectory::new("shutdown-concurrent");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let session = insert_test_session(&state, "workspace-a", &root);
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.process_state = PiProcessState::Running;
            runtime.main_attachment_generation = 1;
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
            runtime.child = Some(Box::new(BlockingChild {
                entered: entered_tx,
                release: Arc::new(Mutex::new(release_rx)),
            }));
        }
        let first_state = state.clone();
        let first = thread::spawn(move || first_state.shutdown_all());
        entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        let generation = session.snapshot().process_generation;
        let stop = state.stop(
            RendererIdentity::DockedMain,
            "workspace-a",
            true,
            generation,
            1,
            EventEmitter::new(|_, _, _| {}),
        );
        let write = state.write(
            RendererIdentity::DockedMain,
            "workspace-a",
            generation,
            1,
            b"input",
        );
        let resize = state.resize(
            RendererIdentity::DockedMain,
            "workspace-a",
            generation,
            1,
            80,
            24,
        );
        let (finished_tx, finished_rx) = mpsc::channel();
        let (attempt_tx, attempt_rx) = mpsc::channel();
        let second_state = state.clone();
        let second = thread::spawn(move || {
            attempt_tx.send(()).unwrap();
            second_state.shutdown_all();
            finished_tx.send(()).unwrap();
        });
        attempt_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        let returned_early = finished_rx.recv_timeout(Duration::from_millis(50)).is_ok();
        release_tx.send(()).unwrap();
        first.join().unwrap();
        second.join().unwrap();
        assert!(!returned_early);
        assert_eq!(stop.unwrap_err(), "Pi is shutting down");
        assert_eq!(write.unwrap_err(), "Pi is shutting down");
        assert_eq!(resize.unwrap_err(), "Pi is shutting down");
        assert_eq!(session.snapshot().process_state, PiProcessState::Stopped);
    }

    #[cfg(unix)]
    #[test]
    fn shutdown_timeout_still_refuses_and_reaps_a_late_spawn() {
        let fixture = TestDirectory::new("shutdown-timeout");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let session = insert_test_session(&state, "workspace-a", &root);
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.process_generation = 1;
            runtime.process_state = PiProcessState::Starting;
        }
        let permit = state.start_lifecycle.begin().unwrap();
        let pair = native_pty_system().openpty(pty_size(80, 24)).unwrap();
        let mut program = CommandBuilder::new("/bin/sleep");
        program.arg("30");
        let child = pair.slave.spawn_command(program).unwrap();
        let pid = child.process_id().unwrap() as libc::pid_t;
        let writer = pair.master.take_writer().unwrap();
        let complete = state.shutdown_with_timeout(Duration::from_millis(20));
        let result = state.adopt_started_process(
            &session,
            1,
            None,
            pair.master,
            writer,
            PendingPiChild::new(child),
            Some(pid as u32),
        );
        let alive = unsafe { libc::kill(pid, 0) == 0 };
        if alive {
            unsafe {
                libc::kill(pid, libc::SIGKILL);
                libc::waitpid(pid, std::ptr::null_mut(), 0);
            }
        }
        drop(permit);
        assert!(!complete);
        assert!(result.is_err());
        assert!(!alive);
        assert!(state.start_lifecycle.begin().is_err());
    }

    #[cfg(unix)]
    #[test]
    fn shutdown_terminates_an_already_adopted_process_and_refuses_reattach() {
        let fixture = TestDirectory::new("shutdown-adopted");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let session = insert_test_session(&state, "workspace-a", &root);
        let child = Command::new("/bin/sleep").arg("30").spawn().unwrap();
        let pid = child.id() as libc::pid_t;
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.process_generation = 1;
            runtime.process_state = PiProcessState::Running;
            runtime.process_id = Some(pid as u32);
            runtime.child = Some(Box::new(child));
        }
        state.shutdown_all();
        let alive = unsafe { libc::kill(pid, 0) == 0 };
        if alive {
            unsafe {
                libc::kill(pid, libc::SIGKILL);
                libc::waitpid(pid, std::ptr::null_mut(), 0);
            }
        }
        assert!(!alive);
        assert!(state
            .attach(
                RendererIdentity::DockedMain,
                "workspace-a",
                "A",
                80,
                24,
                EventEmitter::new(|_, _, _| {})
            )
            .is_err());
        assert_eq!(session.snapshot().process_state, PiProcessState::Stopped);
    }

    #[cfg(unix)]
    #[test]
    fn changed_attachment_or_workspace_refuses_and_reaps_the_unadopted_pty_child() {
        let fixture = TestDirectory::new("spawn-attachment");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        for change_workspace in [false, true] {
            let (state, binding) = test_state("workspace-a", &root);
            let session = insert_test_session(&state, "workspace-a", &root);
            let pair = native_pty_system().openpty(pty_size(80, 24)).unwrap();
            let mut program = CommandBuilder::new("/bin/sleep");
            program.arg("30");
            let child = pair.slave.spawn_command(program).unwrap();
            let pid = child.process_id().unwrap() as libc::pid_t;
            let writer = pair.master.take_writer().unwrap();
            drop(pair.slave);
            {
                let mut runtime = session.runtime.lock().unwrap();
                runtime.process_generation = 5;
                runtime.process_state = PiProcessState::Starting;
                runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
                runtime.main_attachment_generation = if change_workspace { 1 } else { 2 };
            }
            if change_workspace {
                set_current(&binding, "workspace-b", &root);
            }
            let expected = ExpectedStart {
                renderer: RendererIdentity::DockedMain,
                process_generation: 4,
                attachment_generation: 1,
                process_state: PiProcessState::Stopped,
                workspace_activation: None,
            };
            let result = state.adopt_started_process(
                &session,
                5,
                Some(expected),
                pair.master,
                writer,
                PendingPiChild::new(child),
                Some(pid as u32),
            );
            let alive = unsafe { libc::kill(pid, 0) == 0 };
            if alive {
                unsafe {
                    libc::kill(pid, libc::SIGKILL);
                    libc::waitpid(pid, std::ptr::null_mut(), 0);
                }
            }
            assert!(result.is_err());
            assert!(!alive);
            assert_eq!(session.snapshot().process_state, PiProcessState::Failed);
            assert_eq!(session.snapshot().process_generation, 6);
        }
    }

    #[cfg(unix)]
    #[test]
    fn failed_pty_writer_setup_reaps_the_spawned_child() {
        let pair = native_pty_system().openpty(pty_size(80, 24)).unwrap();
        let mut program = CommandBuilder::new("/bin/sleep");
        program.arg("30");
        let child = pair.slave.spawn_command(program).unwrap();
        let pid = child.process_id().unwrap() as libc::pid_t;
        let _occupied_writer = pair.master.take_writer().unwrap();
        let failure = prepare_spawned_process(pair.master, child).err().unwrap();
        let alive = unsafe { libc::kill(pid, 0) == 0 };
        if alive {
            unsafe {
                libc::kill(pid, libc::SIGKILL);
                libc::waitpid(pid, std::ptr::null_mut(), 0);
            }
        }
        assert!(failure.contains("Cannot write Pi pseudoterminal"));
        assert!(!alive);
    }

    #[cfg(unix)]
    #[test]
    fn cancelled_spawn_at_generation_limit_does_not_remain_starting() {
        let fixture = TestDirectory::new("spawn-generation-limit");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let session = insert_test_session(&state, "workspace-a", &root);
        let pair = native_pty_system().openpty(pty_size(80, 24)).unwrap();
        let mut program = CommandBuilder::new("/bin/sleep");
        program.arg("30");
        let child = pair.slave.spawn_command(program).unwrap();
        let pid = child.process_id().unwrap() as libc::pid_t;
        let writer = pair.master.take_writer().unwrap();
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.process_generation = u64::MAX;
            runtime.process_state = PiProcessState::Starting;
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
            runtime.main_attachment_generation = 2;
        }
        let expected = ExpectedStart {
            renderer: RendererIdentity::DockedMain,
            process_generation: u64::MAX - 1,
            attachment_generation: 1,
            process_state: PiProcessState::Stopped,
            workspace_activation: None,
        };
        let result = state.adopt_started_process(
            &session,
            u64::MAX,
            Some(expected),
            pair.master,
            writer,
            PendingPiChild::new(child),
            Some(pid as u32),
        );
        let alive = unsafe { libc::kill(pid, 0) == 0 };
        if alive {
            unsafe {
                libc::kill(pid, libc::SIGKILL);
                libc::waitpid(pid, std::ptr::null_mut(), 0);
            }
        }
        assert!(result.is_err());
        assert!(!alive);
        assert_eq!(session.snapshot().process_state, PiProcessState::Failed);
        assert_eq!(session.snapshot().process_generation, u64::MAX);
    }

    #[test]
    fn failed_spawn_preserves_failed_session_without_a_child() {
        let fixture = TestDirectory::new("spawn-missing");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let session = insert_test_session(&state, "workspace-a", &root);
        let failure = state
            .start_session_with_program(
                &session,
                &fixture.0.join("missing-pi"),
                80,
                24,
                EventEmitter::new(|_, _, _| {}),
            )
            .unwrap_err();
        assert!(failure.contains("Cannot start Pi"));
        assert_eq!(session.snapshot().process_state, PiProcessState::Failed);
        assert!(session.runtime.lock().unwrap().child.is_none());
    }

    #[test]
    fn failed_pending_child_cleanup_is_reported() {
        let fixture = TestDirectory::new("spawn-cleanup-failure");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let session = insert_test_session(&state, "workspace-a", &root);
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.process_generation = 5;
            runtime.process_state = PiProcessState::Starting;
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
            runtime.main_attachment_generation = 2;
        }
        let pair = native_pty_system().openpty(pty_size(80, 24)).unwrap();
        let writer = pair.master.take_writer().unwrap();
        let expected = ExpectedStart {
            renderer: RendererIdentity::DockedMain,
            process_generation: 4,
            attachment_generation: 1,
            process_state: PiProcessState::Stopped,
            workspace_activation: None,
        };
        let failure = state
            .adopt_started_process(
                &session,
                5,
                Some(expected),
                pair.master,
                writer,
                PendingPiChild::new(Box::new(RefusingChild)),
                None,
            )
            .unwrap_err();
        assert!(failure.contains("attachment changed"));
        assert!(failure.contains("termination refused"));
        assert!(failure.contains("pid 12345"));
        let snapshot = session.snapshot();
        assert_eq!(snapshot.process_state, PiProcessState::Failed);
        assert!(snapshot.last_error.unwrap().contains("termination refused"));
        {
            let mut runtime = session.runtime.lock().unwrap();
            runtime.process_generation = 8;
            runtime.process_state = PiProcessState::Running;
        }
        let pair = native_pty_system().openpty(pty_size(80, 24)).unwrap();
        let writer = pair.master.take_writer().unwrap();
        let failure = state
            .adopt_started_process(
                &session,
                7,
                None,
                pair.master,
                writer,
                PendingPiChild::new(Box::new(RefusingChild)),
                Some(12345),
            )
            .unwrap_err();
        assert!(failure.contains("pid 12345"));
        let runtime = session.runtime.lock().unwrap();
        assert_eq!(runtime.process_generation, 8);
        assert_eq!(runtime.process_state, PiProcessState::Running);
        assert!(runtime.activities.iter().any(
            |entry| entry.event_type == "cleanup-failed" && entry.detail.contains("pid 12345")
        ));
    }

    #[test]
    fn terminal_write_rejects_an_earlier_attachment_after_workspace_reuse() {
        let fixture = TestDirectory::new("write-attachment");
        let root_a = fixture.0.join("a");
        let root_b = fixture.0.join("b");
        fs::create_dir_all(&root_a).unwrap();
        fs::create_dir_all(&root_b).unwrap();
        let (state, binding) = test_state("workspace-a", &root_a);
        let app = authority_app(state.clone());
        let main = WebviewWindowBuilder::new(&app, MAIN_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let session = insert_test_session(&state, "workspace-a", &root_a);
        mark_running(&session);
        let written = Arc::new(Mutex::new(Vec::new()));
        session.runtime.lock().unwrap().writer = Some(Box::new(RecordingWriter(written.clone())));
        let emitter = EventEmitter::new(|_, _, _| {});
        state
            .attach(
                RendererIdentity::DockedMain,
                "workspace-a",
                "A",
                80,
                24,
                emitter.clone(),
            )
            .unwrap();
        set_current(&binding, "workspace-b", &root_b);
        state
            .detach(
                RendererIdentity::DockedMain,
                "workspace-a",
                1,
                emitter.clone(),
            )
            .unwrap();
        set_current(&binding, "workspace-a", &root_a);
        state
            .attach(
                RendererIdentity::DockedMain,
                "workspace-a",
                "A",
                80,
                24,
                emitter,
            )
            .unwrap();
        let stale = invoke_from(
            &main,
            "write_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "expectedProcessGeneration": 1,
                "expectedAttachmentGeneration": 1, "dataBase64": BASE64_STANDARD.encode(b"stale input")
            }),
        );
        assert!(
            stale.is_err(),
            "earlier attachment unexpectedly wrote input"
        );
        assert!(written.lock().unwrap().is_empty());
        invoke_from(&main, "write_pi_workspace_agent", serde_json::json!({
            "workspaceId": "workspace-a", "expectedProcessGeneration": 1,
            "expectedAttachmentGeneration": 2, "dataBase64": BASE64_STANDARD.encode(b"current input")
        })).unwrap();
        assert_eq!(&*written.lock().unwrap(), b"current input");
    }

    #[test]
    fn detached_terminal_write_rejects_a_retired_attachment() {
        let fixture = TestDirectory::new("write-detached-attachment");
        let root = fixture.0.join("workspace");
        fs::create_dir_all(&root).unwrap();
        let (state, _) = test_state("workspace-a", &root);
        let app = authority_app(state.clone());
        let detached = WebviewWindowBuilder::new(&app, DETACHED_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let session = insert_test_session(&state, "workspace-a", &root);
        mark_running(&session);
        *state.detached_workspace_id.lock().unwrap() = Some("workspace-a".into());
        let written = Arc::new(Mutex::new(Vec::new()));
        session.runtime.lock().unwrap().writer = Some(Box::new(RecordingWriter(written.clone())));
        let emitter = EventEmitter::new(|_, _, _| {});
        let old = state
            .attach(
                RendererIdentity::DetachedPiAgent,
                "workspace-a",
                "A",
                80,
                24,
                emitter.clone(),
            )
            .unwrap();
        state
            .detach(
                RendererIdentity::DetachedPiAgent,
                "workspace-a",
                old.attachment_generation,
                emitter.clone(),
            )
            .unwrap();
        let current = state
            .attach(
                RendererIdentity::DetachedPiAgent,
                "workspace-a",
                "A",
                80,
                24,
                emitter,
            )
            .unwrap();
        let stale = invoke_from(
            &detached,
            "write_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "expectedProcessGeneration": old.session.process_generation,
                "expectedAttachmentGeneration": old.attachment_generation, "dataBase64": BASE64_STANDARD.encode(b"stale")
            }),
        );
        assert!(stale.is_err());
        assert!(written.lock().unwrap().is_empty());
        invoke_from(&detached, "write_pi_workspace_agent", serde_json::json!({
            "workspaceId": "workspace-a", "expectedProcessGeneration": current.session.process_generation,
            "expectedAttachmentGeneration": current.attachment_generation, "dataBase64": BASE64_STANDARD.encode(b"current")
        })).unwrap();
        assert_eq!(&*written.lock().unwrap(), b"current");
    }

    #[cfg(unix)]
    #[test]
    fn restarted_pty_rejects_input_from_the_previous_process_after_workspace_reuse() {
        use std::os::unix::fs::PermissionsExt;
        let fixture = TestDirectory::new("write-after-restart");
        let root_a = fixture.0.join("a");
        let root_b = fixture.0.join("b");
        fs::create_dir_all(&root_a).unwrap();
        fs::create_dir_all(&root_b).unwrap();
        let helper = fixture.0.join("echo-agent");
        fs::write(
            &helper,
            "#!/bin/sh\nwhile IFS= read -r line; do printf 'RECEIVED:%s\\n' \"$line\"; done\n",
        )
        .unwrap();
        fs::set_permissions(&helper, fs::Permissions::from_mode(0o700)).unwrap();
        let (state, binding) = test_state("workspace-a", &root_a);
        let app = authority_app(state.clone());
        let main = WebviewWindowBuilder::new(&app, MAIN_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let session = insert_test_session(&state, "workspace-a", &root_a);
        let emitter = EventEmitter::new(|_, _, _| {});
        state
            .start_session_with_program(&session, &helper, 80, 24, emitter.clone())
            .unwrap();
        state
            .attach(
                RendererIdentity::DockedMain,
                "workspace-a",
                "A",
                80,
                24,
                emitter.clone(),
            )
            .unwrap();
        let old_generation = session.snapshot().process_generation;
        set_current(&binding, "workspace-b", &root_b);
        state
            .detach(
                RendererIdentity::DockedMain,
                "workspace-a",
                1,
                emitter.clone(),
            )
            .unwrap();
        set_current(&binding, "workspace-a", &root_a);
        state
            .attach(
                RendererIdentity::DockedMain,
                "workspace-a",
                "A",
                80,
                24,
                emitter.clone(),
            )
            .unwrap();
        let old_attachment = invoke_from(
            &main,
            "write_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "expectedProcessGeneration": old_generation,
                "expectedAttachmentGeneration": 1,
                "dataBase64": BASE64_STANDARD.encode(b"STALE-ATTACHMENT\r")
            }),
        );
        let old_attachment_stop = invoke_from(
            &main,
            "stop_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "confirmed": true,
                "expectedProcessGeneration": old_generation, "expectedAttachmentGeneration": 1
            }),
        );
        let old_attachment_resize = invoke_from(
            &main,
            "resize_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "cols": 110, "rows": 35,
                "expectedProcessGeneration": old_generation, "expectedAttachmentGeneration": 1
            }),
        );
        let current_attachment = invoke_from(
            &main,
            "write_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "expectedProcessGeneration": old_generation,
                "expectedAttachmentGeneration": 2,
                "dataBase64": BASE64_STANDARD.encode(b"CURRENT-ATTACHMENT\r")
            }),
        );
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut continuity = String::new();
        while Instant::now() < deadline {
            continuity = String::from_utf8_lossy(
                &session
                    .runtime
                    .lock()
                    .unwrap()
                    .transcript
                    .iter()
                    .copied()
                    .collect::<Vec<_>>(),
            )
            .into_owned();
            if continuity.contains("RECEIVED:CURRENT-ATTACHMENT") {
                break;
            }
            thread::sleep(Duration::from_millis(20));
        }
        state
            .stop(
                RendererIdentity::DockedMain,
                "workspace-a",
                true,
                old_generation,
                2,
                emitter.clone(),
            )
            .unwrap();
        state
            .start_session_with_program(&session, &helper, 80, 24, emitter.clone())
            .unwrap();
        let current_generation = session.snapshot().process_generation;
        let stale = invoke_from(
            &main,
            "write_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "expectedProcessGeneration": old_generation,
                "expectedAttachmentGeneration": 2,
                "dataBase64": BASE64_STANDARD.encode(b"STALE-CANARY\r")
            }),
        );
        let stale_stop = invoke_from(
            &main,
            "stop_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "confirmed": true,
                "expectedProcessGeneration": old_generation, "expectedAttachmentGeneration": 2
            }),
        );
        let stale_resize = invoke_from(
            &main,
            "resize_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "cols": 110, "rows": 35,
                "expectedProcessGeneration": old_generation, "expectedAttachmentGeneration": 2
            }),
        );
        let current_resize = invoke_from(
            &main,
            "resize_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "cols": 95, "rows": 33,
                "expectedProcessGeneration": current_generation, "expectedAttachmentGeneration": 2
            }),
        );
        let current_size = session
            .runtime
            .lock()
            .unwrap()
            .master
            .as_ref()
            .unwrap()
            .get_size()
            .unwrap();
        let current = invoke_from(
            &main,
            "write_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "expectedProcessGeneration": current_generation,
                "expectedAttachmentGeneration": 2,
                "dataBase64": BASE64_STANDARD.encode(b"CURRENT-CANARY\r")
            }),
        );
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut transcript = String::new();
        while Instant::now() < deadline {
            transcript = String::from_utf8_lossy(
                &session
                    .runtime
                    .lock()
                    .unwrap()
                    .transcript
                    .iter()
                    .copied()
                    .collect::<Vec<_>>(),
            )
            .into_owned();
            if transcript.contains("RECEIVED:CURRENT-CANARY") {
                break;
            }
            thread::sleep(Duration::from_millis(20));
        }
        let stale_detach = invoke_from(
            &main,
            "detach_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "viewId": DOCKED_VIEW_ID, "expectedAttachmentGeneration": 1
            }),
        );
        let detached = invoke_from(
            &main,
            "detach_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a", "viewId": DOCKED_VIEW_ID, "expectedAttachmentGeneration": 2
            }),
        );
        let reattached = state.attach(
            RendererIdentity::DockedMain,
            "workspace-a",
            "A",
            80,
            24,
            emitter.clone(),
        );
        let stopped = state.stop(
            RendererIdentity::DockedMain,
            "workspace-a",
            true,
            current_generation,
            3,
            emitter,
        );
        assert!(current_generation > old_generation);
        assert!(old_attachment.is_err());
        assert!(old_attachment_stop.is_err());
        assert!(old_attachment_resize.is_err());
        assert!(current_attachment.is_ok());
        assert!(continuity.contains("RECEIVED:CURRENT-ATTACHMENT"));
        assert!(!continuity.contains("STALE-ATTACHMENT"));
        assert!(stale.is_err());
        assert!(stale_stop.is_err());
        assert!(stale_resize.is_err());
        assert!(current_resize.is_ok());
        assert_eq!((current_size.cols, current_size.rows), (95, 33));
        assert!(stale_detach.is_err());
        assert!(detached.is_ok());
        assert!(reattached.is_ok());
        assert!(current.is_ok());
        assert!(stopped.is_ok());
        assert!(transcript.contains("RECEIVED:CURRENT-CANARY"));
        assert!(!transcript.contains("STALE-CANARY"));
    }

    #[test]
    fn tauri_renderers_cannot_claim_a_retained_session_by_workspace_id() {
        let fixture = TestDirectory::new("renderer-authority");
        let root_a = fixture.0.join("authorized-a");
        let root_b = fixture.0.join("retained-b");
        fs::create_dir_all(&root_a).unwrap();
        fs::create_dir_all(&root_b).unwrap();

        let (state, _binding) = test_state("workspace-a", &root_a);
        let app = authority_app(state.clone());
        let main = WebviewWindowBuilder::new(&app, MAIN_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let detached = WebviewWindowBuilder::new(&app, DETACHED_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let unrelated = WebviewWindowBuilder::new(&app, "unrelated", Default::default())
            .build()
            .unwrap();

        let session_a = insert_test_session(&state, "workspace-a", &root_a);
        let session_b = insert_test_session(&state, "workspace-b", &root_b);
        mark_running(&session_a);
        mark_running(&session_b);
        {
            let mut runtime = session_a.runtime.lock().unwrap();
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
            runtime.attached_views.insert(DETACHED_VIEW_ID.to_string());
            append_transcript(&mut runtime, b"AUTHORIZED-A-OUTPUT");
            runtime.transcript_sequence = 1;
        }
        {
            let mut runtime = session_b.runtime.lock().unwrap();
            // Even matching retained attachment strings cannot override the current binding/pin.
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
            runtime.attached_views.insert(DETACHED_VIEW_ID.to_string());
            append_transcript(&mut runtime, b"RETAINED-B-PRIVATE-OUTPUT");
            runtime.transcript_sequence = 1;
        }
        *state.detached_workspace_id.lock().unwrap() = Some("workspace-a".to_string());

        let main_a = invoke_snapshot_from(&main, "workspace-a").unwrap();
        let detached_a = invoke_snapshot_from(&detached, "workspace-a").unwrap();
        assert_eq!(
            main_a["transcriptBase64"],
            BASE64_STANDARD.encode(b"AUTHORIZED-A-OUTPUT")
        );
        assert_eq!(detached_a["session"]["workspaceId"], "workspace-a");

        assert_denied(invoke_snapshot_from(&main, "workspace-b"));
        assert_denied(invoke_snapshot_from(&detached, "workspace-b"));
        assert_denied(invoke_snapshot_from(&unrelated, "workspace-a"));

        let review = |window: &tauri::WebviewWindow<tauri::test::MockRuntime>, id: &str| {
            invoke_from(
                window,
                "review_detached_pi_changes",
                serde_json::json!({"workspaceId": id, "filePath": "file.txt"}),
            )
        };
        assert_denied(review(&main, "workspace-a"));
        assert_denied(review(&detached, "workspace-b"));
        assert_denied(review(&unrelated, "workspace-a"));
        assert_eq!(
            review(&detached, "workspace-a").unwrap()["kind"],
            "unavailable"
        );

        *state.detached_workspace_id.lock().unwrap() = Some("workspace-b".to_string());
        assert!(invoke_snapshot_from(&detached, "workspace-b").is_ok());
        assert_denied(invoke_snapshot_from(&detached, "workspace-a"));
    }

    #[test]
    fn attachment_sessions_are_rootless_conversation_free_summaries() {
        let fixture = TestDirectory::new("aggregate-root-authority");
        let root_a = fixture.0.join("authorized-a");
        let root_b = fixture.0.join("retained-b-private-root");
        fs::create_dir_all(&root_a).unwrap();
        fs::create_dir_all(&root_b).unwrap();

        let (state, _binding) = test_state("workspace-a", &root_a);
        let session_a = insert_test_session(&state, "workspace-a", &root_a);
        let session_b = insert_test_session(&state, "workspace-b", &root_b);
        mark_running(&session_a);
        mark_running(&session_b);
        session_a
            .runtime
            .lock()
            .unwrap()
            .attached_views
            .insert(DOCKED_VIEW_ID.to_string());
        {
            let mut runtime = session_b.runtime.lock().unwrap();
            append_transcript(&mut runtime, b"RETAINED-B-PRIVATE-OUTPUT");
            runtime.last_error = Some(format!("failed under {}", root_b.display()));
            push_activity(
                &mut runtime,
                "private",
                format!("activity under {}", root_b.display()),
                Some(DETACHED_VIEW_ID.to_string()),
            );
        }

        let response = serde_json::to_value(
            state.attachment_snapshot(&session_a, RendererIdentity::DockedMain),
        )
        .unwrap();
        assert_eq!(
            response["session"]["rootPath"],
            root_a.to_string_lossy().as_ref()
        );
        let retained = response["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|session| session["workspaceId"] == "workspace-b")
            .unwrap();
        let keys = retained
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect::<BTreeSet<_>>();
        assert_eq!(
            keys,
            BTreeSet::from([
                "attachedViewCount",
                "lastActivityAt",
                "processGeneration",
                "processState",
                "sessionId",
                "workspaceId",
                "workspaceName",
            ])
        );
        let serialized = serde_json::to_string(retained).unwrap();
        assert!(!serialized.contains(root_b.to_string_lossy().as_ref()));
        assert!(!serialized.contains("RETAINED-B-PRIVATE-OUTPUT"));
        assert!(!serialized.contains("lastError"));
        assert!(!serialized.contains("activity"));
    }

    #[test]
    fn sensitive_commands_deny_cross_workspace_and_unrelated_renderers() {
        let fixture = TestDirectory::new("command-authority");
        let root_a = fixture.0.join("authorized-a");
        let root_b = fixture.0.join("retained-b");
        fs::create_dir_all(&root_a).unwrap();
        fs::create_dir_all(&root_b).unwrap();
        let (state, _binding) = test_state("workspace-a", &root_a);
        let app = authority_app(state.clone());
        let main = WebviewWindowBuilder::new(&app, MAIN_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let detached = WebviewWindowBuilder::new(&app, DETACHED_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let unrelated = WebviewWindowBuilder::new(&app, "unrelated", Default::default())
            .build()
            .unwrap();

        let session_a = insert_test_session(&state, "workspace-a", &root_a);
        let session_b = insert_test_session(&state, "workspace-b", &root_b);
        mark_running(&session_a);
        mark_running(&session_b);
        {
            let mut runtime = session_a.runtime.lock().unwrap();
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
            runtime.attached_views.insert(DETACHED_VIEW_ID.to_string());
            append_transcript(&mut runtime, b"A-AUTHORIZED-TRANSCRIPT");
        }
        let recorded_input = Arc::new(Mutex::new(Vec::new()));
        {
            let mut runtime = session_b.runtime.lock().unwrap();
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
            runtime.attached_views.insert(DETACHED_VIEW_ID.to_string());
            runtime.writer = Some(Box::new(RecordingWriter(recorded_input.clone())));
            append_transcript(&mut runtime, b"B-PRIVATE-TRANSCRIPT");
            runtime.last_error = Some(format!("private failure at {}", root_b.display()));
        }
        *state.detached_workspace_id.lock().unwrap() = Some("workspace-a".to_string());
        let generation_b = session_b.snapshot().process_generation;

        assert_denied(invoke_snapshot_from(&main, "workspace-b"));
        assert_denied(invoke_from(
            &main,
            "get_pi_workspace_agent_accessories",
            serde_json::json!({ "workspaceId": "workspace-b" }),
        ));
        assert_denied(invoke_from(
            &main,
            "write_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-b",
                "expectedProcessGeneration": 1,
                "expectedAttachmentGeneration": 1,
                "dataBase64": BASE64_STANDARD.encode(b"FORBIDDEN-INPUT")
            }),
        ));
        assert_denied(invoke_from(
            &main,
            "resize_pi_workspace_agent",
            serde_json::json!({ "workspaceId": "workspace-b", "cols": 90, "rows": 30,
                "expectedProcessGeneration": 1, "expectedAttachmentGeneration": 1 }),
        ));
        assert_denied(invoke_from(
            &main,
            "start_pi_workspace_agent",
            serde_json::json!({ "workspaceId": "workspace-b", "cols": 90, "rows": 30,
                "expectedProcessGeneration": 1, "expectedAttachmentGeneration": 1, "expectedProcessState": "stopped" }),
        ));
        assert_denied(invoke_from(
            &main,
            "stop_pi_workspace_agent",
            serde_json::json!({ "workspaceId": "workspace-b", "confirmed": true, "expectedProcessGeneration": 1, "expectedAttachmentGeneration": 1 }),
        ));
        assert_denied(invoke_from(
            &main,
            "open_pi_workspace_agent_window",
            serde_json::json!({ "workspaceId": "workspace-b" }),
        ));
        assert_denied(invoke_from(
            &detached,
            "write_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-b",
                "expectedProcessGeneration": 1,
                "expectedAttachmentGeneration": 1,
                "dataBase64": BASE64_STANDARD.encode(b"FORBIDDEN-DETACHED-INPUT")
            }),
        ));
        assert_denied(invoke_from(
            &detached,
            "stop_pi_workspace_agent",
            serde_json::json!({ "workspaceId": "workspace-b", "confirmed": true, "expectedProcessGeneration": 1, "expectedAttachmentGeneration": 1 }),
        ));
        assert_denied(invoke_from(
            &unrelated,
            "get_pi_workspace_agent_accessories",
            serde_json::json!({ "workspaceId": "workspace-a" }),
        ));
        assert_denied(invoke_from(
            &detached,
            "open_pi_workspace_agent_window",
            serde_json::json!({ "workspaceId": "workspace-a" }),
        ));
        assert_denied(invoke_from(
            &main,
            "get_pi_workspace_agent_detached_binding",
            serde_json::json!({}),
        ));
        assert_denied(invoke_from(
            &unrelated,
            "get_pi_workspace_agent_detached_binding",
            serde_json::json!({}),
        ));
        assert_eq!(
            invoke_from(
                &detached,
                "get_pi_workspace_agent_detached_binding",
                serde_json::json!({}),
            )
            .unwrap()["workspaceId"],
            "workspace-a"
        );
        assert_eq!(
            invoke_from(
                &main,
                "open_pi_workspace_agent_window",
                serde_json::json!({ "workspaceId": "workspace-a" }),
            )
            .unwrap()["workspaceId"],
            "workspace-a"
        );

        assert!(recorded_input.lock().unwrap().is_empty());
        assert_eq!(session_b.snapshot().process_state, PiProcessState::Running);
        assert_eq!(session_b.snapshot().process_generation, generation_b);
        let authorized = invoke_snapshot_from(&main, "workspace-a").unwrap();
        assert_eq!(
            authorized["session"]["rootPath"],
            root_a.to_string_lossy().as_ref()
        );
        assert_eq!(
            authorized["transcriptBase64"],
            BASE64_STANDARD.encode(b"A-AUTHORIZED-TRANSCRIPT")
        );
    }

    #[test]
    fn forged_view_ids_are_denied_and_stale_detach_removes_only_the_derived_attachment() {
        let fixture = TestDirectory::new("view-authority");
        let root_a = fixture.0.join("a");
        let root_b = fixture.0.join("b");
        fs::create_dir_all(&root_a).unwrap();
        fs::create_dir_all(&root_b).unwrap();
        let (state, binding) = test_state("workspace-a", &root_a);
        let app = authority_app(state.clone());
        let main = WebviewWindowBuilder::new(&app, MAIN_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let detached = WebviewWindowBuilder::new(&app, DETACHED_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let unrelated = WebviewWindowBuilder::new(&app, "unrelated", Default::default())
            .build()
            .unwrap();
        let session_a = insert_test_session(&state, "workspace-a", &root_a);
        mark_running(&session_a);
        *state.detached_workspace_id.lock().unwrap() = Some("workspace-a".to_string());

        assert_denied(invoke_from(
            &main,
            "attach_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a",
                "workspaceName": "Workspace A",
                "viewId": DETACHED_VIEW_ID,
                "cols": 80,
                "rows": 24
            }),
        ));
        assert_denied(invoke_from(
            &detached,
            "attach_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a",
                "workspaceName": "Workspace A",
                "viewId": DOCKED_VIEW_ID,
                "cols": 80,
                "rows": 24
            }),
        ));
        assert_denied(invoke_from(
            &unrelated,
            "attach_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a",
                "workspaceName": "Workspace A",
                "viewId": DOCKED_VIEW_ID,
                "cols": 80,
                "rows": 24
            }),
        ));
        assert!(session_a.runtime.lock().unwrap().attached_views.is_empty());

        {
            let mut runtime = session_a.runtime.lock().unwrap();
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
            runtime.attached_views.insert(DETACHED_VIEW_ID.to_string());
        }
        set_current(&binding, "workspace-b", &root_b);
        assert_denied(invoke_from(
            &main,
            "detach_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a",
                "viewId": DETACHED_VIEW_ID,
                "expectedAttachmentGeneration": 0
            }),
        ));
        assert!(session_a
            .runtime
            .lock()
            .unwrap()
            .attached_views
            .contains(DOCKED_VIEW_ID));

        assert!(invoke_from(
            &main,
            "detach_pi_workspace_agent",
            serde_json::json!({ "workspaceId": "workspace-a", "viewId": DOCKED_VIEW_ID, "expectedAttachmentGeneration": 0 }),
        )
        .is_ok());
        {
            let runtime = session_a.runtime.lock().unwrap();
            assert!(!runtime.attached_views.contains(DOCKED_VIEW_ID));
            assert!(runtime.attached_views.contains(DETACHED_VIEW_ID));
        }
        assert_eq!(session_a.snapshot().process_state, PiProcessState::Running);
        assert_denied(invoke_snapshot_from(&main, "workspace-a"));
        assert!(invoke_snapshot_from(&detached, "workspace-a").is_ok());

        assert!(invoke_from(
            &detached,
            "detach_pi_workspace_agent",
            serde_json::json!({ "workspaceId": "workspace-a", "viewId": DETACHED_VIEW_ID, "expectedAttachmentGeneration": 0 }),
        )
        .is_ok());
        assert!(session_a.runtime.lock().unwrap().attached_views.is_empty());
        assert_eq!(session_a.snapshot().process_state, PiProcessState::Running);
        assert_denied(invoke_snapshot_from(&detached, "workspace-a"));
        assert_denied(invoke_from(
            &detached,
            "write_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a",
                "expectedProcessGeneration": 1,
                "expectedAttachmentGeneration": 1,
                "dataBase64": BASE64_STANDARD.encode(b"DETACH-GRANTS-NO-INPUT")
            }),
        ));
        assert_denied(invoke_from(
            &detached,
            "stop_pi_workspace_agent",
            serde_json::json!({ "workspaceId": "workspace-a", "confirmed": true, "expectedProcessGeneration": 1, "expectedAttachmentGeneration": 1 }),
        ));
    }

    #[test]
    fn docked_and_detached_a_b_a_lifecycle_preserves_hidden_running_sessions() {
        let fixture = TestDirectory::new("mock-lifecycle");
        let root_a = fixture.0.join("a");
        let root_b = fixture.0.join("b");
        fs::create_dir_all(&root_a).unwrap();
        fs::create_dir_all(&root_b).unwrap();
        let (state, binding) = test_state("workspace-a", &root_a);
        let app = authority_app(state.clone());
        let main = WebviewWindowBuilder::new(&app, MAIN_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let detached = WebviewWindowBuilder::new(&app, DETACHED_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let session_a = insert_test_session(&state, "workspace-a", &root_a);
        let session_b = insert_test_session(&state, "workspace-b", &root_b);
        mark_running(&session_a);
        mark_running(&session_b);
        *state.detached_workspace_id.lock().unwrap() = Some("workspace-a".to_string());

        let attach = |window: &tauri::WebviewWindow<tauri::test::MockRuntime>,
                      workspace_id: &str,
                      view_id: &str| {
            invoke_from(
                window,
                "attach_pi_workspace_agent",
                serde_json::json!({
                    "workspaceId": workspace_id,
                    "workspaceName": workspace_id,
                    "viewId": view_id,
                    "cols": 80,
                    "rows": 24
                }),
            )
        };
        assert!(attach(&main, "workspace-a", DOCKED_VIEW_ID).is_ok());
        assert!(attach(&detached, "workspace-a", DETACHED_VIEW_ID).is_ok());
        assert!(invoke_snapshot_from(&main, "workspace-a").is_ok());
        assert!(invoke_snapshot_from(&detached, "workspace-a").is_ok());

        set_current(&binding, "workspace-b", &root_b);
        assert_denied(invoke_snapshot_from(&main, "workspace-a"));
        assert_denied(invoke_from(
            &main,
            "write_pi_workspace_agent",
            serde_json::json!({
                "workspaceId": "workspace-a",
                "expectedProcessGeneration": 1,
                "expectedAttachmentGeneration": 1,
                "dataBase64": BASE64_STANDARD.encode(b"DENIED-AFTER-SWITCH")
            }),
        ));
        assert!(invoke_from(
            &main,
            "detach_pi_workspace_agent",
            serde_json::json!({ "workspaceId": "workspace-a", "viewId": DOCKED_VIEW_ID, "expectedAttachmentGeneration": 1 }),
        )
        .is_ok());
        assert_eq!(session_a.snapshot().process_state, PiProcessState::Running);
        assert!(invoke_snapshot_from(&detached, "workspace-a").is_ok());

        let attached_b = attach(&main, "workspace-b", DOCKED_VIEW_ID).unwrap();
        assert_eq!(attached_b["session"]["workspaceId"], "workspace-b");
        assert_eq!(attached_b["sessions"].as_array().unwrap().len(), 2);
        assert!(invoke_snapshot_from(&main, "workspace-b").is_ok());

        set_current(&binding, "workspace-a", &root_a);
        assert!(invoke_from(
            &main,
            "detach_pi_workspace_agent",
            serde_json::json!({ "workspaceId": "workspace-b", "viewId": DOCKED_VIEW_ID, "expectedAttachmentGeneration": 1 }),
        )
        .is_ok());
        assert_eq!(session_b.snapshot().process_state, PiProcessState::Running);
        assert!(attach(&main, "workspace-a", DOCKED_VIEW_ID).is_ok());
        assert!(invoke_snapshot_from(&main, "workspace-a").is_ok());
        assert!(invoke_snapshot_from(&detached, "workspace-a").is_ok());
        assert_eq!(session_a.snapshot().process_state, PiProcessState::Running);
        assert_eq!(session_b.snapshot().process_state, PiProcessState::Running);
    }

    #[test]
    fn output_and_root_bearing_status_are_targeted_without_broadcast() {
        let fixture = TestDirectory::new("targeted-events");
        let root_a = fixture.0.join("a-private-root");
        let root_b = fixture.0.join("b-private-root");
        fs::create_dir_all(&root_a).unwrap();
        fs::create_dir_all(&root_b).unwrap();
        let (state, binding) = test_state("workspace-a", &root_a);
        let app = authority_app(state.clone());
        let main = WebviewWindowBuilder::new(&app, MAIN_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let detached = WebviewWindowBuilder::new(&app, DETACHED_WINDOW_LABEL, Default::default())
            .build()
            .unwrap();
        let unrelated = WebviewWindowBuilder::new(&app, "unrelated", Default::default())
            .build()
            .unwrap();
        let session_a = insert_test_session(&state, "workspace-a", &root_a);
        mark_running(&session_a);
        {
            let mut runtime = session_a.runtime.lock().unwrap();
            runtime.attached_views.insert(DOCKED_VIEW_ID.to_string());
            runtime.attached_views.insert(DETACHED_VIEW_ID.to_string());
        }
        *state.detached_workspace_id.lock().unwrap() = Some("workspace-a".to_string());

        let received = Arc::new(Mutex::new(Vec::<String>::new()));
        for (label, window) in [
            (MAIN_WINDOW_LABEL, &main),
            (DETACHED_WINDOW_LABEL, &detached),
            ("unrelated", &unrelated),
        ] {
            for event in [
                PI_WORKSPACE_AGENT_OUTPUT_EVENT,
                PI_WORKSPACE_AGENT_STATUS_EVENT,
            ] {
                let received = received.clone();
                window.listen(event, move |_| {
                    received.lock().unwrap().push(format!("{label}:{event}"));
                });
            }
        }
        for event in [
            PI_WORKSPACE_AGENT_OUTPUT_EVENT,
            PI_WORKSPACE_AGENT_STATUS_EVENT,
        ] {
            let received = received.clone();
            app.listen(event, move |_| {
                received.lock().unwrap().push(format!("app:{event}"));
            });
        }

        let emitter = EventEmitter::from_app(app.handle().clone());
        let output = PiWorkspaceAgentOutputEvent {
            protocol_version: PROTOCOL_VERSION,
            workspace_id: "workspace-a".to_string(),
            process_generation: 1,
            sequence: 1,
            data_base64: BASE64_STANDARD.encode(b"PRIVATE-OUTPUT"),
        };
        state.emit_output(&session_a, &emitter, &output);
        state.emit_status(&session_a, &emitter);
        let first = received.lock().unwrap().clone();
        assert_eq!(
            first.iter().cloned().collect::<BTreeSet<_>>(),
            BTreeSet::from([
                format!("{MAIN_WINDOW_LABEL}:{PI_WORKSPACE_AGENT_OUTPUT_EVENT}"),
                format!("{MAIN_WINDOW_LABEL}:{PI_WORKSPACE_AGENT_STATUS_EVENT}"),
                format!("{DETACHED_WINDOW_LABEL}:{PI_WORKSPACE_AGENT_OUTPUT_EVENT}"),
                format!("{DETACHED_WINDOW_LABEL}:{PI_WORKSPACE_AGENT_STATUS_EVENT}"),
            ])
        );
        assert!(!first.iter().any(|entry| entry.starts_with("unrelated:")));
        assert!(!first.iter().any(|entry| entry.starts_with("app:")));

        set_current(&binding, "workspace-b", &root_b);
        state.emit_output(&session_a, &emitter, &output);
        assert_eq!(received.lock().unwrap().len(), first.len() + 1);
        assert_eq!(
            received.lock().unwrap().last().map(String::as_str),
            Some("pi-agent:pi-workspace-agent-output")
        );

        session_a
            .runtime
            .lock()
            .unwrap()
            .attached_views
            .remove(DETACHED_VIEW_ID);
        let before = received.lock().unwrap().len();
        state.emit_status(&session_a, &emitter);
        assert_eq!(received.lock().unwrap().len(), before);
    }

    #[test]
    fn parses_all_packages_even_when_they_have_no_command() {
        let resources = parse_package_list(
            "User packages:\n  skills/multi-agent\n    /home/u/.pi/agent/skills/multi-agent\n  npm:no-command\n    /home/u/.pi/agent/npm/node_modules/no-command\nProject packages:\n  local/project-resource\n    /workspace/.pi/project-resource\n",
        )
        .unwrap();

        assert_eq!(resources.len(), 3);
        assert_eq!(resources[1].name, "npm:no-command");
        assert_eq!(resources[1].scope, "user");
        assert_eq!(resources[2].scope, "project");
    }

    #[cfg(unix)]
    #[test]
    fn workspace_a_b_a_sessions_are_isolated_and_detach_does_not_stop_them() {
        use std::os::unix::fs::PermissionsExt;

        let fixture = TestDirectory::new("continuity");
        let root_a = fixture.0.join("a");
        let root_b = fixture.0.join("b");
        fs::create_dir_all(&root_a).unwrap();
        fs::create_dir_all(&root_b).unwrap();
        let helper = fixture.0.join("fake-pi");
        fs::write(
            &helper,
            "#!/bin/sh\nprintf 'READY:%s\\n' \"$PWD\"\nwhile IFS= read -r line; do printf 'ECHO:%s:%s\\n' \"$PWD\" \"$line\"; done\n",
        )
        .unwrap();
        let mut permissions = fs::metadata(&helper).unwrap().permissions();
        permissions.set_mode(0o700);
        fs::set_permissions(&helper, permissions).unwrap();

        let (state, _binding) = test_state("workspace-a", &root_a);
        let session_a = insert_test_session(&state, "workspace-a", &root_a);
        let session_b = insert_test_session(&state, "workspace-b", &root_b);
        let events = Arc::new(Mutex::new(Vec::<(String, String, Value)>::new()));
        let captured = events.clone();
        let emitter = EventEmitter::new(move |target, name, payload| {
            captured
                .lock()
                .unwrap()
                .push((target.to_string(), name.to_string(), payload));
        });

        state
            .start_session_with_program(&session_a, &helper, 80, 24, emitter.clone())
            .unwrap();
        state
            .start_session_with_program(&session_b, &helper, 80, 24, emitter.clone())
            .unwrap();
        session_a
            .runtime
            .lock()
            .unwrap()
            .attached_views
            .insert(DOCKED_VIEW_ID.to_string());
        session_b
            .runtime
            .lock()
            .unwrap()
            .attached_views
            .insert(DETACHED_VIEW_ID.to_string());
        *state.detached_workspace_id.lock().unwrap() = Some("workspace-b".to_string());

        state
            .write(
                RendererIdentity::DockedMain,
                "workspace-a",
                session_a.snapshot().process_generation,
                0,
                b"A-only\r",
            )
            .unwrap();
        state
            .write(
                RendererIdentity::DetachedPiAgent,
                "workspace-b",
                session_b.snapshot().process_generation,
                0,
                b"B-only\r",
            )
            .unwrap();
        wait_until(|| {
            let events = events.lock().unwrap();
            let mut observed = String::new();
            for (_, name, payload) in events.iter() {
                if name != PI_WORKSPACE_AGENT_OUTPUT_EVENT {
                    continue;
                }
                if let Some(encoded) = payload.get("dataBase64").and_then(Value::as_str) {
                    if let Ok(bytes) = BASE64_STANDARD.decode(encoded) {
                        observed.push_str(&String::from_utf8_lossy(&bytes));
                    }
                }
            }
            observed.contains("A-only") && observed.contains("B-only")
        });

        assert_eq!(
            state
                .stop(
                    RendererIdentity::DockedMain,
                    "workspace-a",
                    false,
                    session_a.snapshot().process_generation,
                    0,
                    emitter.clone(),
                )
                .unwrap_err(),
            "Stopping Pi requires explicit confirmation"
        );
        state
            .detach(
                RendererIdentity::DockedMain,
                "workspace-a",
                0,
                emitter.clone(),
            )
            .unwrap();
        assert_eq!(session_a.snapshot().process_state, PiProcessState::Running);
        assert_eq!(
            state
                .stop(
                    RendererIdentity::DockedMain,
                    "workspace-a",
                    true,
                    session_a.snapshot().process_generation,
                    0,
                    emitter.clone(),
                )
                .unwrap_err(),
            AUTHORIZATION_ERROR
        );
        let a_attachment = state.attachment_snapshot(&session_a, RendererIdentity::DockedMain);
        let a_transcript = BASE64_STANDARD
            .decode(a_attachment.transcript_base64)
            .unwrap();
        let a_text = String::from_utf8_lossy(&a_transcript);
        assert!(a_text.contains("A-only"));
        assert!(!a_text.contains("B-only"));

        session_a
            .runtime
            .lock()
            .unwrap()
            .attached_views
            .insert(DOCKED_VIEW_ID.to_string());
        state
            .stop(
                RendererIdentity::DockedMain,
                "workspace-a",
                true,
                session_a.snapshot().process_generation,
                0,
                emitter.clone(),
            )
            .unwrap();
        assert_eq!(session_a.snapshot().process_state, PiProcessState::Stopped);
        assert_eq!(session_b.snapshot().process_state, PiProcessState::Running);

        let deterministic_session_id = session_a.session_id.clone();
        state
            .start_session_with_program(&session_a, &helper, 80, 24, emitter.clone())
            .unwrap();
        assert_eq!(session_a.snapshot().process_state, PiProcessState::Running);
        assert_eq!(session_a.session_id, deterministic_session_id);
        assert_eq!(session_b.snapshot().process_state, PiProcessState::Running);
        state.shutdown_all();
    }

    #[test]
    fn transcript_is_bounded_to_one_mebibyte() {
        let mut runtime = SessionRuntime {
            process_state: PiProcessState::Running,
            process_generation: 1,
            process_id: None,
            exit_code: None,
            started_at: None,
            last_activity_at: now_rfc3339(),
            last_error: None,
            master: None,
            writer: None,
            input_lane: Arc::default(),
            child: None,
            attached_views: BTreeSet::new(),
            main_attachment_generation: 0,
            detached_attachment_generation: 0,
            transcript: VecDeque::new(),
            transcript_sequence: 0,
            transcript_truncated: false,
            activities: VecDeque::new(),
            next_activity_sequence: 1,
        };
        append_transcript(&mut runtime, &vec![b'a'; TRANSCRIPT_CAP_BYTES + 12]);
        assert_eq!(runtime.transcript.len(), TRANSCRIPT_CAP_BYTES);
        assert!(runtime.transcript_truncated);
    }
}
