//! Verified saved Kotlin declarations for project-wide navigation.
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use serde::Deserialize;
use serde_json::{json, Value};

use super::super::{
    digest, hash, read_saved_source, safe_path, valid_position, DraftCancellationId,
    JavaProjectContextState, KotlinEditorReadError, Manager, Position, ProjectContext,
};
use super::{
    read_kotlin_project, register_project_query, ProjectQueryAuthority, PROJECT_QUERY_LIMIT,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceSymbolRequest {
    workspace_id: String,
    workspace_generation: u64,
    request_id: String,
    context: ProjectContext,
    query: String,
}

const WORKSPACE_SYMBOL_FEATURES: &[&str] = &[
    "evaluatedWorkspaceSymbols",
    "compilerBacked",
    "exactUtf16Range",
    "semanticLease",
];

fn workspace_symbol_search(
    id: DraftCancellationId,
    context: ProjectContext,
    query: &str,
    shared: Arc<Manager>,
    cancelled: Option<&AtomicBool>,
) -> Result<Value, KotlinEditorReadError> {
    let query = query.trim();
    if query.is_empty() || query.encode_utf16().count() > 512 || query.chars().any(char::is_control)
    {
        return Err("Enter a Kotlin symbol name with at most 512 UTF-16 units.".into());
    }
    read_kotlin_project(
        id,
        context,
        shared,
        cancelled,
        "kotlin.symbols",
        WORKSPACE_SYMBOL_FEATURES,
        "The selected RefactorKit runtime does not support Kotlin workspace symbol search.",
        |_, _, _| {
            Ok(serde_json::Map::from_iter([
                ("workspaceSymbols".into(), json!(true)),
                ("query".into(), json!(query)),
            ]))
        },
        |result, authority, _| normalize_workspace_symbols(result, authority),
    )
}

fn normalize_workspace_symbols(
    result: Value,
    authority: &ProjectQueryAuthority<'_>,
) -> Result<Value, String> {
    let invalid = "RefactorKit returned an invalid Kotlin symbol catalogue.";
    if !authority.matches_catalogue(&result, "kotlin-k2-evaluated-workspace-symbols-v1") {
        return Err(invalid.into());
    }
    if result["status"] == "refused" && result["symbols"].as_array().is_some_and(Vec::is_empty) {
        return Err(result["failure"]["message"]
            .as_str()
            .filter(|value| {
                !value.is_empty() && value.len() <= 1024 && !value.chars().any(char::is_control)
            })
            .unwrap_or("RefactorKit refused the Kotlin symbol search.")
            .into());
    }
    let rows = result["symbols"]
        .as_array()
        .filter(|rows| rows.len() as u64 <= PROJECT_QUERY_LIMIT)
        .ok_or(invalid)?;
    let total = result["total"].as_u64().ok_or(invalid)?;
    let truncated = total > rows.len() as u64;
    let omitted = result["omittedSourceSets"]
        .as_array()
        .filter(|items| items.len() <= 4096)
        .ok_or(invalid)?;
    let searched = result["searchedSourceSets"]
        .as_array()
        .filter(|items| (1..=16).contains(&items.len()))
        .ok_or(invalid)?;
    let unowned = result["unownedFiles"].as_u64().ok_or(invalid)?;
    let complete = !truncated && unowned == 0 && omitted.is_empty();
    if result["status"] != "ready"
        || !result["failure"].is_null()
        || result["coverage"] != "evaluated-kotlin-jvm-source-sets"
        || &result["contextHash"] != authority.context_hash
        || result["returned"] != rows.len() as u64
        || total < rows.len() as u64
        || result["truncated"] != truncated
        || result["complete"] != complete
    {
        return Err(invalid.into());
    }
    let label = |value: &Value| {
        value.as_str().is_some_and(|text| {
            !text.is_empty() && text.len() <= 512 && !text.chars().any(char::is_control)
        })
    };
    let scope = |value: &Value| {
        matches!(
            value["buildModelProviderId"].as_str(),
            Some("maven-effective-v1" | "gradle-effective-v1")
        ) && label(&value["moduleId"])
            && label(&value["sourceSetId"])
            && matches!(value["sourceSetKind"].as_str(), Some("main" | "test"))
    };
    if searched.iter().any(|set| !scope(set))
        || omitted
            .iter()
            .any(|set| !scope(set) || !label(&set["code"]))
    {
        return Err(invalid.into());
    }
    let mut verified = BTreeMap::new();
    let mut symbols = Vec::with_capacity(rows.len());
    for row in rows {
        if !label(&row["id"])
            || !label(&row["name"])
            || !label(&row["kind"])
            || !searched.contains(&row["sourceSet"])
            || !hash(&row["contentSha256"])
        {
            return Err(invalid.into());
        }
        let location = &row["location"];
        let relative = location["path"]
            .as_str()
            .filter(|value| value.ends_with(".kt"))
            .ok_or(invalid)?;
        let absolute = authority
            .project
            .join(safe_path(relative, authority.project)?);
        if !verified.contains_key(&absolute) {
            let text = read_saved_source(&absolute)?;
            verified.insert(absolute.clone(), (digest(text.as_bytes()), text));
        }
        let (sha, text) = &verified[&absolute];
        let range = &location["range"];
        let start: Position =
            serde_json::from_value(range["start"].clone()).map_err(|_| invalid)?;
        let end: Position = serde_json::from_value(range["end"].clone()).map_err(|_| invalid)?;
        if row["contentSha256"] != *sha
            || !valid_position(text, &start)
            || !valid_position(text, &end)
            || (start.line, start.character) >= (end.line, end.character)
        {
            return Err(
                "A saved Kotlin symbol changed or its location could not be verified.".into(),
            );
        }
        let path = absolute
            .strip_prefix(authority.workspace)
            .ok()
            .and_then(Path::to_str)
            .ok_or(invalid)?;
        symbols.push(
            json!({"id": row["id"], "name": row["name"], "kind": row["kind"],
            "location": {"path": path.replace('\\', "/"), "range": range},
            "contentSha256": sha, "sourceSet": row["sourceSet"]}),
        );
    }
    Ok(
        json!({"requestId": authority.request_id, "complete": complete, "truncated": truncated, "total": total,
        "unownedFiles": unowned, "omittedSourceSets": omitted, "symbols": symbols}),
    )
}

#[tauri::command]
pub async fn search_refactorkit_kotlin_workspace_symbols<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, JavaProjectContextState>,
    request: WorkspaceSymbolRequest,
    on_registered: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" {
        return Err("Kotlin symbol search requires the main workspace window.".into());
    }
    let WorkspaceSymbolRequest {
        workspace_id,
        workspace_generation,
        request_id,
        context,
        query,
    } = request;
    let id = DraftCancellationId {
        workspace_id,
        workspace_generation,
        request_id,
    };
    let cancellation = register_project_query(&window, &id, on_registered)?;
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move || {
        workspace_symbol_search(
            id,
            context,
            &query,
            shared,
            cancellation
                .as_ref()
                .map(|registration| registration.0.as_ref()),
        )
    })
    .await
}
