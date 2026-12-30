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
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CppFormatPreviewRequest {
    pub file: String,
    #[serde(default)]
    pub standard: Option<String>,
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
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageDocumentSymbolsRequest {
    pub language_id: String,
    pub file: String,
    #[serde(default)]
    pub standard: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageWorkspaceSymbolsRequest {
    pub language_id: String,
    pub query: String,
    #[serde(default)]
    pub standard: Option<String>,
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

fn validate_identifier_for_language(language_id: &str, name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_IDENTIFIER_LEN {
        return Err("Enter a valid symbol identifier.".to_string());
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
    let (workspace_id, canonical_root, raw) =
        call_daemon_json(state, method, params, REQUEST_TIMEOUT)?;
    retain_plan_if_present(lang_state, &raw, workspace_id, canonical_root)?;
    Ok(raw)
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
    let (workspace_id, canonical_root, raw) =
        call_daemon_json(state, "cpp.format.preview", params, REQUEST_TIMEOUT)?;
    retain_plan_if_present(lang_state, &raw, workspace_id, canonical_root)?;
    Ok(raw)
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
    let (workspace_id, canonical_root, raw) =
        call_daemon_json(state, "rust.format.preview", params, REQUEST_TIMEOUT)?;
    retain_plan_if_present(lang_state, &raw, workspace_id, canonical_root)?;
    Ok(raw)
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
        "csharp" => "csharp.rename.preview",
        "clojure" => "clojure.rename.preview",
        other => return Err(format!("Unsupported language for rename: {other}")),
    };
    let root = canonical_workspace()?;
    let safe = safe_path(&request.file, &root)?;
    let new_name = validate_identifier_for_language(&request.language_id, &request.new_name)?;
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
    let (workspace_id, canonical_root, raw) =
        call_daemon_json(state, method, params, LANGUAGE_OP_TIMEOUT)?;
    retain_plan_if_present(lang_state, &raw, workspace_id, canonical_root)?;
    Ok(raw)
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
        "csharp" => Ok("csharp"),
        "clojure" => Ok("clojure"),
        other => Err(format!("LSP navigation is not supported for language: {other}")),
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

pub fn query_language_references(
    request: LanguageNavigationRequest,
    state: &RefactorKitDaemonState,
) -> Result<Value, String> {
    query_language_navigation("language.references", request, state)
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
    let (_, _, raw) =
        call_daemon_json(state, "language.workspaceSymbols", params, LANGUAGE_OP_TIMEOUT)?;
    Ok(json!({
        "languageId": raw.get("languageId").and_then(Value::as_str).unwrap_or(language_id),
        "provider": raw.get("provider").and_then(Value::as_str).unwrap_or("lsp"),
        "symbols": sanitize_workspace_symbols(raw.get("symbols"), &root),
    }))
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
        sanitize_navigation_locations, sanitize_workspace_symbols, validate_c_cpp_standard,
        validate_identifier, validate_identifier_for_language, validate_navigation_language,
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
        for lang in ["rust", "python", "cpp", "objc", "go", "scala", "swift", "csharp", "clojure"] {
            assert_eq!(validate_navigation_language(lang).unwrap(), lang);
        }
        assert!(validate_navigation_language("groovy").is_err());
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
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
