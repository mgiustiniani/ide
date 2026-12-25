//! Dispatch compiler-backed Kotlin reads through the selected saved project context.
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};

use super::{
    advertised, advertises_draft_cancellation, cancellable_editor_read, canonical_workspace,
    check_editor_cancellation, configured_kotlin_toolchain, current_workspace_binding_at,
    finish_shared_kotlin_read, index_generation, mixed_context, require_kotlin_toolchain,
    start_open_semantic, validate_operation_settings, with_selected_session,
    workspace_registry_path, DraftCancellation, DraftCancellationId, KotlinEditorReadError,
    Manager, ProjectContext, KOTLIN_CONTEXT_CHANGED, QUERY, SHUTDOWN,
};

pub(crate) mod entry_points;
pub(crate) mod workspace_symbols;

const PROJECT_QUERY_LIMIT: u64 = 100;

struct ProjectQueryAuthority<'a> {
    request_id: &'a str,
    snapshot: &'a Value,
    lease: &'a Value,
    context_hash: &'a Value,
    index_generation: u64,
    project: &'a Path,
    workspace: &'a Path,
}

impl ProjectQueryAuthority<'_> {
    fn matches_catalogue(&self, result: &Value, provider: &str) -> bool {
        result["schemaVersion"] == 1
            && result["requestId"] == self.request_id
            && result["languageId"] == "kotlin"
            && result["providerId"] == provider
            && &result["snapshotHash"] == self.snapshot
            && &result["semanticLease"] == self.lease
            && result["indexGeneration"] == self.index_generation
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_catalogue_requires_the_current_provider_and_analysis_capture() {
        let authority = ProjectQueryAuthority {
            request_id: "query-1",
            snapshot: &json!("snapshot"),
            lease: &json!("lease"),
            context_hash: &json!("context"),
            index_generation: 7,
            project: Path::new("workspace/project"),
            workspace: Path::new("workspace"),
        };
        let provider = "kotlin-k2-evaluated-workspace-symbols-v1";
        let reply = json!({
            "schemaVersion": 1, "requestId": "query-1", "languageId": "kotlin",
            "providerId": provider, "snapshotHash": "snapshot", "semanticLease": "lease",
            "indexGeneration": 7,
        });
        assert!(authority.matches_catalogue(&reply, provider));
        for (field, stale) in [
            ("schemaVersion", json!(2)),
            ("requestId", json!("old-query")),
            ("languageId", json!("java")),
            ("providerId", json!("kotlin-k2-jvm-entry-points-v1")),
            ("snapshotHash", json!("old-snapshot")),
            ("semanticLease", json!("retired-lease")),
            ("indexGeneration", json!(6)),
        ] {
            let mut outdated = reply.clone();
            outdated[field] = stale;
            assert!(!authority.matches_catalogue(&outdated, provider), "{field}");
        }
    }
}

fn register_project_query<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
    request: &DraftCancellationId,
    channel: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Option<DraftCancellation>, String> {
    channel
        .map(|channel| {
            let registration = DraftCancellation::register(DraftCancellationId {
                workspace_id: request.workspace_id.clone(),
                workspace_generation: request.workspace_generation,
                request_id: request.request_id.clone(),
            })?;
            channel
                .channel_on::<_, ()>(window.as_ref().clone())
                .send(())
                .map_err(|_| "The Kotlin editor is no longer available.")?;
            Ok(registration)
        })
        .transpose()
}

fn read_kotlin_project(
    id: DraftCancellationId,
    context: ProjectContext,
    shared: Arc<Manager>,
    cancelled: Option<&AtomicBool>,
    method: &str,
    features: &[&str],
    unavailable: &str,
    prepare_arguments: impl FnOnce(
        &Value,
        &Path,
        &Path,
    ) -> Result<serde_json::Map<String, Value>, String>,
    normalize: impl FnOnce(Value, &ProjectQueryAuthority<'_>, &Value) -> Result<Value, String>,
) -> Result<Value, KotlinEditorReadError> {
    let _query = QUERY
        .try_lock()
        .map_err(|_| "A Kotlin analysis request is already running.")?;
    check_editor_cancellation(cancelled)?;
    if SHUTDOWN.load(Ordering::SeqCst) {
        return Err("The IDE is closing.".into());
    }
    if !id.valid() {
        return Err("Invalid Kotlin project query identity.".into());
    }
    let DraftCancellationId {
        workspace_id,
        workspace_generation,
        request_id,
    } = id;
    let root = canonical_workspace()?;
    let binding = current_workspace_binding_at(&root, &workspace_registry_path()?)?;
    if binding.workspace_id != workspace_id {
        return Err("The Kotlin project workspace is no longer active.".into());
    }
    let (project, sdk) = validate_operation_settings(
        &binding,
        workspace_generation,
        &context.context_schema_version,
        &context.project_path,
        &context.sdk_home,
        &context.maven_repository,
        &context.active_maven_profiles,
        &context.inactive_maven_profiles,
    )?;
    let toolchain = require_kotlin_toolchain(configured_kotlin_toolchain(&sdk))?;
    let expected =
        serde_json::to_value(&context).map_err(|_| "Invalid Kotlin project settings.")?;
    let result = with_selected_session(
        &shared,
        &binding,
        workspace_generation,
        &expected,
        |active| {
            if !advertised(&active.capabilities, method, features)
                || !advertised(
                    &active.capabilities,
                    "kotlin.semantic.start",
                    &[
                        "explicitToolchain",
                        "hashBoundProvenance",
                        "noBuildExecution",
                    ],
                )
                || !advertised(&active.capabilities, "kotlin.semantic.stop", &[])
            {
                return Ok(Err(unavailable.into()));
            }
            if active.session.root != project
                || active
                    .opened
                    .as_ref()
                    .is_none_or(|(hash, _)| context.snapshot_hash != *hash)
                || (!expected["gradle"].is_null() && !active.has_gradle_evaluation())
            {
                return Ok(Err(
                    "Synchronize the project before querying Kotlin sources.".into(),
                ));
            }
            if !active.editor_reviews.is_empty()
                || !active.editor_transactions.is_empty()
                || !active.maven_module_rename_plans.is_empty()
                || !active.maven_module_rename_transactions.is_empty()
            {
                return Ok(Err(
                    "Resolve the active refactoring before querying Kotlin sources.".into(),
                ));
            }
            let capabilities = &active.capabilities;
            let session = &mut active.session;
            let result = (|| -> Result<Value, KotlinEditorReadError> {
                check_editor_cancellation(cancelled)?;
                let arguments = prepare_arguments(capabilities, &project, &root)?;
                let selected_source = arguments
                    .get("sourceSelection")
                    .cloned()
                    .unwrap_or(Value::Null);
                let started = start_open_semantic(session, toolchain.clone())?;
                let mixed = mixed_context(
                    session,
                    &started,
                    toolchain["jdkHome"].clone(),
                    method,
                    capabilities,
                    false,
                )?;
                if mixed.platform_identities != json!(context.platform_identities) {
                    return Err("The Kotlin project SDK changed. Synchronize and try again.".into());
                }
                let generation = index_generation(session, &started["snapshotHash"])?;
                let mut params = json!({
                    "requestId": request_id, "limit": PROJECT_QUERY_LIMIT,
                    "expectedSnapshotHash": started["snapshotHash"], "semanticLease": started["semanticLease"],
                    "expectedIndexGeneration": generation, "javaContext": mixed.authority,
                });
                params
                    .as_object_mut()
                    .expect("query parameters are an object")
                    .extend(arguments);
                let result = cancellable_editor_read(
                    session,
                    method,
                    params,
                    Duration::from_secs(120),
                    advertises_draft_cancellation(capabilities),
                    cancelled,
                )?;
                let authority = ProjectQueryAuthority {
                    request_id: &request_id,
                    snapshot: &started["snapshotHash"],
                    lease: &started["semanticLease"],
                    context_hash: &mixed.authority["expectedContextHash"],
                    index_generation: generation,
                    project: &project,
                    workspace: &root,
                };
                normalize(result, &authority, &selected_source).map_err(Into::into)
            })();
            if !finish_shared_kotlin_read(active, &context.snapshot_hash)? {
                return Ok(Err(KOTLIN_CONTEXT_CHANGED.into()));
            }
            Ok(result)
        },
    )??;
    if configured_kotlin_toolchain(&sdk)?.as_ref() != Some(&toolchain) {
        return Err("Kotlin compiler settings changed. Repeat the Kotlin project query.".into());
    }
    check_editor_cancellation(cancelled)?;
    Ok(result)
}
