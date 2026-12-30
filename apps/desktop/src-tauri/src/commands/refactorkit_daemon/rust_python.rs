//! Managed Rust and Python RefactorKit daemon bridge commands.
//!
//! All analysis, formatting, semantic rename preview, WAL apply, and rollback
//! remain owned by `refactorkit-daemon`; this module validates workspace binding,
//! path safety, and plan/transaction ownership without duplicating semantic logic.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use serde::Deserialize;
use serde_json::{json, Value};

use crate::commands::workspace_registry::current_workspace_binding;

use super::application::{ensure_session, lock, reset_daemon, RefactorKitDaemonState};
use super::path_policy::{canonical_workspace, safe_path};
use super::transport::{session_call_detailed, SessionCallError, SessionCallErrorKind, REQUEST_TIMEOUT};

const LANGUAGE_OP_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_IDENTIFIER_LEN: usize = 128;
const MAX_OVERLAY_FILES: usize = 16;
const MAX_OVERLAY_FILE_BYTES: usize = 2 * 1024 * 1024;
const MAX_TOTAL_OVERLAY_BYTES: usize = 4 * 1024 * 1024;

#[derive(Clone)]
struct LanguagePlanGuard {
    workspace_id: String,
    canonical_root: std::path::PathBuf,
}

#[derive(Default)]
pub struct RustPythonRefactoringState {
    plans: Mutex<HashMap<String, LanguagePlanGuard>>,
    transactions: Mutex<HashMap<String, LanguagePlanGuard>>,
}

impl RustPythonRefactoringState {
    pub fn clear(&self) {
        if let Ok(mut plans) = self.plans.lock() {
            plans.clear();
        }
        if let Ok(mut transactions) = self.transactions.lock() {
            transactions.clear();
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RustFormatPreviewRequest {
    pub file: String,
    #[serde(default)]
    pub edition: Option<String>,
    #[serde(default)]
    pub unsaved_content: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CppFormatPreviewRequest {
    pub file: String,
    #[serde(default)]
    pub standard: Option<String>,
    #[serde(default)]
    pub unsaved_content: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageFormatPreviewRequest {
    pub language_id: String,
    pub file: String,
    #[serde(default)]
    pub standard: Option<String>,
    #[serde(default)]
    pub edition: Option<String>,
    #[serde(default)]
    pub unsaved_content: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageRenamePreviewRequest {
    pub language_id: String,
    pub file: String,
    pub line: u32,
    pub character: u32,
    pub new_name: String,
    #[serde(default)]
    pub standard: Option<String>,
    #[serde(default)]
    pub unsaved_content: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageOrganizeImportsPreviewRequest {
    pub language_id: String,
    pub file: String,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub standard: Option<String>,
    #[serde(default)]
    pub unsaved_content: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageRelocateFilePreviewRequest {
    pub language_id: String,
    pub file: String,
    pub target_file: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageExtractPreviewRequest {
    pub language_id: String,
    pub file: String,
    pub start_line: u32,
    pub start_character: u32,
    pub end_line: u32,
    pub end_character: u32,
    pub kind: String,
    #[serde(default)]
    pub new_name: Option<String>,
    #[serde(default)]
    pub standard: Option<String>,
    #[serde(default)]
    pub unsaved_content: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageCursorRefactorPreviewRequest {
    pub language_id: String,
    pub file: String,
    pub line: u32,
    pub character: u32,
    #[serde(default)]
    pub standard: Option<String>,
    #[serde(default)]
    pub unsaved_content: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageChangeSignatureParamInput {
    #[serde(default)]
    pub original_index: Option<i32>,
    pub name: String,
    #[serde(default)]
    pub type_annotation: Option<String>,
    #[serde(default)]
    pub default_value: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageChangeSignaturePreviewRequest {
    pub language_id: String,
    pub file: String,
    pub line: u32,
    pub character: u32,
    pub parameters: Vec<LanguageChangeSignatureParamInput>,
    #[serde(default)]
    pub standard: Option<String>,
    #[serde(default)]
    pub unsaved_content: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaAnnotationProcessorsInspectRequest {
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaModernizePreviewRequest {
    #[serde(default)]
    pub file: Option<String>,
    pub target_jdk: u32,
    #[serde(default)]
    pub recipes: Option<Vec<String>>,
    #[serde(default)]
    pub unsaved_content: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageUnsavedOverlayInput {
    pub file: String,
    pub content: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageNavigationRequest {
    pub language_id: String,
    pub file: String,
    pub line: u32,
    pub character: u32,
    #[serde(default)]
    pub standard: Option<String>,
    #[serde(default)]
    pub include_declaration: Option<bool>,
    #[serde(default)]
    pub unsaved_content: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageCallHierarchyRequest {
    pub language_id: String,
    pub file: String,
    pub line: u32,
    pub character: u32,
    #[serde(default)]
    pub direction: Option<String>,
    #[serde(default)]
    pub standard: Option<String>,
    #[serde(default)]
    pub unsaved_content: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageDocumentSymbolsRequest {
    pub language_id: String,
    pub file: String,
    #[serde(default)]
    pub standard: Option<String>,
    #[serde(default)]
    pub unsaved_content: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageWorkspaceSymbolsRequest {
    pub language_id: String,
    pub query: String,
    #[serde(default)]
    pub standard: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageHoverRequest {
    pub language_id: String,
    pub file: String,
    pub line: u32,
    pub character: u32,
    #[serde(default)]
    pub standard: Option<String>,
    #[serde(default)]
    pub unsaved_content: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageCompletionRequest {
    pub language_id: String,
    pub file: String,
    pub line: u32,
    pub character: u32,
    #[serde(default)]
    pub trigger_character: Option<String>,
    #[serde(default)]
    pub standard: Option<String>,
    #[serde(default)]
    pub unsaved_content: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageSignatureHelpRequest {
    pub language_id: String,
    pub file: String,
    pub line: u32,
    pub character: u32,
    #[serde(default)]
    pub trigger_character: Option<String>,
    #[serde(default)]
    pub standard: Option<String>,
    #[serde(default)]
    pub unsaved_content: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageDiagnosticContextInput {
    pub message: String,
    #[serde(default)]
    pub severity: Option<Value>,
    #[serde(default)]
    pub code: Option<String>,
    pub start_line: u32,
    pub start_character: u32,
    #[serde(default)]
    pub end_line: Option<u32>,
    #[serde(default)]
    pub end_character: Option<u32>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageCodeActionsRequest {
    pub language_id: String,
    pub file: String,
    pub start_line: u32,
    pub start_character: u32,
    #[serde(default)]
    pub end_line: Option<u32>,
    #[serde(default)]
    pub end_character: Option<u32>,
    #[serde(default)]
    pub diagnostics: Option<Vec<LanguageDiagnosticContextInput>>,
    #[serde(default)]
    pub standard: Option<String>,
    #[serde(default)]
    pub unsaved_content: Option<String>,
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnterpriseInspectRequest {
    #[serde(default)]
    pub unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnterpriseConfigRenamePreviewRequest {
    pub key: String,
    pub new_key: String,
}

fn validate_c_cpp_standard(standard: &str) -> Result<String, String> {
    let normalized = standard.trim().to_ascii_lowercase();
    const ALLOWED: &[&str] = &[
        "c89", "c90", "iso9899:1990", "gnu89", "gnu90",
        "c99", "iso9899:1999", "gnu99",
        "c11", "iso9899:2011", "gnu11",
        "c17", "c18", "iso9899:2017", "gnu17", "gnu18",
        "c23", "c2x", "gnu23", "gnu2x",
        "c++98", "gnu++98",
        "c++03", "gnu++03",
        "c++11", "gnu++11",
        "c++14", "gnu++14",
        "c++17", "gnu++17",
        "c++20", "gnu++20",
        "c++23", "gnu++23",
        "c++26", "c++2c", "gnu++26", "gnu++2c",
    ];
    if ALLOWED.contains(&normalized.as_str()) {
        Ok(normalized)
    } else {
        Err(format!("Unsupported C/C++ standard: {standard}"))
    }
}

fn validate_web_identifier(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_IDENTIFIER_LEN {
        return Err("Enter a valid HTML/CSS selector or custom property identifier.".to_string());
    }
    let body = if let Some(rest) = trimmed.strip_prefix("--") {
        rest
    } else if let Some(rest) = trimmed.strip_prefix('.').or_else(|| trimmed.strip_prefix('#')) {
        rest
    } else {
        trimmed
    };
    let mut chars = body.chars();
    let first_ok = chars
        .next()
        .is_some_and(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '$'));
    let rest_ok =
        chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | ':' | '$'));
    if !first_ok || !rest_ok {
        return Err("Enter a valid HTML/CSS selector or `--custom-property` name.".to_string());
    }
    Ok(trimmed.to_string())
}

fn validate_config_key_identifier(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_IDENTIFIER_LEN {
        return Err("Enter a valid configuration property key (e.g. `app.payment.timeout-ms`).".to_string());
    }
    if trimmed.contains("..") || trimmed.ends_with('.') || trimmed.ends_with('-') {
        return Err("Configuration property key cannot contain `..` or end with `.` or `-`.".to_string());
    }
    let mut chars = trimmed.chars();
    let first_ok = chars
        .next()
        .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
    let rest_ok = chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'));
    if !first_ok || !rest_ok {
        return Err("Enter a valid configuration property key (ASCII letters, digits, `.`, `-`, or `_`).".to_string());
    }
    Ok(trimmed.to_string())
}

fn validate_identifier_for_language(language_id: &str, name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_IDENTIFIER_LEN {
        return Err("Enter a valid symbol identifier.".to_string());
    }
    if matches!(language_id, "yaml" | "yml" | "properties") {
        return validate_config_key_identifier(trimmed);
    }
    if matches!(language_id, "html" | "css" | "vue" | "svelte") {
        return validate_web_identifier(trimmed);
    }
    if language_id == "clojure" {
        let mut chars = trimmed.chars();
        let first_ok = chars
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic() || matches!(c, '_' | '*' | '+' | '!' | '-' | '?' | '<' | '>' | '='));
        let rest_ok = chars
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '*' | '+' | '!' | '-' | '?' | '<' | '>' | '=' | '.'));
        if !first_ok || !rest_ok {
            return Err("Enter a valid Clojure symbol identifier (no whitespace, quotes, or delimiters).".to_string());
        }
        return Ok(trimmed.to_string());
    }
    if matches!(language_id, "typescript" | "javascript") {
        let mut chars = trimmed.chars();
        let first_ok = chars
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic() || c == '_' || c == '$');
        let rest_ok = chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$');
        if !first_ok || !rest_ok {
            return Err("Enter a valid TypeScript/JavaScript identifier (letters, digits, '_', or '$').".to_string());
        }
        return Ok(trimmed.to_string());
    }
    let body = if language_id == "csharp" {
        trimmed.strip_prefix('@').unwrap_or(trimmed)
    } else {
        trimmed
    };
    validate_identifier(body)?;
    Ok(trimmed.to_string())
}

fn validate_identifier(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_IDENTIFIER_LEN {
        return Err("Enter a valid symbol identifier.".to_string());
    }
    let mut chars = trimmed.chars();
    let first_ok = chars
        .next()
        .is_some_and(|c| c.is_ascii_alphabetic() || c == '_');
    let rest_ok = chars.all(|c| c.is_ascii_alphanumeric() || c == '_');
    if !first_ok || !rest_ok {
        return Err("Symbol name must start with an ASCII letter or '_' and contain only letters, digits, or '_'.".to_string());
    }
    Ok(trimmed.to_string())
}

fn map_call_error(method: &str, err: SessionCallError) -> String {
    if err.kind == SessionCallErrorKind::Rejected {
        if err.rpc_code == Some(-32601) {
            return format!(
                "The installed RefactorKit daemon does not advertise `{method}` yet. Update refactorkit-daemon."
            );
        }
        if let Some(msg) = err.rpc_message {
            if let Some(code) = err.rpc_refusal_code {
                return format!("{msg} ({code})");
            }
            return msg;
        }
        if let Some(code) = err.rpc_refusal_code {
            return format!("RefactorKit refused `{method}` ({code}).");
        }
    }
    err.message().to_string()
}

fn call_daemon_json(
    state: &RefactorKitDaemonState,
    method: &str,
    params: Value,
    timeout: Duration,
) -> Result<(String, std::path::PathBuf, Value), String> {
    let root = canonical_workspace()?;
    let binding = current_workspace_binding(&root)?;
    let mut manager = lock(state)?;
    let current_matches = manager.session.as_mut().is_some_and(|session| {
        session.workspace_id == binding.workspace_id
            && session.root == root
            && session.child.try_wait().ok().flatten().is_none()
    });
    if !current_matches {
        ensure_session(&mut manager, &binding.workspace_id, 0, &root)?;
    }
    let result = {
        let session = manager
            .session
            .as_mut()
            .ok_or_else(|| "RefactorKit daemon session is unavailable.".to_string())?;
        session_call_detailed(session, method, params, timeout)
    };
    match result {
        Ok(value) => Ok((binding.workspace_id, binding.canonical_root, value)),
        Err(err) => {
            if matches!(
                err.kind,
                SessionCallErrorKind::Session | SessionCallErrorKind::Protocol
            ) {
                reset_daemon(&mut manager);
            }
            Err(map_call_error(method, err))
        }
    }
}

pub fn get_rust_capabilities(state: &RefactorKitDaemonState) -> Result<Value, String> {
    let (_, _, raw) = call_daemon_json(state, "rust.capabilities", json!({}), REQUEST_TIMEOUT)?;
    Ok(json!({
        "available": raw.get("available").and_then(Value::as_bool).unwrap_or(false),
        "operations": raw.get("operations").cloned().unwrap_or_else(|| json!([])),
        "toolchains": raw.get("toolchains").cloned().unwrap_or_else(|| json!({
            "rustc": null, "cargo": null, "rustfmt": null, "rustAnalyzer": null
        })),
    }))
}

pub fn get_python_capabilities(state: &RefactorKitDaemonState) -> Result<Value, String> {
    let (_, _, raw) = call_daemon_json(state, "python.capabilities", json!({}), REQUEST_TIMEOUT)?;
    Ok(json!({
        "available": raw.get("available").and_then(Value::as_bool).unwrap_or(false),
        "operations": raw.get("operations").cloned().unwrap_or_else(|| json!([])),
        "toolchains": raw.get("toolchains").cloned().unwrap_or_else(|| json!({
            "python": null, "pyright": null, "pyrightLangServer": false, "ruff": null
        })),
    }))
}

pub fn get_cpp_capabilities(state: &RefactorKitDaemonState) -> Result<Value, String> {
    let (_, _, raw) = call_daemon_json(state, "cpp.capabilities", json!({}), REQUEST_TIMEOUT)?;
    Ok(json!({
        "available": raw.get("available").and_then(Value::as_bool).unwrap_or(false),
        "operations": raw.get("operations").cloned().unwrap_or_else(|| json!([])),
        "standards": raw.get("standards").cloned().unwrap_or_else(|| json!({ "c": [], "cpp": [] })),
        "extensions": raw.get("extensions").cloned().unwrap_or_else(|| json!({ "c": [], "cpp": [] })),
        "toolchains": raw.get("toolchains").cloned().unwrap_or_else(|| json!({
            "clang": null, "clangxx": null, "clangd": null, "clangFormat": null
        })),
    }))
}

pub fn get_language_capabilities(
    language_id: &str,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    let method = match language_id {
        "rust" => "rust.capabilities",
        "python" => "python.capabilities",
        "cpp" => "cpp.capabilities",
        "go" => "go.capabilities",
        "scala" => "scala.capabilities",
        "objc" => "objc.capabilities",
        "swift" => "swift.capabilities",
        "groovy" => "groovy.capabilities",
        "csharp" => "csharp.capabilities",
        "clojure" => "clojure.capabilities",
        "typescript" | "javascript" => "typescript.capabilities",
        "html" | "vue" | "svelte" => "html.capabilities",
        "css" => "css.capabilities",
        "yaml" | "yml" => "yaml.capabilities",
        "properties" => "properties.capabilities",
        other => return Err(format!("Unsupported language for capabilities: {other}")),
    };
    let (_, _, raw) = call_daemon_json(state, method, json!({}), REQUEST_TIMEOUT)?;
    Ok(json!({
        "available": raw.get("available").and_then(Value::as_bool).unwrap_or(false),
        "operations": raw.get("operations").cloned().unwrap_or_else(|| json!([])),
        "toolchains": raw.get("toolchains").cloned().unwrap_or_else(|| json!({})),
    }))
}

pub fn check_language_diagnostics(
    language_id: &str,
    file: Option<String>,
    standard: Option<String>,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    let method = match language_id {
        "rust" => "rust.diagnostics",
        "python" => "python.diagnostics",
        "cpp" => "cpp.diagnostics",
        "go" => "go.diagnostics",
        "scala" => "scala.diagnostics",
        "objc" => "objc.diagnostics",
        "swift" => "swift.diagnostics",
        "groovy" => "groovy.diagnostics",
        "csharp" => "csharp.diagnostics",
        "clojure" => "clojure.diagnostics",
        "typescript" | "javascript" => "typescript.diagnostics",
        "html" | "vue" | "svelte" => "html.diagnostics",
        "css" => "css.diagnostics",
        "yaml" | "yml" => "yaml.diagnostics",
        "properties" => "properties.diagnostics",
        _ => return Err(format!("Unsupported language for diagnostics: {language_id}")),
    };
    let root = canonical_workspace()?;
    let mut params = serde_json::Map::new();
    if let Some(raw_file) = file.filter(|f| !f.trim().is_empty()) {
        let safe = safe_path(&raw_file, &root)?;
        params.insert("file".to_string(), Value::String(safe));
    }
    if matches!(language_id, "cpp" | "objc") {
        if let Some(raw_std) = standard.filter(|s| !s.trim().is_empty()) {
            params.insert("standard".to_string(), Value::String(validate_c_cpp_standard(&raw_std)?));
        }
    }
    let (_, _, raw) = call_daemon_json(state, method, Value::Object(params), LANGUAGE_OP_TIMEOUT)?;
    Ok(raw)
}

pub fn preview_language_format(
    request: LanguageFormatPreviewRequest,
    state: &RefactorKitDaemonState,
    lang_state: &RustPythonRefactoringState,
) -> Result<Value, String> {
    let method = match request.language_id.as_str() {
        "rust" => "rust.format.preview",
        "python" => "python.format.preview",
        "cpp" => "cpp.format.preview",
        "objc" => "objc.format.preview",
        "go" => "go.format.preview",
        "html" => "html.format.preview",
        "css" => "css.format.preview",
        "yaml" | "yml" => "yaml.format.preview",
        "properties" => "properties.format.preview",
        other => return Err(format!("Formatting preview is not supported for language: {other}")),
    };
    let root = canonical_workspace()?;
    let safe = safe_path(&request.file, &root)?;
    let mut params = json!({ "file": safe });
    if matches!(request.language_id.as_str(), "cpp" | "objc") {
        if let Some(raw_std) = request.standard.filter(|s| !s.trim().is_empty()) {
            params["standard"] = Value::String(validate_c_cpp_standard(&raw_std)?);
        }
    }
    if request.language_id == "rust" {
        if let Some(edition) = request.edition.filter(|e| !e.trim().is_empty()) {
            params["edition"] = Value::String(edition);
        }
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (workspace_id, canonical_root, raw) =
        call_daemon_json(state, method, params, REQUEST_TIMEOUT)?;
    finalize_preview_response(lang_state, raw, workspace_id, canonical_root)
}

pub fn preview_cpp_format(
    request: CppFormatPreviewRequest,
    state: &RefactorKitDaemonState,
    lang_state: &RustPythonRefactoringState,
) -> Result<Value, String> {
    let root = canonical_workspace()?;
    let safe = safe_path(&request.file, &root)?;
    let mut params = json!({ "file": safe });
    if let Some(raw_std) = request.standard.filter(|s| !s.trim().is_empty()) {
        params["standard"] = Value::String(validate_c_cpp_standard(&raw_std)?);
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (workspace_id, canonical_root, raw) =
        call_daemon_json(state, "cpp.format.preview", params, REQUEST_TIMEOUT)?;
    finalize_preview_response(lang_state, raw, workspace_id, canonical_root)
}

pub fn preview_rust_format(
    request: RustFormatPreviewRequest,
    state: &RefactorKitDaemonState,
    lang_state: &RustPythonRefactoringState,
) -> Result<Value, String> {
    let root = canonical_workspace()?;
    let safe = safe_path(&request.file, &root)?;
    let mut params = json!({ "file": safe });
    if let Some(edition) = request.edition.filter(|e| !e.trim().is_empty()) {
        params["edition"] = Value::String(edition);
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (workspace_id, canonical_root, raw) =
        call_daemon_json(state, "rust.format.preview", params, REQUEST_TIMEOUT)?;
    finalize_preview_response(lang_state, raw, workspace_id, canonical_root)
}

pub fn preview_language_rename(
    request: LanguageRenamePreviewRequest,
    state: &RefactorKitDaemonState,
    lang_state: &RustPythonRefactoringState,
) -> Result<Value, String> {
    let method = match request.language_id.as_str() {
        "rust" => "rust.rename.preview",
        "python" => "python.rename.preview",
        "cpp" => "cpp.rename.preview",
        "go" => "go.rename.preview",
        "scala" => "scala.rename.preview",
        "objc" => "objc.rename.preview",
        "swift" => "swift.rename.preview",
        "groovy" => "groovy.rename.preview",
        "csharp" => "csharp.rename.preview",
        "clojure" => "clojure.rename.preview",
        "typescript" | "javascript" => "typescript.rename.preview",
        "html" | "vue" | "svelte" => "html.rename.preview",
        "css" => "css.rename.preview",
        "yaml" | "yml" => "yaml.rename.preview",
        "properties" => "properties.rename.preview",
        other => return Err(format!("Unsupported language for rename: {other}")),
    };
    let root = canonical_workspace()?;
    let safe = safe_path(&request.file, &root)?;
    let is_jsx_file = matches!(request.language_id.as_str(), "typescript" | "javascript")
        && (safe.ends_with(".tsx")
            || safe.ends_with(".jsx")
            || safe.ends_with(".component.ts"));
    let new_name = if is_jsx_file {
        validate_identifier_for_language(&request.language_id, &request.new_name)
            .or_else(|_| validate_web_identifier(&request.new_name))?
    } else {
        validate_identifier_for_language(&request.language_id, &request.new_name)?
    };
    let mut params = json!({
        "file": safe,
        "line": request.line,
        "character": request.character,
        "newName": new_name,
    });
    if matches!(request.language_id.as_str(), "cpp" | "objc") {
        if let Some(raw_std) = request.standard.filter(|s| !s.trim().is_empty()) {
            params["standard"] = Value::String(validate_c_cpp_standard(&raw_std)?);
        }
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (workspace_id, canonical_root, raw) =
        call_daemon_json(state, method, params, LANGUAGE_OP_TIMEOUT)?;
    finalize_preview_response(lang_state, raw, workspace_id, canonical_root)
}

pub fn preview_language_organize_imports(
    request: LanguageOrganizeImportsPreviewRequest,
    state: &RefactorKitDaemonState,
    lang_state: &RustPythonRefactoringState,
) -> Result<Value, String> {
    let language_id = validate_navigation_language(&request.language_id)?;
    let root = canonical_workspace()?;
    let safe = safe_path(&request.file, &root)?;
    let mut params = json!({
        "languageId": language_id,
        "file": safe,
    });
    if let Some(raw_mode) = request.mode.filter(|m| !m.trim().is_empty()) {
        let valid_mode = match raw_mode.trim() {
            "All" => "All",
            "SortAndCombine" => "SortAndCombine",
            "RemoveUnused" => "RemoveUnused",
            other => return Err(format!("Unsupported organizeImports mode: {other}")),
        };
        params["mode"] = Value::String(valid_mode.to_string());
    }
    if matches!(language_id, "cpp" | "objc") {
        if let Some(raw_std) = request.standard.filter(|s| !s.trim().is_empty()) {
            params["standard"] = Value::String(validate_c_cpp_standard(&raw_std)?);
        }
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (workspace_id, canonical_root, raw) = call_daemon_json(
        state,
        "language.organizeImports.preview",
        params,
        LANGUAGE_OP_TIMEOUT,
    )?;
    finalize_preview_response(lang_state, raw, workspace_id, canonical_root)
}

pub fn preview_language_extract(
    request: LanguageExtractPreviewRequest,
    state: &RefactorKitDaemonState,
    lang_state: &RustPythonRefactoringState,
) -> Result<Value, String> {
    let language_id = validate_navigation_language(&request.language_id)?;
    let kind = match request.kind.trim().to_ascii_lowercase().as_str() {
        "function" | "method" => "function",
        "variable" => "variable",
        other => return Err(format!("Unsupported extract kind: {other}")),
    };
    if request.end_line < request.start_line
        || (request.end_line == request.start_line && request.end_character <= request.start_character)
    {
        return Err("Select a non-empty code range in the editor before previewing Extract.".to_string());
    }
    let root = canonical_workspace()?;
    let safe = safe_path(&request.file, &root)?;
    let mut params = json!({
        "languageId": language_id,
        "file": safe,
        "startLine": request.start_line,
        "startCharacter": request.start_character,
        "endLine": request.end_line,
        "endCharacter": request.end_character,
        "kind": kind,
    });
    if let Some(raw_name) = request.new_name.filter(|n| !n.trim().is_empty()) {
        params["newName"] = Value::String(validate_identifier_for_language(language_id, &raw_name)?);
    }
    if matches!(language_id, "cpp" | "objc") {
        if let Some(raw_std) = request.standard.filter(|s| !s.trim().is_empty()) {
            params["standard"] = Value::String(validate_c_cpp_standard(&raw_std)?);
        }
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (workspace_id, canonical_root, raw) = call_daemon_json(
        state,
        "language.extract.preview",
        params,
        LANGUAGE_OP_TIMEOUT,
    )?;
    finalize_preview_response(lang_state, raw, workspace_id, canonical_root)
}

fn preview_cursor_language_op(
    method: &str,
    request: LanguageCursorRefactorPreviewRequest,
    state: &RefactorKitDaemonState,
    lang_state: &RustPythonRefactoringState,
) -> Result<Value, String> {
    let language_id = validate_navigation_language(&request.language_id)?;
    let root = canonical_workspace()?;
    let safe = safe_path(&request.file, &root)?;
    let mut params = json!({
        "languageId": language_id,
        "file": safe,
        "line": request.line,
        "character": request.character,
    });
    if matches!(language_id, "cpp" | "objc") {
        if let Some(raw_std) = request.standard.filter(|s| !s.trim().is_empty()) {
            params["standard"] = Value::String(validate_c_cpp_standard(&raw_std)?);
        }
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (workspace_id, canonical_root, raw) =
        call_daemon_json(state, method, params, LANGUAGE_OP_TIMEOUT)?;
    finalize_preview_response(lang_state, raw, workspace_id, canonical_root)
}

pub fn preview_language_safe_delete(
    request: LanguageCursorRefactorPreviewRequest,
    state: &RefactorKitDaemonState,
    lang_state: &RustPythonRefactoringState,
) -> Result<Value, String> {
    preview_cursor_language_op("language.safeDelete.preview", request, state, lang_state)
}

pub fn preview_language_inline(
    request: LanguageCursorRefactorPreviewRequest,
    state: &RefactorKitDaemonState,
    lang_state: &RustPythonRefactoringState,
) -> Result<Value, String> {
    preview_cursor_language_op("language.inline.preview", request, state, lang_state)
}

pub fn inspect_language_signature(
    request: LanguageCursorRefactorPreviewRequest,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    let language_id = validate_navigation_language(&request.language_id)?;
    let root = canonical_workspace()?;
    let safe = safe_path(&request.file, &root)?;
    let mut params = json!({
        "languageId": language_id,
        "file": safe,
        "line": request.line,
        "character": request.character,
    });
    if matches!(language_id, "cpp" | "objc") {
        if let Some(raw_std) = request.standard.filter(|s| !s.trim().is_empty()) {
            params["standard"] = Value::String(validate_c_cpp_standard(&raw_std)?);
        }
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (_, _, raw) =
        call_daemon_json(state, "language.signature.inspect", params, LANGUAGE_OP_TIMEOUT)?;
    let decl_file = raw
        .get("declarationFile")
        .and_then(Value::as_str)
        .and_then(|p| safe_path(p, &root).ok())
        .unwrap_or(safe);
    Ok(json!({
        "languageId": raw.get("languageId").and_then(Value::as_str).unwrap_or(language_id),
        "callableName": raw.get("callableName").and_then(Value::as_str).unwrap_or("function"),
        "declarationFile": decl_file,
        "declarationLine": raw.get("declarationLine").and_then(Value::as_u64).unwrap_or(0),
        "declarationCharacter": raw.get("declarationCharacter").and_then(Value::as_u64).unwrap_or(0),
        "parameters": raw.get("parameters").cloned().unwrap_or_else(|| json!([])),
    }))
}

pub fn preview_language_change_signature(
    request: LanguageChangeSignaturePreviewRequest,
    state: &RefactorKitDaemonState,
    lang_state: &RustPythonRefactoringState,
) -> Result<Value, String> {
    let language_id = validate_navigation_language(&request.language_id)?;
    if request.parameters.len() > 32 {
        return Err("Change Signature supports at most 32 parameters.".to_string());
    }
    let root = canonical_workspace()?;
    let safe = safe_path(&request.file, &root)?;
    let mut specs = Vec::with_capacity(request.parameters.len());
    for param in request.parameters {
        let valid_name = validate_identifier_for_language(language_id, &param.name)?;
        let type_ann = param
            .type_annotation
            .map(|t| t.trim().chars().take(128).collect::<String>())
            .filter(|t| !t.is_empty());
        let def_val = param
            .default_value
            .map(|d| d.trim().chars().take(256).collect::<String>())
            .filter(|d| !d.is_empty());
        specs.push(json!({
            "originalIndex": param.original_index,
            "name": valid_name,
            "typeAnnotation": type_ann,
            "defaultValue": def_val,
        }));
    }
    let mut params = json!({
        "languageId": language_id,
        "file": safe,
        "line": request.line,
        "character": request.character,
        "parameters": specs,
    });
    if matches!(language_id, "cpp" | "objc") {
        if let Some(raw_std) = request.standard.filter(|s| !s.trim().is_empty()) {
            params["standard"] = Value::String(validate_c_cpp_standard(&raw_std)?);
        }
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (workspace_id, canonical_root, raw) = call_daemon_json(
        state,
        "language.changeSignature.preview",
        params,
        LANGUAGE_OP_TIMEOUT,
    )?;
    finalize_preview_response(lang_state, raw, workspace_id, canonical_root)
}

pub fn inspect_java_annotation_processors(
    request: JavaAnnotationProcessorsInspectRequest,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    let root = canonical_workspace()?;
    let mut params = json!({});
    insert_validated_overlays(&mut params, &root, None, request.unsaved_overlays)?;
    let (_, _, raw) = call_daemon_json(
        state,
        "java.annotationProcessors.inspect",
        params,
        LANGUAGE_OP_TIMEOUT,
    )?;
    let sanitize_str_paths = |val: Option<&Value>| -> Value {
        let Some(arr) = val.and_then(Value::as_array) else {
            return json!([]);
        };
        Value::Array(
            arr.iter()
                .take(32)
                .filter_map(Value::as_str)
                .filter_map(|p| safe_path(p, &root).ok())
                .map(Value::String)
                .collect(),
        )
    };
    let processors: Vec<Value> = raw
        .get("processors")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .take(16)
                .filter_map(Value::as_object)
                .map(|obj| {
                    let mut cloned = obj.clone();
                    cloned.insert(
                        "sampleFiles".to_string(),
                        sanitize_str_paths(obj.get("sampleFiles")),
                    );
                    Value::Object(cloned)
                })
                .collect()
        })
        .unwrap_or_default();
    let diagnostics: Vec<Value> = raw
        .get("diagnostics")
        .and_then(Value::as_array)
        .map(|arr| {
            let mut out = Vec::with_capacity(arr.len());
            for item in arr.iter().take(64) {
                let Some(obj) = item.as_object() else {
                    continue;
                };
                let mut cloned = obj.clone();
                if let Some(raw_file) = obj.get("file").and_then(Value::as_str) {
                    let Ok(safe_file) = safe_path(raw_file, &root) else {
                        continue;
                    };
                    cloned.insert("file".to_string(), Value::String(safe_file));
                }
                out.push(Value::Object(cloned));
            }
            out
        })
        .unwrap_or_default();
    Ok(json!({
        "available": raw.get("available").and_then(Value::as_bool).unwrap_or(true),
        "buildDescriptors": sanitize_str_paths(raw.get("buildDescriptors")),
        "generatedSourceRoots": sanitize_str_paths(raw.get("generatedSourceRoots")),
        "processors": processors,
        "diagnostics": diagnostics,
    }))
}

pub fn preview_java_modernize(
    request: JavaModernizePreviewRequest,
    state: &RefactorKitDaemonState,
    lang_state: &RustPythonRefactoringState,
) -> Result<Value, String> {
    if !matches!(request.target_jdk, 17 | 21 | 25) {
        return Err(format!(
            "Unsupported Java modernization target JDK: {} (expected 17, 21, or 25).",
            request.target_jdk
        ));
    }
    let root = canonical_workspace()?;
    let mut params = json!({
        "targetJdk": request.target_jdk,
    });
    if let Some(raw_file) = request.file.filter(|f| !f.trim().is_empty()) {
        params["file"] = Value::String(safe_path(&raw_file, &root)?);
    }
    if let Some(recipes) = request.recipes {
        const ALLOWED_RECIPES: &[&str] = &[
            "boxed-constructors",
            "string-formatted",
            "stream-to-list",
            "collection-factories",
            "instanceof-pattern",
            "sequenced-collections",
        ];
        let valid: Vec<Value> = recipes
            .into_iter()
            .filter(|r| ALLOWED_RECIPES.contains(&r.trim()))
            .map(|r| Value::String(r.trim().to_string()))
            .collect();
        if !valid.is_empty() {
            params["recipes"] = Value::Array(valid);
        }
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (workspace_id, canonical_root, raw) = call_daemon_json(
        state,
        "java.modernize.preview",
        params,
        LANGUAGE_OP_TIMEOUT,
    )?;
    finalize_preview_response(lang_state, raw, workspace_id, canonical_root)
}

pub fn preview_language_relocate_file(
    request: LanguageRelocateFilePreviewRequest,
    state: &RefactorKitDaemonState,
    lang_state: &RustPythonRefactoringState,
) -> Result<Value, String> {
    if !matches!(request.language_id.trim(), "typescript" | "javascript") {
        return Err(format!(
            "Source file relocation is only supported for TypeScript/JavaScript (got `{}`).",
            request.language_id
        ));
    }
    let root = canonical_workspace()?;
    let safe_source = safe_path(&request.file, &root)?;
    let safe_target = safe_path(request.target_file.trim(), &root)?;
    if safe_source == safe_target {
        return Err("Destination path must differ from the source file path.".to_string());
    }
    let params = json!({
        "file": safe_source,
        "targetFile": safe_target,
    });
    let (workspace_id, canonical_root, raw) = call_daemon_json(
        state,
        "typescript.relocate.preview",
        params,
        LANGUAGE_OP_TIMEOUT,
    )?;
    retain_plan_if_present(lang_state, &raw, workspace_id, canonical_root)?;
    Ok(raw)
}

fn sanitize_changed_files(raw_changes: Option<&Value>, root: &std::path::Path) -> Value {
    let Some(items) = raw_changes.and_then(Value::as_array) else {
        return json!([]);
    };
    let mut out = Vec::with_capacity(items.len());
    for item in items.iter().take(256) {
        let Some(raw_path) = item.get("path").and_then(Value::as_str) else {
            continue;
        };
        let Ok(safe) = safe_path(raw_path, root) else {
            continue;
        };
        let change = match item.get("change").and_then(Value::as_str).unwrap_or("modify") {
            "create" => "create",
            "delete" => "delete",
            "move" => "move",
            _ => "edit",
        };
        let prev = item
            .get("previousPath")
            .and_then(Value::as_str)
            .and_then(|p| safe_path(p, root).ok());
        let primary = item.get("primary").and_then(Value::as_bool).unwrap_or(false);
        let mut entry = json!({
            "change": change,
            "path": safe,
            "primary": primary,
        });
        if let Some(prev_safe) = prev {
            entry["previousPath"] = Value::String(prev_safe);
        }
        out.push(entry);
    }
    Value::Array(out)
}

pub fn apply_language_plan(
    plan_id: String,
    state: &RefactorKitDaemonState,
    lang_state: &RustPythonRefactoringState,
) -> Result<Value, String> {
    let root = canonical_workspace()?;
    let binding = current_workspace_binding(&root)?;
    let guard = {
        let mut plans = lang_state
            .plans
            .lock()
            .map_err(|_| "Rust/Python refactoring state is unavailable.".to_string())?;
        plans.remove(&plan_id)
    }
    .ok_or_else(|| "This preview plan is no longer active. Run a fresh preview first.".to_string())?;
    if guard.workspace_id != binding.workspace_id
        || guard.canonical_root != binding.canonical_root
    {
        return Err("Workspace changed since this preview was created. Run a fresh preview.".to_string());
    }
    let (workspace_id, canonical_root, raw) = call_daemon_json(
        state,
        "refactor.apply",
        json!({ "planId": plan_id }),
        LANGUAGE_OP_TIMEOUT,
    )?;
    if let Some(tx_id) = raw.get("transactionId").and_then(Value::as_str) {
        if let Ok(mut transactions) = lang_state.transactions.lock() {
            transactions.insert(
                tx_id.to_string(),
                LanguagePlanGuard {
                    workspace_id,
                    canonical_root,
                },
            );
        }
    }
    Ok(json!({
        "status": raw.get("status").and_then(Value::as_str).unwrap_or("applied"),
        "transactionId": raw.get("transactionId").cloned().unwrap_or(Value::Null),
        "affectedFiles": raw.get("changedFilePaths").cloned().unwrap_or_else(|| json!([])),
        "changedFiles": sanitize_changed_files(raw.get("changedFiles"), &root),
    }))
}

pub fn discard_language_plan(
    plan_id: String,
    state: &RefactorKitDaemonState,
    lang_state: &RustPythonRefactoringState,
) -> Result<(), String> {
    if let Ok(mut plans) = lang_state.plans.lock() {
        plans.remove(&plan_id);
    }
    let _ = call_daemon_json(
        state,
        "refactor.discard",
        json!({ "planId": plan_id }),
        REQUEST_TIMEOUT,
    )?;
    Ok(())
}

pub fn rollback_language_transaction(
    transaction_id: String,
    state: &RefactorKitDaemonState,
    lang_state: &RustPythonRefactoringState,
) -> Result<Value, String> {
    let root = canonical_workspace()?;
    let binding = current_workspace_binding(&root)?;
    let guard = {
        let mut txs = lang_state
            .transactions
            .lock()
            .map_err(|_| "Rust/Python refactoring state is unavailable.".to_string())?;
        txs.remove(&transaction_id)
    }
    .ok_or_else(|| "This refactoring transaction is no longer active for rollback.".to_string())?;
    if guard.workspace_id != binding.workspace_id
        || guard.canonical_root != binding.canonical_root
    {
        return Err("Workspace changed since this refactoring was applied; rollback refused.".to_string());
    }
    let (_, _, raw) = call_daemon_json(
        state,
        "patch.rollback",
        json!({ "transactionId": transaction_id }),
        LANGUAGE_OP_TIMEOUT,
    )?;
    Ok(json!({
        "status": raw.get("status").and_then(Value::as_str).unwrap_or("rolledBack"),
        "transactionId": transaction_id,
        "changedFiles": sanitize_changed_files(raw.get("changedFiles"), &root),
    }))
}

fn validate_navigation_language(language_id: &str) -> Result<&'static str, String> {
    match language_id.trim() {
        "rust" => Ok("rust"),
        "python" => Ok("python"),
        "cpp" => Ok("cpp"),
        "objc" => Ok("objc"),
        "go" => Ok("go"),
        "scala" => Ok("scala"),
        "swift" => Ok("swift"),
        "groovy" => Ok("groovy"),
        "csharp" => Ok("csharp"),
        "clojure" => Ok("clojure"),
        "typescript" | "javascript" => Ok("typescript"),
        "html" | "vue" | "svelte" => Ok("html"),
        "css" => Ok("css"),
        "yaml" | "yml" => Ok("yaml"),
        "properties" => Ok("properties"),
        other => Err(format!("Semantic navigation is not supported for language: {other}")),
    }
}

fn sanitize_navigation_locations(raw_locations: Option<&Value>, root: &std::path::Path) -> Value {
    let Some(items) = raw_locations.and_then(Value::as_array) else {
        return json!([]);
    };
    let mut sanitized = Vec::with_capacity(items.len());
    for item in items.iter().take(500) {
        let Some(raw_file) = item.get("file").and_then(Value::as_str) else {
            continue;
        };
        let Ok(safe_file) = safe_path(raw_file, root) else {
            continue;
        };
        let line = item.get("line").and_then(Value::as_u64).unwrap_or(0);
        let character = item.get("character").and_then(Value::as_u64).unwrap_or(0);
        let end_line = item.get("endLine").and_then(Value::as_u64).unwrap_or(line);
        let end_character = item
            .get("endCharacter")
            .and_then(Value::as_u64)
            .unwrap_or(character);
        let preview = item
            .get("preview")
            .and_then(Value::as_str)
            .map(|p| Value::String(p.chars().take(240).collect()))
            .unwrap_or(Value::Null);
        sanitized.push(json!({
            "file": safe_file,
            "line": line,
            "character": character,
            "endLine": end_line,
            "endCharacter": end_character,
            "preview": preview,
        }));
    }
    Value::Array(sanitized)
}

fn insert_validated_overlays(
    params: &mut Value,
    root: &std::path::Path,
    unsaved_content: Option<String>,
    unsaved_overlays: Option<Vec<LanguageUnsavedOverlayInput>>,
) -> Result<(), String> {
    let mut total_bytes: usize = 0;
    let mut file_count: usize = 0;

    if let Some(content) = unsaved_content {
        let len = content.len();
        if len > MAX_OVERLAY_FILE_BYTES {
            return Err("Unsaved editor buffer exceeds the 2 MiB overlay limit.".to_string());
        }
        total_bytes += len;
        file_count += 1;
        params["unsavedContent"] = Value::String(content);
    }

    if let Some(overlays) = unsaved_overlays {
        let mut sanitized = Vec::with_capacity(overlays.len());
        for entry in overlays {
            file_count += 1;
            if file_count > MAX_OVERLAY_FILES {
                return Err(format!(
                    "Too many unsaved overlays (maximum {MAX_OVERLAY_FILES} files)."
                ));
            }
            let len = entry.content.len();
            if len > MAX_OVERLAY_FILE_BYTES || total_bytes.saturating_add(len) > MAX_TOTAL_OVERLAY_BYTES {
                return Err("Unsaved editor overlays exceed the 4 MiB memory budget.".to_string());
            }
            let safe_file = safe_path(&entry.file, root)?;
            total_bytes += len;
            sanitized.push(json!({
                "file": safe_file,
                "content": entry.content,
            }));
        }
        if !sanitized.is_empty() {
            params["unsavedOverlays"] = Value::Array(sanitized);
        }
    }

    Ok(())
}

fn sanitize_code_actions(raw_actions: Option<&Value>, root: &std::path::Path) -> Value {
    let Some(actions) = raw_actions.and_then(Value::as_array) else {
        return json!([]);
    };
    let mut out = Vec::with_capacity(actions.len());
    for act in actions.iter().take(64) {
        let Some(title) = act.get("title").and_then(Value::as_str).map(str::trim) else {
            continue;
        };
        if title.is_empty() {
            continue;
        }
        let Some(raw_file_edits) = act.get("edits").and_then(Value::as_array) else {
            continue;
        };
        let mut valid_action = true;
        let mut sanitized_files = Vec::with_capacity(raw_file_edits.len());
        for fe in raw_file_edits.iter().take(32) {
            let Some(raw_file) = fe.get("file").and_then(Value::as_str) else {
                valid_action = false;
                break;
            };
            let Ok(safe_file) = safe_path(raw_file, root) else {
                valid_action = false;
                break;
            };
            let Some(raw_text_edits) = fe.get("textEdits").and_then(Value::as_array) else {
                valid_action = false;
                break;
            };
            let mut sanitized_edits = Vec::with_capacity(raw_text_edits.len());
            for te in raw_text_edits.iter().take(512) {
                let Some(start_line) = te.get("startLine").and_then(Value::as_u64) else {
                    valid_action = false;
                    break;
                };
                let Some(start_char) = te.get("startCharacter").and_then(Value::as_u64) else {
                    valid_action = false;
                    break;
                };
                let end_line = te.get("endLine").and_then(Value::as_u64).unwrap_or(start_line);
                let end_char = te
                    .get("endCharacter")
                    .and_then(Value::as_u64)
                    .unwrap_or(start_char);
                let Some(new_text) = te.get("newText").and_then(Value::as_str) else {
                    valid_action = false;
                    break;
                };
                if new_text.len() > 512 * 1024 {
                    valid_action = false;
                    break;
                }
                sanitized_edits.push(json!({
                    "startLine": start_line,
                    "startCharacter": start_char,
                    "endLine": end_line,
                    "endCharacter": end_char,
                    "newText": new_text,
                }));
            }
            if !valid_action {
                break;
            }
            if !sanitized_edits.is_empty() {
                sanitized_files.push(json!({
                    "file": safe_file,
                    "textEdits": sanitized_edits,
                }));
            }
        }
        if !valid_action || sanitized_files.is_empty() {
            continue;
        }
        let kind = act
            .get("kind")
            .and_then(Value::as_str)
            .map(|k| Value::String(k.chars().take(120).collect()))
            .unwrap_or(Value::Null);
        let is_preferred = act
            .get("isPreferred")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        out.push(json!({
            "title": title.chars().take(240).collect::<String>(),
            "kind": kind,
            "isPreferred": is_preferred,
            "edits": sanitized_files,
        }));
    }
    Value::Array(out)
}

fn query_language_navigation(
    method: &str,
    request: LanguageNavigationRequest,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    let language_id = validate_navigation_language(&request.language_id)?;
    let root = canonical_workspace()?;
    let safe_file = safe_path(&request.file, &root)?;
    let mut params = json!({
        "languageId": language_id,
        "file": safe_file,
        "line": request.line,
        "character": request.character,
    });
    if let Some(include_decl) = request.include_declaration {
        params["includeDeclaration"] = Value::Bool(include_decl);
    }
    if matches!(language_id, "cpp" | "objc") {
        if let Some(raw_std) = request.standard.filter(|s| !s.trim().is_empty()) {
            params["standard"] = Value::String(validate_c_cpp_standard(&raw_std)?);
        }
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (_, _, raw) = call_daemon_json(state, method, params, LANGUAGE_OP_TIMEOUT)?;
    Ok(json!({
        "languageId": raw.get("languageId").and_then(Value::as_str).unwrap_or(language_id),
        "provider": raw.get("provider").and_then(Value::as_str).unwrap_or("lsp"),
        "locations": sanitize_navigation_locations(raw.get("locations"), &root),
    }))
}

pub fn query_language_definition(
    request: LanguageNavigationRequest,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    query_language_navigation("language.definition", request, state)
}

pub fn query_language_type_definition(
    request: LanguageNavigationRequest,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    query_language_navigation("language.typeDefinition", request, state)
}

pub fn query_language_implementation(
    request: LanguageNavigationRequest,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    query_language_navigation("language.implementation", request, state)
}

pub fn query_language_references(
    request: LanguageNavigationRequest,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    query_language_navigation("language.references", request, state)
}

fn sanitize_range_value(raw: Option<&Value>) -> Value {
    let start_line = raw
        .and_then(|v| v.get("startLine"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let start_char = raw
        .and_then(|v| v.get("startCharacter"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let end_line = raw
        .and_then(|v| v.get("endLine"))
        .and_then(Value::as_u64)
        .unwrap_or(start_line)
        .max(start_line);
    let raw_end_char = raw
        .and_then(|v| v.get("endCharacter"))
        .and_then(Value::as_u64)
        .unwrap_or(start_char);
    let end_char = if end_line == start_line && raw_end_char < start_char {
        start_char
    } else {
        raw_end_char
    };
    json!({
        "startLine": start_line,
        "startCharacter": start_char,
        "endLine": end_line,
        "endCharacter": end_char,
    })
}

fn sanitize_call_hierarchy_node(raw: Option<&Value>, root: &std::path::Path) -> Option<Value> {
    let obj = raw?;
    let name = obj.get("name").and_then(Value::as_str)?.trim();
    if name.is_empty() {
        return None;
    }
    let raw_file = obj.get("file").and_then(Value::as_str)?;
    let safe_file = safe_path(raw_file, root).ok()?;
    let kind = obj
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or("function");
    let detail = obj
        .get("detail")
        .and_then(Value::as_str)
        .map(|d| Value::String(d.chars().take(240).collect()))
        .unwrap_or(Value::Null);
    let range = sanitize_range_value(obj.get("range"));
    let selection_range = obj
        .get("selectionRange")
        .map(|sr| sanitize_range_value(Some(sr)))
        .unwrap_or_else(|| range.clone());
    Some(json!({
        "name": name.chars().take(180).collect::<String>(),
        "kind": kind.chars().take(64).collect::<String>(),
        "detail": detail,
        "file": safe_file,
        "range": range,
        "selectionRange": selection_range,
    }))
}

fn sanitize_call_hierarchy_edges(raw_edges: Option<&Value>, root: &std::path::Path) -> Value {
    let Some(items) = raw_edges.and_then(Value::as_array) else {
        return json!([]);
    };
    let mut out = Vec::with_capacity(items.len());
    for item in items.iter().take(128) {
        let Some(node) = sanitize_call_hierarchy_node(item.get("node"), root) else {
            continue;
        };
        let ranges: Vec<Value> = item
            .get("fromRanges")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .take(32)
                    .map(|r| sanitize_range_value(Some(r)))
                    .collect()
            })
            .unwrap_or_default();
        out.push(json!({
            "node": node,
            "fromRanges": ranges,
        }));
    }
    Value::Array(out)
}

pub fn query_language_call_hierarchy(
    request: LanguageCallHierarchyRequest,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    let language_id = validate_navigation_language(&request.language_id)?;
    let root = canonical_workspace()?;
    let safe_file = safe_path(&request.file, &root)?;
    let direction = match request
        .direction
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None | Some("both") => "both",
        Some("incoming") => "incoming",
        Some("outgoing") => "outgoing",
        Some(other) => return Err(format!("Unsupported call hierarchy direction: {other}")),
    };
    let mut params = json!({
        "languageId": language_id,
        "file": safe_file,
        "line": request.line,
        "character": request.character,
        "direction": direction,
    });
    if matches!(language_id, "cpp" | "objc") {
        if let Some(raw_std) = request.standard.filter(|s| !s.trim().is_empty()) {
            params["standard"] = Value::String(validate_c_cpp_standard(&raw_std)?);
        }
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (_, _, raw) =
        call_daemon_json(state, "language.callHierarchy", params, LANGUAGE_OP_TIMEOUT)?;
    let target = sanitize_call_hierarchy_node(raw.get("target"), &root).unwrap_or(Value::Null);
    Ok(json!({
        "languageId": raw.get("languageId").and_then(Value::as_str).unwrap_or(language_id),
        "provider": raw.get("provider").and_then(Value::as_str).unwrap_or("lsp"),
        "target": target,
        "incoming": sanitize_call_hierarchy_edges(raw.get("incoming"), &root),
        "outgoing": sanitize_call_hierarchy_edges(raw.get("outgoing"), &root),
    }))
}

fn sanitize_workspace_symbols(raw_symbols: Option<&Value>, root: &std::path::Path) -> Value {
    let Some(items) = raw_symbols.and_then(Value::as_array) else {
        return json!([]);
    };
    let mut sanitized = Vec::with_capacity(items.len());
    for item in items.iter().take(100) {
        let Some(name) = item.get("name").and_then(Value::as_str) else {
            continue;
        };
        let Some(raw_file) = item.get("file").and_then(Value::as_str) else {
            continue;
        };
        let Ok(safe_file) = safe_path(raw_file, root) else {
            continue;
        };
        let kind = item
            .get("kind")
            .and_then(Value::as_str)
            .unwrap_or("symbol");
        let container = item
            .get("containerName")
            .and_then(Value::as_str)
            .map(|c| Value::String(c.chars().take(160).collect()))
            .unwrap_or(Value::Null);
        let line = item.get("line").and_then(Value::as_u64).unwrap_or(0);
        let character = item.get("character").and_then(Value::as_u64).unwrap_or(0);
        let end_line = item.get("endLine").and_then(Value::as_u64).unwrap_or(line);
        let end_character = item
            .get("endCharacter")
            .and_then(Value::as_u64)
            .unwrap_or(character);
        sanitized.push(json!({
            "name": name.chars().take(160).collect::<String>(),
            "kind": kind,
            "containerName": container,
            "file": safe_file,
            "line": line,
            "character": character,
            "endLine": end_line,
            "endCharacter": end_character,
        }));
    }
    Value::Array(sanitized)
}

pub fn query_language_document_symbols(
    request: LanguageDocumentSymbolsRequest,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    let language_id = validate_navigation_language(&request.language_id)?;
    let root = canonical_workspace()?;
    let safe_file = safe_path(&request.file, &root)?;
    let mut params = json!({
        "languageId": language_id,
        "file": safe_file,
    });
    if matches!(language_id, "cpp" | "objc") {
        if let Some(raw_std) = request.standard.filter(|s| !s.trim().is_empty()) {
            params["standard"] = Value::String(validate_c_cpp_standard(&raw_std)?);
        }
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (_, _, raw) =
        call_daemon_json(state, "language.documentSymbols", params, LANGUAGE_OP_TIMEOUT)?;
    Ok(json!({
        "languageId": raw.get("languageId").and_then(Value::as_str).unwrap_or(language_id),
        "provider": raw.get("provider").and_then(Value::as_str).unwrap_or("lsp"),
        "file": safe_file,
        "symbols": raw.get("symbols").cloned().unwrap_or_else(|| json!([])),
    }))
}

pub fn query_language_workspace_symbols(
    request: LanguageWorkspaceSymbolsRequest,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    let language_id = validate_navigation_language(&request.language_id)?;
    let query = request.query.trim();
    if query.len() > 256 || query.contains('\0') {
        return Err("Invalid workspace symbol query.".to_string());
    }
    let root = canonical_workspace()?;
    let mut params = json!({
        "languageId": language_id,
        "query": query,
    });
    if matches!(language_id, "cpp" | "objc") {
        if let Some(raw_std) = request.standard.filter(|s| !s.trim().is_empty()) {
            params["standard"] = Value::String(validate_c_cpp_standard(&raw_std)?);
        }
    }
    insert_validated_overlays(&mut params, &root, None, request.unsaved_overlays)?;
    let (_, _, raw) =
        call_daemon_json(state, "language.workspaceSymbols", params, LANGUAGE_OP_TIMEOUT)?;
    Ok(json!({
        "languageId": raw.get("languageId").and_then(Value::as_str).unwrap_or(language_id),
        "provider": raw.get("provider").and_then(Value::as_str).unwrap_or("lsp"),
        "symbols": sanitize_workspace_symbols(raw.get("symbols"), &root),
    }))
}

pub fn query_language_hover(
    request: LanguageHoverRequest,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    let language_id = validate_navigation_language(&request.language_id)?;
    let root = canonical_workspace()?;
    let safe_file = safe_path(&request.file, &root)?;
    let mut params = json!({
        "languageId": language_id,
        "file": safe_file,
        "line": request.line,
        "character": request.character,
    });
    if matches!(language_id, "cpp" | "objc") {
        if let Some(raw_std) = request.standard.filter(|s| !s.trim().is_empty()) {
            params["standard"] = Value::String(validate_c_cpp_standard(&raw_std)?);
        }
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (_, _, raw) = call_daemon_json(state, "language.hover", params, LANGUAGE_OP_TIMEOUT)?;
    Ok(json!({
        "languageId": raw.get("languageId").and_then(Value::as_str).unwrap_or(language_id),
        "provider": raw.get("provider").and_then(Value::as_str).unwrap_or("lsp"),
        "hover": raw.get("hover").cloned().unwrap_or(Value::Null),
    }))
}

pub fn query_language_completion(
    request: LanguageCompletionRequest,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    let language_id = validate_navigation_language(&request.language_id)?;
    let root = canonical_workspace()?;
    let safe_file = safe_path(&request.file, &root)?;
    let mut params = json!({
        "languageId": language_id,
        "file": safe_file,
        "line": request.line,
        "character": request.character,
    });
    if let Some(ch) = request
        .trigger_character
        .and_then(|s| s.chars().next())
        .map(|c| c.to_string())
    {
        params["triggerCharacter"] = Value::String(ch);
    }
    if matches!(language_id, "cpp" | "objc") {
        if let Some(raw_std) = request.standard.filter(|s| !s.trim().is_empty()) {
            params["standard"] = Value::String(validate_c_cpp_standard(&raw_std)?);
        }
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (_, _, raw) =
        call_daemon_json(state, "language.completion", params, LANGUAGE_OP_TIMEOUT)?;
    Ok(json!({
        "languageId": raw.get("languageId").and_then(Value::as_str).unwrap_or(language_id),
        "provider": raw.get("provider").and_then(Value::as_str).unwrap_or("lsp"),
        "isIncomplete": raw.get("isIncomplete").and_then(Value::as_bool).unwrap_or(false),
        "items": raw.get("items").cloned().unwrap_or_else(|| json!([])),
    }))
}

pub fn query_language_signature_help(
    request: LanguageSignatureHelpRequest,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    let language_id = validate_navigation_language(&request.language_id)?;
    let root = canonical_workspace()?;
    let safe_file = safe_path(&request.file, &root)?;
    let mut params = json!({
        "languageId": language_id,
        "file": safe_file,
        "line": request.line,
        "character": request.character,
    });
    if let Some(ch) = request
        .trigger_character
        .and_then(|s| s.chars().next())
        .map(|c| c.to_string())
    {
        params["triggerCharacter"] = Value::String(ch);
    }
    if matches!(language_id, "cpp" | "objc") {
        if let Some(raw_std) = request.standard.filter(|s| !s.trim().is_empty()) {
            params["standard"] = Value::String(validate_c_cpp_standard(&raw_std)?);
        }
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (_, _, raw) =
        call_daemon_json(state, "language.signatureHelp", params, LANGUAGE_OP_TIMEOUT)?;
    Ok(json!({
        "languageId": raw.get("languageId").and_then(Value::as_str).unwrap_or(language_id),
        "provider": raw.get("provider").and_then(Value::as_str).unwrap_or("lsp"),
        "signatureHelp": raw.get("signatureHelp").cloned().unwrap_or(Value::Null),
    }))
}

pub fn query_language_code_actions(
    request: LanguageCodeActionsRequest,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    let language_id = validate_navigation_language(&request.language_id)?;
    let root = canonical_workspace()?;
    let safe_file = safe_path(&request.file, &root)?;
    let end_line = request.end_line.unwrap_or(request.start_line).max(request.start_line);
    let end_character = match request.end_character {
        Some(ec) if end_line == request.start_line && ec < request.start_character => {
            request.start_character
        }
        Some(ec) => ec,
        None => request.start_character,
    };
    let mut params = json!({
        "languageId": language_id,
        "file": safe_file,
        "startLine": request.start_line,
        "startCharacter": request.start_character,
        "endLine": end_line,
        "endCharacter": end_character,
    });
    if let Some(diags) = request.diagnostics {
        let serialized: Vec<Value> = diags
            .into_iter()
            .take(32)
            .filter(|d| !d.message.trim().is_empty())
            .map(|d| {
                json!({
                    "message": d.message.chars().take(1024).collect::<String>(),
                    "severity": d.severity.unwrap_or(Value::Null),
                    "code": d.code,
                    "startLine": d.start_line,
                    "startCharacter": d.start_character,
                    "endLine": d.end_line.unwrap_or(d.start_line),
                    "endCharacter": d.end_character.unwrap_or(d.start_character),
                })
            })
            .collect();
        if !serialized.is_empty() {
            params["diagnostics"] = Value::Array(serialized);
        }
    }
    if matches!(language_id, "cpp" | "objc") {
        if let Some(raw_std) = request.standard.filter(|s| !s.trim().is_empty()) {
            params["standard"] = Value::String(validate_c_cpp_standard(&raw_std)?);
        }
    }
    insert_validated_overlays(
        &mut params,
        &root,
        request.unsaved_content,
        request.unsaved_overlays,
    )?;
    let (_, _, raw) =
        call_daemon_json(state, "language.codeActions", params, LANGUAGE_OP_TIMEOUT)?;
    Ok(json!({
        "languageId": raw.get("languageId").and_then(Value::as_str).unwrap_or(language_id),
        "provider": raw.get("provider").and_then(Value::as_str).unwrap_or("lsp"),
        "actions": sanitize_code_actions(raw.get("actions"), &root),
    }))
}

fn sanitize_enterprise_file_items(
    raw_items: Option<&Value>,
    root: &std::path::Path,
    limit: usize,
) -> Value {
    let Some(items) = raw_items.and_then(Value::as_array) else {
        return json!([]);
    };
    let mut out = Vec::with_capacity(items.len());
    for item in items.iter().take(limit) {
        let Some(obj) = item.as_object() else {
            continue;
        };
        let Some(raw_file) = obj.get("file").and_then(Value::as_str) else {
            continue;
        };
        let Ok(safe_file) = safe_path(raw_file, root) else {
            continue;
        };
        let mut cloned = obj.clone();
        cloned.insert("file".to_string(), Value::String(safe_file));
        out.push(Value::Object(cloned));
    }
    Value::Array(out)
}

fn sanitize_enterprise_inspection(raw: &Value, root: &std::path::Path) -> Value {
    let frameworks: Vec<Value> = raw
        .get("frameworks")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .take(16)
                .filter_map(Value::as_str)
                .map(|s| Value::String(s.chars().take(64).collect()))
                .collect()
        })
        .unwrap_or_default();
    let server_port = raw
        .get("serverPort")
        .and_then(Value::as_u64)
        .filter(|&p| (1..=65535).contains(&p))
        .unwrap_or(8080);
    let context_path = raw
        .get("contextPath")
        .and_then(Value::as_str)
        .map(|s| s.chars().take(256).collect::<String>())
        .unwrap_or_default();

    let config_props: Vec<Value> = raw
        .get("configProperties")
        .and_then(Value::as_array)
        .map(|arr| {
            let mut out = Vec::with_capacity(arr.len());
            for item in arr.iter().take(1024) {
                let Some(obj) = item.as_object() else {
                    continue;
                };
                let mut cloned = obj.clone();
                if let Some(raw_jfile) = obj.get("javaFile").and_then(Value::as_str) {
                    if let Ok(safe_jfile) = safe_path(raw_jfile, root) {
                        cloned.insert("javaFile".to_string(), Value::String(safe_jfile));
                    } else {
                        cloned.insert("javaFile".to_string(), Value::Null);
                        cloned.insert("javaLine".to_string(), Value::Null);
                        cloned.insert("javaCharacter".to_string(), Value::Null);
                    }
                }
                let pvs = sanitize_enterprise_file_items(obj.get("profileValues"), root, 32);
                cloned.insert("profileValues".to_string(), pvs);
                out.push(Value::Object(cloned));
            }
            out
        })
        .unwrap_or_default();

    let inspections: Vec<Value> = raw
        .get("inspections")
        .and_then(Value::as_array)
        .map(|arr| {
            let mut out = Vec::with_capacity(arr.len());
            for item in arr.iter().take(256) {
                let Some(obj) = item.as_object() else {
                    continue;
                };
                let mut cloned = obj.clone();
                if let Some(raw_file) = obj.get("file").and_then(Value::as_str) {
                    let Ok(safe_file) = safe_path(raw_file, root) else {
                        continue;
                    };
                    cloned.insert("file".to_string(), Value::String(safe_file));
                } else {
                    cloned.insert("file".to_string(), Value::Null);
                }
                out.push(Value::Object(cloned));
            }
            out
        })
        .unwrap_or_default();

    json!({
        "available": raw.get("available").and_then(Value::as_bool).unwrap_or(true),
        "provider": raw
            .get("provider")
            .and_then(Value::as_str)
            .unwrap_or("refactorkit-enterprise"),
        "frameworks": frameworks,
        "serverPort": server_port,
        "contextPath": context_path,
        "beans": sanitize_enterprise_file_items(raw.get("beans"), root, 1024),
        "injections": sanitize_enterprise_file_items(raw.get("injections"), root, 1024),
        "endpoints": sanitize_enterprise_file_items(raw.get("endpoints"), root, 1024),
        "configProperties": config_props,
        "inspections": inspections,
    })
}

pub fn inspect_enterprise_workspace(
    request: EnterpriseInspectRequest,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    let root = canonical_workspace()?;
    let mut params = json!({});
    insert_validated_overlays(&mut params, &root, None, request.unsaved_overlays)?;
    let (_, _, raw) =
        call_daemon_json(state, "enterprise.inspect", params, LANGUAGE_OP_TIMEOUT)?;
    Ok(sanitize_enterprise_inspection(&raw, &root))
}

pub fn preview_enterprise_config_rename(
    request: EnterpriseConfigRenamePreviewRequest,
    state: &RefactorKitDaemonState,
    lang_state: &RustPythonRefactoringState,
) -> Result<Value, String> {
    let old_key = validate_config_key_identifier(&request.key)?;
    let new_key = validate_config_key_identifier(&request.new_key)?;
    if old_key == new_key {
        return Err("New configuration property key must differ from the current key.".to_string());
    }
    let params = json!({
        "key": old_key,
        "newKey": new_key,
    });
    let (workspace_id, canonical_root, raw) = call_daemon_json(
        state,
        "enterprise.config.rename.preview",
        params,
        LANGUAGE_OP_TIMEOUT,
    )?;
    retain_plan_if_present(lang_state, &raw, workspace_id, canonical_root)?;
    Ok(raw)
}

fn sanitize_draft_file_edits(raw_edits: Option<&Value>, root: &std::path::Path) -> Value {
    let Some(files) = raw_edits.and_then(Value::as_array) else {
        return json!([]);
    };
    let mut out = Vec::with_capacity(files.len());
    for fe in files.iter().take(32) {
        let Some(raw_file) = fe.get("file").and_then(Value::as_str) else {
            continue;
        };
        let Ok(safe_file) = safe_path(raw_file, root) else {
            continue;
        };
        let Some(raw_text_edits) = fe.get("textEdits").and_then(Value::as_array) else {
            continue;
        };
        let mut sanitized_te = Vec::with_capacity(raw_text_edits.len());
        let mut valid = true;
        for te in raw_text_edits.iter().take(1024) {
            let Some(sl) = te.get("startLine").and_then(Value::as_u64) else {
                valid = false;
                break;
            };
            let Some(sc) = te.get("startCharacter").and_then(Value::as_u64) else {
                valid = false;
                break;
            };
            let el = te.get("endLine").and_then(Value::as_u64).unwrap_or(sl);
            let ec = te.get("endCharacter").and_then(Value::as_u64).unwrap_or(sc);
            let Some(new_text) = te.get("newText").and_then(Value::as_str) else {
                valid = false;
                break;
            };
            if new_text.len() > MAX_OVERLAY_FILE_BYTES {
                valid = false;
                break;
            }
            sanitized_te.push(json!({
                "startLine": sl,
                "startCharacter": sc,
                "endLine": el,
                "endCharacter": ec,
                "newText": new_text,
            }));
        }
        if valid && !sanitized_te.is_empty() {
            out.push(json!({
                "file": safe_file,
                "textEdits": sanitized_te,
            }));
        }
    }
    Value::Array(out)
}

fn finalize_preview_response(
    lang_state: &RustPythonRefactoringState,
    mut raw: Value,
    workspace_id: String,
    canonical_root: std::path::PathBuf,
) -> Result<Value, String> {
    let is_overlay = raw
        .get("isOverlayPreview")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if is_overlay {
        let sanitized = sanitize_draft_file_edits(raw.get("draftFileEdits"), &canonical_root);
        if let Some(obj) = raw.as_object_mut() {
            obj.insert("draftFileEdits".to_string(), sanitized);
        }
    } else {
        retain_plan_if_present(lang_state, &raw, workspace_id, canonical_root)?;
    }
    Ok(raw)
}

fn retain_plan_if_present(
    lang_state: &RustPythonRefactoringState,
    raw: &Value,
    workspace_id: String,
    canonical_root: std::path::PathBuf,
) -> Result<(), String> {
    if let Some(plan_id) = raw.get("planId").and_then(Value::as_str) {
        let mut plans = lang_state
            .plans
            .lock()
            .map_err(|_| "Rust/Python refactoring state is unavailable.".to_string())?;
        plans.insert(
            plan_id.to_string(),
            LanguagePlanGuard {
                workspace_id,
                canonical_root,
            },
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{
        finalize_preview_response, insert_validated_overlays, sanitize_call_hierarchy_edges,
        sanitize_code_actions, sanitize_draft_file_edits, sanitize_enterprise_inspection,
        sanitize_navigation_locations, sanitize_workspace_symbols, validate_c_cpp_standard,
        validate_identifier, validate_identifier_for_language, validate_navigation_language,
        LanguageUnsavedOverlayInput, RustPythonRefactoringState,
    };

    #[test]
    fn validates_rust_and_python_identifiers() {
        assert_eq!(validate_identifier("calculate_total").unwrap(), "calculate_total");
        assert_eq!(validate_identifier("_helper2").unwrap(), "_helper2");
        assert!(validate_identifier("").is_err());
        assert!(validate_identifier("2invalid").is_err());
        assert!(validate_identifier("bad-name").is_err());
        assert!(validate_identifier("a b").is_err());
    }

    #[test]
    fn validates_clojure_and_csharp_identifiers() {
        assert_eq!(validate_identifier_for_language("clojure", "compute-total!").unwrap(), "compute-total!");
        assert_eq!(validate_identifier_for_language("clojure", "valid?").unwrap(), "valid?");
        assert!(validate_identifier_for_language("clojure", "(bad)").is_err());
        assert_eq!(validate_identifier_for_language("csharp", "@class").unwrap(), "@class");
        assert!(validate_identifier_for_language("csharp", "@").is_err());
    }

    #[test]
    fn validates_legacy_and_modern_c_cpp_standards() {
        for std in ["c89", "c99", "c11", "c17", "c23", "c++98", "c++03", "c++11", "c++17", "c++20", "c++23", "c++26"] {
            assert_eq!(validate_c_cpp_standard(std).unwrap(), std);
        }
        assert!(validate_c_cpp_standard("c++999").is_err());
        assert!(validate_c_cpp_standard("c17; rm -rf /").is_err());
    }

    #[test]
    fn validates_supported_navigation_languages_and_sanitizes_locations() {
        for lang in [
            "rust", "python", "cpp", "objc", "go", "scala", "swift", "groovy", "csharp", "clojure",
            "typescript",
        ] {
            assert_eq!(validate_navigation_language(lang).unwrap(), lang);
        }
        assert_eq!(validate_navigation_language("javascript").unwrap(), "typescript");
        assert!(validate_navigation_language("unknown").is_err());

        let tmp = std::env::temp_dir().join(format!("ide-nav-sanitize-{}", std::process::id()));
        std::fs::create_dir_all(&tmp).unwrap();
        std::fs::write(tmp.join("main.go"), "package main\n").unwrap();
        let canonical = tmp.canonicalize().unwrap();
        let raw = json!([
            { "file": "main.go", "line": 3, "character": 5, "endLine": 3, "endCharacter": 12, "preview": "func main()" },
            { "file": "../outside.go", "line": 0, "character": 0 },
            { "file": "/etc/passwd", "line": 0, "character": 0 }
        ]);
        let sanitized = sanitize_navigation_locations(Some(&raw), &canonical);
        let arr = sanitized.as_array().unwrap();
        assert_eq!(arr.len(), 1);
        assert_eq!(arr[0]["file"], "main.go");
        assert_eq!(arr[0]["line"], 3);

        let raw_syms = json!([
            { "name": "ComputeSum", "kind": "function", "containerName": "navdemo", "file": "main.go", "line": 2, "character": 5 },
            { "name": "Escaped", "kind": "function", "file": "../outside.go", "line": 0, "character": 0 }
        ]);
        let sanitized_syms = sanitize_workspace_symbols(Some(&raw_syms), &canonical);
        let sym_arr = sanitized_syms.as_array().unwrap();
        assert_eq!(sym_arr.len(), 1);
        assert_eq!(sym_arr[0]["name"], "ComputeSum");

        let mut overlay_params = json!({});
        insert_validated_overlays(
            &mut overlay_params,
            &canonical,
            Some("package main\nfunc Draft() {}\n".to_string()),
            Some(vec![LanguageUnsavedOverlayInput {
                file: "helper.go".to_string(),
                content: "package main\n".to_string(),
            }]),
        )
        .unwrap();
        assert_eq!(
            overlay_params["unsavedOverlays"][0]["file"],
            "helper.go"
        );

        let mut escaping_params = json!({});
        assert!(insert_validated_overlays(
            &mut escaping_params,
            &canonical,
            None,
            Some(vec![LanguageUnsavedOverlayInput {
                file: "../outside.go".to_string(),
                content: "package evil\n".to_string(),
            }]),
        )
        .is_err());

        let raw_actions = json!([
            {
                "title": "Organize imports",
                "kind": "source.organizeImports",
                "isPreferred": true,
                "edits": [
                    {
                        "file": "main.go",
                        "textEdits": [
                            { "startLine": 0, "startCharacter": 0, "endLine": 0, "endCharacter": 0, "newText": "import \"fmt\"\n" }
                        ]
                    }
                ]
            },
            {
                "title": "Escaping action",
                "kind": "quickfix",
                "isPreferred": false,
                "edits": [
                    {
                        "file": "../outside.go",
                        "textEdits": [
                            { "startLine": 0, "startCharacter": 0, "endLine": 0, "endCharacter": 0, "newText": "bad" }
                        ]
                    }
                ]
            }
        ]);
        let sanitized_actions = sanitize_code_actions(Some(&raw_actions), &canonical);
        let actions_arr = sanitized_actions.as_array().unwrap();
        assert_eq!(actions_arr.len(), 1);
        assert_eq!(actions_arr[0]["title"], "Organize imports");
        assert_eq!(actions_arr[0]["edits"][0]["file"], "main.go");

        let raw_hierarchy = json!([
            {
                "node": {
                    "name": "Caller",
                    "kind": "function",
                    "detail": "func()",
                    "file": "main.go",
                    "range": { "startLine": 1, "startCharacter": 0, "endLine": 4, "endCharacter": 1 },
                    "selectionRange": { "startLine": 1, "startCharacter": 5, "endLine": 1, "endCharacter": 11 }
                },
                "fromRanges": [
                    { "startLine": 2, "startCharacter": 4, "endLine": 2, "endCharacter": 14 }
                ]
            },
            {
                "node": {
                    "name": "OutsideCaller",
                    "kind": "function",
                    "file": "../outside.go",
                    "range": { "startLine": 0, "startCharacter": 0, "endLine": 0, "endCharacter": 1 }
                },
                "fromRanges": []
            }
        ]);
        let sanitized_edges = sanitize_call_hierarchy_edges(Some(&raw_hierarchy), &canonical);
        let edges_arr = sanitized_edges.as_array().unwrap();
        assert_eq!(edges_arr.len(), 1);
        assert_eq!(edges_arr[0]["node"]["name"], "Caller");
        assert_eq!(edges_arr[0]["node"]["file"], "main.go");

        assert_eq!(validate_navigation_language("html").unwrap(), "html");
        assert_eq!(validate_navigation_language("css").unwrap(), "css");
        assert_eq!(validate_navigation_language("yaml").unwrap(), "yaml");
        assert_eq!(validate_navigation_language("yml").unwrap(), "yaml");
        assert_eq!(validate_navigation_language("properties").unwrap(), "properties");
        assert_eq!(
            validate_identifier_for_language("css", "--brand-primary").unwrap(),
            "--brand-primary"
        );
        assert_eq!(
            validate_identifier_for_language("html", "hero-cta").unwrap(),
            "hero-cta"
        );
        assert_eq!(
            validate_identifier_for_language("yaml", "app.payment.timeout-ms").unwrap(),
            "app.payment.timeout-ms"
        );
        assert_eq!(
            validate_identifier_for_language("properties", "server.servlet.context_path").unwrap(),
            "server.servlet.context_path"
        );
        assert!(validate_identifier_for_language("yaml", "app..bad").is_err());
        assert!(validate_identifier_for_language("properties", ".leading").is_err());
        assert!(validate_identifier_for_language("properties", "trailing.").is_err());
        assert!(validate_identifier_for_language("css", "invalid space").is_err());

        let raw_enterprise = json!({
            "available": true,
            "provider": "refactorkit-enterprise-0.8.0",
            "frameworks": ["spring-boot"],
            "serverPort": 8081,
            "contextPath": "/api",
            "beans": [
                { "id": "b1", "beanName": "svc", "file": "main.go", "line": 1, "character": 0 },
                { "id": "b2", "beanName": "evil", "file": "../outside.java", "line": 0, "character": 0 }
            ],
            "injections": [],
            "endpoints": [
                { "httpMethod": "GET", "fullPath": "/orders", "file": "main.go", "line": 2, "character": 0 },
                { "httpMethod": "POST", "fullPath": "/escape", "file": "/etc/passwd", "line": 0, "character": 0 }
            ],
            "configProperties": [
                {
                    "canonicalKey": "app.timeout",
                    "displayKey": "app.timeout",
                    "javaFile": "../outside.java",
                    "javaLine": 5,
                    "javaCharacter": 2,
                    "profileValues": [
                        { "profile": "default", "value": "500", "file": "main.go", "line": 0, "character": 0 },
                        { "profile": "evil", "value": "999", "file": "../outside.yml", "line": 0, "character": 0 }
                    ]
                }
            ],
            "inspections": [
                { "message": "ok", "severity": "WARNING", "file": "main.go", "line": 1, "character": 0 },
                { "message": "bad", "severity": "ERROR", "file": "../outside.java", "line": 1, "character": 0 }
            ]
        });
        let sanitized_enterprise = sanitize_enterprise_inspection(&raw_enterprise, &canonical);
        assert_eq!(sanitized_enterprise["serverPort"], 8081);
        assert_eq!(sanitized_enterprise["beans"].as_array().unwrap().len(), 1);
        assert_eq!(sanitized_enterprise["endpoints"].as_array().unwrap().len(), 1);
        assert!(sanitized_enterprise["configProperties"][0]["javaFile"].is_null());
        assert_eq!(
            sanitized_enterprise["configProperties"][0]["profileValues"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(sanitized_enterprise["inspections"].as_array().unwrap().len(), 1);

        let raw_draft = json!([
            {
                "file": "main.go",
                "textEdits": [
                    { "startLine": 0, "startCharacter": 0, "endLine": 0, "endCharacter": 12, "newText": "package demo" }
                ]
            },
            {
                "file": "../outside.go",
                "textEdits": [
                    { "startLine": 0, "startCharacter": 0, "endLine": 0, "endCharacter": 1, "newText": "bad" }
                ]
            },
            {
                "file": "/etc/passwd",
                "textEdits": [
                    { "startLine": 0, "startCharacter": 0, "endLine": 0, "endCharacter": 1, "newText": "bad" }
                ]
            }
        ]);
        let sanitized_draft = sanitize_draft_file_edits(Some(&raw_draft), &canonical);
        let draft_arr = sanitized_draft.as_array().unwrap();
        assert_eq!(draft_arr.len(), 1);
        assert_eq!(draft_arr[0]["file"], "main.go");

        let lang_state = RustPythonRefactoringState::default();
        let finalized_overlay = finalize_preview_response(
            &lang_state,
            json!({
                "planId": "overlay-plan-1",
                "isOverlayPreview": true,
                "applyAuthority": "editor-draft",
                "draftFileEdits": raw_draft,
            }),
            "ws-1".to_string(),
            canonical.clone(),
        )
        .unwrap();
        assert_eq!(
            finalized_overlay["draftFileEdits"].as_array().unwrap().len(),
            1
        );
        assert!(
            !lang_state
                .plans
                .lock()
                .unwrap()
                .contains_key("overlay-plan-1"),
            "overlay draft plans must never be retained for disk WAL apply"
        );

        let _ = finalize_preview_response(
            &lang_state,
            json!({
                "planId": "disk-plan-1",
                "isOverlayPreview": false,
            }),
            "ws-1".to_string(),
            canonical.clone(),
        )
        .unwrap();
        assert!(lang_state.plans.lock().unwrap().contains_key("disk-plan-1"));

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
