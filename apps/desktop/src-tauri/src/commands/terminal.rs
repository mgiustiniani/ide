//! Workspace-owned interactive shell sessions. Browser renderers have no process authority.
use super::workspace_registry::{
    current_workspace_binding_at, with_root_activation, CurrentWorkspaceBinding,
};
use crate::{app_config::workspace_registry_path, workspace::workspace_root};
use serde::{Deserialize, Serialize};
use tauri::{Manager, Runtime};
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
pub mod conversation_history;
#[cfg(target_os = "linux")]
mod harness;
mod local_models;
pub mod model_presets;
#[cfg(target_os = "linux")]
mod pi_profile;
#[cfg(target_os = "linux")]
mod session_directory;

#[derive(Clone, Default)]
pub struct WorkspaceTerminalState {
    #[cfg(target_os = "linux")]
    sessions: linux::Sessions,
}
impl WorkspaceTerminalState {
    pub fn shutdown_all(&self) {
        #[cfg(target_os = "linux")]
        self.sessions.shutdown_all();
    }
}
#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Context {
    workspace_id: String,
    generation: u64,
    client_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StartRequest {
    context: Context,
    trusted: bool,
    cwd: String,
    shell: Option<String>,
    harness: Option<TerminalHarness>,
    harness_discovery_id: Option<String>,
    local_model: Option<local_models::LocalModelProfile>,
    launch_id: Option<String>,
    recovery_id: Option<String>,
    cols: u16,
    rows: u16,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CancelLaunchRequest {
    context: Context,
    launch_id: String,
    recovery_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionRequest {
    context: Context,
    session_id: String,
    cursor: u64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WriteRequest {
    session: SessionRequest,
    data_base64: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResizeRequest {
    session: SessionRequest,
    cols: u16,
    rows: u16,
}
#[derive(Clone, Copy, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
enum TerminalHarness {
    Antigravity,
    Codex,
    Pi,
    PiLocalModel,
}
#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
enum HarnessConfiguration {
    LocalModel,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HarnessCapability {
    id: TerminalHarness,
    label: &'static str,
    discovery_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    configuration: Option<HarnessConfiguration>,
    #[serde(skip_serializing_if = "Option::is_none")]
    conversation_history: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    conversation_follow_up: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    conversation_start: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelCatalogRequest {
    context: Context,
    port: u16,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelCatalog {
    workspace_id: String,
    generation: u64,
    client_id: String,
    port: u16,
    models: Vec<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    workspace_id: String,
    generation: u64,
    client_id: String,
    available: bool,
    default_shell: Option<String>,
    harnesses: Vec<HarnessCapability>,
    reason: Option<String>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    workspace_id: String,
    generation: u64,
    client_id: String,
    session_id: String,
    state: String,
    pid: u32,
    shell: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    harness: Option<TerminalHarness>,
    cwd: String,
    cols: u16,
    rows: u16,
    data_base64: String,
    first_cursor: u64,
    next_cursor: u64,
    end_cursor: u64,
    reset: bool,
    exit_code: Option<u32>,
    error: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteResult {
    workspace_id: String,
    generation: u64,
    client_id: String,
    session_id: String,
    accepted_bytes: usize,
}
fn authorize<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    context: &Context,
) -> Result<CurrentWorkspaceBinding, String> {
    if window.label() != "main"
        || context.generation == 0
        || context.generation > 9_007_199_254_740_991
        || context.client_id.is_empty()
        || context.client_id.len() > 128
    {
        return Err("Terminal workspace authority is unavailable.".into());
    }
    let binding = current_workspace_binding_at(&workspace_root()?, &workspace_registry_path()?)?;
    if binding.workspace_id != context.workspace_id {
        return Err("The terminal request belongs to a different workspace.".into());
    }
    Ok(binding)
}

#[cfg(target_os = "linux")]
fn model_authority<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    context: &Context,
) -> Result<(CurrentWorkspaceBinding, u64), String> {
    let binding = authorize(window, context)?;
    window.state::<WorkspaceTerminalState>().sessions.require_owner(&binding, context)?;
    Ok((binding, super::workspace_registry::active_workspace_generation()))
}

#[cfg(target_os = "linux")]
async fn capture_model_authority<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    context: &Context,
) -> Result<(CurrentWorkspaceBinding, u64), String> {
    let (window, context) = (window.clone(), context.clone());
    super::blocking::run(move || with_root_activation(|| model_authority(&window, &context))).await
}

#[tauri::command]
pub async fn get_workspace_terminal_models<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    request: ModelCatalogRequest,
) -> Result<ModelCatalog, String> {
    #[cfg(target_os = "linux")]
    {
        let expected = capture_model_authority(&window, &request.context).await?;
        let models = local_models::discover(request.port).await?;
        if capture_model_authority(&window, &request.context).await? != expected {
            return Err("The workspace changed during model discovery.".into());
        }
        let Context { workspace_id, generation, client_id } = request.context;
        Ok(ModelCatalog { workspace_id, generation, client_id, port: request.port, models })
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (window, request);
        Err("Local model terminals are unavailable on this platform.".into())
    }
}
#[tauri::command]
pub async fn get_workspace_terminal_capabilities<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    request: Context,
    refresh: Option<bool>,
) -> Result<Capabilities, String> {
    super::blocking::run(move || {
        with_root_activation(|| {
            let binding = authorize(&window, &request)?;
            #[cfg(target_os = "linux")]
            let (shell, harnesses) = {
                let state = window.state::<WorkspaceTerminalState>();
                let sessions = &state.sessions;
                if refresh != Some(true) {
                    sessions.claim(binding.clone(), &request)?;
                }
                if linux::process_handles_available() {
                    (linux::default_shell().ok(), sessions.discover_harnesses(&binding, &request)?)
                } else {
                    sessions.require_owner(&binding, &request)?;
                    (None, Vec::new())
                }
            };
            #[cfg(not(target_os = "linux"))]
            let (shell, harnesses): (Option<String>, Vec<HarnessCapability>) = {
                let _ = (binding, refresh);
                (None, Vec::new())
            };
            let available = shell.is_some() || !harnesses.is_empty();
            let reason = if !available {
                Some(
                    "Interactive workspace terminals require Linux process handles and an available shell or supported agent harness.".into(),
                )
            } else {
                None
            };
            Ok(Capabilities {
                workspace_id: request.workspace_id,
                generation: request.generation,
                client_id: request.client_id,
                available,
                default_shell: shell,
                harnesses,
                reason,
            })
        })
    })
    .await
}
#[tauri::command]
pub async fn reattach_workspace_terminals<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    request: Context,
) -> Result<Vec<Snapshot>, String> {
    super::blocking::run(move || {
        with_root_activation(|| {
            let binding = authorize(&window, &request)?;
            #[cfg(target_os = "linux")]
            return window
                .state::<WorkspaceTerminalState>()
                .sessions
                .reattach(binding, &request);
            #[cfg(not(target_os = "linux"))]
            {
                let _ = (binding, request);
                Ok(Vec::new())
            }
        })
    })
    .await
}
#[tauri::command]
pub async fn start_workspace_terminal<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    request: StartRequest,
) -> Result<Snapshot, String> {
    #[cfg(target_os = "linux")]
    let expected = match (
        request.harness.and_then(TerminalHarness::configuration),
        request.local_model.as_ref(),
    ) {
        (Some(HarnessConfiguration::LocalModel), Some(profile)) if request.trusted && request.shell.is_none() => {
            profile.validate()?;
            let authority = capture_model_authority(&window, &request.context).await?;
            if !local_models::discover(profile.port).await?.contains(&profile.model_id) {
                return Err("The selected model is no longer available at the local endpoint.".into());
            }
            Some(authority)
        }
        (Some(HarnessConfiguration::LocalModel), _) | (_, Some(_)) =>
            return Err("A configured agent requires a selected local model and workspace terminal trust.".into()),
        (_, None) => None,
    };
    super::blocking::run(move || {
        with_root_activation(|| {
            let binding = authorize(&window, &request.context)?;
            #[cfg(target_os = "linux")]
            {
                if let Some(expected) = expected {
                    if model_authority(&window, &request.context)? != expected {
                        return Err("The workspace changed before starting the configured agent.".into());
                    }
                }
                return window.state::<WorkspaceTerminalState>().sessions.start(binding, request);
            }
            #[cfg(not(target_os = "linux"))]
            {
                let _ = (binding, request);
                Err("Interactive workspace terminals are unavailable on this platform.".into())
            }
        })
    })
    .await
}
#[tauri::command]
pub async fn cancel_workspace_terminal_launch<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    request: CancelLaunchRequest,
) -> Result<(), String> {
    super::blocking::run(move || {
        with_root_activation(|| {
            let binding = authorize(&window, &request.context)?;
            #[cfg(target_os = "linux")]
            return window
                .state::<WorkspaceTerminalState>()
                .sessions
                .cancel_launch(&binding, &request);
            #[cfg(not(target_os = "linux"))]
            {
                let _ = (binding, request);
                Err("Interactive workspace terminals are unavailable on this platform.".into())
            }
        })
    })
    .await
}
#[tauri::command]
pub async fn read_workspace_terminal<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    request: SessionRequest,
) -> Result<Snapshot, String> {
    super::blocking::run(move || {
        #[cfg(target_os = "linux")]
        return window.state::<WorkspaceTerminalState>().sessions.read_authorized(
            &request,
            || authorize(&window, &request.context),
        );
        #[cfg(not(target_os = "linux"))]
        {
            with_root_activation(|| {
                let binding = authorize(&window, &request.context)?;
                let _ = (binding, request);
                Err("Interactive workspace terminals are unavailable on this platform.".into())
            })
        }
    })
    .await
}
#[tauri::command]
pub async fn write_workspace_terminal<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    request: WriteRequest,
) -> Result<WriteResult, String> {
    super::blocking::run(move || {
        with_root_activation(|| {
            let binding = authorize(&window, &request.session.context)?;
            #[cfg(target_os = "linux")]
            return window
                .state::<WorkspaceTerminalState>()
                .sessions
                .write(&binding, &request);
            #[cfg(not(target_os = "linux"))]
            {
                let _ = (binding, request);
                Err("Interactive workspace terminals are unavailable on this platform.".into())
            }
        })
    })
    .await
}
#[tauri::command]
pub async fn resize_workspace_terminal<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    request: ResizeRequest,
) -> Result<Snapshot, String> {
    super::blocking::run(move || {
        with_root_activation(|| {
            let binding = authorize(&window, &request.session.context)?;
            #[cfg(target_os = "linux")]
            return window
                .state::<WorkspaceTerminalState>()
                .sessions
                .resize(&binding, &request);
            #[cfg(not(target_os = "linux"))]
            {
                let _ = (binding, request);
                Err("Interactive workspace terminals are unavailable on this platform.".into())
            }
        })
    })
    .await
}
#[tauri::command]
pub async fn stop_workspace_terminal<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    request: SessionRequest,
) -> Result<Snapshot, String> {
    super::blocking::run(move || {
        with_root_activation(|| {
            let binding = authorize(&window, &request.context)?;
            #[cfg(target_os = "linux")]
            return window
                .state::<WorkspaceTerminalState>()
                .sessions
                .stop(&binding, &request);
            #[cfg(not(target_os = "linux"))]
            {
                let _ = (binding, request);
                Err("Interactive workspace terminals are unavailable on this platform.".into())
            }
        })
    })
    .await
}
#[tauri::command]
pub async fn close_workspace_terminal<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    request: SessionRequest,
) -> Result<(), String> {
    super::blocking::run(move || {
        with_root_activation(|| {
            let binding = authorize(&window, &request.context)?;
            #[cfg(target_os = "linux")]
            return window
                .state::<WorkspaceTerminalState>()
                .sessions
                .close(&binding, &request);
            #[cfg(not(target_os = "linux"))]
            {
                let _ = (binding, request);
                Err("Interactive workspace terminals are unavailable on this platform.".into())
            }
        })
    })
    .await
}
