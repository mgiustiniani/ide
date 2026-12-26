//! Saved compiler queries in the daemon session owned by the current C toolchain approval.
mod cursor;
mod lifecycle;
mod projection;
pub(crate) mod rename;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{Manager, Runtime, State, WebviewWindow};

use crate::commands::workspace_registry::{
    current_workspace_binding, current_workspace_binding_is_current, with_root_activation,
    workspace_authority_revision, CurrentWorkspaceBinding,
};

use super::path_policy::canonical_workspace;
use super::transport::{
    discover_daemon, executable, session_call_pair_until_shutdown,
    session_call_until_shutdown_detailed, spawn_session, Session, SessionCallError, START_TIMEOUT,
};
use cursor::{CursorAuthority, CursorSource};
use lifecycle::Lease;
pub use lifecycle::SavedCSymbolState;
use projection::{Location, ResultProjection, SymbolAuthority, INVALID, RESULT_LIMIT};

const SEARCH: &str = "symbol.search";
const DEFINITION: &str = "symbol.definition";
const REFERENCES: &str = "symbol.references";
const QUERY_TIMEOUT: Duration = Duration::from_secs(30);
const STALE: &str = "The saved C project changed. Search again.";
const UNAVAILABLE: &str =
    "The selected RefactorKit runtime does not advertise this saved C operation.";
const CANCELLED: &str = "The C symbol request was cancelled.";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedCSymbolRequest {
    request_id: String,
    approval_id: String,
    operation: Operation,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedCSymbolApproval {
    approval_id: String,
    workspace_id: String,
    authority_revision: u64,
    toolchain: Toolchain,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Toolchain {
    clang: String,
    clangd: String,
    clang_format: String,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum Operation {
    Search {
        query: String,
    },
    Definition {
        selected: SymbolAuthority,
    },
    References {
        selected: SymbolAuthority,
    },
    OpenReference {
        selected: SymbolAuthority,
        location: Location,
    },
    DefinitionAtCursor {
        source: CursorSource,
    },
    ReferencesAtCursor {
        source: CursorSource,
    },
    OpenCursorReference {
        selected: CursorAuthority,
        location: Location,
    },
    OpenCursorDefinition {
        selected: CursorAuthority,
        location: Location,
    },
}

impl Operation {
    fn method(&self) -> &'static str {
        match self {
            Self::Search { .. } => SEARCH,
            Self::Definition { .. } => DEFINITION,
            Self::References { .. } | Self::OpenReference { .. } => REFERENCES,
            Self::DefinitionAtCursor { .. }
            | Self::ReferencesAtCursor { .. }
            | Self::OpenCursorReference { .. }
            | Self::OpenCursorDefinition { .. } => cursor::METHOD,
        }
    }

    fn selection(&self) -> Option<&SymbolAuthority> {
        match self {
            Self::Search { .. }
            | Self::DefinitionAtCursor { .. }
            | Self::ReferencesAtCursor { .. }
            | Self::OpenCursorReference { .. }
            | Self::OpenCursorDefinition { .. } => None,
            Self::Definition { selected }
            | Self::References { selected }
            | Self::OpenReference { selected, .. } => Some(selected),
        }
    }

    fn arguments(&self, arguments: &mut Value) -> Result<(), String> {
        match self {
            Self::Search { query } => {
                let query = query.trim();
                if query.is_empty()
                    || query.encode_utf16().count() > 512
                    || query.chars().any(char::is_control)
                {
                    return Err("Enter a C symbol name of at most 512 characters.".to_owned());
                }
                arguments["query"] = json!(query);
                arguments["limit"] = json!(RESULT_LIMIT);
            }
            Self::Definition { selected } => arguments["symbol"] = json!(selected.symbol),
            Self::References { selected } | Self::OpenReference { selected, .. } => {
                arguments["symbol"] = json!(selected.symbol);
                arguments["limit"] = json!(RESULT_LIMIT);
                arguments["includeDeclaration"] = json!(false);
            }
            Self::DefinitionAtCursor { .. }
            | Self::ReferencesAtCursor { .. }
            | Self::OpenCursorReference { .. }
            | Self::OpenCursorDefinition { .. } => {}
        }
        Ok(())
    }
}

struct WorkspaceScope {
    binding: CurrentWorkspaceBinding,
    revision: u64,
}

struct Authorization {
    id: String,
    scope: WorkspaceScope,
    toolchain: Toolchain,
    tools: Value,
}

impl Authorization {
    fn new(approval: SavedCSymbolApproval) -> Result<Self, String> {
        let scope = WorkspaceScope::new(&approval.workspace_id, approval.authority_revision)?;
        let tools = approval
            .toolchain
            .arguments(&scope.binding.canonical_root)?;
        Ok(Self {
            id: approval.approval_id,
            scope,
            toolchain: approval.toolchain,
            tools,
        })
    }

    fn tool_arguments(&self) -> Result<Value, String> {
        let actual = self
            .toolchain
            .arguments(&self.scope.binding.canonical_root)?;
        if actual != self.tools {
            return Err(
                "The approved Clang tool paths changed. Approve the toolchain again.".into(),
            );
        }
        Ok(actual)
    }
}

impl WorkspaceScope {
    fn new(workspace_id: &str, revision: u64) -> Result<Self, String> {
        with_root_activation(|| {
            let binding = current_workspace_binding(&canonical_workspace().map_err(|_| STALE)?)
                .map_err(|_| STALE)?;
            if revision == 0
                || revision != workspace_authority_revision()
                || workspace_id != binding.workspace_id
            {
                return Err(STALE.to_owned());
            }
            Ok(Self { binding, revision })
        })
    }

    fn check(&self) -> Result<(), String> {
        with_root_activation(|| self.check_locked())
    }

    fn check_locked(&self) -> Result<(), String> {
        if self.revision != workspace_authority_revision()
            || canonical_workspace().map_err(|_| STALE)? != self.binding.canonical_root
            || !current_workspace_binding_is_current(&self.binding)
        {
            return Err(STALE.to_owned());
        }
        Ok(())
    }
}

fn configured_executable(root: &Path, path: &str) -> Result<PathBuf, String> {
    let error = "Select executable Clang tools outside the workspace.";
    let supplied = Path::new(path);
    if path.len() > 4096 || path.chars().any(char::is_control) || !supplied.is_absolute() {
        return Err(error.to_owned());
    }
    let canonical = supplied.canonicalize().map_err(|_| error)?;
    if canonical.starts_with(root)
        || supplied.starts_with(root)
        || canonical.to_str().is_none()
        || !executable(&canonical)
    {
        return Err(error.to_owned());
    }
    Ok(canonical)
}

impl Toolchain {
    fn arguments(&self, root: &Path) -> Result<Value, String> {
        Ok(json!({
            "languageId": "c",
            "clang": configured_executable(root, &self.clang)?,
            "clangd": configured_executable(root, &self.clangd)?,
            "clangFormat": configured_executable(root, &self.clang_format)?,
        }))
    }
}

fn advertised(capabilities: &Value, method: &str) -> bool {
    let Some(row) = advertised_method(capabilities, method) else {
        return false;
    };
    if method == cursor::METHOD {
        return row["features"][cursor::FEATURE] == true;
    }
    let scope = if method == SEARCH {
        "cCapturedDeclarations"
    } else {
        "cCapturedFamily"
    };
    ["cSavedCompilerSnapshotV1", "cUtf16Columns", scope]
        .iter()
        .all(|feature| row["features"][*feature] == true)
}

fn advertised_method<'a>(capabilities: &'a Value, method: &str) -> Option<&'a Value> {
    if capabilities["apiVersion"] != "0.2"
        || capabilities["protocol"] != "json-rpc-2.0"
        || capabilities["transport"] != "stdio"
    {
        return None;
    }
    let mut matching = capabilities["methods"]
        .as_array()?
        .iter()
        .filter(|row| row["name"] == method);
    let row = matching.next()?;
    (matching.next().is_none() && row["requiresProject"] == true && row["writesWorkspace"] == false)
        .then_some(row)
}

struct QuerySession<'a> {
    daemon: Session,
    cancelled: &'a AtomicBool,
}

struct SavedSnapshot {
    hash: String,
    index_generation: Option<u64>,
}

impl QuerySession<'_> {
    fn call(&mut self, method: &str, args: Value, timeout: Duration) -> Result<Value, String> {
        if self.cancelled.load(Ordering::Acquire) {
            return Err(CANCELLED.to_owned());
        }
        session_call_until_shutdown_detailed(
            &mut self.daemon,
            method,
            args,
            timeout,
            self.cancelled,
        )
        .map_err(|error| query_error(self.cancelled, error))
    }

    fn cursor_pair(&mut self, requests: [Value; 2]) -> Result<[Value; 2], String> {
        session_call_pair_until_shutdown(
            &mut self.daemon,
            cursor::METHOD,
            requests,
            QUERY_TIMEOUT,
            self.cancelled,
        )
        .map_err(|error| query_error(self.cancelled, error))
    }

    fn snapshot(&mut self, root: &Path) -> Result<SavedSnapshot, String> {
        // Opening scans saved files and refuses pending recovery. This session never calls patch.recover.
        let text = root.to_str().ok_or_else(|| INVALID.to_owned())?;
        let response = self.call("project.open", json!({"root": text}), START_TIMEOUT)?;
        if response["root"].as_str().map(Path::new) != Some(root) {
            return Err(INVALID.to_owned());
        }
        Ok(SavedSnapshot {
            hash: projection::hash(&response, "snapshotHash")?.to_owned(),
            index_generation: response["indexGeneration"]
                .as_u64()
                .filter(|value| *value > 0),
        })
    }

    fn location_for_open(
        &mut self,
        root: &Path,
        snapshot: &str,
        location: Location,
    ) -> Result<ResultProjection, String> {
        let content = projection::capture_source(root, &location)?;
        if self.snapshot(root)?.hash != snapshot {
            return Err(STALE.to_owned());
        }
        Ok(ResultProjection::Open { location, content })
    }
}

fn query_error(cancelled: &AtomicBool, error: SessionCallError) -> String {
    if cancelled.load(Ordering::Acquire) {
        return CANCELLED.to_owned();
    }
    match error.rpc_refusal_code.as_deref() {
        Some(
            "c.navigation.snapshotStale"
            | "c.navigation.snapshotChanged"
            | "c.search.snapshotStale"
            | "c.search.snapshotChanged"
            | "c.rename.snapshotStale"
            | "c.rename.sourceStale"
            | "c.navigation.symbolNotFound",
        ) => STALE.to_owned(),
        Some("c.search.sourceUnsupported") => {
            "The C sources are outside the provider's supported input scope.".to_owned()
        }
        Some("c.rename.cursorScopeUnavailable") => {
            "RefactorKit could not verify a supported static function at the saved C cursor."
                .to_owned()
        }
        _ => error.message().to_owned(),
    }
}

fn run(
    request_id: &str,
    operation: Operation,
    lease: Lease,
    idle: Option<Session>,
) -> Result<ResultProjection, String> {
    let scope = &lease.authority.scope;
    scope.check()?;
    if lease.cancelled.load(Ordering::Acquire) {
        return Err(CANCELLED.to_owned());
    }
    let root = &scope.binding.canonical_root;
    let mut arguments = lease.authority.tool_arguments()?;
    operation.arguments(&mut arguments)?;
    if let Some(selected) = operation.selection() {
        selected.validate()?;
    }
    let mut session = QuerySession {
        daemon: open_daemon(scope, idle)?,
        cancelled: &lease.cancelled,
    };
    let capabilities = session.call("server.capabilities", json!({}), START_TIMEOUT)?;
    if !advertised(&capabilities, operation.method()) {
        return Err(UNAVAILABLE.to_owned());
    }
    let snapshot = session.snapshot(root)?;
    let result = if operation.method() == cursor::METHOD {
        let parallel = advertised_method(&capabilities, cursor::METHOD)
            .is_some_and(|row| row["features"]["parallelCSavedPosition"] == true);
        cursor::query(
            &mut session,
            root,
            &snapshot,
            request_id,
            operation,
            arguments,
            parallel,
        )?
    } else {
        query_symbol(&mut session, root, &snapshot.hash, operation, arguments)?
    };
    scope.check()?;
    lease.retain(session.daemon)?;
    Ok(result)
}

fn query_symbol(
    session: &mut QuerySession<'_>,
    root: &Path,
    snapshot: &str,
    operation: Operation,
    mut arguments: Value,
) -> Result<ResultProjection, String> {
    if operation
        .selection()
        .is_some_and(|selected| selected.snapshot_hash != snapshot)
    {
        return Err(STALE.to_owned());
    }
    arguments["expectedSnapshotHash"] = json!(snapshot);
    let raw = session.call(operation.method(), arguments, QUERY_TIMEOUT)?;
    match operation {
        Operation::Search { .. } => projection::declarations(root, snapshot, &raw),
        Operation::Definition { selected } => {
            let location = projection::definition(root, &selected, &raw)?;
            session.location_for_open(root, snapshot, location)
        }
        Operation::References { selected } => {
            let (locations, coverage) = projection::references(root, &selected, &raw)?;
            Ok(ResultProjection::References {
                locations,
                coverage,
            })
        }
        Operation::OpenReference { selected, location } => {
            let (locations, _) = projection::references(root, &selected, &raw)?;
            if !locations.contains(&location) {
                return Err(STALE.to_owned());
            }
            session.location_for_open(root, snapshot, location)
        }
        _ => Err(INVALID.to_owned()),
    }
}

fn open_daemon(scope: &WorkspaceScope, idle: Option<Session>) -> Result<Session, String> {
    if let Some(mut idle) = idle {
        if discover_daemon().as_ref() == Some(&idle.executable)
            && matches!(idle.child.try_wait(), Ok(None))
        {
            return Ok(idle);
        }
    }
    spawn_session(
        &scope.binding.workspace_id,
        scope.revision,
        &scope.binding.canonical_root,
    )
}

fn main_linux<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), String> {
    if cfg!(target_os = "linux") && window.label() == "main" {
        Ok(())
    } else {
        Err(UNAVAILABLE.to_owned())
    }
}

#[tauri::command]
pub async fn approve_saved_c_symbol_session<R: Runtime>(
    window: WebviewWindow<R>,
    approval: SavedCSymbolApproval,
) -> Result<(), String> {
    main_linux(&window)?;
    uuid::Uuid::parse_str(&approval.approval_id).map_err(|_| "Invalid C toolchain approval.")?;
    let state: SavedCSymbolState = window.state::<SavedCSymbolState>().inner().clone();
    state.reserve_approval(&approval.approval_id)?;
    super::super::blocking::run(move || {
        let approval_id = approval.approval_id.clone();
        let result = Authorization::new(approval).and_then(|authority| state.approve(authority));
        if result.is_err() {
            state.withdraw(&approval_id);
        }
        result
    })
    .await
}

#[tauri::command]
pub fn withdraw_saved_c_symbol_session<R: Runtime>(
    window: WebviewWindow<R>,
    approval_id: String,
    state: State<'_, SavedCSymbolState>,
) {
    if main_linux(&window).is_ok() && uuid::Uuid::parse_str(&approval_id).is_ok() {
        state.withdraw(&approval_id);
    }
}

#[tauri::command]
pub async fn query_saved_c_symbols<R: Runtime>(
    window: WebviewWindow<R>,
    request: SavedCSymbolRequest,
) -> Result<Value, String> {
    main_linux(&window)?;
    uuid::Uuid::parse_str(&request.request_id).map_err(|_| "Invalid C symbol request.")?;
    let (lease, idle) = window
        .state::<SavedCSymbolState>()
        .begin(&request.approval_id, request.request_id.clone())?;
    super::super::blocking::run(move || {
        let result = run(&request.request_id, request.operation, lease, idle)?;
        serde_json::to_value(result).map_err(|_| INVALID.to_owned())
    })
    .await
}

#[derive(Debug, Default, serde::Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DetectedCToolchain {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clang: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clangd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clang_format: Option<String>,
}

fn is_executable_file(path: &Path) -> bool {
    let Ok(metadata) = std::fs::metadata(path) else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn find_executable_in_dirs(name: &str, dirs: &[PathBuf]) -> Option<String> {
    let file_name = if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_owned()
    };
    for dir in dirs {
        if !dir.is_absolute() {
            continue;
        }
        let candidate = dir.join(&file_name);
        if is_executable_file(&candidate) {
            return Some(candidate.to_string_lossy().into_owned());
        }
    }
    None
}

fn detect_toolchain_from_dirs(dirs: &[PathBuf]) -> DetectedCToolchain {
    DetectedCToolchain {
        clang: find_executable_in_dirs("clang", dirs),
        clangd: find_executable_in_dirs("clangd", dirs),
        clang_format: find_executable_in_dirs("clang-format", dirs),
    }
}

#[tauri::command]
pub fn detect_saved_c_toolchain<R: Runtime>(
    window: WebviewWindow<R>,
) -> Result<DetectedCToolchain, String> {
    main_linux(&window)?;
    let dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|raw| std::env::split_paths(&raw).collect())
        .unwrap_or_default();
    Ok(detect_toolchain_from_dirs(&dirs))
}

#[tauri::command]
pub fn cancel_saved_c_symbol_query<R: Runtime>(
    window: WebviewWindow<R>,
    request_id: String,
    state: State<'_, SavedCSymbolState>,
) {
    if window.label() == "main" && uuid::Uuid::parse_str(&request_id).is_ok() {
        state.cancel(&request_id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_c_symbol_discovery_requires_the_requested_operation_and_read_only_evidence() {
        let mut caps = json!({"apiVersion":"0.2","protocol":"json-rpc-2.0","transport":"stdio",
            "methods":[{"name":"symbol.search","requiresProject":true,"writesWorkspace":false}]});
        assert!(!advertised(&caps, SEARCH));
        caps["methods"][0]["features"] = json!({
            "cSavedCompilerSnapshotV1": true, "cUtf16Columns": true, "cCapturedDeclarations": true,
        });
        assert!(advertised(&caps, SEARCH));
        assert!(!advertised(&caps, DEFINITION));
        caps["methods"][0]["writesWorkspace"] = json!(true);
        assert!(!advertised(&caps, SEARCH));
    }

    #[cfg(unix)]
    #[test]
    fn detect_toolchain_finds_only_executable_files_in_absolute_path_dirs() {
        use std::os::unix::fs::PermissionsExt;
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "ide-c-toolchain-test-{}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let clang = dir.join("clang");
        std::fs::write(&clang, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&clang, std::fs::Permissions::from_mode(0o755)).unwrap();

        let non_exec = dir.join("clangd");
        std::fs::write(&non_exec, "not executable").unwrap();
        std::fs::set_permissions(&non_exec, std::fs::Permissions::from_mode(0o644)).unwrap();

        let found = detect_toolchain_from_dirs(&[PathBuf::from("relative/dir"), dir.clone()]);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(found.clang, Some(clang.to_string_lossy().into_owned()));
        assert_eq!(found.clangd, None);
        assert_eq!(found.clang_format, None);
    }
}
