use std::collections::BTreeSet;
use std::fs;
use std::hash::Hasher;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};

pub mod folder;
mod marker;

// Root transitions remain serialized even though their filesystem/process work
// now runs outside the native UI thread.
static ROOT_ACTIVATION: std::sync::Mutex<()> = std::sync::Mutex::new(());
static ACTIVE_WORKSPACE_GENERATION: AtomicU64 = AtomicU64::new(0);
// Every attempted transition invalidates prior authority, including a failed switch.
static WORKSPACE_AUTHORITY_REVISION: AtomicU64 = AtomicU64::new(0);
const MAX_SAFE_AUTHORITY_REVISION: u64 = 9_007_199_254_740_991;

pub(super) fn workspace_authority_revision() -> u64 {
    WORKSPACE_AUTHORITY_REVISION.load(Ordering::Acquire)
}

fn begin_workspace_authority_transition() {
    let _ = WORKSPACE_AUTHORITY_REVISION.fetch_update(
        Ordering::AcqRel,
        Ordering::Acquire,
        |revision| Some(next_workspace_authority_revision(revision)),
    );
}

fn next_workspace_authority_revision(revision: u64) -> u64 {
    if revision < MAX_SAFE_AUTHORITY_REVISION {
        revision + 1
    } else {
        u64::MAX
    }
}

// The only caller is the Linux MongoDB metadata supervisor, so the helper follows its gate.
#[cfg(all(test, feature = "mongodb-metadata", target_os = "linux"))]
pub(super) fn begin_workspace_authority_transition_for_test() {
    begin_workspace_authority_transition();
}

pub(super) fn active_workspace_generation() -> u64 {
    ACTIVE_WORKSPACE_GENERATION.load(Ordering::Acquire)
}

fn advance_active_workspace_generation() {
    let _ = ACTIVE_WORKSPACE_GENERATION.fetch_update(
        Ordering::AcqRel,
        Ordering::Acquire,
        |generation| Some(generation.saturating_add(1)),
    );
}

fn record_workspace_activation<T>(result: Result<T, String>) -> Result<T, String> {
    if result.is_ok() {
        advance_active_workspace_generation();
    }
    result
}

pub(super) fn with_root_activation<T>(
    work: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let _activation = ROOT_ACTIVATION
        .lock()
        .map_err(|_| "Workspace activation state is unavailable.".to_owned())?;
    work()
}

#[cfg(test)]
pub(super) fn root_activation_is_locked() -> bool {
    ROOT_ACTIVATION.try_lock().is_err()
}

#[cfg(test)]
pub(super) fn advance_workspace_generation_for_test() {
    advance_active_workspace_generation();
}

use crate::app_config::{now_rfc3339, workspace_registry_path, write_json_pretty};
use crate::workspace::{
    ensure_within_root, set_workspace_root_override, workspace_root,
    workspace_root_override_current, WORKSPACE_ROOT_ENV,
};

pub const WORKSPACE_MARKER_FOLDER: &str = ".ide";
pub const WORKSPACE_MARKER_FILE: &str = "workspace.json";
pub const WORKSPACE_REGISTRY_VERSION: u8 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceMarker {
    pub id: String,
    pub path: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInfo {
    pub id: String,
    pub name: String,
    pub root_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub marker_folder: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_opened_at: Option<String>,
}

/// Ephemeral evidence returned only by a successful native activation, never from the registry.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceActivation {
    #[serde(flatten)]
    workspace: WorkspaceInfo,
    #[serde(skip_serializing_if = "Option::is_none")]
    authority_revision: Option<u64>,
}

fn workspace_activation_result(
    result: Result<WorkspaceInfo, String>,
) -> Result<WorkspaceActivation, String> {
    let workspace = record_workspace_activation(result)?;
    let revision = workspace_authority_revision();
    Ok(WorkspaceActivation {
        workspace,
        authority_revision: (revision > 0 && revision <= MAX_SAFE_AUTHORITY_REVISION)
            .then_some(revision),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRegistry {
    pub version: u8,
    pub workspaces: Vec<WorkspaceInfo>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_workspace_id: Option<String>,
}

impl Default for WorkspaceRegistry {
    fn default() -> Self {
        Self {
            version: WORKSPACE_REGISTRY_VERSION,
            workspaces: Vec::new(),
            current_workspace_id: None,
        }
    }
}

#[tauri::command]
pub async fn ensure_current_workspace<R: Runtime>(
    app: AppHandle<R>,
) -> Result<WorkspaceActivation, String> {
    super::blocking::run(move || {
        with_root_activation(|| {
            begin_workspace_authority_transition();
            retire_saved_c_symbols(&app);
            retire_workspace_databases(&app)?;
            let result = ensure_current_workspace_impl(
                &app.state::<crate::commands::xcom2_native_activation::Xcom2NativeActivationState>(
                ),
            );
            workspace_activation_result(result)
        })
    })
    .await
}

fn resolve_initial_workspace_root_with(
    override_root: Option<PathBuf>,
    env_is_set: bool,
    registry_path: &Path,
    fallback: impl FnOnce() -> Result<PathBuf, String>,
) -> Result<PathBuf, String> {
    if let Some(root) = override_root {
        return Ok(root);
    }
    if env_is_set {
        return fallback();
    }
    if let Ok(registry) = read_registry_at(registry_path) {
        if let Some(current_id) = registry.current_workspace_id.as_deref() {
            if let Some(entry) = registry
                .workspaces
                .iter()
                .find(|ws| ws.id == current_id)
            {
                if let Ok(canonical) = Path::new(&entry.root_path).canonicalize() {
                    if canonical.is_dir() {
                        return Ok(canonical);
                    }
                }
            }
        }
    }
    fallback()
}

fn resolve_initial_workspace_root(registry_path: &Path) -> Result<PathBuf, String> {
    resolve_initial_workspace_root_with(
        workspace_root_override_current(),
        std::env::var_os(WORKSPACE_ROOT_ENV).is_some(),
        registry_path,
        workspace_root,
    )
}

fn ensure_current_workspace_impl(
    xcom2_activation: &crate::commands::xcom2_native_activation::Xcom2NativeActivationState,
) -> Result<WorkspaceInfo, String> {
    use crate::commands::xcom2_native_activation::ActivationRevocationCode;

    xcom2_activation.revoke(ActivationRevocationCode::WorkspaceActivationStarted);
    let result = (|| {
        let registry_path = workspace_registry_path()?;
        let root = resolve_initial_workspace_root(&registry_path)?;
        ensure_current_workspace_at_with(root, &registry_path, set_workspace_root_override)
    })();
    if result.is_err() {
        xcom2_activation.revoke(ActivationRevocationCode::WorkspaceActivationFailed);
    }
    result
}

fn ensure_current_workspace_at_with<F>(
    root: PathBuf,
    registry_path: &Path,
    activate_workspace: F,
) -> Result<WorkspaceInfo, String>
where
    F: FnOnce(PathBuf) -> Result<(), String>,
{
    // Treat initial discovery as the same authorization boundary as a switch: marker and registry
    // persistence must both succeed before native commands are authorized for this root.
    let workspace = ensure_workspace_at(&root, registry_path)?;
    activate_workspace(root)?;
    Ok(workspace)
}

#[tauri::command]
pub fn list_workspaces() -> Result<WorkspaceRegistry, String> {
    let registry_path = workspace_registry_path()?;
    read_registry_at(&registry_path)
}

#[tauri::command]
pub async fn switch_workspace<R: Runtime>(
    workspace_id: String,
    app: AppHandle<R>,
) -> Result<WorkspaceActivation, String> {
    super::blocking::run(move || {
        with_root_activation(|| {
            transition_workspace(&app, |registry| switch_workspace_at(&workspace_id, registry))
        })
    })
    .await
}

fn retire_saved_c_symbols<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = app.try_state::<super::refactorkit_daemon::c_symbol_query::SavedCSymbolState>() {
        state.retire_document();
    }
    if let Some(state) = app.try_state::<super::refactorkit_daemon::c_symbol_query::rename::SavedCRenameState>() {
        state.retire();
    }
}

#[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
fn retire_mongodb_metadata<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    if let Some(mongo) =
        app.try_state::<super::mongodb_metadata_supervisor::lifecycle::MongoMetadataLifecycle>()
    {
        if mongo.retire().is_err() {
            let _ = mongo.shutdown();
            return Err(
                "MongoDB metadata service could not retire its workspace authority.".into(),
            );
        }
    }
    Ok(())
}

fn retire_workspace_databases<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    if let Some(database) =
        app.try_state::<super::java_database::session::JavaDatabaseSessionState>()
    {
        database.transition_allowed()?;
        database.shutdown_all();
    }
    if let Some(keys) = app.try_state::<super::key_value_database::KeyValueDatabaseState>() {
        keys.retire_all()?;
    }
    #[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
    retire_mongodb_metadata(app)?;
    Ok(())
}

/// Replace the active workspace while holding the root activation lock.
fn transition_workspace<R: Runtime>(
    app: &AppHandle<R>,
    activate: impl FnOnce(&Path) -> Result<WorkspaceInfo, String>,
) -> Result<WorkspaceActivation, String> {
    use super::{
        dap_debugger::DapDebuggerState, editor_recovery::EditorRecoveryState,
        java_execution::JavaExecutionState, polyglot_execution::PolyglotExecutionState,
        refactorkit_daemon::{RefactorKitDaemonState, SavedSnapshotSemanticState},
        terminal::WorkspaceTerminalState,
        xcom2_native_activation::{ActivationRevocationCode, Xcom2NativeActivationState},
    };

    begin_workspace_authority_transition();
    retire_saved_c_symbols(app);
    retire_workspace_databases(app)?;
    let xcom2_activation = app.state::<Xcom2NativeActivationState>();
    xcom2_activation.revoke(ActivationRevocationCode::WorkspaceSwitchStarted);
    let result = workspace_registry_path().and_then(|registry| {
        // Retire ongoing work before publishing authorization for a different root.
        app.state::<JavaExecutionState>().shutdown_all();
        app.state::<PolyglotExecutionState>().shutdown_all();
        app.state::<DapDebuggerState>().shutdown_all();
        app.state::<WorkspaceTerminalState>().shutdown_all();
        app.state::<EditorRecoveryState>().shutdown_all();
        app.state::<RefactorKitDaemonState>().shutdown_all();
        app.state::<SavedSnapshotSemanticState>().shutdown_all();
        activate(&registry)
    });
    if result.is_err() {
        xcom2_activation.revoke(ActivationRevocationCode::WorkspaceActivationFailed);
    }
    workspace_activation_result(result)
}

pub(crate) fn switch_workspace_at(
    workspace_id: &str,
    registry_path: &Path,
) -> Result<WorkspaceInfo, String> {
    switch_workspace_at_with(workspace_id, registry_path, set_workspace_root_override)
}

fn switch_workspace_at_with<F>(
    workspace_id: &str,
    registry_path: &Path,
    activate_workspace: F,
) -> Result<WorkspaceInfo, String>
where
    F: FnOnce(PathBuf) -> Result<(), String>,
{
    let registry = read_registry_at(registry_path)?;
    let workspace = registry
        .workspaces
        .iter()
        .find(|workspace| workspace.id == workspace_id)
        .ok_or_else(|| format!("Workspace is not registered: {workspace_id}"))?;

    let root = Path::new(&workspace.root_path)
        .canonicalize()
        .map_err(|e| {
            format!(
                "Cannot resolve registered workspace root '{}': {e}",
                workspace.root_path
            )
        })?;
    if !root.is_dir() {
        return Err(format!(
            "Registered workspace root is not a directory: {}",
            root.display()
        ));
    }

    // Complete marker and registry authorization before changing the process-wide root. A failed
    // switch must leave native commands authorized for the workspace still shown by the frontend.
    let workspace = ensure_workspace_at(&root, registry_path)?;
    activate_workspace(root)?;
    Ok(workspace)
}

pub(crate) fn ensure_workspace_at(
    root: &Path,
    registry_path: &Path,
) -> Result<WorkspaceInfo, String> {
    let root = root
        .canonicalize()
        .map_err(|e| format!("Cannot resolve workspace root '{}': {e}", root.display()))?;
    if !root.is_dir() {
        return Err(format!(
            "Workspace root is not a directory: {}",
            root.display()
        ));
    }

    let marker_dir = root.join(WORKSPACE_MARKER_FOLDER);
    ensure_within_root(&root, &marker_dir)?;
    ensure_marker_dir(&root, &marker_dir)?;

    let marker_path = marker_dir.join(WORKSPACE_MARKER_FILE);
    ensure_safe_marker_file(&root, &marker_path)?;
    let now = now_rfc3339();
    let existing_marker = read_marker_at(&marker_path).ok();
    let id = existing_marker
        .as_ref()
        .map(|marker| marker.id.clone())
        .unwrap_or_else(|| workspace_id_for_path(&root));
    let created_at = existing_marker
        .as_ref()
        .map(|marker| marker.created_at.clone())
        .unwrap_or_else(|| now.clone());
    let name = workspace_name(&root);
    let root_path = root.to_string_lossy().to_string();

    let marker = WorkspaceMarker {
        id: id.clone(),
        path: root_path.clone(),
        name: name.clone(),
        created_at: created_at.clone(),
        updated_at: now.clone(),
    };
    marker::write_marker(&marker_path, &marker)?;

    let mut registry = read_registry_at(registry_path)?;
    upsert_workspace(&mut registry, marker_to_info(&marker));
    registry.current_workspace_id = Some(id.clone());
    write_json_pretty(registry_path, &registry)?;

    registry
        .workspaces
        .into_iter()
        .find(|workspace| workspace.id == id)
        .ok_or_else(|| "Workspace registry update did not include current workspace".to_string())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CurrentWorkspaceBinding {
    pub workspace_id: String,
    pub canonical_root: PathBuf,
    registry_path: PathBuf,
}

pub(crate) fn current_workspace_binding_at(
    root: &Path,
    registry_path: &Path,
) -> Result<CurrentWorkspaceBinding, String> {
    let canonical_root = root
        .canonicalize()
        .map_err(|_| "Current workspace root is unavailable".to_string())?;
    if !canonical_root.is_dir() {
        return Err("Current workspace root is unavailable".to_string());
    }

    let registry = read_registry_at(registry_path)?;
    let workspace_id = registry
        .current_workspace_id
        .ok_or_else(|| "Workspace registry has no current workspace".to_string())?;
    let workspace = registry
        .workspaces
        .iter()
        .find(|workspace| workspace.id == workspace_id)
        .ok_or_else(|| "Current workspace is not registered".to_string())?;
    let registered_root = Path::new(&workspace.root_path)
        .canonicalize()
        .map_err(|_| "Registered current workspace root is unavailable".to_string())?;
    if registered_root != canonical_root {
        return Err("Registered current workspace root does not match the active root".to_string());
    }

    Ok(CurrentWorkspaceBinding {
        workspace_id,
        canonical_root,
        registry_path: registry_path.to_path_buf(),
    })
}

/// Resolve the active workspace identity from the registry used by the desktop.
pub(crate) fn current_workspace_binding(root: &Path) -> Result<CurrentWorkspaceBinding, String> {
    current_workspace_binding_at(root, &workspace_registry_path()?)
}

pub(crate) fn current_workspace_binding_is_current(binding: &CurrentWorkspaceBinding) -> bool {
    current_workspace_binding_at(&binding.canonical_root, &binding.registry_path)
        .is_ok_and(|current| current == *binding)
}

pub(crate) fn read_registry_at(path: &Path) -> Result<WorkspaceRegistry, String> {
    if !path.exists() {
        return Ok(WorkspaceRegistry::default());
    }

    let content = fs::read_to_string(path)
        .map_err(|e| format!("Cannot read workspace registry '{}': {e}", path.display()))?;
    if content.trim().is_empty() {
        return Ok(WorkspaceRegistry::default());
    }

    let mut registry: WorkspaceRegistry = serde_json::from_str(&content)
        .map_err(|e| format!("Cannot parse workspace registry '{}': {e}", path.display()))?;
    registry.version = WORKSPACE_REGISTRY_VERSION;
    dedupe_workspaces(&mut registry.workspaces);
    Ok(registry)
}

fn ensure_marker_dir(root: &Path, marker_dir: &Path) -> Result<(), String> {
    match fs::symlink_metadata(marker_dir) {
        Ok(metadata) => {
            if metadata.file_type().is_symlink() {
                return Err(format!(
                    "Workspace marker directory must not be a symlink: {}",
                    marker_dir.display()
                ));
            }
            if !metadata.is_dir() {
                return Err(format!(
                    "Workspace marker path exists but is not a directory: {}",
                    marker_dir.display()
                ));
            }
            let canonical = marker_dir.canonicalize().map_err(|e| {
                format!(
                    "Cannot resolve workspace marker '{}': {e}",
                    marker_dir.display()
                )
            })?;
            ensure_within_root(root, &canonical)?;
            return Ok(());
        }
        Err(error) if error.kind() == ErrorKind::NotFound => {}
        Err(error) => {
            return Err(format!(
                "Cannot inspect workspace marker '{}': {error}",
                marker_dir.display()
            ));
        }
    }

    fs::create_dir_all(marker_dir).map_err(|e| {
        format!(
            "Cannot create workspace marker '{}': {e}",
            marker_dir.display()
        )
    })?;
    let canonical = marker_dir.canonicalize().map_err(|e| {
        format!(
            "Cannot resolve workspace marker '{}': {e}",
            marker_dir.display()
        )
    })?;
    ensure_within_root(root, &canonical)
}

fn ensure_safe_marker_file(root: &Path, marker_path: &Path) -> Result<(), String> {
    ensure_within_root(root, marker_path)?;
    let metadata = match fs::symlink_metadata(marker_path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
        Err(error) => {
            return Err(format!(
                "Cannot inspect workspace marker '{}': {error}",
                marker_path.display()
            ));
        }
    };

    if metadata.file_type().is_symlink() {
        return Err(format!(
            "Workspace marker file must not be a symlink: {}",
            marker_path.display()
        ));
    }
    if !metadata.is_file() {
        return Err(format!(
            "Workspace marker path exists but is not a file: {}",
            marker_path.display()
        ));
    }
    let canonical = marker_path.canonicalize().map_err(|e| {
        format!(
            "Cannot resolve workspace marker '{}': {e}",
            marker_path.display()
        )
    })?;
    ensure_within_root(root, &canonical)
}

fn read_marker_at(path: &Path) -> Result<WorkspaceMarker, String> {
    let content = fs::read_to_string(path)
        .map_err(|e| format!("Cannot read workspace marker '{}': {e}", path.display()))?;
    serde_json::from_str(&content)
        .map_err(|e| format!("Cannot parse workspace marker '{}': {e}", path.display()))
}

fn marker_to_info(marker: &WorkspaceMarker) -> WorkspaceInfo {
    WorkspaceInfo {
        id: marker.id.clone(),
        name: marker.name.clone(),
        root_path: marker.path.clone(),
        marker_folder: Some(WORKSPACE_MARKER_FOLDER.to_string()),
        created_at: Some(marker.created_at.clone()),
        last_opened_at: Some(marker.updated_at.clone()),
    }
}

fn upsert_workspace(registry: &mut WorkspaceRegistry, workspace: WorkspaceInfo) {
    if let Some(existing) = registry
        .workspaces
        .iter_mut()
        .find(|existing| existing.id == workspace.id || existing.root_path == workspace.root_path)
    {
        let created_at = existing
            .created_at
            .clone()
            .or_else(|| workspace.created_at.clone());
        *existing = workspace;
        existing.created_at = created_at;
    } else {
        registry.workspaces.push(workspace);
    }

    dedupe_workspaces(&mut registry.workspaces);
    registry.workspaces.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then_with(|| a.root_path.cmp(&b.root_path))
    });
}

fn dedupe_workspaces(workspaces: &mut Vec<WorkspaceInfo>) {
    let mut seen_ids = BTreeSet::new();
    let mut seen_paths = BTreeSet::new();
    workspaces.retain(|workspace| {
        !workspace.id.is_empty()
            && !workspace.root_path.is_empty()
            && seen_ids.insert(workspace.id.clone())
            && seen_paths.insert(workspace.root_path.clone())
    });
}

fn workspace_name(root: &Path) -> String {
    root.file_name()
        .map(|name| name.to_string_lossy().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| root.to_string_lossy().to_string())
}

pub(crate) fn workspace_id_for_path(path: &Path) -> String {
    let mut hasher = Fnv1a64::default();
    hasher.write(path.to_string_lossy().as_bytes());
    format!("ws-{:016x}", hasher.finish())
}

struct Fnv1a64(u64);

impl Default for Fnv1a64 {
    fn default() -> Self {
        Self(0xcbf2_9ce4_8422_2325)
    }
}

impl Hasher for Fnv1a64 {
    fn finish(&self) -> u64 {
        self.0
    }

    fn write(&mut self, bytes: &[u8]) {
        for byte in bytes {
            self.0 ^= u64::from(*byte);
            self.0 = self.0.wrapping_mul(0x0000_0100_0000_01b3);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    pub(super) fn temp_dir(prefix: &str) -> PathBuf {
        let path = env::temp_dir().join(format!(
            "{prefix}-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&path).unwrap();
        path.canonicalize().unwrap()
    }

    #[test]
    #[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
    fn activation_retires_mongo_authority_under_the_workspace_lock() {
        use super::super::mongodb_metadata_supervisor::{
            lifecycle::MongoMetadataLifecycle, workspace::AccessFailure,
        };
        let root = temp_dir("ide-mongo-activation");
        let workspace = root.join("workspace");
        fs::create_dir(&workspace).unwrap();
        let registry = root.join("registry.json");
        fs::write(
            &registry,
            serde_json::to_vec(&serde_json::json!({
                "version": 1, "currentWorkspaceId": "one",
                "workspaces": [{"id": "one", "name": "Workspace", "rootPath": workspace}]
            }))
            .unwrap(),
        )
        .unwrap();
        let app = tauri::test::mock_builder()
            .manage(MongoMetadataLifecycle::from_executable(Some(Path::new(
                "/opt/ide/ide",
            ))))
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let state = app.state::<MongoMetadataLifecycle>();
        let service = state.service().unwrap();
        let lease = service.capture("one", 1, &workspace, &registry).unwrap();
        with_root_activation(|| retire_mongodb_metadata(app.handle())).unwrap();
        assert_eq!(
            service.cancel(&lease, "00000000-0000-4000-8000-000000000001"),
            Err(AccessFailure::Stale)
        );
        assert!(service.capture("one", 2, &workspace, &registry).is_ok());
        drop(state);
        drop(app);
        fs::remove_file(registry).unwrap();
        fs::remove_dir(workspace).unwrap();
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn workspace_activation_generation_advances_only_after_success() {
        with_root_activation(|| {
            let before = active_workspace_generation();
            assert_eq!(
                record_workspace_activation(Ok("workspace")),
                Ok("workspace")
            );
            assert_eq!(active_workspace_generation(), before.saturating_add(1));

            let failed: Result<(), String> = Err("activation failed".to_string());
            assert!(record_workspace_activation(failed).is_err());
            assert_eq!(active_workspace_generation(), before.saturating_add(1));
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn successful_activation_returns_ephemeral_authority_and_failed_attempt_revokes_it() {
        with_root_activation(|| {
            let workspace = WorkspaceInfo {
                id: "one".into(),
                name: "One".into(),
                root_path: "/workspace/one".into(),
                marker_folder: None,
                created_at: None,
                last_opened_at: None,
            };
            begin_workspace_authority_transition();
            let activation = workspace_activation_result(Ok(workspace.clone())).unwrap();
            let revision = activation.authority_revision.unwrap();
            let response = serde_json::to_value(activation).unwrap();
            assert_eq!(response["id"], "one");
            assert_eq!(response["authorityRevision"], revision);
            let registry = WorkspaceRegistry {
                workspaces: vec![workspace],
                ..Default::default()
            };
            let stored = serde_json::to_value(registry).unwrap();
            assert!(stored["workspaces"][0].get("authorityRevision").is_none());
            begin_workspace_authority_transition();
            assert!(workspace_activation_result(Err("failed".into())).is_err());
            assert_ne!(workspace_authority_revision(), revision);
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn exhausted_workspace_authority_does_not_wrap_or_issue_another_revision() {
        assert_eq!(
            next_workspace_authority_revision(MAX_SAFE_AUTHORITY_REVISION - 1),
            MAX_SAFE_AUTHORITY_REVISION
        );
        assert_eq!(
            next_workspace_authority_revision(MAX_SAFE_AUTHORITY_REVISION),
            u64::MAX
        );
        assert_eq!(next_workspace_authority_revision(u64::MAX), u64::MAX);
    }

    #[test]
    fn ensure_workspace_writes_marker_and_registry() {
        let root = temp_dir("ide-desktop-workspace-registry-root");
        let home = temp_dir("ide-desktop-workspace-registry-home");
        let registry_path = home.join("workspaces.json");

        let workspace = ensure_workspace_at(&root, &registry_path).unwrap();

        assert_eq!(workspace.name, workspace_name(&root));
        assert_eq!(workspace.root_path, root.to_string_lossy());
        assert!(root
            .join(WORKSPACE_MARKER_FOLDER)
            .join(WORKSPACE_MARKER_FILE)
            .exists());

        let marker: WorkspaceMarker = serde_json::from_str(
            &fs::read_to_string(
                root.join(WORKSPACE_MARKER_FOLDER)
                    .join(WORKSPACE_MARKER_FILE),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(marker.id, workspace.id);
        assert_eq!(marker.path, workspace.root_path);

        let registry = read_registry_at(&registry_path).unwrap();
        assert_eq!(registry.version, WORKSPACE_REGISTRY_VERSION);
        assert_eq!(registry.current_workspace_id, Some(workspace.id));
        assert_eq!(registry.workspaces.len(), 1);

        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn successful_initial_ensure_activates_root_after_persistence() {
        let root = temp_dir("ide-desktop-workspace-initial-ensure-root");
        let home = temp_dir("ide-desktop-workspace-initial-ensure-home");
        let registry_path = home.join("workspaces.json");
        let mut activated_root = None;

        // Record the activation transition instead of changing the process-wide override so this
        // unit test remains isolated from other workspace-root tests running in parallel.
        let workspace = ensure_current_workspace_at_with(root.clone(), &registry_path, |path| {
            let registry = read_registry_at(&registry_path)?;
            if registry.current_workspace_id.is_none() {
                return Err("Workspace was activated before registry persistence".to_string());
            }
            activated_root = Some(path);
            Ok(())
        })
        .unwrap();

        assert_eq!(activated_root, Some(root.clone()));
        assert_eq!(
            read_registry_at(&registry_path)
                .unwrap()
                .current_workspace_id,
            Some(workspace.id)
        );
        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn failed_initial_ensure_does_not_activate_root() {
        let root = temp_dir("ide-desktop-workspace-initial-ensure-failed-root");
        let home = temp_dir("ide-desktop-workspace-initial-ensure-failed-home");
        let registry_path = home.join("workspaces.json");
        fs::create_dir(&registry_path).unwrap();
        let mut activated = false;

        let result = ensure_current_workspace_at_with(root.clone(), &registry_path, |_| {
            activated = true;
            Ok(())
        });

        assert!(result.is_err());
        assert!(!activated);
        assert!(root
            .join(WORKSPACE_MARKER_FOLDER)
            .join(WORKSPACE_MARKER_FILE)
            .exists());
        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn registry_parser_dedupes_workspace_paths() {
        let home = temp_dir("ide-desktop-workspace-registry-parse");
        let registry_path = home.join("workspaces.json");
        fs::write(
            &registry_path,
            r#"{
              "version": 1,
              "workspaces": [
                {"id":"one","name":"One","rootPath":"/tmp/one"},
                {"id":"one","name":"Duplicate Id","rootPath":"/tmp/two"},
                {"id":"two","name":"Duplicate Path","rootPath":"/tmp/one"}
              ],
              "currentWorkspaceId": "one"
            }"#,
        )
        .unwrap();

        let registry = read_registry_at(&registry_path).unwrap();

        assert_eq!(registry.workspaces.len(), 1);
        assert_eq!(registry.workspaces[0].id, "one");
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn switch_workspace_rejects_unknown_workspace_id() {
        let root = temp_dir("ide-desktop-workspace-switch-root");
        let home = temp_dir("ide-desktop-workspace-switch-home");
        let registry_path = home.join("workspaces.json");
        let workspace = ensure_workspace_at(&root, &registry_path).unwrap();

        let result = switch_workspace_at("missing-workspace", &registry_path);

        assert!(result.is_err());
        assert_eq!(
            workspace.id,
            read_registry_at(&registry_path).unwrap().workspaces[0].id
        );
        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn failed_switch_does_not_activate_an_unauthorized_root() {
        let root = temp_dir("ide-desktop-workspace-switch-invalid-root");
        let home = temp_dir("ide-desktop-workspace-switch-invalid-home");
        let registry_path = home.join("workspaces.json");
        let registry = WorkspaceRegistry {
            version: WORKSPACE_REGISTRY_VERSION,
            workspaces: vec![WorkspaceInfo {
                id: "invalid-marker".to_string(),
                name: "Invalid marker".to_string(),
                root_path: root.to_string_lossy().to_string(),
                marker_folder: None,
                created_at: None,
                last_opened_at: None,
            }],
            current_workspace_id: None,
        };
        write_json_pretty(&registry_path, &registry).unwrap();
        fs::write(root.join(WORKSPACE_MARKER_FOLDER), "not a directory").unwrap();
        let mut activated = false;

        let result = switch_workspace_at_with("invalid-marker", &registry_path, |_| {
            activated = true;
            Ok(())
        });

        assert!(result.is_err());
        assert!(!activated);
        assert_eq!(
            read_registry_at(&registry_path)
                .unwrap()
                .current_workspace_id,
            None
        );
        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn switch_workspace_rejects_registered_missing_directory() {
        let home = temp_dir("ide-desktop-workspace-switch-missing-home");
        let registry_path = home.join("workspaces.json");
        let missing_root = home.join("missing-root");
        let registry = WorkspaceRegistry {
            version: WORKSPACE_REGISTRY_VERSION,
            workspaces: vec![WorkspaceInfo {
                id: "missing".to_string(),
                name: "Missing".to_string(),
                root_path: missing_root.to_string_lossy().to_string(),
                marker_folder: None,
                created_at: None,
                last_opened_at: None,
            }],
            current_workspace_id: None,
        };
        write_json_pretty(&registry_path, &registry).unwrap();

        let result = switch_workspace_at("missing", &registry_path);

        assert!(result.is_err());
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn workspace_id_is_stable_for_path() {
        let path = PathBuf::from("/tmp/example");
        assert_eq!(workspace_id_for_path(&path), workspace_id_for_path(&path));
        assert!(workspace_id_for_path(&path).starts_with("ws-"));
    }

    #[cfg(unix)]
    #[test]
    fn marker_directory_symlink_is_rejected() {
        let root = temp_dir("ide-desktop-workspace-marker-root");
        let outside = temp_dir("ide-desktop-workspace-marker-outside");
        let home = temp_dir("ide-desktop-workspace-marker-home");
        std::os::unix::fs::symlink(&outside, root.join(WORKSPACE_MARKER_FOLDER)).unwrap();

        let result = ensure_workspace_at(&root, &home.join("workspaces.json"));

        assert!(result.is_err());
        assert!(!outside.join(WORKSPACE_MARKER_FILE).exists());
        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(outside);
        let _ = fs::remove_dir_all(home);
    }

    #[cfg(unix)]
    #[test]
    fn marker_file_symlink_is_rejected() {
        let root = temp_dir("ide-desktop-workspace-marker-file-root");
        let outside = temp_dir("ide-desktop-workspace-marker-file-outside");
        let home = temp_dir("ide-desktop-workspace-marker-file-home");
        fs::create_dir_all(root.join(WORKSPACE_MARKER_FOLDER)).unwrap();
        std::os::unix::fs::symlink(
            outside.join(WORKSPACE_MARKER_FILE),
            root.join(WORKSPACE_MARKER_FOLDER)
                .join(WORKSPACE_MARKER_FILE),
        )
        .unwrap();

        let result = ensure_workspace_at(&root, &home.join("workspaces.json"));

        assert!(result.is_err());
        assert!(!outside.join(WORKSPACE_MARKER_FILE).exists());
        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(outside);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn restores_registered_current_workspace_when_env_is_unset() {
        let home = temp_dir("ide-desktop-restore-ws-home");
        let target = temp_dir("ide-desktop-restore-ws-target");
        let override_dir = temp_dir("ide-desktop-restore-ws-override");
        let fallback_dir = temp_dir("ide-desktop-restore-ws-fallback");
        let registry_path = home.join("workspaces.json");
        let target_canonical = target.canonicalize().unwrap();
        let override_canonical = override_dir.canonicalize().unwrap();
        let fallback_canonical = fallback_dir.canonicalize().unwrap();
        let registry = WorkspaceRegistry {
            version: WORKSPACE_REGISTRY_VERSION,
            current_workspace_id: Some("ws-target".into()),
            workspaces: vec![WorkspaceInfo {
                id: "ws-target".into(),
                name: "target".into(),
                root_path: target.to_string_lossy().into_owned(),
                marker_folder: Some(WORKSPACE_MARKER_FOLDER.into()),
                created_at: None,
                last_opened_at: None,
            }],
        };
        write_json_pretty(&registry_path, &registry).unwrap();

        // 1. Override always wins.
        let resolved_override = resolve_initial_workspace_root_with(
            Some(override_canonical.clone()),
            true,
            &registry_path,
            || Ok(fallback_canonical.clone()),
        )
        .unwrap();
        assert_eq!(resolved_override, override_canonical);

        // 2. Explicit IDE_WORKSPACE_ROOT env delegates to fallback (workspace_root()).
        let resolved_env = resolve_initial_workspace_root_with(
            None,
            true,
            &registry_path,
            || Ok(fallback_canonical.clone()),
        )
        .unwrap();
        assert_eq!(resolved_env, fallback_canonical);

        // 3. No override and no env restores currentWorkspaceId from workspaces.json.
        let resolved_restored = resolve_initial_workspace_root_with(
            None,
            false,
            &registry_path,
            || Ok(fallback_canonical.clone()),
        )
        .unwrap();
        assert_eq!(resolved_restored, target_canonical);

        // 4. Missing directory falls back cleanly instead of failing startup.
        let _ = fs::remove_dir_all(&target);
        let resolved_missing = resolve_initial_workspace_root_with(
            None,
            false,
            &registry_path,
            || Ok(fallback_canonical.clone()),
        )
        .unwrap();
        assert_eq!(resolved_missing, fallback_canonical);

        let _ = fs::remove_dir_all(home);
        let _ = fs::remove_dir_all(override_dir);
        let _ = fs::remove_dir_all(fallback_dir);
    }
}
