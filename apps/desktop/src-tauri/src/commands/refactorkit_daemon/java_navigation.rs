//! Saved-source and immutable-editor Java position navigation through RefactorKit's bounded JSON-RPC transport.

use std::collections::{HashMap, HashSet};
use std::ffi::OsStr;
use std::fs;
use std::path::{Component, Path};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::app_config::workspace_registry_path;
use crate::commands::workspace_registry::{
    current_workspace_binding_at, current_workspace_binding_is_current, CurrentWorkspaceBinding,
};
use crate::workspace::{ensure_within_root, workspace_root};

use super::java_project_context::trace_snapshot;
use super::kotlin_structure::{
    jvm_reference_source_name, jvm_static_reference_name, local_java_method_reference_name,
    named_kotlin_reference_names, verify_jvm_reference_token, SAVED_JVM_STATIC_COMPANION_REFERENCES,
    DRAFT_NAMED_FUNCTION_REFERENCES, SAVED_NAMED_FUNCTION_REFERENCES, VERIFIED_RENAME_TIMEOUT,
};
use super::transport::{
    session_call_detailed_cancellable, session_call_detailed_cancellable_with_grace, spawn_session,
    terminate, Session, CANCELLATION_ACK_TIMEOUT, REQUEST_TIMEOUT,
};

const MAX_SOURCE_BYTES: u64 = 1024 * 1024;
const MAX_PREVIEW_BYTES: usize = 8 * 1024 * 1024;
const MAX_NAVIGATION_LOCATIONS: usize = 10_000;
const MAX_TYPE_HIERARCHY_ITEMS: u64 = 200;
const MAX_CALL_HIERARCHY_ITEMS: u64 = 500;
const MAX_IMPLEMENTATION_ITEMS: u64 = 200;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;
// Let the shared compiler session finish canceling an overlay definition within the RPC deadline.
const OVERLAY_DEFINITION_CANCELLATION_GRACE: Duration = Duration::from_secs(3);
const BACKEND: &str = "eclipse-jdt-3.44-bindings-v1";
const JSON_RPC_INTERNAL_ERROR: i64 = -32603;
const KOTLIN_DEFINITION_COMPILER_JAR: &str = "IDE_KOTLIN_DEFINITION_COMPILER_JAR";
const KOTLIN_DEFINITION_COMPILER_CLASSPATH: &str = "IDE_KOTLIN_DEFINITION_COMPILER_CLASSPATH";
const KOTLIN_PROPERTY_DEFINITION: &str = "javaSavedUpstreamKotlinPropertyDefinition";
const KOTLIN_LOCAL_PROPERTY_DEFINITION: &str = "javaSavedLocalKotlinPropertyDefinition";
const KOTLIN_TRANSITIVE_FUNCTION_DEFINITION: &str = "javaSavedTransitiveKotlinFunctionDefinition";
const KOTLIN_UPSTREAM_METHOD_REFERENCES: &str = "downstreamKotlinFunctionJavaMethodReferences";
const KOTLIN_DOWNSTREAM_FUNCTION_DEFINITION: &str = "javaSavedUpstreamKotlinFunctionDefinition";
const KOTLIN_LOCAL_FUNCTION_DEFINITION: &str = "javaSavedLocalKotlinFunctionDefinition";
const KOTLIN_LOCAL_OVERLOAD_DEFINITION: &str = "javaSavedLocalKotlinOverloadFunctionDefinition";
const KOTLIN_DOWNSTREAM_TYPE_DEFINITION: &str = "javaSavedUpstreamKotlinTypeDefinition";
const KOTLIN_LOCAL_TYPE_DEFINITION: &str = "javaSavedLocalKotlinTypeDefinition";
const KOTLIN_NAMED_FUNCTION_DEFINITION: &str = "javaSavedKotlinNamedFunctionDefinition";
const KOTLIN_DOWNSTREAM_NAMED_FUNCTION_DEFINITION: &str = "javaSavedDownstreamKotlinNamedFunctionDefinition";
const KOTLIN_NAMED_FUNCTION_DRAFT_DEFINITION: &str = "javaDraftKotlinNamedFunctionDefinition";
const KOTLIN_JVM_STATIC_DEFINITION: &str = "javaSavedJvmStaticCompanionFunctionDefinition";
const KOTLIN_JVM_STATIC_DRAFT_DEFINITION: &str = "javaDraftJvmStaticCompanionFunctionDefinition";
const KOTLIN_JVM_STATIC_MIXED_DRAFT_DEFINITION: &str = "javaMixedDraftJvmStaticCompanionFunctionDefinition";
const KOTLIN_JVM_STATIC_DRAFT_REFERENCES: &str = "javaDraftJvmStaticCompanionFunctionReferences";
const KOTLIN_JVM_STATIC_MIXED_DRAFT_REFERENCES: &str = "javaMixedDraftJvmStaticCompanionFunctionReferences";
const JAVA_METHOD_DRAFT_REFERENCES: &str = "javaDraftLocalJavaOverlayReferences";
const JAVA_METHOD_SAVED_REFERENCES: &str = "javaSavedLocalJavaMethodReferences";
const KOTLIN_DOWNSTREAM_FUNCTION_REFERENCES: &str = "javaSavedDownstreamKotlinFunctionReferences";
const KOTLIN_DOWNSTREAM_DRAFT_METHOD_REFERENCES: &str = "javaDraftDownstreamKotlinMethodReferences";
const KOTLIN_DOWNSTREAM_MIXED_METHOD_REFERENCES: &str = "javaMixedDraftDownstreamKotlinMethodReferences";

fn has_jvm_source_overlay(request: &JavaNavigationRequest) -> bool {
    request.editor_overlay.as_ref().is_some_and(|overlay| {
        !overlay.documents.is_empty()
            && overlay.documents.iter().all(|document| document.path.ends_with(".java") || document.path.ends_with(".kt"))
    })
}

fn has_kotlin_overlay(request: &JavaNavigationRequest) -> bool {
    request.editor_overlay.as_ref().is_some_and(|overlay| {
        overlay.documents.iter().any(|document| document.path.ends_with(".kt"))
    })
}

fn navigation_cancellation_grace(
    request: &JavaNavigationRequest,
    capabilities: &Value,
    kotlin_toolchain_requested: bool,
) -> Duration {
    if request.kind == "definition"
        && request.project_context.is_some()
        && request.editor_refactoring.is_none()
        && has_jvm_source_overlay(request)
        && !has_kotlin_overlay(request)
        && !kotlin_toolchain_requested
        && advertises_query_feature(capabilities, "cooperativeCancellation")
    {
        return OVERLAY_DEFINITION_CANCELLATION_GRACE;
    }
    CANCELLATION_ACK_TIMEOUT
}

fn supports_kotlin_definition(request: &JavaNavigationRequest, capabilities: &Value) -> bool {
    request.kind == "definition"
        && request.editor_overlay.is_none()
        && request
            .project_context
            .as_ref()
            .is_some_and(|context| context.gradle.is_some())
        && advertises_query_feature(capabilities, "kotlinDefinitionToolchain")
}

fn supports_saved_kotlin_definition(
    request: &JavaNavigationRequest,
    capabilities: &Value,
    feature: &str,
) -> bool {
    request.kind == "definition"
        && request.editor_overlay.is_none()
        && request.project_context.is_some()
        && advertises_query_feature(capabilities, feature)
}

fn has_saved_kotlin_function_kind(result: &Value) -> bool {
    matches!(result["functionDeclarationKind"].as_str(), Some("top-level" | "member" | "top-level-extension"))
}

pub(super) fn has_kotlin_jvm_static_identity(result: &Value) -> bool {
    result.get("jvmStaticBridgeIdentity").is_some()
        || result["functionDeclarationKind"] == "companion"
        || result.get("kotlinSourceName").is_none()
            && result["typeDeclarationKind"] != "top-level"
            && !has_saved_kotlin_function_kind(result)
            && result.get("kotlinPropertyIdentity").is_none()
            && matches!(result["definitionOrigin"].as_str(), Some("local-kotlin-source" | "local-kotlin-draft"))
}

fn supports_draft_kotlin_jvm_static_definition(
    request: &JavaNavigationRequest,
    capabilities: &Value,
) -> bool {
    request.kind == "definition"
        && request.editor_overlay.is_some()
        && request.project_context.is_some()
        && advertises_query_feature(
            capabilities,
            if has_kotlin_overlay(request) {
                KOTLIN_JVM_STATIC_MIXED_DRAFT_DEFINITION
            } else {
                KOTLIN_JVM_STATIC_DRAFT_DEFINITION
            },
        )
}

fn supports_jvm_static_references(request: &JavaNavigationRequest, capabilities: &Value) -> bool {
    request.kind == "references"
        && request.project_context.is_some()
        && advertises_query_feature(
            capabilities,
            if has_kotlin_overlay(request) {
                KOTLIN_JVM_STATIC_MIXED_DRAFT_REFERENCES
            } else if request.editor_overlay.is_some() {
                KOTLIN_JVM_STATIC_DRAFT_REFERENCES
            } else {
                SAVED_JVM_STATIC_COMPANION_REFERENCES
            },
        )
}

fn supports_java_method_references(request: &JavaNavigationRequest, capabilities: &Value) -> bool {
    request.kind == "references"
        && request.project_context.is_some()
        && advertises_query_feature(
            capabilities,
            if request.editor_overlay.is_some() {
                JAVA_METHOD_DRAFT_REFERENCES
            } else {
                JAVA_METHOD_SAVED_REFERENCES
            },
        )
}

fn supports_java_test_navigation(request: &JavaNavigationRequest, capabilities: &Value) -> bool {
    if request.project_context.is_none() || request.review_kotlin_target.is_some() || request.editor_refactoring.is_some() {
        return false;
    }
    let feature = match (request.kind.as_str(), request.editor_overlay.is_some()) {
        ("definition", false) => "javaSavedTestKotlinFunctionDefinition",
        ("definition", true) => "javaDraftTestKotlinFunctionDefinition",
        ("references", false) => "javaSavedTestLocalJavaMethodReferences",
        ("references", true) => "javaDraftTestLocalJavaMethodReferences",
        _ => return false,
    };
    advertises_query_feature(capabilities, feature)
}

fn java_test_navigation_evidence(raw: &Value) -> bool {
    raw["sourceSetKind"] == "test"
        && matches!(raw["javaEvidence"].as_str(), Some("saved-main-source-classes" | "attested-main-output"))
        && raw.get("downstreamMainScope").is_none()
        && raw.get("downstreamMainScopes").is_none()
}

fn advertises_query_feature(capabilities: &Value, feature: &str) -> bool {
    capabilities["methods"].as_array().is_some_and(|methods| {
        methods.iter().any(|method| {
            method["name"] == "intelligence.query" && method["features"][feature] == true
        })
    })
}

fn pin_editor_overlay(
    params: &mut Value,
    request: &JavaNavigationRequest,
    capabilities: &Value,
) -> Result<Option<String>, String> {
    let Some(overlay) = &request.editor_overlay else { return Ok(None) };
    if !advertises_query_feature(capabilities, "javaImmutableEditorOverlayExpectedAuthority") {
        return Ok(None);
    }
    if overlay.documents.iter().any(|document| !document.path.ends_with(".java")) {
        return Ok(None);
    }
    let selected = overlay.documents.iter().find(|document| {
        document.path == request.document.path && document.text == request.document.text
    }).ok_or("The Java navigation request is missing its selected editor buffer.")?;
    let hash = super::editor_overlay::hash(&overlay.documents);
    params["expectedDocumentVersion"] = json!(selected.version);
    params["expectedDocumentSha256"] = json!(digest(selected.text.as_bytes()));
    params["expectedOverlayHash"] = json!(hash);
    Ok(Some(hash))
}

fn verify_pinned_overlay(raw: &Value, expected: Option<&str>) -> Result<(), String> {
    if raw["status"] == "ready" && expected.is_some_and(|hash| raw["sourceAuthority"]["overlayHash"] != hash) {
        return Err("RefactorKit returned an uncorrelated Java editor overlay hash.".into());
    }
    Ok(())
}

fn kotlin_definition_toolchain(
    sdk: &Path,
    compiler: Option<&OsStr>,
    classpath: Option<&OsStr>,
) -> Result<Option<Value>, String> {
    let (compiler, classpath) = match (compiler, classpath) {
        (None, None) => return Ok(None),
        (Some(compiler), Some(classpath)) => (compiler, classpath),
        _ => return Err("Set both Kotlin definition compiler variables before starting the IDE.".into()),
    };
    super::kotlin_toolchain::KotlinCompilerSettings::from_environment(compiler, classpath)
        .toolchain(sdk)
        .map(Some)
}

pub(super) fn configured_kotlin_toolchain(sdk: &Path) -> Result<Option<Value>, String> {
    if let Some(settings) = super::kotlin_toolchain::load()? {
        return settings.toolchain(sdk).map(Some);
    }
    let compiler = std::env::var_os(KOTLIN_DEFINITION_COMPILER_JAR);
    let classpath = std::env::var_os(KOTLIN_DEFINITION_COMPILER_CLASSPATH);
    kotlin_definition_toolchain(sdk, compiler.as_deref(), classpath.as_deref())
}

fn rpc_failure_message(
    error_kind: super::transport::SessionCallErrorKind,
    has_project_context: bool,
) -> &'static str {
    use super::transport::SessionCallErrorKind;

    match (error_kind, has_project_context) {
        (SessionCallErrorKind::Session, true) => {
            "RefactorKit could not complete Java navigation. The project session was retired; synchronize the Java project and retry."
        }
        (SessionCallErrorKind::Session, false) => {
            "RefactorKit could not complete Java navigation. Its session was retired; retry the query."
        }
        (SessionCallErrorKind::Protocol, true) => {
            "RefactorKit returned an invalid Java navigation response. The project session was retired; synchronize the Java project and retry."
        }
        (SessionCallErrorKind::Protocol, false) => {
            "RefactorKit returned an invalid Java navigation response. Its session was retired; retry the query."
        }
        (SessionCallErrorKind::RequestTooLarge, true) => {
            "The Java navigation request exceeds RefactorKit's 1 MiB JSON limit. Reduce the unsaved Java overlay and retry."
        }
        (SessionCallErrorKind::RequestTooLarge, false) => {
            "The Java navigation request exceeds RefactorKit's 1 MiB JSON limit."
        }
        (SessionCallErrorKind::Rejected, true) => {
            "RefactorKit refused Java navigation. The project session was retired; synchronize the Java project and retry."
        }
        (SessionCallErrorKind::Rejected, false) => "RefactorKit refused Java navigation.",
    }
}

fn recoverable_query_error(
    request: &JavaNavigationRequest,
    error: &super::transport::SessionCallError,
) -> Option<Value> {
    use super::transport::SessionCallErrorKind;

    // Local size refusal writes nothing. A correlated internal error also leaves
    // the transport synchronized. Preserve the selected context in both cases.
    let message = match (error.kind, error.rpc_code) {
        (SessionCallErrorKind::RequestTooLarge, _) => {
            rpc_failure_message(error.kind, request.project_context.is_some())
        }
        (SessionCallErrorKind::Rejected, Some(JSON_RPC_INTERNAL_ERROR)) => {
            "RefactorKit returned an internal error for this Java query. The project context remains selected; retry the query."
        }
        _ => return None,
    };
    Some(result(request, "refused", message))
}

fn trace_navigation_phase(request_id: &str, phase: &str, started: Instant, succeeded: bool) {
    trace_snapshot(
        "navigation.phase",
        json!({
            "requestId": request_id,
            "phase": phase,
            "elapsedMs": started.elapsed().as_millis(),
            "outcome": if succeeded { "success" } else { "failure" },
        }),
    );
}

#[cfg(test)]
#[path = "java_navigation_tests.rs"]
mod tests;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Position {
    pub(super) line: u64,
    pub(super) character: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Document {
    pub(super) path: String,
    pub(super) text: String,
    pub(super) version: u64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct JavaNavigationRequest {
    pub(super) editor_refactoring: Option<super::java_editor_refactoring::Request>,
    pub(super) project_context: Option<ProjectContext>,
    pub(super) editor_overlay: Option<EditorOverlay>,
    pub(super) workspace_id: String,
    pub(super) generation: u64,
    pub(super) request_id: String,
    pub(super) kind: String,
    direction: Option<String>,
    review_kotlin_target: Option<KotlinReviewTarget>,
    pub(super) document: Document,
    pub(super) position: Position,
    include_declaration: bool,
    pub(super) limit: u64,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum KotlinReviewTarget {
    Type,
    Function,
    Property,
    ReturnType,
}

impl JavaNavigationRequest {
    fn reviews_kotlin_function(&self) -> bool {
        matches!(self.review_kotlin_target, Some(KotlinReviewTarget::Function | KotlinReviewTarget::ReturnType))
    }

    pub(super) fn editor_diagnostics(request: super::java_editor_diagnostics::Request) -> Self {
        Self {
            editor_refactoring: None,
            project_context: Some(request.project_context),
            editor_overlay: Some(request.editor_overlay),
            workspace_id: request.workspace_id,
            generation: request.generation,
            request_id: request.request_id,
            kind: "diagnostics".into(),
            direction: None,
            review_kotlin_target: None,
            document: request.document,
            position: Position {
                line: 0,
                character: 0,
            },
            include_declaration: false,
            limit: request.limit,
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct EditorOverlay {
    pub(super) documents: Vec<Document>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ProjectContext {
    pub(super) project_path: String,
    pub(super) sdk_home: String,
    pub(super) maven_repository: String,
    pub(super) active_maven_profiles: Vec<String>,
    pub(super) inactive_maven_profiles: Vec<String>,
    pub(super) snapshot_hash: String,
    pub(super) context_hash: String,
    #[serde(default = "java_project_context_v1")]
    pub(super) context_schema_version: String,
    pub(super) platform_identities: Vec<String>,
    gradle: Option<super::java_project_context::GradleSettings>,
}

fn java_project_context_v1() -> String {
    "java-project-context-v1".into()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct JavaNavigationContext {
    workspace_id: String,
    generation: u64,
}

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
struct NavigationRequestKey {
    workspace_id: String,
    generation: u64,
    request_id: String,
}

#[derive(Default)]
struct NavigationCancellationRegistry(Mutex<HashMap<NavigationRequestKey, Arc<AtomicBool>>>);

struct NavigationCancellationRegistration {
    registry: Arc<NavigationCancellationRegistry>,
    key: NavigationRequestKey,
    cancelled: Arc<AtomicBool>,
}

impl Drop for NavigationCancellationRegistration {
    fn drop(&mut self) {
        if let Ok(mut active) = self.registry.0.lock() {
            if active
                .get(&self.key)
                .is_some_and(|current| Arc::ptr_eq(current, &self.cancelled))
            {
                active.remove(&self.key);
            }
        }
    }
}

impl NavigationCancellationRegistry {
    fn register(
        self: &Arc<Self>,
        request: &JavaNavigationRequest,
    ) -> Result<(Arc<AtomicBool>, NavigationCancellationRegistration), String> {
        let key = NavigationRequestKey {
            workspace_id: request.workspace_id.clone(),
            generation: request.generation,
            request_id: request.request_id.clone(),
        };
        let cancelled = Arc::new(AtomicBool::new(false));
        let mut active = self
            .0
            .lock()
            .map_err(|_| "Java navigation is unavailable.")?;
        if active.contains_key(&key) {
            return Err("Duplicate active Java navigation request.".into());
        }
        active.insert(key.clone(), cancelled.clone());
        Ok((
            cancelled.clone(),
            NavigationCancellationRegistration {
                registry: self.clone(),
                key,
                cancelled,
            },
        ))
    }

    fn cancel(&self, workspace_id: &str, generation: u64, request_id: &str) -> bool {
        let key = NavigationRequestKey {
            workspace_id: workspace_id.to_string(),
            generation,
            request_id: request_id.to_string(),
        };
        let Ok(active) = self.0.lock() else {
            return false;
        };
        let Some(cancelled) = active.get(&key) else {
            return false;
        };
        cancelled.store(true, Ordering::SeqCst);
        true
    }

    fn cancel_context(&self, workspace_id: &str, generation: u64) {
        if let Ok(active) = self.0.lock() {
            for (key, cancelled) in active.iter() {
                if key.workspace_id == workspace_id && key.generation == generation {
                    cancelled.store(true, Ordering::SeqCst);
                }
            }
        }
    }

    fn cancel_all(&self) {
        if let Ok(active) = self.0.lock() {
            for cancelled in active.values() {
                cancelled.store(true, Ordering::SeqCst);
            }
        }
    }
}

pub(super) fn prepare_stop(
    context: JavaNavigationContext,
    state: &JavaNavigationState,
) -> Result<impl FnOnce() -> Result<(), String> + Send + 'static, String> {
    if context.generation == 0 || context.generation > MAX_SAFE_INTEGER {
        return Err("Invalid Java navigation stop authority.".into());
    }
    state
        .2
        .cancel_context(&context.workspace_id, context.generation);
    let owned = state.0.clone();
    Ok(move || {
        let mut active = owned
            .lock()
            .map_err(|_| "Java navigation is unavailable.")?;
        if active.as_ref().is_some_and(|session| {
            session.binding.workspace_id == context.workspace_id
                && session.generation == context.generation
        }) {
            reset(&mut active);
        }
        Ok::<(), String>(())
    })
}

pub(super) fn cancel_request(
    context: JavaNavigationContext,
    request_id: String,
    state: &JavaNavigationState,
) -> Result<(), String> {
    if context.generation == 0
        || context.generation > MAX_SAFE_INTEGER
        || context.workspace_id.is_empty()
        || context.workspace_id.len() > 128
        || context.workspace_id.chars().any(char::is_control)
        || request_id.is_empty()
        || request_id.len() > 128
        || request_id.chars().any(char::is_control)
    {
        return Err("Invalid Java navigation cancellation authority.".into());
    }
    state
        .2
        .cancel(&context.workspace_id, context.generation, &request_id);
    Ok(())
}

struct ActiveSession {
    binding: CurrentWorkspaceBinding,
    generation: u64,
    session: Session,
    capabilities: Value,
    project_context: Option<ProjectContext>,
    opened: Option<(String, u64)>,
}

#[derive(Default)]
pub struct JavaNavigationState(
    Arc<Mutex<Option<ActiveSession>>>,
    Option<Arc<super::java_project_context::Manager>>,
    Arc<NavigationCancellationRegistry>,
);

impl JavaNavigationState {
    pub fn new(context: &super::JavaProjectContextState) -> Self {
        Self(
            Default::default(),
            Some(context.shared()),
            Default::default(),
        )
    }
    pub fn shutdown_all(&self) {
        self.2.cancel_all();
        if let Ok(mut session) = self.0.lock() {
            reset(&mut session);
        }
    }
}

impl Drop for JavaNavigationState {
    fn drop(&mut self) {
        self.shutdown_all();
    }
}

fn reset(active: &mut Option<ActiveSession>) {
    if let Some(mut active) = active.take() {
        terminate(&mut active.session.child);
    }
}

pub(super) fn result(request: &JavaNavigationRequest, status: &str, message: &str) -> Value {
    json!({
        "workspaceId": request.workspace_id, "generation": request.generation,
        "requestId": request.request_id, "kind": request.kind,
        "documentPath": request.document.path, "documentVersion": request.document.version,
        "status": status, "message": message
    })
}

fn kotlin_navigation_settings_required(request: &JavaNavigationRequest, message: &str) -> Value {
    let mut refusal = result(request, "unavailable", message);
    refusal["refusalCode"] = json!("kotlin.compilerSettingsRequired");
    refusal
}

fn selected_context_refusal(
    request: &JavaNavigationRequest,
    message: &str,
    context_retired: bool,
) -> Value {
    let mut response = result(request, "refused", message);
    let context_retired = context_retired
        || message == super::java_project_context::SESSION_RETIRED_MESSAGE
        || message == super::java_project_context::MAVEN_RUNTIME_CHANGED_MESSAGE;
    if context_retired && request.project_context.is_some() {
        response["projectContextRetired"] = json!(true);
    }
    response
}

// Saved-input changes invalidate semantic authority. Only read-only SDK queries
// can retain the live session; refactoring and unclassified failures still reset it.
fn saved_inputs_refusal(request: &JavaNavigationRequest, message: &str) -> Result<Value, String> {
    if request.project_context.is_some() && request.editor_refactoring.is_none() {
        Ok(selected_context_refusal(request, message, true))
    } else {
        Err(message.into())
    }
}

pub(super) fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
pub(super) fn sha256(value: Option<&Value>) -> Option<&str> {
    value.and_then(Value::as_str).filter(|value| {
        value.len() == 64
            && value
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    })
}
fn integer(value: Option<&Value>) -> Option<u64> {
    value
        .and_then(Value::as_u64)
        .filter(|number| *number <= MAX_SAFE_INTEGER)
}

pub(super) fn source(root: &Path, path: &str) -> Result<String, String> {
    if path.is_empty()
        || path.len() > 4096
        || path.contains('\\')
        || path.contains(':')
        || path.contains('\0')
        || path
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
        || !Path::new(path)
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
    {
        return Err("Java navigation requires a workspace-relative source path.".into());
    }
    let resolved = root
        .join(path)
        .canonicalize()
        .map_err(|_| "The Java source file is unavailable.")?;
    ensure_within_root(root, &resolved)
        .map_err(|_| "The Java source file escapes the workspace.")?;
    let metadata = fs::metadata(&resolved).map_err(|_| "The Java source file is unavailable.")?;
    if !metadata.is_file() || metadata.len() > MAX_SOURCE_BYTES {
        return Err(
            "The Java source file exceeds the navigation limit or is not a regular file.".into(),
        );
    }
    let bytes = fs::read(resolved).map_err(|_| "The Java source file is unreadable.")?;
    if bytes.len() as u64 > MAX_SOURCE_BYTES {
        return Err("The Java source file exceeds the navigation limit.".into());
    }
    String::from_utf8(bytes).map_err(|_| "Java navigation requires UTF-8 source files.".into())
}

pub(super) fn valid_position(text: &str, point: &Position) -> bool {
    if point.line > MAX_SAFE_INTEGER || point.character > MAX_SAFE_INTEGER {
        return false;
    }
    let Some(line) = text.split('\n').nth(point.line as usize) else {
        return false;
    };
    let line = line.strip_suffix('\r').unwrap_or(line);
    let mut offset = 0;
    for character in line.chars() {
        if offset == point.character {
            return true;
        }
        offset += character.len_utf16() as u64;
        if offset > point.character {
            return false;
        }
    }
    offset == point.character
}

fn validate_request(request: &JavaNavigationRequest, root: &Path) -> Result<String, String> {
    let valid_direction = match request.kind.as_str() {
        "typeHierarchy" => matches!(
            request.direction.as_deref(),
            Some("supertypes" | "subtypes" | "both")
        ),
        "callHierarchy" => matches!(request.direction.as_deref(), Some("incoming" | "outgoing")),
        _ => request.direction.is_none(),
    };
    if !matches!(
        request.kind.as_str(),
        "definition"
            | "references"
            | "typeDefinition"
            | "typeHierarchy"
            | "callHierarchy"
            | "implementations"
            | "mutationSelection"
            | "diagnostics"
            | "signatureHelp"
            | "completion"
    ) || request.editor_refactoring.is_some() && request.kind != "mutationSelection"
        || request.kind == "mutationSelection"
            && (request.project_context.is_none() || request.editor_overlay.is_none())
        || request.kind == "signatureHelp"
            && (request.project_context.is_none() || request.editor_overlay.is_none() || request.limit != 1)
        || request.kind == "completion"
            && (request.project_context.is_none() || request.editor_overlay.is_none()
                || request.review_kotlin_target.is_some() || request.include_declaration
                || request.limit > super::java_static_completion::LIMIT)
        || request.kind == "diagnostics"
            && (request.project_context.is_none()
                || request.editor_overlay.is_none()
                || request.limit > 500)
        || request.limit == 0
        || request.limit > 1000
        || matches!(request.kind.as_str(), "definition" | "typeDefinition") && request.limit != 1
        || request.kind == "typeHierarchy" && request.limit > MAX_TYPE_HIERARCHY_ITEMS
        || request.kind == "callHierarchy" && request.limit > MAX_CALL_HIERARCHY_ITEMS
        || request.kind == "implementations" && request.limit > MAX_IMPLEMENTATION_ITEMS
        || !valid_direction
        || request.generation == 0
        || request.generation > MAX_SAFE_INTEGER
        || request.document.version == 0
        || request.document.version > MAX_SAFE_INTEGER
        || request.request_id.is_empty()
        || request.request_id.len() > 128
        || request.request_id.chars().any(char::is_control)
        || !request.document.path.ends_with(".java")
        || request.document.text.len() as u64 > MAX_SOURCE_BYTES
    {
        return Err("Invalid or oversized Java navigation request.".into());
    }
    let text = source(root, &request.document.path)?;
    if let Some(overlay) = &request.editor_overlay {
        let mut paths = std::collections::HashSet::new();
        if request.project_context.is_none()
            || overlay.documents.is_empty()
            || overlay.documents.len() > 128
            || overlay.documents.iter().any(|document| {
                !paths.insert(&document.path)
                    || document.version == 0
                    || document.version > i32::MAX as u64
                    || !(document.path.ends_with(".java")
                        || matches!(request.kind.as_str(), "definition" | "references")
                            && document.path.ends_with(".kt"))
                    || document.text.len() as u64 > MAX_SOURCE_BYTES
                    || source(root, &document.path).is_err()
            })
            || overlay
                .documents
                .iter()
                .map(|document| document.text.len())
                .sum::<usize>()
                > MAX_PREVIEW_BYTES
            || !overlay.documents.iter().any(|document| {
                document.path == request.document.path && document.text == request.document.text
                    // Position navigation also correlates a Monaco model version, which can
                    // differ from the editor-buffer inventory's independent version counter.
                    && (!matches!(request.kind.as_str(), "diagnostics" | "completion")
                        || document.version == request.document.version)
            })
        {
            return Err("Invalid immutable Java editor overlay.".into());
        }
    } else if text != request.document.text {
        return Err(
            "Save this Java file before binding navigation; editor overlays are unavailable."
                .into(),
        );
    }
    if !valid_position(&request.document.text, &request.position) {
        return Err("The Java editor position is stale or outside the source file.".into());
    }
    Ok(text)
}

fn advertised(capabilities: &Value, kind: &str) -> bool {
    if capabilities["name"] != "RefactorKit"
        || capabilities["apiVersion"] != "0.2"
        || capabilities["protocol"] != "json-rpc-2.0"
        || capabilities["transport"] != "stdio"
        || capabilities["version"]
            .as_str()
            .is_none_or(|version| version.is_empty() || version.len() > 128)
    {
        return false;
    }
    let Some(methods) = capabilities["methods"].as_array() else {
        return false;
    };
    let query: Vec<_> = methods
        .iter()
        .filter(|method| method["name"] == "intelligence.query")
        .collect();
    let open: Vec<_> = methods
        .iter()
        .filter(|method| method["name"] == "project.open")
        .collect();
    if query.len() != 1 || open.len() != 1 {
        return false;
    }
    let method = query[0];
    if matches!(kind, "diagnostics" | "signatureHelp" | "completion") {
        let capability = match kind {
            "diagnostics" => "javaImmutableEditorOverlayDiagnostics",
            "completion" => super::java_static_completion::FEATURE,
            _ => super::java_signature_help::FEATURE,
        };
        return method["requiresProject"] == true
            && method["writesWorkspace"] == false
            && open[0]["writesWorkspace"] == false
            && matches!(
                method["stability"].as_str(),
                Some("experimental" | "beta-contract" | "stable")
            )
            && [
                capability,
                "snapshotBound",
                "typedRefusal",
                "bounded",
            ]
            .iter()
            .all(|feature| method["features"][*feature] == true);
    }
    if kind == "mutationSelection" {
        return method["requiresProject"] == true
            && method["writesWorkspace"] == false
            && capabilities["javaContextRefactoring"]["editorSelectionSchemaVersion"]
                == "java-editor-mutation-selection-v1"
            && capabilities["javaContextRefactoring"]["dirtyEditorPreview"] == true
            && capabilities["javaContextRefactoring"]["editorPreviewMethod"]
                == "refactor.editor.preview"
            && capabilities["javaContextRefactoring"]["editorPreviewSchemaVersion"]
                == "java-editor-refactoring-v1"
            && methods.iter().any(|m| {
                m["name"] == "refactor.editor.preview"
                    && m["requiresProject"] == true
                    && m["writesWorkspace"] == false
            });
    }
    let (specific, position) = match kind {
        "definition" => ("javaSavedSnapshotDefinition", "definitionAtPosition"),
        "references" => ("javaSavedSnapshotReferences", "referencesAtPosition"),
        "typeDefinition" => (
            "javaSavedSnapshotTypeDefinition",
            "typeDefinitionAtPosition",
        ),
        "typeHierarchy" => ("javaSavedSnapshotTypeHierarchy", "typeHierarchyAtPosition"),
        "callHierarchy" => ("javaSavedSnapshotCallHierarchy", "callHierarchyAtPosition"),
        "implementations" => (
            "javaSavedSnapshotImplementations",
            "implementationsAtPosition",
        ),
        _ => return false,
    };
    method["requiresProject"] == true
        && method["writesWorkspace"] == false
        && matches!(
            method["stability"].as_str(),
            Some("experimental" | "beta-contract" | "stable")
        )
        && [
            specific,
            position,
            "snapshotBound",
            "typedRefusal",
            "bounded",
        ]
        .iter()
        .all(|name| method["features"][*name] == true)
        && open[0]["writesWorkspace"] == false
}

fn open(
    session: &mut Session,
    root: &Path,
    context: Option<&ProjectContext>,
    request_id: &str,
    phase: &str,
    cancelled: &AtomicBool,
) -> Result<(String, u64), String> {
    let mut params = json!({"root": root, "resolveDependencies": false});
    if let Some(context) = context {
        params["activeMavenProfiles"] = json!(context.active_maven_profiles);
        params["inactiveMavenProfiles"] = json!(context.inactive_maven_profiles);
        if !context.maven_repository.is_empty() {
            params["mavenRepository"] = json!(context.maven_repository);
        }
    }
    let started = Instant::now();
    let response = session_call_detailed_cancellable(
        session,
        "project.open",
        params,
        REQUEST_TIMEOUT,
        cancelled,
    );
    trace_navigation_phase(request_id, phase, started, response.is_ok());
    let value = response.map_err(|_| "RefactorKit could not open the saved Java project.")?;
    let returned_root = value["root"]
        .as_str()
        .and_then(|path| Path::new(path).canonicalize().ok());
    let hash = sha256(value.get("snapshotHash")).ok_or("Invalid RefactorKit project snapshot.")?;
    let generation = integer(value.get("indexGeneration"))
        .filter(|number| *number > 0)
        .ok_or("Invalid RefactorKit index generation.")?;
    if returned_root.as_deref() != Some(root) {
        return Err("RefactorKit opened another workspace.".into());
    }
    Ok((hash.to_string(), generation))
}

pub(super) fn point(value: &Value) -> Result<Position, String> {
    Ok(Position {
        line: integer(value.get("line")).ok_or("Invalid Java location line.")?,
        character: integer(value.get("character")).ok_or("Invalid Java location column.")?,
    })
}

pub(super) fn normalize_editor_overlay_authority(
    raw: &Value,
    expected: &[Document],
    base_hash: &str,
    expected_overlay_hash: Option<&str>,
) -> Result<Value, String> {
    let authority = &raw["sourceAuthority"];
    let documents = authority["documents"]
        .as_array()
        .ok_or("Missing immutable Java document authority.")?;
    if authority["kind"] != "immutable-editor-overlay"
        || authority["baseSnapshotHash"] != base_hash
        || sha256(authority.get("overlayHash")).is_none()
        || sha256(raw.get("providerSnapshotHash")).is_none()
        || expected_overlay_hash.is_some_and(|hash| authority["overlayHash"] != hash)
        || documents.len() != expected.len()
        || expected.iter().any(|original| {
            documents
                .iter()
                .filter(|actual| {
                    actual["path"] == original.path
                        && actual["version"] == original.version
                        && actual["contentSha256"] == digest(original.text.as_bytes())
                })
                .count()
                != 1
        })
    {
        return Err("RefactorKit did not attest the immutable Java editor buffers.".into());
    }
    Ok(
        json!({"baseSnapshotHash":base_hash,"providerSnapshotHash":raw["providerSnapshotHash"],
        "overlayHash":authority["overlayHash"],"documents":documents}),
    )
}

pub(super) fn normalize_location(
    location: &Value,
    root: &Path,
    overlay: Option<&EditorOverlay>,
    contents: &mut HashMap<String, String>,
    preview_bytes: &mut usize,
) -> Result<Value, String> {
    let path = location["path"]
        .as_str()
        .ok_or("Invalid Java source location.")?;
    if !contents.contains_key(path) {
        let text = if let Some(document) = overlay.and_then(|overlay| {
            overlay
                .documents
                .iter()
                .find(|document| document.path == path)
        }) {
            document.text.clone()
        } else {
            source(root, path)?
        };
        *preview_bytes += text.len();
        if *preview_bytes > MAX_PREVIEW_BYTES {
            return Err(
                "Java navigation previews exceed the 8 MiB source limit; request fewer results."
                    .into(),
            );
        }
        contents.insert(path.to_string(), text);
    }
    let text = &contents[path];
    let start = point(&location["range"]["start"])?;
    let end = point(&location["range"]["end"])?;
    if !valid_position(text, &start)
        || !valid_position(text, &end)
        || (end.line, end.character) < (start.line, start.character)
    {
        return Err("RefactorKit returned an invalid UTF-16 Java source range.".into());
    }
    Ok(
        json!({"path": path, "range": {"start": {"line": start.line, "character": start.character}, "end": {"line": end.line, "character": end.character}}}),
    )
}

fn bounded_string_field<'a>(value: &'a Value, key: &str, max: usize) -> Result<&'a str, String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty() && text.len() <= max)
        .ok_or_else(|| format!("Invalid Java method identity field `{key}`."))
}

fn normalize_method_identity(value: &Value) -> Result<Value, String> {
    if value["schemaVersion"] != "java-method-binding-identity-v1" {
        return Err("Unsupported Java method binding identity schema.".into());
    }
    let name = bounded_string_field(value, "name", 1024)?;
    let qualified_name = bounded_string_field(value, "qualifiedName", 4096)?;
    let binding_key = bounded_string_field(value, "bindingKey", 8192)?;
    let jvm_identity = match value.get("jvmIdentity") {
        Some(Value::Null) => Value::Null,
        Some(identity) => {
            let kind = bounded_string_field(identity, "kind", 16)?;
            if !matches!(kind, "type" | "callable" | "field") {
                return Err("Invalid Java JVM method identity kind.".into());
            }
            json!({
                "kind": kind,
                "ownerBinaryName": bounded_string_field(identity, "ownerBinaryName", 1024)?,
                "memberName": bounded_string_field(identity, "memberName", 1024)?,
                "descriptor": bounded_string_field(identity, "descriptor", 4096)?,
            })
        }
        None => return Err("Java method identity omitted its JVM identity field.".into()),
    };
    Ok(json!({
        "schemaVersion": "java-method-binding-identity-v1",
        "name": name,
        "qualifiedName": qualified_name,
        "bindingKey": binding_key,
        "jvmIdentity": jvm_identity,
    }))
}

fn normalize(
    raw: Value,
    request: &JavaNavigationRequest,
    root: &Path,
    hash: &str,
    generation: u64,
    source_hash: &str,
    version: &str,
) -> Result<Value, String> {
    if raw["schemaVersion"] != 1
        || raw["requestId"] != request.request_id
        || raw["kind"] != request.kind
        || raw["snapshotHash"] != hash
        || integer(raw.get("indexGeneration")).is_none_or(|number| number < generation)
    {
        return Err("RefactorKit returned stale or uncorrelated Java navigation evidence.".into());
    }
    if raw["status"] == "refused" {
        let message = raw["error"]["message"]
            .as_str()
            .filter(|message| !message.is_empty() && message.len() <= 1024)
            .ok_or("Invalid RefactorKit refusal.")?;
        let mut response = result(request, "refused", message);
        if let Some(code) = raw["error"]["code"].as_str().filter(|code| {
            !code.is_empty()
                && code.len() <= 128
                && code
                    .chars()
                    .all(|character| character.is_ascii_alphanumeric() || "._-".contains(character))
                && code
                    .chars()
                    .next()
                    .is_some_and(|character| character.is_ascii_alphanumeric())
        }) {
            response["refusalCode"] = json!(code);
        }
        return Ok(response);
    }
    if request.kind == "diagnostics" {
        return super::java_editor_diagnostics::normalize(raw, request, root, hash, version);
    }
    if request.kind == "signatureHelp" {
        return super::java_signature_help::normalize(&raw, request, hash, version);
    }
    if request.kind == "completion" {
        return super::java_static_completion::normalize(&raw, request, hash);
    }
    let jvm_static_references =
        request.kind == "references" && has_kotlin_jvm_static_identity(&raw);
    let java_method_references = match raw.get("sameModuleJavaMethodReferencesAnalyzed") {
        None => false,
        Some(Value::Bool(true)) if request.kind == "references"
            && request.project_context.is_some() && !jvm_static_references => true,
        Some(_) => return Err("RefactorKit returned Java method usages outside the requested project context.".into()),
    };
    let java_test_navigation = raw["sourceSetKind"] == "test";
    if java_test_navigation
        && (!java_test_navigation_evidence(&raw)
            || !(java_method_references || request.kind == "definition" && has_saved_kotlin_function_kind(&raw)))
    {
        return Err("RefactorKit returned invalid Java TEST navigation evidence.".into());
    }
    let named_function_references = request.kind == "references" && raw.get("kotlinSourceName").is_some();
    let downstream_function_name = match raw.get("downstreamMainKotlinFunctionAnalyzed") {
        None => None,
        Some(Value::Bool(true)) if request.kind == "references" && request.project_context.is_some()
            && (request.editor_overlay.is_none() || has_jvm_source_overlay(request)) && !java_method_references
            && !jvm_static_references && !named_function_references =>
                Some(super::kotlin_structure::downstream_kotlin_function_name(&raw)
                    .ok_or("Invalid downstream Kotlin function reference identity.")?),
        Some(_) => return Err("RefactorKit returned Kotlin function usages outside the supported project context.".into()),
    };
    let dependent_method_modules = raw.get("downstreamMainScopes").map(|scopes| {
        if downstream_function_name.is_none() && !(java_method_references && request.editor_overlay.is_none()) {
            return Err("RefactorKit returned dependent modules outside the supported JVM usages.");
        }
        super::kotlin_structure::verified_java_method_dependent_module_count(scopes)
            .ok_or("RefactorKit returned invalid dependent module scope.")
    }).transpose()?;
    if downstream_function_name.is_some() && dependent_method_modules.is_none() {
        return Err("RefactorKit returned Kotlin function usages without dependent module scope.".into());
    }
    let cross_language_references = jvm_static_references || java_method_references || named_function_references
        || downstream_function_name.is_some();
    let mixed_draft_references = jvm_static_references && has_kotlin_overlay(request);
    if raw.get("sameModuleMixedDraftCallersAnalyzed")
        != mixed_draft_references.then_some(&Value::Bool(true))
    {
        return Err(
            "RefactorKit did not attest JVM usages across the captured Java and Kotlin drafts."
                .into(),
        );
    }
    let named_reference_names = if named_function_references {
        if request.project_context.is_none() {
            return Err("RefactorKit returned Kotlin usages outside saved project context.".into());
        }
        Some(named_kotlin_reference_names(&raw).ok_or("Invalid Kotlin function reference identity.")?)
    } else {
        None
    };
    let reference_name = if java_method_references {
        let name = if java_test_navigation {
            super::kotlin_structure::java_method_reference_name(&raw)
        } else {
            local_java_method_reference_name(&raw)
        };
        Some(name.ok_or("Invalid Java method reference identity.")?)
    } else if jvm_static_references {
        if request.project_context.is_none() {
            return Err(
                "RefactorKit returned JVM usages without the selected Java project context.".into(),
            );
        }
        Some(
            jvm_static_reference_name(&raw)
                .ok_or("Invalid JVM static companion reference identity.")?,
        )
    } else {
        downstream_function_name
    };
    if raw["status"] != "ready"
        || raw["providerId"] != "java-jdt-bindings-v1"
        || raw["backend"] != BACKEND
        || raw["evidence"] != "compiler"
        || !matches!(raw["completeness"].as_str(), Some("semantic" | "partial"))
        || (request.kind == "definition"
            && !cross_language_references
            && raw["completeness"] != "semantic")
        || sha256(raw.get("provenanceHash")).is_none()
    {
        return Err(
            "RefactorKit did not attest the requested Java source and compiler bindings.".into(),
        );
    }
    if request.kind != "callHierarchy" && raw.get("targetScope").is_some() {
        return Err(
            "RefactorKit returned call-hierarchy target scope for another query kind.".into(),
        );
    }
    let overlay_receipt = if let Some(overlay) = &request.editor_overlay {
        Some(normalize_editor_overlay_authority(
            &raw,
            &overlay.documents,
            hash,
            None,
        )?)
    } else {
        if raw["sourceAuthority"]["kind"] != "saved-snapshot"
            || raw["sourceAuthority"]["path"] != request.document.path
            || raw["sourceAuthority"]["contentSha256"] != source_hash
        {
            return Err("RefactorKit did not attest the requested saved Java source.".into());
        }
        None
    };
    if let Some(context) = &request.project_context {
        if raw["contextSchemaVersion"].as_str() != Some(context.context_schema_version.as_str())
            || raw["contextHash"] != context.context_hash
            || raw["platformIdentities"] != json!(context.platform_identities)
        {
            return Err(
                "RefactorKit did not attest the selected Java SDK and effective project context."
                    .into(),
            );
        }
    }
    if matches!(
        request.kind.as_str(),
        "typeDefinition" | "typeHierarchy" | "callHierarchy" | "implementations" | "hover"
    ) {
        super::schema_validator::validate_java_navigation_response(&request.kind, &raw).map_err(
            |error| {
                format!(
                    "RefactorKit returned a Java {} response that failed contract validation at {}: {}.",
                    request.kind, error.path, error.message
                )
            },
        )?;
    } else if request.kind == "definition"
        && raw.get("definitionOrigin").is_none()
        && raw.get("contextSchemaVersion").and_then(Value::as_str)
            != Some("java-project-context-v1")
    {
        super::schema_validator::validate_definition_response(&raw).map_err(|error| {
            format!(
                "RefactorKit returned a Java definition response that failed contract validation at {}: {}.",
                error.path, error.message
            )
        })?;
    } else if request.kind == "references"
        && !cross_language_references
        && raw.get("sameModuleMixedDraftCallersAnalyzed").is_none()
        && raw.get("jvmStaticBridgeIdentity").is_none()
        && raw.get("kotlinSourceName").is_none()
        && raw.get("downstreamMainScope").is_none()
        && raw.get("sourceSetKind").is_none()
        && raw.get("contextSchemaVersion").and_then(Value::as_str)
            != Some("java-project-context-v1")
    {
        super::schema_validator::validate_references_response(&raw).map_err(|error| {
            format!(
                "RefactorKit returned a Java references response that failed contract validation at {}: {}.",
                error.path, error.message
            )
        })?;
    }
    if request.kind == "mutationSelection" {
        super::java_editor_refactoring::validate_selection(&raw, request)?;
        return Ok(raw);
    }
    let mut contents = HashMap::new();
    let mut preview_bytes = 0;
    let mut locations = Vec::new();
    let mut items = Vec::new();
    let mut root_name = None;
    let mut target_kind = None;
    let mut scope = None;
    let mut target_scope = None;
    let mut direction = None;
    let property_definition = raw.get("kotlinPropertyIdentity").is_some();
    let saved_kotlin_function_definition = downstream_function_name.is_none() && has_saved_kotlin_function_kind(&raw);
    let transitive_kotlin_function_definition = raw.get("transitiveKotlinFunctionDefinition").is_some();
    let kotlin_method_reference_definition = raw.get("upstreamKotlinMethodReferenceDefinition").is_some();
    let saved_kotlin_type_definition = raw.get("typeDeclarationKind").is_some();
    let named_function_definition = request.kind == "definition" && raw.get("kotlinSourceName").is_some();
    let downstream_named_function_definition = named_function_definition && transitive_kotlin_function_definition;
    if downstream_named_function_definition
        && (request.review_kotlin_target != Some(KotlinReviewTarget::ReturnType) || request.editor_overlay.is_some())
    {
        return Err("RefactorKit returned a named Kotlin library declaration outside the saved return type review.".into());
    }
    let jvm_static_definition = !jvm_static_references && has_kotlin_jvm_static_identity(&raw);
    let ordinary_transitive_definition = transitive_kotlin_function_definition && !downstream_named_function_definition;
    let kotlin_function_definition = saved_kotlin_function_definition || ordinary_transitive_definition
        || kotlin_method_reference_definition;
    if [property_definition, saved_kotlin_type_definition, saved_kotlin_function_definition, ordinary_transitive_definition,
        named_function_definition, jvm_static_definition, kotlin_method_reference_definition]
        .into_iter().filter(|present| *present).count() > 1
    {
        return Err("RefactorKit returned conflicting Kotlin declaration evidence.".into());
    }
    if ((property_definition || saved_kotlin_type_definition
        || kotlin_function_definition && !java_test_navigation
            && !(kotlin_method_reference_definition && has_jvm_source_overlay(request)))
        && request.editor_overlay.is_some())
        || ((property_definition || saved_kotlin_type_definition || kotlin_function_definition || named_function_definition || jvm_static_definition)
            && (request.kind != "definition" || request.project_context.is_none()))
    {
        return Err("RefactorKit returned a Kotlin declaration outside its supported Java definition scope.".into());
    }
    match request.kind.as_str() {
        "definition" | "references" => {
            let values = raw[if request.kind == "definition" {
                "locations"
            } else {
                "references"
            }]
            .as_array()
            .ok_or("Invalid Java locations.")?;
            if values.len() > request.limit as usize
                || request.kind == "definition" && values.len() > 1
                || (property_definition || saved_kotlin_type_definition || kotlin_function_definition || named_function_definition || jvm_static_definition) && values.len() != 1
            {
                return Err("Java navigation exceeds the requested result limit.".into());
            }
            let mut reference_positions = HashSet::new();
            for location in values {
                if request.kind == "references"
                    && reference_name.is_none()
                    && named_reference_names.is_none()
                    && location["path"]
                        .as_str()
                        .is_some_and(|path| path.ends_with(".kt"))
                {
                    return Err(
                        "RefactorKit returned a Kotlin usage without JVM binding evidence.".into(),
                    );
                }
                if locations.len() >= MAX_NAVIGATION_LOCATIONS {
                    return Err(
                        "Java navigation result exceeds the supported location limit.".into(),
                    );
                }
                let normalized = normalize_location(
                    location,
                    root,
                    request.editor_overlay.as_ref(),
                    &mut contents,
                    &mut preview_bytes,
                )?;
                if property_definition || saved_kotlin_type_definition || kotlin_function_definition || named_function_definition || jvm_static_definition {
                    let path = normalized["path"]
                        .as_str()
                        .ok_or("Invalid Kotlin definition path.")?;
                    let start = point(&normalized["range"]["start"])?;
                    let end = point(&normalized["range"]["end"])?;
                    let destination_is_captured = request.editor_overlay.as_ref().is_some_and(|overlay| {
                        overlay.documents.iter().any(|document| document.path == path)
                    });
                    if saved_kotlin_type_definition {
                        super::kotlin_structure::verify_saved_java_kotlin_type_definition(
                            &raw, path, &contents[path], &start, &end,
                        )?;
                    } else if kotlin_function_definition {
                        if kotlin_method_reference_definition {
                            let origin = if destination_is_captured { "upstream-kotlin-draft" } else { "upstream-kotlin-source" };
                            if raw["definitionOrigin"] != origin {
                                return Err("RefactorKit returned the wrong source authority for the Kotlin declaration.".into());
                            }
                        }
                        if java_test_navigation {
                            let origin = if destination_is_captured { "local-kotlin-draft" } else { "local-kotlin-source" };
                            if raw["definitionOrigin"] != origin || raw["functionDeclarationKind"] != "top-level" {
                                return Err("RefactorKit returned an invalid Kotlin TEST declaration.".into());
                            }
                        }
                        super::kotlin_structure::verify_saved_java_kotlin_function_definition(
                            &raw, path, &contents[path], &start, &end,
                        )?;
                    } else if named_function_definition {
                        super::kotlin_structure::verify_named_kotlin_function_definition(
                            &raw, path, &contents[path], &start, &end, destination_is_captured,
                        )?;
                    } else if jvm_static_definition {
                        super::kotlin_structure::verify_jvm_static_companion_definition(
                            &raw, path, &contents[path], &start, &end, destination_is_captured,
                        )?;
                    } else {
                        super::kotlin_structure::verify_saved_java_kotlin_property_definition(
                            &raw, path, &contents[path], &start, &end,
                        )?;
                    }
                }
                let token_name = named_reference_names.map(|(kotlin, java)| {
                    if normalized["path"].as_str().is_some_and(|path| path.ends_with(".kt")) {
                        kotlin
                    } else {
                        java
                    }
                }).or(reference_name);
                if let Some(name) = jvm_reference_source_name(location, token_name,
                    java_method_references || downstream_function_name.is_some())? {
                    let path = normalized["path"]
                        .as_str()
                        .ok_or("Invalid JVM usage path.")?;
                    let start = point(&normalized["range"]["start"])?;
                    verify_jvm_reference_token(
                        name,
                        path,
                        &contents[path],
                        &start,
                        &point(&normalized["range"]["end"])?,
                    )?;
                    if !reference_positions.insert((path.to_owned(), start.line, start.character)) {
                        return Err("RefactorKit returned duplicate JVM usages.".into());
                    }
                }
                locations.push(normalized);
            }
        }
        "typeDefinition" => {
            let values = raw["locations"]
                .as_array()
                .ok_or("Invalid Java type definition locations.")?;
            if values.len() > 1
                || raw["target"]["name"].as_str().is_none()
                || raw["scope"] != "workspace-source"
            {
                return Err("Java type definition exceeds its result limit.".into());
            }
            root_name = raw["target"]["name"].as_str().map(str::to_string);
            scope = raw["scope"].as_str().map(str::to_string);
            for location in values {
                if locations.len() >= MAX_NAVIGATION_LOCATIONS {
                    return Err(
                        "Java navigation result exceeds the supported location limit.".into(),
                    );
                }
                locations.push(normalize_location(
                    location,
                    root,
                    request.editor_overlay.as_ref(),
                    &mut contents,
                    &mut preview_bytes,
                )?);
            }
        }
        "typeHierarchy" => {
            let raw_items = raw["items"]
                .as_array()
                .ok_or("Invalid Java type hierarchy items.")?;
            if raw_items.len() > request.limit as usize {
                return Err("Java type hierarchy exceeds the requested result limit.".into());
            }
            root_name = raw["root"]["name"].as_str().map(str::to_string);
            scope = raw["scope"].as_str().map(str::to_string);
            direction = raw["direction"].as_str().map(str::to_string);
            if root_name.is_none()
                || scope.as_deref() != Some("workspace-source")
                || direction != request.direction
            {
                return Err("Invalid Java type hierarchy authority or direction.".into());
            }
            for item in raw_items {
                let relation = item["relation"]
                    .as_str()
                    .ok_or("Missing Java hierarchy relation.")?;
                if !matches!(relation, "supertype" | "subtype") {
                    return Err("Invalid Java hierarchy relation.".into());
                }
                let symbol = &item["symbol"];
                let label = symbol["name"]
                    .as_str()
                    .filter(|name| !name.is_empty() && name.len() <= 1024)
                    .ok_or("Invalid Java hierarchy symbol.")?;
                let location = normalize_location(
                    &symbol["location"],
                    root,
                    request.editor_overlay.as_ref(),
                    &mut contents,
                    &mut preview_bytes,
                )?;
                locations.push(location.clone());
                items.push(json!({"label": label, "relation": relation, "location": location}));
            }
        }
        "callHierarchy" => {
            let raw_items = raw["items"]
                .as_array()
                .ok_or("Invalid Java call hierarchy items.")?;
            if raw_items.len() > request.limit as usize {
                return Err("Java call hierarchy exceeds the requested result limit.".into());
            }
            root_name = raw["root"]["name"].as_str().map(str::to_string);
            scope = raw["scope"].as_str().map(str::to_string);
            direction = raw["direction"].as_str().map(str::to_string);
            target_scope = raw
                .get("targetScope")
                .and_then(Value::as_str)
                .map(str::to_string);
            if root_name.is_none()
                || scope.as_deref() != Some("workspace-direct-invocations")
                || direction != request.direction
                || raw.get("targetScope").is_some()
                    && target_scope.as_deref() != Some("workspace-source+resolved-classpath")
            {
                return Err("Invalid Java call hierarchy authority or direction.".into());
            }
            for item in raw_items {
                let method = item.get("method").filter(|method| !method.is_null());
                let identity = item
                    .get("methodIdentity")
                    .map(normalize_method_identity)
                    .transpose()?;
                let source_navigation = item.get("sourceNavigation");
                if target_scope.is_some() && (identity.is_none() || source_navigation.is_none()) {
                    return Err("Classpath call hierarchy omitted a method identity or source-navigation status.".into());
                }
                let location = if let Some(method) = method {
                    let method_name = bounded_string_field(method, "name", 1024)?;
                    let method_location = normalize_location(
                        &method["location"],
                        root,
                        request.editor_overlay.as_ref(),
                        &mut contents,
                        &mut preview_bytes,
                    )?;
                    if let Some(source) = source_navigation {
                        if source["status"] != "available" || source.get("reason").is_some() {
                            return Err("Workspace call hierarchy target has invalid source-navigation status.".into());
                        }
                        let source_location = normalize_location(
                            &source["location"],
                            root,
                            request.editor_overlay.as_ref(),
                            &mut contents,
                            &mut preview_bytes,
                        )?;
                        if source_location != method_location {
                            return Err("Call hierarchy source navigation disagrees with its method location.".into());
                        }
                    }
                    let label = identity
                        .as_ref()
                        .and_then(|identity| identity["qualifiedName"].as_str())
                        .unwrap_or(method_name);
                    locations.push(method_location.clone());
                    Some((label.to_string(), method_location))
                } else {
                    if target_scope.is_none()
                        || identity.is_none()
                        || source_navigation.is_none_or(|source| {
                            source["status"] != "unavailable"
                                || source["reason"] != "classpathSourceUnavailable"
                                || source.get("location") != Some(&Value::Null)
                        })
                    {
                        return Err("Binary call hierarchy target lacks an explicit unavailable source-navigation status.".into());
                    }
                    let identity = identity.as_ref().unwrap();
                    let label = identity["qualifiedName"]
                        .as_str()
                        .ok_or("Invalid Java call hierarchy method identity.")?;
                    Some((label.to_string(), Value::Null))
                };
                let call_sites = item["callSites"]
                    .as_array()
                    .ok_or("Invalid Java call sites.")?;
                if call_sites.len() > 1000
                    || locations.len().saturating_add(call_sites.len() + 1)
                        > MAX_NAVIGATION_LOCATIONS
                {
                    return Err("Java call hierarchy exceeds the supported location limit.".into());
                }
                let mut normalized_call_sites = Vec::with_capacity(call_sites.len());
                for call_site in call_sites {
                    let call_site = normalize_location(
                        call_site,
                        root,
                        request.editor_overlay.as_ref(),
                        &mut contents,
                        &mut preview_bytes,
                    )?;
                    locations.push(call_site.clone());
                    normalized_call_sites.push(call_site);
                }
                let (label, method_location) =
                    location.ok_or("Invalid Java call hierarchy method.")?;
                let mut normalized_item =
                    json!({"label": label, "callSites": normalized_call_sites});
                if !method_location.is_null() {
                    normalized_item["location"] = method_location.clone();
                    if source_navigation.is_some() {
                        normalized_item["sourceNavigation"] =
                            json!({"status":"available","location":method_location});
                    }
                } else if source_navigation.is_some() {
                    normalized_item["sourceNavigation"] = json!({
                        "status":"unavailable",
                        "reason":"classpathSourceUnavailable",
                        "location":null
                    });
                }
                if let Some(identity) = identity {
                    normalized_item["methodIdentity"] = identity;
                }
                items.push(normalized_item);
            }
        }
        "implementations" => {
            let raw_items = raw["items"]
                .as_array()
                .ok_or("Invalid Java implementation items.")?;
            if raw_items.len() > request.limit as usize {
                return Err("Java implementations exceed the requested result limit.".into());
            }
            root_name = raw["root"]["name"].as_str().map(str::to_string);
            target_kind = raw["targetKind"].as_str().map(str::to_string);
            scope = raw["scope"].as_str().map(str::to_string);
            if root_name
                .as_ref()
                .is_none_or(|name| name.is_empty() || name.len() > 1024)
                || !matches!(target_kind.as_deref(), Some("type" | "method"))
                || scope.as_deref() != Some("workspace-source")
            {
                return Err("Invalid Java implementation target or scope.".into());
            }
            for item in raw_items {
                let relation = item["relation"]
                    .as_str()
                    .ok_or("Missing Java implementation relation.")?;
                let expected_relation = if target_kind.as_deref() == Some("type") {
                    "concreteType"
                } else {
                    "concreteMethod"
                };
                if relation != expected_relation {
                    return Err(
                        "Java implementation relation disagrees with its target kind.".into(),
                    );
                }
                let symbol = &item["symbol"];
                let label = symbol["name"]
                    .as_str()
                    .filter(|name| !name.is_empty() && name.len() <= 1024)
                    .ok_or("Invalid Java implementation symbol.")?;
                let location = normalize_location(
                    &symbol["location"],
                    root,
                    request.editor_overlay.as_ref(),
                    &mut contents,
                    &mut preview_bytes,
                )?;
                locations.push(location.clone());
                items.push(json!({"label": label, "relation": relation, "location": location}));
            }
        }
        _ => return Err("Unsupported Java navigation result kind.".into()),
    }
    if cross_language_references {
        let hashes = raw["referenceContentSha256"]
            .as_object()
            .ok_or("Missing JVM usage digests.")?;
        if hashes.len() != contents.len()
            || contents.iter().any(|(path, text)| {
                sha256(hashes.get(path)) != Some(digest(text.as_bytes()).as_str())
            })
        {
            return Err("RefactorKit returned uncorrelated JVM usage digests.".into());
        }
    }
    let (total, returned, truncated, complete, warning_count) =
        if matches!(request.kind.as_str(), "definition" | "typeDefinition") {
            let returned = locations.len() as u64;
            (
                returned,
                returned,
                false,
                request.kind == "definition" || raw["completeness"] == "semantic",
                0,
            )
        } else {
            let total = integer(raw.get("total")).ok_or("Invalid Java reference total.")?;
            let returned = integer(raw.get("returned")).ok_or("Invalid Java result count.")?;
            let truncated = raw["truncated"]
                .as_bool()
                .ok_or("Missing Java result truncation.")?;
            let complete = raw["complete"]
                .as_bool()
                .ok_or("Missing Java result completeness.")?;
            let warnings = integer(raw.get("warningCount")).ok_or("Invalid Java warning count.")?;
            let expected_returned = if matches!(
                request.kind.as_str(),
                "typeHierarchy" | "callHierarchy" | "implementations"
            ) {
                items.len() as u64
            } else {
                locations.len() as u64
            };
            if returned != expected_returned || total < returned || truncated != (total > returned)
            {
                return Err("Inconsistent Java navigation coverage.".into());
            }
            if request.kind == "typeHierarchy" && complete != (raw["completeness"] == "semantic")
                || request.kind == "implementations"
                    && complete != (raw["completeness"] == "semantic")
                || request.kind == "callHierarchy" && (complete || raw["completeness"] != "partial")
                || request.kind == "references" && !cross_language_references
                    && raw["completeness"] == "partial" && complete
            {
                return Err("Java hierarchy completeness disagrees with its evidence.".into());
            }
            (total, returned, truncated, complete, warnings)
        };
    let mut files: Vec<_> = contents.into_iter().collect();
    files.sort_by(|left, right| left.0.cmp(&right.0));
    let files: Vec<_> = files
        .into_iter()
        .map(|(path, text)| json!({"path": path, "text": text}))
        .collect();
    let mut normalized = json!({
        "workspaceId": request.workspace_id, "generation": request.generation, "requestId": request.request_id,
        "kind": request.kind, "documentPath": request.document.path, "documentVersion": request.document.version,
        "status": "ready", "locations": locations, "sourceFiles": files, "items": items, "returned": returned,
        "total": total, "truncated": truncated, "complete": complete,
        "warningCount": warning_count, "snapshotHash": hash, "indexGeneration": raw["indexGeneration"], "sourceHash": source_hash,
        "provider": {"name": "RefactorKit", "version": version, "backend": BACKEND, "evidence": "compiler"}
    });
    if property_definition {
        normalized["savedKotlinPropertyDefinition"] = json!(true);
    }
    if (saved_kotlin_function_definition
        || ordinary_transitive_definition && request.reviews_kotlin_function()
        || named_function_definition && request.review_kotlin_target == Some(KotlinReviewTarget::ReturnType)
            && request.editor_overlay.is_none())
        && !java_test_navigation
    {
        normalized["savedKotlinFunctionDefinition"] = json!(true);
    }
    if saved_kotlin_type_definition {
        normalized["savedKotlinTypeDefinition"] = json!(true);
    }
    if let Some(direction) = direction {
        normalized["direction"] = json!(direction);
    }
    if let Some(root_name) = root_name {
        normalized["rootName"] = json!(root_name);
    }
    if let Some(target_kind) = target_kind {
        normalized["targetKind"] = json!(target_kind);
    }
    if let Some(scope) = scope {
        normalized["scope"] = json!(scope);
    }
    if let Some(target_scope) = target_scope {
        normalized["targetScope"] = json!(target_scope);
    }
    if let Some(context) = &request.project_context {
        normalized["projectContext"] = json!({"projectPath":context.project_path,"contextHash":raw["contextHash"],
            "contextSchemaVersion":raw["contextSchemaVersion"],"platformIdentities":raw["platformIdentities"]});
    }
    if let Some(receipt) = overlay_receipt {
        normalized["editorOverlay"] = receipt;
    }
    if mixed_draft_references || (named_function_references && has_kotlin_overlay(request)) {
        normalized["sameModuleMixedDraftCallersAnalyzed"] = json!(true);
    }
    if let Some(count) = dependent_method_modules {
        normalized["dependentMainModuleCount"] = json!(count);
    }
    if java_method_references {
        normalized["sameModuleJavaMethodReferencesAnalyzed"] = json!(true);
    }
    if downstream_function_name.is_some() {
        normalized["downstreamMainKotlinFunctionAnalyzed"] = json!(true);
    }
    if java_test_navigation {
        normalized["sourceSetKind"] = json!("test");
    }
    Ok(normalized)
}

fn prefix_project_paths(value: &mut Value, project_path: &str) {
    fn prefix_path(value: &mut Value, project_path: &str) {
        if let Some(path) = value.get("path").and_then(Value::as_str) {
            value["path"] = json!(format!("{project_path}/{path}"));
        }
    }

    for key in ["locations", "sourceFiles"] {
        if let Some(items) = value.get_mut(key).and_then(Value::as_array_mut) {
            for item in items {
                prefix_path(item, project_path);
            }
        }
    }
    if let Some(items) = value.get_mut("items").and_then(Value::as_array_mut) {
        for item in items {
            if let Some(location) = item.get_mut("location") {
                prefix_path(location, project_path);
            }
            if let Some(location) = item
                .get_mut("sourceNavigation")
                .and_then(|navigation| navigation.get_mut("location"))
            {
                prefix_path(location, project_path);
            }
            if let Some(call_sites) = item.get_mut("callSites").and_then(Value::as_array_mut) {
                for call_site in call_sites {
                    prefix_path(call_site, project_path);
                }
            }
        }
    }
    if let Some(documents) = value
        .get_mut("editorOverlay")
        .and_then(|authority| authority.get_mut("documents"))
        .and_then(Value::as_array_mut)
    {
        for item in documents {
            prefix_path(item, project_path);
        }
    }
}

fn qualify_project_paths(value: &mut Value, context: &ProjectContext) {
    if !context.project_path.is_empty() {
        prefix_project_paths(value, &context.project_path);
    }
}

pub(super) fn java_context_authority_value(
    sdk: &Path,
    expected_context_hash: &str,
    context_schema_version: &str,
) -> Value {
    let authority = json!({"sdkHome": sdk, "expectedContextHash": expected_context_hash,
        "contextSchemaVersion": context_schema_version});
    if context_schema_version != "java-project-context-v1" {
        debug_assert!(
            super::schema_validator::validate_java_context_authority(&authority).is_ok(),
            "java_context_authority_value violated api-0.2-java-context-authority-schema.json"
        );
    }
    authority
}

pub(super) fn java_context_authority(context: &ProjectContext, sdk: &Path) -> Value {
    java_context_authority_value(sdk, &context.context_hash, &context.context_schema_version)
}

fn navigation_context_verification_request(
    context: &ProjectContext,
    sdk: &Path,
    selected: Option<&(String, Value)>,
) -> Result<(String, Value), String> {
    let method = match context.context_schema_version.as_str() {
        "java-project-context-v1" | "java-project-context-v2" => "project.context",
        "java-project-context-v3" => "project.context.aggregate",
        "java-project-context-v4" => "project.context.v4",
        "java-project-context-v5" => "project.context.v5",
        "java-project-context-v6" => "project.context.v6",
        "java-project-context-v7" => "project.context.v7",
        _ => return Err("Unsupported Java context verification schema.".into()),
    };
    let mut params = match selected {
        Some((selected_method, params)) if selected_method == method && params.is_object() => {
            params.clone()
        }
        None if method == "project.context" => json!({}),
        _ => {
            return Err(
                "Synchronize the Java project to restore its exact context selection.".into(),
            )
        }
    };
    params["sdkHome"] = json!(sdk);
    params["expectedSnapshotHash"] = json!(context.snapshot_hash);
    // The aggregate route accepts only snapshot, SDK and required-fact fields.
    // verify_context still compares the returned context hash with our authority.
    if method != "project.context.aggregate" {
        params["expectedContextHash"] = json!(context.context_hash);
    }
    Ok((method.into(), params))
}

#[allow(clippy::too_many_arguments)]
#[derive(Debug, PartialEq)]
enum ContextVerification {
    Current,
    SnapshotStale,
}
const CONTEXT_CHANGED_MESSAGE: &str =
    "The selected Java SDK or project inputs changed during navigation.";

fn navigation_reports_stale_snapshot(
    raw: &Value,
    request: &JavaNavigationRequest,
    snapshot_hash: &str,
    generation: u64,
) -> bool {
    request.project_context.is_some()
        && raw["schemaVersion"] == 1
        && raw["requestId"] == request.request_id
        && raw["kind"] == request.kind
        && raw["status"] == "refused"
        && raw["error"]["code"] == "java.context.snapshotStale"
        && raw["error"]["message"].as_str().is_some_and(|message| {
            !message.is_empty() && message.len() <= 1024 && !message.contains('\0')
        })
        && sha256(raw.get("snapshotHash")).is_some_and(|hash| hash != snapshot_hash)
        && integer(raw.get("indexGeneration")).is_some_and(|value| value >= generation)
        && [
            "locations",
            "sourceFiles",
            "selection",
            "sourceAuthority",
            "contextHash",
        ]
        .iter()
        .all(|field| raw[*field].is_null())
}

fn context_verification_result(
    raw: &Value,
    context: &ProjectContext,
) -> Result<ContextVerification, String> {
    // A complete typed snapshot refusal is an expected saved-input change, not
    // evidence of a broken transport. No compiler authority may accompany it.
    if raw["schemaVersion"] == context.context_schema_version
        && raw["status"] == "refused"
        && raw["refusal"]["code"] == "java.context.snapshotStale"
        && sha256(raw.get("snapshotHash")).is_some()
        && raw["snapshotHash"] != context.snapshot_hash
        && raw["contextHash"].is_null()
        && raw["analysis"].is_null()
        && raw["selectedSource"].is_null()
        && ["sdk", "modules", "providers", "buildEvidence"]
            .iter()
            .all(|field| raw[*field].as_array().is_some_and(Vec::is_empty))
        && raw["refusal"]["message"].as_str().is_some_and(|message| {
            !message.is_empty() && message.len() <= 4096 && !message.contains('\0')
        })
    {
        return Ok(ContextVerification::SnapshotStale);
    }
    let identities = raw["sdk"].as_array().map(|items| {
        items
            .iter()
            .map(|item| item["identitySha256"].clone())
            .collect::<Vec<_>>()
    });
    let expected = context
        .platform_identities
        .iter()
        .map(|identity| json!(identity))
        .collect::<Vec<_>>();
    if raw["status"] != "available"
        || raw["schemaVersion"] != context.context_schema_version
        || raw["snapshotHash"] != context.snapshot_hash
        || raw["contextHash"] != context.context_hash
        || identities.as_ref() != Some(&expected)
    {
        return Err(CONTEXT_CHANGED_MESSAGE.into());
    }
    Ok(ContextVerification::Current)
}

fn verify_context(
    session: &mut Session,
    context: &ProjectContext,
    sdk: &Path,
    selected: Option<&(String, Value)>,
    request_id: &str,
    phase: &str,
    cancelled: &AtomicBool,
) -> Result<ContextVerification, String> {
    let started = Instant::now();
    let (method, params) = navigation_context_verification_request(context, sdk, selected)?;
    let response =
        session_call_detailed_cancellable(session, &method, params, REQUEST_TIMEOUT, cancelled);
    trace_navigation_phase(request_id, phase, started, response.is_ok());
    let raw = response.map_err(|_| "Java project inputs changed during navigation.")?;
    let identities = raw["sdk"].as_array().map(|items| {
        items
            .iter()
            .map(|item| item["identitySha256"].clone())
            .collect::<Vec<_>>()
    });
    let expected_identities = context
        .platform_identities
        .iter()
        .map(|identity| json!(identity))
        .collect::<Vec<_>>();
    trace_snapshot(
        "navigation.projectContext.verify",
        json!({
            "requestId": request_id,
            "method": method,
            "expectedSchemaVersion": context.context_schema_version,
            "status": raw["status"],
            "schemaVersion": raw["schemaVersion"],
            "snapshotHashMatches": raw["snapshotHash"] == context.snapshot_hash,
            "observedSnapshotHash": raw["snapshotHash"],
            "contextHashMatches": raw["contextHash"] == context.context_hash,
            "observedContextHash": raw["contextHash"],
            "platformIdentitiesMatch": identities.as_ref() == Some(&expected_identities),
            "observedPlatformIdentities": identities,
            "expectedPlatformIdentities": expected_identities,
        }),
    );
    context_verification_result(&raw, context)
}

fn query_owned_cancellable(
    binding: CurrentWorkspaceBinding,
    original_request: JavaNavigationRequest,
    state: Arc<Mutex<Option<ActiveSession>>>,
    sdk_state: Option<Arc<super::java_project_context::Manager>>,
    cancelled: Arc<AtomicBool>,
) -> Result<Value, String> {
    let request_started = Instant::now();
    if cancelled.load(Ordering::SeqCst) {
        return Ok(result(
            &original_request,
            "refused",
            "The Java navigation request was canceled.",
        ));
    }
    let (project, sdk) = if let Some(context) = &original_request.project_context {
        if [&context.snapshot_hash, &context.context_hash]
            .iter()
            .any(|value| sha256(Some(&json!(value))).is_none())
            || context.gradle.as_ref().is_some_and(|s| !s.valid())
            || !super::java_project_context::valid_context_schema_version(
                &context.context_schema_version,
            )
            || context.platform_identities.is_empty()
            || context.platform_identities.len() > 256
            || context
                .platform_identities
                .iter()
                .any(|value| sha256(Some(&json!(value))).is_none())
        {
            return Ok(result(
                &original_request,
                "refused",
                "Invalid Java project context identity.",
            ));
        }
        match super::java_project_context::validate_operation_settings(
            &binding,
            original_request.generation,
            &context.context_schema_version,
            &context.project_path,
            &context.sdk_home,
            &context.maven_repository,
            &context.active_maven_profiles,
            &context.inactive_maven_profiles,
        ) {
            Ok((root, sdk)) => (root, Some(sdk)),
            Err(message) => return Ok(result(&original_request, "refused", &message)),
        }
    } else {
        (binding.canonical_root.clone(), None)
    };
    let root = &project;
    let mut request = original_request.clone();
    if let Some(context) = &request.project_context {
        if !context.project_path.is_empty() {
            let Some(relative) = request
                .document
                .path
                .strip_prefix(&format!("{}/", context.project_path))
            else {
                return Ok(result(
                    &original_request,
                    "refused",
                    "The Java source is outside the selected project.",
                ));
            };
            request.document.path = relative.into();
            if let Some(overlay) = &mut request.editor_overlay {
                for document in &mut overlay.documents {
                    let Some(relative) = document
                        .path
                        .strip_prefix(&format!("{}/", context.project_path))
                    else {
                        return Ok(result(
                            &original_request,
                            "refused",
                            "A Java editor buffer is outside the selected project.",
                        ));
                    };
                    document.path = relative.into();
                }
            }
        }
    }
    let text = match validate_request(&request, root) {
        Ok(text) => text,
        Err(message) => return Ok(result(&original_request, "refused", &message)),
    };
    let overlay_saved = request
        .editor_overlay
        .as_ref()
        .map(|overlay| {
            overlay
                .documents
                .iter()
                .map(|document| {
                    source(root, &document.path)
                        .map(|text| (document.path.clone(), digest(text.as_bytes())))
                })
                .collect::<Result<Vec<_>, _>>()
        })
        .transpose()?;
    if !current_workspace_binding_is_current(&binding) {
        return Ok(result(
            &original_request,
            "refused",
            "The Java workspace changed.",
        ));
    }
    if let Some(context) = &request.project_context {
        let Some(shared) = sdk_state else {
            return Ok(result(
                &original_request,
                "refused",
                "Synchronize the Java project in the shared SDK session before navigating.",
            ));
        };
        let expected =
            serde_json::to_value(context).map_err(|_| "Invalid Java project settings.")?;
        let mut selected_context_retired = false;
        let response = super::java_project_context::with_selected_session(
            &shared,
            &binding,
            request.generation,
            &expected,
            |active| {
                let operation = (|| -> Result<Value, String> {
                    let mutating = request.editor_refactoring.as_ref().is_some_and(|spec| {
                        spec.mutation_mode.as_deref() == Some("durable-editor-owned")
                    });
                    if mutating && active.editor_reviews.len() >= 16 {
                        return Err("Editor plan retention limit reached; synchronize after resolving pending transactions.".into());
                    }
                    let response = query_session(
                        &binding,
                        &original_request,
                        &request,
                        root,
                        sdk.as_deref(),
                        &text,
                        overlay_saved.as_deref(),
                        &mut active.session,
                        &active.capabilities,
                        &mut active.opened,
                        active.context_verification.as_ref(),
                        &cancelled,
                    )?;
                    if mutating
                        && response["editorPreview"]["mutationMode"] == "durable-editor-owned"
                    {
                        let id = response["planId"]
                            .as_str()
                            .ok_or("Missing retained editor plan.")?;
                        active.editor_reviews.insert(id.into(), json!({"context":expected,"planHash":response["editorPreview"]["planHash"]}));
                    }
                    Ok(response)
                })();
                selected_context_retired = operation.is_err();
                if request.editor_refactoring.is_none()
                    && operation.as_ref().is_ok_and(|response| {
                        response["status"] == "refused" && response["projectContextRetired"] == true
                    })
                {
                    active.retire_context();
                    trace_snapshot(
                        "navigation.projectContext.retired",
                        json!({
                            "requestId": request.request_id, "reason": "savedInputsChanged", "sessionId": active.session_id,
                        }),
                    );
                }
                operation
            },
        );
        let response = response.unwrap_or_else(|message| {
            selected_context_refusal(&original_request, &message, selected_context_retired)
        });
        trace_snapshot(
            "navigation.request.complete",
            json!({
                "requestId": original_request.request_id,
                "elapsedMs": request_started.elapsed().as_millis(),
                "status": response["status"],
            }),
        );
        return Ok(response);
    }
    let mut manager = state
        .lock()
        .map_err(|_| "Java navigation is unavailable.")?;
    if manager.as_mut().is_some_and(|active| {
        active.binding != binding
            || active.generation != request.generation
            || active.session.root != project
            || active.project_context != request.project_context
            || active.session.child.try_wait().ok().flatten().is_some()
    }) {
        reset(&mut manager);
    }
    if manager.is_none() {
        let mut session = match spawn_session(&request.workspace_id, request.generation, root) {
            Ok(session) => session,
            Err(_) => return Ok(result(
                &original_request,
                "unavailable",
                "Install a RefactorKit daemon that supports saved-source Java position navigation.",
            )),
        };
        let capabilities = match session_call_detailed_cancellable(
            &mut session,
            "server.capabilities",
            json!({}),
            REQUEST_TIMEOUT,
            &cancelled,
        ) {
            Ok(value) => value,
            Err(_) => {
                terminate(&mut session.child);
                return Ok(result(
                    &original_request,
                    "unavailable",
                    "RefactorKit capability discovery failed.",
                ));
            }
        };
        *manager = Some(ActiveSession {
            binding: binding.clone(),
            generation: request.generation,
            session,
            capabilities,
            project_context: request.project_context.clone(),
            opened: None,
        });
    }
    let active = manager.as_mut().unwrap();
    let response = query_session(
        &binding,
        &original_request,
        &request,
        root,
        sdk.as_deref(),
        &text,
        overlay_saved.as_deref(),
        &mut active.session,
        &active.capabilities,
        &mut active.opened,
        None,
        &cancelled,
    );
    match response {
        Ok(value) => {
            trace_snapshot(
                "navigation.request.complete",
                json!({
                    "requestId": original_request.request_id,
                    "elapsedMs": request_started.elapsed().as_millis(),
                    "status": value["status"],
                }),
            );
            Ok(value)
        }
        Err(message) => {
            trace_snapshot(
                "navigation.request.complete",
                json!({
                    "requestId": original_request.request_id,
                    "elapsedMs": request_started.elapsed().as_millis(),
                    "status": "refused",
                }),
            );
            reset(&mut manager);
            Ok(result(&original_request, "refused", &message))
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn query_session(
    binding: &CurrentWorkspaceBinding,
    original_request: &JavaNavigationRequest,
    request: &JavaNavigationRequest,
    root: &Path,
    sdk: Option<&Path>,
    text: &str,
    overlay_saved: Option<&[(String, String)]>,
    session: &mut Session,
    capabilities: &Value,
    opened: &mut Option<(String, u64)>,
    context_verification: Option<&(String, Value)>,
    cancelled: &AtomicBool,
) -> Result<Value, String> {
    if cancelled.load(Ordering::SeqCst) {
        return Ok(result(
            original_request,
            "refused",
            "The Java navigation request was canceled.",
        ));
    }
    let rename_selector_flag = match super::java_editor_refactoring::rename_selector_flag(request, capabilities) {
        Ok(enabled) => enabled,
        Err(message) => return Ok(result(original_request, "refused", &message)),
    };
    if !advertised(capabilities, &request.kind) {
        return Ok(result(
            &original_request,
            "unavailable",
            if request.kind == "diagnostics" {
                "RefactorKit does not advertise compiler errors for captured Java buffers."
            } else {
                "RefactorKit does not advertise the required Java position and snapshot capabilities."
            },
        ));
    }
    if request.editor_overlay.is_some()
        && !capabilities["methods"].as_array().is_some_and(|methods| {
            methods.iter().any(|method| {
                method["name"] == "project.context"
                    && method["features"]["immutableJavaEditorOverlays"] == true
            })
        })
    {
        return Ok(result(
            &original_request,
            "unavailable",
            "RefactorKit does not advertise immutable Java editor queries.",
        ));
    }
    let overlay_feature = match request.kind.as_str() {
        "completion" => Some(super::java_static_completion::FEATURE),
        "diagnostics" => Some("javaImmutableEditorOverlayDiagnostics"),
        "typeDefinition" => Some("javaImmutableEditorOverlayTypeDefinition"),
        "typeHierarchy" => Some("javaImmutableEditorOverlayTypeHierarchy"),
        "callHierarchy" => Some("javaImmutableEditorOverlayCallHierarchy"),
        "implementations" => Some("javaImmutableEditorOverlayImplementations"),
        _ => None,
    };
    if request.editor_overlay.is_some()
        && overlay_feature.is_some_and(|feature| {
            !capabilities["methods"].as_array().is_some_and(|methods| {
                methods.iter().any(|method| {
                    method["name"] == "intelligence.query" && method["features"][feature] == true
                })
            })
        })
    {
        return Ok(result(
            &original_request,
            "unavailable",
            "RefactorKit does not advertise this Java query for immutable editor overlays.",
        ));
    }
    let kotlin_jvm_static_references = supports_jvm_static_references(request, capabilities);
    let java_method_references = supports_java_method_references(request, capabilities);
    let kotlin_downstream_references = request.kind == "references" && request.project_context.is_some()
        && request.editor_overlay.is_none() && advertises_query_feature(capabilities, KOTLIN_DOWNSTREAM_FUNCTION_REFERENCES);
    let kotlin_downstream_draft_method_references = matches!(request.kind.as_str(), "definition" | "references")
        && request.project_context.is_some() && has_jvm_source_overlay(request)
        && request.review_kotlin_target.is_none() && request.editor_refactoring.is_none()
        && advertises_query_feature(capabilities, if has_kotlin_overlay(request) {
            KOTLIN_DOWNSTREAM_MIXED_METHOD_REFERENCES
        } else {
            KOTLIN_DOWNSTREAM_DRAFT_METHOD_REFERENCES
        });
    let java_test_navigation = supports_java_test_navigation(request, capabilities);
    let named_function_references = request.kind == "references" && request.project_context.is_some()
        && advertises_query_feature(capabilities, if request.editor_overlay.is_some() {
            DRAFT_NAMED_FUNCTION_REFERENCES
        } else {
            SAVED_NAMED_FUNCTION_REFERENCES
        });
    let kotlin_jvm_static_draft_definition =
        supports_draft_kotlin_jvm_static_definition(request, capabilities);
    let kotlin_named_draft_definition = request.kind == "definition" && request.editor_overlay.is_some()
        && request.project_context.is_some()
        && advertises_query_feature(capabilities, KOTLIN_NAMED_FUNCTION_DRAFT_DEFINITION);
    if has_kotlin_overlay(request)
        && !(java_method_references || kotlin_jvm_static_references || kotlin_jvm_static_draft_definition
            || kotlin_named_draft_definition || named_function_references || java_test_navigation
            || kotlin_downstream_draft_method_references)
    {
        return Ok(result(
            original_request,
            "unavailable",
            "RefactorKit does not advertise this JVM navigation query across captured Java and Kotlin drafts.",
        ));
    }
    let version = capabilities["version"].as_str().unwrap().to_string();
    let resolved = (|| {
        let (hash, generation) = if request.project_context.is_some() {
            if opened.is_none() {
                *opened = Some(open(
                    session,
                    root,
                    request.project_context.as_ref(),
                    &request.request_id,
                    "project.open.beforeQuery",
                    cancelled,
                )?);
            }
            opened.clone().unwrap()
        } else {
            open(
                session,
                root,
                None,
                &request.request_id,
                "project.open.beforeQuery",
                cancelled,
            )?
        };
        if cancelled.load(Ordering::SeqCst) {
            return Ok(result(
                original_request,
                "refused",
                "The Java navigation request was canceled.",
            ));
        }
        if request
            .project_context
            .as_ref()
            .is_some_and(|context| context.snapshot_hash != hash)
        {
            return saved_inputs_refusal(
                original_request,
                "Project inputs changed; synchronize the Java project before navigating.",
            );
        }
        if !current_workspace_binding_is_current(&binding) {
            return Err("The Java workspace changed.".into());
        }
        let mut kotlin_settings_error = None;
        let mut params = json!({
            "requestId": request.request_id, "kind": request.kind, "languageId": "java", "path": request.document.path,
            "position": {"line": request.position.line, "character": request.position.character},
            "expectedSnapshotHash": hash, "expectedIndexGeneration": generation,
            "sourceAuthority": {"kind": "saved-snapshot"}, "includeDeclaration": request.include_declaration,
            "limit": request.limit, "priority": "interactive"
        });
        let kotlin_property_definition =
            supports_saved_kotlin_definition(request, capabilities, KOTLIN_PROPERTY_DEFINITION);
        let kotlin_local_property_definition = request.review_kotlin_target == Some(KotlinReviewTarget::Property)
            && supports_saved_kotlin_definition(request, capabilities, KOTLIN_LOCAL_PROPERTY_DEFINITION);
        let kotlin_downstream_type_definition = request.review_kotlin_target == Some(KotlinReviewTarget::Type)
            && supports_saved_kotlin_definition(request, capabilities, KOTLIN_DOWNSTREAM_TYPE_DEFINITION);
        let kotlin_local_type_definition = request.review_kotlin_target == Some(KotlinReviewTarget::Type)
            && supports_saved_kotlin_definition(request, capabilities, KOTLIN_LOCAL_TYPE_DEFINITION);
        let kotlin_downstream_function_definition = (request.review_kotlin_target.is_none() || request.reviews_kotlin_function())
            && supports_saved_kotlin_definition(request, capabilities, KOTLIN_DOWNSTREAM_FUNCTION_DEFINITION);
        let kotlin_transitive_function_definition = (request.review_kotlin_target.is_none() || request.reviews_kotlin_function())
            && request.editor_refactoring.is_none()
            && supports_saved_kotlin_definition(request, capabilities, KOTLIN_TRANSITIVE_FUNCTION_DEFINITION);
        let kotlin_local_function_definition = request.reviews_kotlin_function()
            && supports_saved_kotlin_definition(request, capabilities, KOTLIN_LOCAL_FUNCTION_DEFINITION);
        let kotlin_local_overload_definition = request.reviews_kotlin_function()
            && supports_saved_kotlin_definition(request, capabilities, KOTLIN_LOCAL_OVERLOAD_DEFINITION);
        let kotlin_named_function_definition = kotlin_named_draft_definition
            || supports_saved_kotlin_definition(request, capabilities, KOTLIN_NAMED_FUNCTION_DEFINITION);
        let kotlin_downstream_named_function_definition = request.review_kotlin_target == Some(KotlinReviewTarget::ReturnType)
            && supports_saved_kotlin_definition(request, capabilities, KOTLIN_DOWNSTREAM_NAMED_FUNCTION_DEFINITION);
        let kotlin_jvm_static_definition = kotlin_jvm_static_draft_definition
            || supports_saved_kotlin_definition(
                request,
                capabilities,
                KOTLIN_JVM_STATIC_DEFINITION,
            );
        if let Some(direction) = &request.direction {
            params["direction"] = json!(direction);
        }
        if let Some(context) = &request.project_context {
            // SDK-bound queries own their index provenance; the saved project
            // index generation cannot substitute for S0 and context authority.
            params
                .as_object_mut()
                .unwrap()
                .remove("expectedIndexGeneration");
            let verification = verify_context(
                session,
                context,
                sdk.as_deref().unwrap(),
                context_verification,
                &request.request_id,
                "project.context.beforeQuery",
                cancelled,
            )?;
            if verification == ContextVerification::SnapshotStale {
                return saved_inputs_refusal(original_request, CONTEXT_CHANGED_MESSAGE);
            }
            if cancelled.load(Ordering::SeqCst) {
                return Ok(result(
                    original_request,
                    "refused",
                    "The Java navigation request was canceled.",
                ));
            }
            params["javaContext"] = java_context_authority(context, sdk.as_deref().unwrap());
            if kotlin_property_definition || kotlin_local_property_definition
                || kotlin_downstream_function_definition || kotlin_local_function_definition || kotlin_local_overload_definition
                || kotlin_downstream_type_definition || kotlin_local_type_definition || kotlin_transitive_function_definition
                || kotlin_named_function_definition || kotlin_downstream_named_function_definition
                || named_function_references
                || kotlin_jvm_static_definition
                || kotlin_jvm_static_references
                || java_method_references
                || kotlin_downstream_references
                || kotlin_downstream_draft_method_references
                || java_test_navigation
                || supports_kotlin_definition(request, capabilities)
            {
                let toolchain = configured_kotlin_toolchain(sdk.as_deref().unwrap());
                let require_kotlin = has_kotlin_overlay(request) || request.review_kotlin_target.is_some();
                match toolchain {
                    Ok(Some(toolchain)) => params["kotlinDefinitionToolchain"] = toolchain,
                    configuration => {
                        let message = configuration.err().unwrap_or_else(||
                            "Configure the Kotlin compiler for navigation to or through Kotlin source.".into());
                        if require_kotlin {
                            return Ok(kotlin_navigation_settings_required(original_request, &message));
                        }
                        kotlin_settings_error = Some(message);
                    }
                }
            }
        }
        if let Some(flag) = rename_selector_flag {
            params[flag] = json!(true);
        }
        if let Some(overlay) = &request.editor_overlay {
            params["sourceAuthority"] = json!({"kind":"immutable-editor-overlay","documents":overlay.documents.iter()
                .map(|document|json!({"path":document.path,"version":document.version,"content":document.text})).collect::<Vec<_>>()});
            if matches!(request.kind.as_str(), "signatureHelp" | "completion") || (kotlin_jvm_static_draft_definition || kotlin_named_draft_definition
                || kotlin_jvm_static_references || java_method_references || named_function_references || java_test_navigation
                || kotlin_downstream_draft_method_references)
                && params.get("kotlinDefinitionToolchain").is_some()
            {
                let selected = overlay
                    .documents
                    .iter()
                    .find(|document| {
                        document.path == request.document.path
                            && document.text == request.document.text
                    })
                    .ok_or("The Java navigation request is missing its selected editor buffer.")?;
                params["expectedDocumentVersion"] = json!(selected.version);
                params["expectedDocumentSha256"] = json!(digest(selected.text.as_bytes()));
            }
        }
        let expected_overlay_hash = pin_editor_overlay(&mut params, request, capabilities)?;
        if java_method_references && params.get("kotlinDefinitionToolchain").is_some() {
            params["includeSameModuleKotlinCallers"] = json!(true);
        }
        let kotlin_downstream_references_requested = kotlin_downstream_references && params.get("kotlinDefinitionToolchain").is_some();
        let downstream_draft_methods_requested = kotlin_downstream_draft_method_references
            && params.get("kotlinDefinitionToolchain").is_some();
        let downstream_references_requested = kotlin_downstream_references_requested
            || downstream_draft_methods_requested && request.kind == "references";
        if downstream_draft_methods_requested {
            let key = if has_kotlin_overlay(request) {
                "includeMixedDraftDownstreamJavaMethodReferences"
            } else {
                "includeDraftDownstreamJavaMethodReferences"
            };
            params[key] = json!(true);
        }
        let downstream_aliases_requested = downstream_references_requested
            && advertises_query_feature(capabilities, "downstreamKotlinFunctionImportAliases");
        if kotlin_downstream_references_requested {
            params["includeDownstreamKotlinFunctionReferences"] = json!(true);
        }
        if downstream_aliases_requested {
            params["includeDownstreamKotlinFunctionAliases"] = json!(true);
        }
        if downstream_references_requested
            && advertises_query_feature(capabilities, "downstreamKotlinFunctionCallableReferences")
        {
            params["includeDownstreamKotlinCallableReferences"] = json!(true);
        }
        let java_test_requested = java_test_navigation && params.get("kotlinDefinitionToolchain").is_some();
        if java_test_requested {
            params["includeSameModuleKotlinTestNavigation"] = json!(true);
        }
        let transitive_function_requested = kotlin_transitive_function_definition
            && params.get("kotlinDefinitionToolchain").is_some();
        if transitive_function_requested {
            params["includeTransitiveKotlinFunction"] = json!(true);
        }
        let upstream_method_references_requested = request.review_kotlin_target.is_none()
            && (transitive_function_requested || kotlin_downstream_references_requested)
            && advertises_query_feature(capabilities, KOTLIN_UPSTREAM_METHOD_REFERENCES);
        if upstream_method_references_requested {
            params["includeDownstreamJavaMethodReferences"] = json!(true);
        }
        let downstream_function_requested = kotlin_downstream_function_definition
            && params.get("kotlinDefinitionToolchain").is_some();
        if downstream_function_requested {
            params["includeDownstreamKotlinFunction"] = json!(true);
        }
        let downstream_type_requested = kotlin_downstream_type_definition
            && params.get("kotlinDefinitionToolchain").is_some();
        if downstream_type_requested {
            params["includeDownstreamKotlinType"] = json!(true);
        }
        let local_type_requested = kotlin_local_type_definition
            && params.get("kotlinDefinitionToolchain").is_some();
        if local_type_requested {
            params["includeLocalKotlinType"] = json!(true);
        }
        let local_function_requested = kotlin_local_function_definition
            && params.get("kotlinDefinitionToolchain").is_some();
        if local_function_requested {
            params["includeLocalKotlinFunction"] = json!(true);
        }
        let local_overload_requested = kotlin_local_overload_definition
            && params.get("kotlinDefinitionToolchain").is_some();
        if local_overload_requested {
            params["includeLocalKotlinOverloadFunction"] = json!(true);
        }
        let local_property_requested = kotlin_local_property_definition
            && params.get("kotlinDefinitionToolchain").is_some();
        if local_property_requested {
            params["includeLocalKotlinProperty"] = json!(true);
        }
        let named_function_requested = (kotlin_named_function_definition || named_function_references)
            && params.get("kotlinDefinitionToolchain").is_some();
        if named_function_requested {
            params["includeSameModuleKotlinNamedFunction"] = json!(true);
        }
        let downstream_named_function_requested = kotlin_downstream_named_function_definition
            && params.get("kotlinDefinitionToolchain").is_some();
        if downstream_named_function_requested {
            params["includeDownstreamKotlinNamedFunction"] = json!(true);
        }
        let normalized = if request.editor_refactoring.as_ref().is_some_and(|spec| {
            matches!(
                spec.operation,
                super::contract::RefactoringOperation::FormatFile
                    | super::contract::RefactoringOperation::OrganizeImports
            )
        }) {
            super::java_editor_refactoring::preview(
                session, &request, None, root, &version, generation,
            )?
        } else {
            let kotlin_toolchain_requested = params.get("kotlinDefinitionToolchain").is_some();
            let cancellation_grace =
                navigation_cancellation_grace(request, capabilities, kotlin_toolchain_requested);
            let java_method_references_requested = params["includeSameModuleKotlinCallers"] == true;
            let mut retry_params = (request.kind == "signatureHelp"
                && request.project_context.is_some()
                && request.editor_overlay.is_some()
                && super::java_signature_help::supports_open_call(capabilities))
                .then(|| params.clone());
            let local_available = advertises_query_feature(capabilities, super::java_local_references::FEATURE);
            let local_direct = super::java_local_references::may_query_direct(
                request, &params, local_available,
                advertises_query_feature(capabilities, super::java_local_references::PRESERVES_PARTIAL),
            );
            let mut local_retry_params = (local_available && !local_direct
                && super::java_local_references::may_prepare(request, &params))
                .then(|| params.clone());
            let mut query_params = params;
            if local_direct {
                query_params[super::java_local_references::FEATURE] = json!(true);
            }
            let mut retry_request: Option<JavaNavigationRequest> = None;
            let mut legacy_refusal: Option<Value> = None;
            let mut original_local_result: Option<Value> = None;
            let raw = loop {
                let started = Instant::now();
                let response = session_call_detailed_cancellable_with_grace(
                    session,
                    "intelligence.query",
                    query_params,
                    if downstream_type_requested || local_type_requested || local_function_requested
                        || local_property_requested || local_overload_requested
                        || ((downstream_function_requested || transitive_function_requested)
                            && request.reviews_kotlin_function())
                        || downstream_named_function_requested
                        || (named_function_requested && request.review_kotlin_target == Some(KotlinReviewTarget::ReturnType))
                        || (kotlin_property_definition && kotlin_toolchain_requested &&
                            request.review_kotlin_target == Some(KotlinReviewTarget::Property))
                    {
                        VERIFIED_RENAME_TIMEOUT
                    } else if java_method_references_requested || java_test_requested || kotlin_downstream_references_requested {
                        super::kotlin_structure::KOTLIN_DRAFT_WORKER_TIMEOUT
                    } else {
                        REQUEST_TIMEOUT
                    },
                    cancelled,
                    cancellation_grace,
                );
                trace_navigation_phase(
                    &request.request_id,
                    "intelligence.query",
                    started,
                    response.is_ok(),
                );
                let mut raw = match response {
                    Ok(raw) => raw,
                    Err(error)
                        if error.kind == super::transport::SessionCallErrorKind::Rejected
                            && error.rpc_code == Some(-32800) =>
                    {
                        return Ok(result(
                            original_request,
                            "refused",
                            "The Java navigation request was canceled.",
                        ));
                    }
                    Err(error) => {
                        let error_kind = match error.kind {
                            super::transport::SessionCallErrorKind::Session => "session",
                            super::transport::SessionCallErrorKind::Protocol => "protocol",
                            super::transport::SessionCallErrorKind::RequestTooLarge => {
                                "request-too-large"
                            }
                            super::transport::SessionCallErrorKind::Rejected => "rejected",
                        };
                        trace_snapshot(
                            "navigation.provider.rpcFailure",
                            json!({
                                "requestId": request.request_id,
                                "method": "intelligence.query",
                                "errorKind": error_kind,
                                "rpcCode": error.rpc_code,
                            }),
                        );
                        if let Some(response) =
                            recoverable_query_error(&original_request, &error)
                        {
                            return Ok(response);
                        }
                        return Err(
                            rpc_failure_message(error.kind, request.project_context.is_some()).into(),
                        );
                    }
                };
                if let Some(original) = original_local_result.take() {
                    let retry = retry_request.as_ref().ok_or("Missing Java local-reference retry authority.")?;
                    if navigation_reports_stale_snapshot(&raw, retry, &hash, generation) {
                        return saved_inputs_refusal(original_request, CONTEXT_CHANGED_MESSAGE);
                    }
                    verify_pinned_overlay(&raw, expected_overlay_hash.as_deref())?;
                    normalize(raw.clone(), retry, root, &hash, generation,
                        &digest(request.document.text.as_bytes()), &version)?;
                    if raw["status"] == "ready" && raw["complete"] == false {
                        break original;
                    }
                    raw["requestId"] = json!(request.request_id);
                    break raw;
                }
                let retried = legacy_refusal.is_some();
                if request.kind == "signatureHelp"
                    && !super::java_signature_help::valid_open_call_marker(&raw, retried)
                {
                    return Err("RefactorKit returned an invalid open-call signature proof.".into());
                }
                if retried {
                    let retry = retry_request.as_ref().ok_or("Missing Java signature retry authority.")?;
                    if navigation_reports_stale_snapshot(&raw, retry, &hash, generation) {
                        return saved_inputs_refusal(original_request, CONTEXT_CHANGED_MESSAGE);
                    }
                    normalize(
                        raw.clone(), retry, root, &hash, generation,
                        &digest(request.document.text.as_bytes()), &version,
                    )?;
                    if raw["status"] == "refused"
                        && raw["error"]["code"] == "java.signatureHelp.bindingUnavailable"
                    {
                        break legacy_refusal.take().unwrap();
                    }
                    raw["requestId"] = json!(request.request_id);
                    break raw;
                }
                if retry_params.is_some()
                    && raw["status"] == "refused"
                    && raw["error"]["code"] == "java.signatureHelp.bindingUnavailable"
                {
                    normalize(
                        raw.clone(), request, root, &hash, generation,
                        &digest(request.document.text.as_bytes()), &version,
                    )?;
                    if cancelled.load(Ordering::SeqCst) {
                        return Ok(result(
                            original_request, "refused", "The Java navigation request was canceled.",
                        ));
                    }
                    if source(root, &request.document.path)? != text
                        || overlay_saved.as_ref().is_some_and(|documents| {
                            documents.iter().any(|(path, hash)| {
                                source(root, path).map(|text| digest(text.as_bytes())).as_ref() != Ok(hash)
                            })
                        })
                    {
                        return saved_inputs_refusal(original_request, CONTEXT_CHANGED_MESSAGE);
                    }
                    legacy_refusal = Some(raw);
                    let mut retry = request.clone();
                    retry.request_id =
                        super::java_signature_help::open_call_retry_id(&request.request_id);
                    query_params = retry_params.take().unwrap();
                    query_params["requestId"] = json!(retry.request_id);
                    query_params["javaOpenCallSignatureHelp"] = json!(true);
                    retry_request = Some(retry);
                    continue;
                }
                if local_retry_params.as_ref().is_some_and(|params| {
                    super::java_local_references::may_retry(request, params, &raw)
                }) {
                    if navigation_reports_stale_snapshot(&raw, request, &hash, generation) {
                        return saved_inputs_refusal(original_request, CONTEXT_CHANGED_MESSAGE);
                    }
                    verify_pinned_overlay(&raw, expected_overlay_hash.as_deref())?;
                    normalize(raw.clone(), request, root, &hash, generation,
                        &digest(request.document.text.as_bytes()), &version)?;
                    if cancelled.load(Ordering::SeqCst) {
                        return Ok(result(original_request, "refused", "The Java navigation request was canceled."));
                    }
                    if source(root, &request.document.path)? != text
                        || overlay_saved.as_ref().is_some_and(|documents| documents.iter().any(|(path, hash)| {
                            source(root, path).map(|text| digest(text.as_bytes())).as_ref() != Ok(hash)
                        })) {
                        return saved_inputs_refusal(original_request, CONTEXT_CHANGED_MESSAGE);
                    }
                    original_local_result = Some(raw);
                    let mut retry = request.clone();
                    retry.request_id = super::java_local_references::retry_id(&request.request_id);
                    query_params = local_retry_params.take().unwrap();
                    query_params["requestId"] = json!(retry.request_id);
                    query_params[super::java_local_references::FEATURE] = json!(true);
                    retry_request = Some(retry);
                    continue;
                }
                break raw;
            };
            if navigation_reports_stale_snapshot(&raw, request, &hash, generation) {
                return saved_inputs_refusal(original_request, CONTEXT_CHANGED_MESSAGE);
            }
            verify_pinned_overlay(&raw, expected_overlay_hash.as_deref())?;
            if raw.get("transitiveKotlinFunctionDefinition").is_some() && !transitive_function_requested {
                return Err("RefactorKit returned an unadvertised transitive Kotlin function definition.".into());
            }
            if raw.get("upstreamKotlinMethodReferenceDefinition").is_some()
                && !(request.kind == "definition" && downstream_draft_methods_requested
                    || transitive_function_requested && upstream_method_references_requested)
            {
                return Err("RefactorKit returned an unadvertised Kotlin definition from a Java method reference.".into());
            }
            if raw.get("typeDeclarationKind").is_some() && !match raw["definitionOrigin"].as_str() {
                Some("upstream-kotlin-source") => downstream_type_requested,
                Some("local-kotlin-source") => local_type_requested,
                _ => false,
            } {
                return Err("RefactorKit returned an unadvertised saved Kotlin type definition.".into());
            }
            let java_test_result = raw["sourceSetKind"] == "test";
            if java_test_result && (!java_test_requested || !java_test_navigation_evidence(&raw)) {
                return Err("RefactorKit returned unadvertised Java TEST navigation.".into());
            }
            let downstream_kotlin_references = downstream_references_requested
                && raw["downstreamMainKotlinFunctionAnalyzed"] == true;
            if has_saved_kotlin_function_kind(&raw) && !java_test_result && !downstream_kotlin_references && !match (
                raw["definitionOrigin"].as_str(), raw["functionDeclarationKind"].as_str(),
            ) {
                (Some("upstream-kotlin-source"), Some("top-level")) => downstream_function_requested,
                (Some("local-kotlin-source"), Some("top-level")) => local_function_requested || local_overload_requested,
                (Some("local-kotlin-source"), Some("member" | "top-level-extension")) => local_overload_requested,
                _ => false,
            } {
                return Err("RefactorKit returned an unadvertised saved Kotlin function definition.".into());
            }
            if raw.get("kotlinSourceName").is_some() && !named_function_requested {
                return Err("RefactorKit returned unadvertised Java-to-Kotlin function navigation.".into());
            }
            if raw.get("kotlinPropertyIdentity").is_some() && !match raw["definitionOrigin"].as_str() {
                Some("upstream-kotlin-source") => kotlin_property_definition && kotlin_toolchain_requested,
                Some("local-kotlin-source") => local_property_requested,
                _ => false,
            } {
                return Err(
                    "RefactorKit returned an unadvertised Java-to-Kotlin property definition."
                        .into(),
                );
            }
            if has_kotlin_jvm_static_identity(&raw)
                && !((kotlin_jvm_static_definition || kotlin_jvm_static_references)
                    && kotlin_toolchain_requested)
            {
                return Err(
                    "RefactorKit returned unadvertised Java-to-Kotlin companion navigation.".into(),
                );
            }
            if raw.get("sameModuleJavaMethodReferencesAnalyzed").is_some()
                && !(java_method_references_requested || java_test_result && java_test_requested)
            {
                return Err("RefactorKit returned unadvertised Java method usages.".into());
            }
            let downstream_kotlin_result = raw.get("downstreamMainKotlinFunctionAnalyzed").is_some();
            if downstream_kotlin_result && !downstream_references_requested {
                return Err("RefactorKit returned unadvertised dependent Kotlin function usages.".into());
            }
            if downstream_kotlin_result && !downstream_aliases_requested && raw["references"].as_array()
                .is_some_and(|rows| rows.iter().any(|row| row.get("sourceName").is_some()))
            {
                return Err("RefactorKit returned unadvertised Kotlin import aliases.".into());
            }
            if raw.get("downstreamMainScopes").is_some() && !downstream_kotlin_result
                && !(java_method_references_requested && kotlin_toolchain_requested
                    && advertises_query_feature(capabilities, "savedJavaMethodDownstreamReferences"))
            {
                return Err("RefactorKit returned unadvertised dependent Java method usages.".into());
            }
            let unverified_empty = super::java_local_references::unverified_legacy_empty(
                request, &raw,
                advertises_query_feature(capabilities, super::java_local_references::COMPLETE_REQUIRES_TARGET),
            );
            let mut normalized = normalize(
                raw,
                &request,
                root,
                &hash,
                generation,
                &digest(request.document.text.as_bytes()),
                &version,
            )?;
            if unverified_empty { normalized["complete"] = json!(false); }
            // Preserve a regular JDT result. An unresolved cursor alone does not identify a Kotlin target.
            let normalized = match kotlin_settings_error {
                Some(message) if normalized["refusalCode"] == "java.definitionKotlinSourceUnqualified" =>
                    kotlin_navigation_settings_required(original_request, &message),
                _ => normalized,
            };
            if request.editor_refactoring.is_some() && normalized["status"] == "ready" {
                if super::java_editor_refactoring::expected_rename_matches(request, &normalized) {
                    super::java_editor_refactoring::preview(
                        session, request, Some(&normalized), root, &version, generation,
                    )?
                } else {
                    result(original_request, "refused", "The Java rename target changed. Invoke Rename again.")
                }
            } else {
                normalized
            }
        };
        if cancelled.load(Ordering::SeqCst) {
            return Ok(result(
                original_request,
                "refused",
                "The Java navigation request was canceled.",
            ));
        }
        if request.project_context.is_some() && normalized["status"] == "ready" {
            *opened = Some((
                hash.clone(),
                integer(normalized.get("indexGeneration")).unwrap(),
            ));
        }
        let current_hash = if let Some(context) = &request.project_context {
            let verification = verify_context(
                session,
                context,
                sdk.as_deref().unwrap(),
                context_verification,
                &request.request_id,
                "project.context.afterQuery",
                cancelled,
            )?;
            if verification == ContextVerification::SnapshotStale {
                return saved_inputs_refusal(original_request, CONTEXT_CHANGED_MESSAGE);
            }
            hash.clone()
        } else {
            open(
                session,
                root,
                None,
                &request.request_id,
                "project.open.afterQuery",
                cancelled,
            )?
            .0
        };
        if cancelled.load(Ordering::SeqCst) {
            return Ok(result(
                original_request,
                "refused",
                "The Java navigation request was canceled.",
            ));
        }
        if !current_workspace_binding_is_current(&binding) {
            return Err("The Java workspace changed during navigation.".into());
        }
        if current_hash != hash
            || source(root, &request.document.path)? != text
            || overlay_saved.as_ref().is_some_and(|documents| {
                documents.iter().any(|(path, hash)| {
                    source(root, path)
                        .map(|text| digest(text.as_bytes()))
                        .as_ref()
                        != Ok(hash)
                })
            })
        {
            return saved_inputs_refusal(
                original_request,
                "Java sources changed during navigation; retry after saving.",
            );
        }
        Ok::<Value, String>(normalized)
    })();
    match resolved {
        Ok(mut value) => {
            value["documentPath"] = json!(original_request.document.path);
            if request.kind == "mutationSelection" && request.editor_refactoring.is_none() && value["status"] == "ready" {
                return Ok(super::java_editor_refactoring::selected_rename(original_request, &value));
            }
            if let Some(context) = &request.project_context {
                if value["status"] == "ready" && request.editor_refactoring.is_none() {
                    qualify_project_paths(&mut value, context);
                }
            }
            Ok(value)
        }
        Err(message) => Err(message),
    }
}

#[cfg(test)]
fn query_owned(
    binding: CurrentWorkspaceBinding,
    request: JavaNavigationRequest,
    state: Arc<Mutex<Option<ActiveSession>>>,
    sdk_state: Option<Arc<super::java_project_context::Manager>>,
) -> Result<Value, String> {
    query_owned_cancellable(
        binding,
        request,
        state,
        sdk_state,
        Arc::new(AtomicBool::new(false)),
    )
}

#[cfg(test)]
pub(super) fn capabilities_at(state: &JavaNavigationState) -> Value {
    if let Some(shared) = &state.1 {
        return super::java_project_context::capabilities_at(shared);
    }
    state
        .0
        .lock()
        .unwrap()
        .as_ref()
        .unwrap()
        .capabilities
        .clone()
}

#[cfg(test)]
pub(super) fn query_at(
    binding: CurrentWorkspaceBinding,
    request: JavaNavigationRequest,
    state: &JavaNavigationState,
) -> Result<Value, String> {
    let (cancelled, registration) = state.2.register(&request)?;
    let result = query_owned_cancellable(
        binding,
        request,
        state.0.clone(),
        state.1.clone(),
        cancelled,
    );
    drop(registration);
    result
}

pub(super) fn prepare_query(
    request: JavaNavigationRequest,
    state: &JavaNavigationState,
) -> Result<impl FnOnce() -> Result<Value, String> + Send + 'static, String> {
    let binding = current_workspace_binding_at(&workspace_root()?, &workspace_registry_path()?)?;
    if binding.workspace_id != request.workspace_id {
        return Err("The Java workspace changed.".into());
    }
    let (cancelled, registration) = state.2.register(&request)?;
    let owned = state.0.clone();
    let sdk_state = state.1.clone();
    Ok(move || {
        let _registration = registration;
        query_owned_cancellable(binding, request, owned, sdk_state, cancelled)
    })
}
