//! Verified Kotlin JVM launchers for Java Run configurations.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::path::Path;

use super::super::{
    advertised, definition_range_matches_name, digest, read_saved_source, safe_path,
    verify_saved_kotlin_selection, DraftCancellationId, JavaProjectContextState,
    KotlinEditorReadError, Position, ProjectContext, SavedKotlinSelection,
};
use super::{
    read_kotlin_project, register_project_query, ProjectQueryAuthority, PROJECT_QUERY_LIMIT,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KotlinEntryPointRequest {
    workspace_id: String,
    workspace_generation: u64,
    request_id: String,
    context: ProjectContext,
    scope: KotlinEntryPointScope,
    source_selection: Option<SavedKotlinSelection>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct KotlinEntryPointScope {
    provider_id: String,
    module_id: String,
    source_set_id: String,
}

const KOTLIN_ENTRY_POINT_FEATURES: &[&str] = &[
    "evaluatedMainSourceSet",
    "compilerBacked",
    "exactUtf16Range",
    "semanticLease",
    "verifiedJvmLauncher",
    "cooperativeCancellation",
];

fn normalize_kotlin_entry_points(
    result: Value,
    authority: &ProjectQueryAuthority<'_>,
    scope: &KotlinEntryPointScope,
    selection: &Value,
) -> Result<Value, String> {
    let invalid = "RefactorKit returned an invalid Kotlin main-class catalogue.";
    if !authority.matches_catalogue(&result, "kotlin-k2-jvm-entry-points-v1") {
        return Err(invalid.into());
    }
    if result["status"] == "refused" && result["candidates"].as_array().is_some_and(Vec::is_empty) {
        return Err(result["failure"]["message"]
            .as_str()
            .filter(|value| {
                !value.is_empty() && value.len() <= 1024 && !value.chars().any(char::is_control)
            })
            .unwrap_or("RefactorKit refused Kotlin main-class discovery.")
            .into());
    }
    let matches_module = |set: &Value| {
        set["buildModelProviderId"] == scope.provider_id
            && set["moduleId"] == scope.module_id
            && set["sourceSetKind"] == "main"
    };
    let searched = result["searchedSourceSets"].as_array().ok_or(invalid)?;
    let rows = result["candidates"]
        .as_array()
        .filter(|rows| rows.len() as u64 <= PROJECT_QUERY_LIMIT)
        .ok_or(invalid)?;
    let total = result["total"].as_u64().ok_or(invalid)?;
    let returned = rows.len() as u64;
    let truncated = total > returned;
    if result["status"] != "ready"
        || !result["failure"].is_null()
        || result["coverage"] != "kotlin-jvm-declared-launchers"
        || result["complete"] != false
        || &result["contextHash"] != authority.context_hash
        || !matches_module(&result["scope"])
        || result["scope"]["sourceSetId"] != scope.source_set_id
        || &result["sourceSelection"] != selection
        || result["returned"] != returned
        || total < returned
        || result["truncated"] != truncated
        || searched.iter().any(|set| !matches_module(set))
    {
        return Err(invalid.into());
    }
    let selected_position = if selection["position"].is_null() {
        None
    } else {
        let position: Position =
            serde_json::from_value(selection["position"].clone()).map_err(|_| invalid)?;
        Some((position.line, position.character))
    };
    if let Some(path) = selection["path"].as_str() {
        let absolute = authority.project.join(safe_path(path, authority.project)?);
        if selection["contentSha256"] != digest(read_saved_source(&absolute)?.as_bytes()) {
            return Err("The selected Kotlin launcher file changed during discovery.".into());
        }
    }
    let mut candidates = Vec::with_capacity(rows.len());
    let mut binary_names = BTreeSet::new();
    for row in rows {
        let binary_name = row["binaryName"]
            .as_str()
            .filter(|name| {
                name.len() <= 1024
                    && name.split('.').all(|segment| {
                        !segment.is_empty()
                            && segment
                                .chars()
                                .all(|c| c.is_alphanumeric() || c == '_' || c == '$')
                    })
            })
            .ok_or(invalid)?;
        if !binary_names.insert(binary_name)
            || !searched.contains(&row["sourceSet"])
            || row["name"] != "main"
            || row["kind"] != "function"
            || row["descriptor"] != "([Ljava/lang/String;)V"
        {
            return Err(invalid.into());
        }
        let location = &row["location"];
        let relative = location["path"]
            .as_str()
            .filter(|path| path.ends_with(".kt"))
            .ok_or(invalid)?;
        let absolute = authority
            .project
            .join(safe_path(relative, authority.project)?);
        let source = read_saved_source(&absolute)?;
        let range = &location["range"];
        let start: Position =
            serde_json::from_value(range["start"].clone()).map_err(|_| invalid)?;
        let end: Position = serde_json::from_value(range["end"].clone()).map_err(|_| invalid)?;
        let sha = digest(source.as_bytes());
        if (!selection.is_null()
            && (selection["path"] != relative || selection["contentSha256"] != sha))
            || selected_position.is_some_and(|point| {
                point < (start.line, start.character) || point >= (end.line, end.character)
            })
        {
            return Err(invalid.into());
        }
        if row["contentSha256"] != sha
            || !definition_range_matches_name(&source, &start, &end, "main")
        {
            return Err(
                "A saved Kotlin main changed or its location could not be verified.".into(),
            );
        }
        let path = absolute
            .strip_prefix(authority.workspace)
            .ok()
            .and_then(Path::to_str)
            .ok_or(invalid)?;
        candidates.push(json!({"binaryName": binary_name, "contentSha256": sha,
            "source": {"path": path.replace('\\', "/"), "range": range}}));
    }
    Ok(
        json!({"requestId": authority.request_id, "complete": false, "truncated": truncated, "total": total, "candidates": candidates}),
    )
}

#[tauri::command]
pub async fn discover_refactorkit_kotlin_entry_points<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, JavaProjectContextState>,
    request: KotlinEntryPointRequest,
    on_registered: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" {
        return Err("Kotlin main discovery requires the main workspace window.".into());
    }
    let KotlinEntryPointRequest {
        workspace_id,
        workspace_generation,
        request_id,
        context,
        scope,
        source_selection,
    } = request;
    let id = DraftCancellationId {
        workspace_id,
        workspace_generation,
        request_id,
    };
    let cancellation = register_project_query(&window, &id, on_registered)?;
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move || {
        read_kotlin_project(
            id,
            context,
            shared,
            cancellation
                .as_ref()
                .map(|registration| registration.0.as_ref()),
            "kotlin.entryPoints",
            KOTLIN_ENTRY_POINT_FEATURES,
            "The selected RefactorKit runtime does not support Kotlin main-class discovery.",
            |capabilities, project, workspace| {
                let mut arguments = serde_json::Map::from_iter([("scope".into(), json!(scope))]);
                if let Some(selection) = &source_selection {
                    let verified = verify_saved_kotlin_selection(selection, project, workspace)?;
                    if advertised(capabilities, "kotlin.entryPoints", &["sourceSelection"]) {
                        arguments.insert("sourceSelection".into(), verified);
                    }
                }
                Ok(arguments)
            },
            |result, authority, selection| {
                normalize_kotlin_entry_points(result, authority, &scope, selection)
            },
        )
    })
    .await
}
