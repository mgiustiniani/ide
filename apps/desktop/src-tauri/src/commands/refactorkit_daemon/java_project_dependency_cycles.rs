//! Read-only inspection of a build model owned by the selected RefactorKit session.
use super::java_navigation::ProjectContext;
use super::java_project_context::{self as project, Active, JavaProjectContextState};
use super::java_read_requests::{JavaRead, JavaReadRequests};
use super::transport::{session_call_detailed, session_call_detailed_cancellable, REQUEST_TIMEOUT};
use crate::app_config::workspace_registry_path;
use crate::commands::workspace_registry::{current_workspace_binding_at, CurrentWorkspaceBinding};
use crate::workspace::workspace_root;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::sync::atomic::{AtomicBool, Ordering};

const METHOD: &str = "project.dependencyCycles";
const SCOPE: &str = "main-compile";
const MAX_MODULES: usize = 1024;
const INVALID: &str = "RefactorKit returned invalid or uncorrelated dependency-cycle evidence.";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    workspace_id: String,
    generation: u64,
    request_id: String,
    provider_id: String,
    project_context: ProjectContext,
}

fn unique_method<'a>(capabilities: &'a Value, name: &str) -> Option<&'a Value> {
    let mut matching = capabilities["methods"]
        .as_array()?
        .iter()
        .filter(|method| method["name"] == name);
    let method = matching.next()?;
    matching.next().is_none().then_some(method)
}

fn advertised(capabilities: &Value) -> Option<&Value> {
    unique_method(capabilities, METHOD).filter(|method| {
        method["requiresProject"] == true
            && method["writesWorkspace"] == false
            && [
                "typedSchemaV1",
                "readOnly",
                "snapshotBound",
                "mainCompileDependencies",
            ]
            .iter()
            .all(|feature| method["features"][*feature] == true)
    })
}

fn cancellation_advertised(capabilities: &Value, method: &Value) -> bool {
    method["features"]["cooperativeCancellation"] == true
        && unique_method(capabilities, "intelligence.cancel").is_some_and(|cancel| {
            cancel["requiresProject"] == false
                && cancel["writesWorkspace"] == false
                && cancel["features"]["requestIdCancellation"] == true
                && cancel["features"]["jsonRpcCancellationError"] == true
        })
}

fn bounded_text(value: &str, max: usize) -> bool {
    !value.trim().is_empty()
        && value.encode_utf16().count() <= max
        && !value.chars().any(char::is_control)
}

fn snapshot_hash(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn module_ids<'a>(modules: impl Iterator<Item = &'a Value>) -> Result<BTreeSet<String>, String> {
    let mut ids = BTreeSet::new();
    for module in modules {
        let id = module["id"]
            .as_str()
            .filter(|id| bounded_text(id, 128))
            .ok_or(INVALID)?;
        if ids.len() == MAX_MODULES || !ids.insert(id.to_owned()) {
            return Err(INVALID.into());
        }
    }
    if ids.is_empty() {
        return Err(INVALID.into());
    }
    Ok(ids)
}

fn matching_model<'a>(summary: &'a Value, provider: &str) -> Result<Option<&'a Value>, String> {
    let mut choices = summary["buildModels"]
        .as_array()
        .ok_or(INVALID)?
        .iter()
        .filter(|model| model["providerId"] == provider);
    let model = choices.next();
    if choices.next().is_some() {
        return Err(INVALID.into());
    }
    Ok(model)
}

fn validate_groups(groups: &Value, modules: &BTreeSet<String>) -> Result<(), String> {
    let groups = groups
        .as_array()
        .filter(|groups| groups.len() <= modules.len())
        .ok_or(INVALID)?;
    let mut seen = BTreeSet::new();
    for group in groups {
        let ids = group
            .as_array()
            .filter(|ids| !ids.is_empty() && ids.len() <= modules.len())
            .ok_or(INVALID)?;
        for id in ids {
            let id = id.as_str().ok_or(INVALID)?;
            if !modules.contains(id) || !seen.insert(id) {
                return Err(INVALID.into());
            }
        }
    }
    Ok(())
}

fn response(request: &Request, outcome: Outcome) -> Value {
    let context = &request.project_context;
    let mut reply = json!({
        "workspaceId": request.workspace_id, "generation": request.generation, "requestId": request.request_id,
        "schemaVersion": 1, "projectPath": context.project_path, "providerId": request.provider_id,
        "contextSchemaVersion": context.context_schema_version, "contextHash": context.context_hash,
        "snapshotHash": context.snapshot_hash, "dependencyScope": SCOPE,
    });
    match outcome {
        Outcome::Ready(groups) => {
            reply["status"] = json!("ready");
            reply["cyclicModuleGroups"] = groups;
        }
        Outcome::Refused(reason) => {
            reply["status"] = json!("refused");
            reply["reason"] = json!(reason);
        }
        Outcome::Cancelled => reply["status"] = json!("cancelled"),
    }
    reply
}

enum Outcome {
    Ready(Value),
    Refused(&'static str),
    Cancelled,
}

fn validate_evidence(
    request: &Request,
    context: &Value,
    summary: &Value,
    mut result: Value,
) -> Result<Outcome, String> {
    let provider = request.provider_id.as_str();
    let snapshot = request.project_context.snapshot_hash.as_str();
    let stale = result["status"] == "refused" && result["reason"] == "architecture.snapshotStale";
    if result["schemaVersion"] != 1
        || result["providerId"] != provider
        || result["dependencyScope"] != SCOPE
        || !result["snapshotHash"]
            .as_str()
            .is_some_and(|reported| reported == snapshot || (stale && snapshot_hash(reported)))
    {
        return Err(INVALID.into());
    }
    match result["status"].as_str() {
        Some("refused") if result.get("cyclicModuleGroups").is_none() => {
            let reason = match result["reason"].as_str() {
                Some("architecture.snapshotStale") => "architecture.snapshotStale",
                Some("architecture.buildModelNotFound") => "architecture.buildModelNotFound",
                Some("architecture.buildModelPartial") => "architecture.buildModelPartial",
                Some("architecture.buildModelUnavailable") => "architecture.buildModelUnavailable",
                Some("architecture.graphLimitExceeded") => "architecture.graphLimitExceeded",
                _ => return Err(INVALID.into()),
            };
            Ok(Outcome::Refused(reason))
        }
        Some("ready")
            if result["buildModelStatus"] == "available" && result.get("reason").is_none() =>
        {
            let model = matching_model(summary, provider)?.ok_or(INVALID)?;
            let context_modules = module_ids(
                context["modules"]
                    .as_array()
                    .ok_or(INVALID)?
                    .iter()
                    .filter(|module| module["providerId"] == provider),
            )?;
            let summary_modules = module_ids(model["modules"].as_array().ok_or(INVALID)?.iter())?;
            if summary["buildModelsTruncated"] != false
                || model["truncated"] != false
                || model["status"] != "available"
                || context_modules != summary_modules
            {
                return Ok(Outcome::Refused("architecture.moduleIdentityMismatch"));
            }
            validate_groups(&result["cyclicModuleGroups"], &summary_modules)?;
            Ok(Outcome::Ready(result["cyclicModuleGroups"].take()))
        }
        _ => Err(INVALID.into()),
    }
}

fn verify_snapshot(active: &mut Active, expected: &str) -> Result<bool, String> {
    let refreshed = session_call_detailed(
        &mut active.session,
        "workspace.refresh",
        json!({}),
        REQUEST_TIMEOUT,
    )
    .map_err(|_| "RefactorKit could not verify the saved project snapshot.")?;
    super::schema_validator::validate_workspace_refresh_response(&refreshed)
        .map_err(|_| INVALID.to_string())?;
    let snapshot = refreshed["snapshotHash"].as_str().ok_or(INVALID)?;
    let generation = refreshed["generation"].as_u64().ok_or(INVALID)?;
    if !matches!(refreshed["status"].as_str(), Some("ready" | "unchanged")) {
        return Err(INVALID.into());
    }
    project::refresh_saved_authority(active, snapshot, generation);
    Ok(snapshot == expected)
}

fn inspect(
    active: &mut Active,
    request: &Request,
    cancelled: &AtomicBool,
) -> Result<Outcome, String> {
    let Some(method) = advertised(&active.capabilities) else {
        return Ok(Outcome::Refused("architecture.inspectionUnavailable"));
    };
    if request.provider_id == "gradle-effective-v1" && !active.has_gradle_evaluation() {
        return Ok(Outcome::Refused("architecture.inspectionUnavailable"));
    }
    let cooperative = cancellation_advertised(&active.capabilities, method);
    let snapshot = request.project_context.snapshot_hash.as_str();
    if cancelled.load(Ordering::SeqCst) {
        return Ok(Outcome::Cancelled);
    }
    if !verify_snapshot(active, snapshot)? {
        return Ok(Outcome::Refused("architecture.snapshotStale"));
    }
    if cancelled.load(Ordering::SeqCst) {
        return Ok(Outcome::Cancelled);
    }
    let summary = session_call_detailed(
        &mut active.session,
        "project.summary",
        json!({}),
        REQUEST_TIMEOUT,
    )
    .map_err(|_| "RefactorKit could not read the synchronized build model.")?;
    if summary["snapshotHash"] != snapshot {
        return Ok(Outcome::Refused("architecture.snapshotStale"));
    }
    let Some(result) = query_cycles(active, request, cooperative, cancelled)? else {
        return Ok(Outcome::Cancelled);
    };
    if !verify_snapshot(active, snapshot)? {
        return Ok(Outcome::Refused("architecture.snapshotStale"));
    }
    validate_evidence(
        request,
        active.observed_context().ok_or(INVALID)?,
        &summary,
        result,
    )
}

fn query_cycles(
    active: &mut Active,
    request: &Request,
    cooperative: bool,
    cancelled: &AtomicBool,
) -> Result<Option<Value>, String> {
    if cancelled.load(Ordering::SeqCst) {
        return Ok(None);
    }
    let mut params = json!({
        "expectedSnapshotHash": request.project_context.snapshot_hash, "providerId": request.provider_id,
    });
    let result = if cooperative {
        params["requestId"] = json!(request.request_id);
        session_call_detailed_cancellable(
            &mut active.session,
            METHOD,
            params,
            REQUEST_TIMEOUT,
            cancelled,
        )
    } else {
        session_call_detailed(&mut active.session, METHOD, params, REQUEST_TIMEOUT)
    };
    match result {
        Ok(result) => Ok(Some(result)),
        Err(error)
            if cooperative
                && error.rpc_code == Some(-32800)
                && cancelled.load(Ordering::SeqCst) =>
        {
            Ok(None)
        }
        Err(_) => Err(
            "RefactorKit could not inspect the synchronized build model. Synchronize and retry."
                .into(),
        ),
    }
}

pub(super) fn prepare(
    request: Request,
    state: &JavaProjectContextState,
    requests: &JavaReadRequests,
) -> Result<impl FnOnce() -> Result<Value, String> + Send + 'static, String> {
    let binding = current_workspace_binding_at(&workspace_root()?, &workspace_registry_path()?)?;
    prepare_bound(request, state, requests, binding)
}

fn prepare_bound(
    request: Request,
    state: &JavaProjectContextState,
    requests: &JavaReadRequests,
    binding: CurrentWorkspaceBinding,
) -> Result<impl FnOnce() -> Result<Value, String> + Send + 'static, String> {
    if request.workspace_id != binding.workspace_id
        || request.generation == 0
        || !bounded_text(&request.request_id, 128)
        || !matches!(
            request.provider_id.as_str(),
            "maven-effective-v1" | "gradle-effective-v1"
        )
        || !(project::provider_qualified_context_schema(
            &request.project_context.context_schema_version,
        ) || (request.provider_id == "maven-effective-v1"
            && request.project_context.context_schema_version == "java-project-context-v2"))
        || !snapshot_hash(&request.project_context.snapshot_hash)
        || !snapshot_hash(&request.project_context.context_hash)
    {
        return Err("Invalid dependency-cycle inspection authority.".into());
    }
    let registration = requests.register(
        JavaRead::DependencyCycles,
        request.workspace_id.clone(),
        request.generation,
        request.request_id.clone(),
    )?;
    let state = state.shared();
    Ok(move || {
        let registration = registration;
        if registration.cancelled.load(Ordering::SeqCst) {
            return Ok(response(&request, Outcome::Cancelled));
        }
        let context = &request.project_context;
        let (root, _) = project::validate_operation_settings(
            &binding,
            request.generation,
            &context.context_schema_version,
            &context.project_path,
            &context.sdk_home,
            &context.maven_repository,
            &context.active_maven_profiles,
            &context.inactive_maven_profiles,
        )?;
        let expected = serde_json::to_value(context).map_err(|_| INVALID)?;
        let outcome = project::with_selected_session(
            &state,
            &binding,
            request.generation,
            &expected,
            |active| {
                if active.session.root != root
                    || !active
                        .observed_context()
                        .and_then(|context| context["providers"].as_array())
                        .is_some_and(|providers| {
                            providers.iter().any(|provider| {
                                provider["providerId"] == request.provider_id
                                    && provider["status"] == "available"
                            })
                        })
                {
                    return Ok(Outcome::Refused("architecture.inspectionUnavailable"));
                }
                inspect(active, &request, &registration.cancelled)
            },
        )?;
        Ok(response(&request, outcome))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_request() -> Request {
        let context: ProjectContext = serde_json::from_value(json!({
            "projectPath": "app",
            "sdkHome": "/jdk",
            "mavenRepository": "",
            "activeMavenProfiles": [],
            "inactiveMavenProfiles": [],
            "snapshotHash": "a".repeat(64),
            "contextHash": "b".repeat(64),
            "contextSchemaVersion": "java-project-context-v5",
            "platformIdentities": ["c".repeat(64)]
        }))
        .unwrap();
        Request {
            workspace_id: "ws-1".into(),
            generation: 1,
            request_id: "req-cycles".into(),
            provider_id: "maven-effective-v1".into(),
            project_context: context,
        }
    }

    fn sample_context() -> Value {
        json!({
            "modules": [
                { "providerId": "maven-effective-v1", "id": "mod-a" },
                { "providerId": "maven-effective-v1", "id": "mod-b" },
                { "providerId": "gradle-effective-v1", "id": "other" }
            ]
        })
    }

    fn sample_summary(snapshot: &str, truncated: bool) -> Value {
        json!({
            "snapshotHash": snapshot,
            "buildModelsTruncated": truncated,
            "buildModels": [{
                "providerId": "maven-effective-v1",
                "status": "available",
                "truncated": false,
                "modules": [
                    { "id": "mod-a" },
                    { "id": "mod-b" }
                ]
            }]
        })
    }

    #[test]
    fn capability_discovery_requires_unique_read_only_dependency_cycle_features() {
        let valid = json!({
            "methods": [
                {
                    "name": "project.dependencyCycles",
                    "requiresProject": true,
                    "writesWorkspace": false,
                    "features": {
                        "typedSchemaV1": true,
                        "readOnly": true,
                        "snapshotBound": true,
                        "mainCompileDependencies": true,
                        "cooperativeCancellation": true
                    }
                },
                {
                    "name": "intelligence.cancel",
                    "requiresProject": false,
                    "writesWorkspace": false,
                    "features": {
                        "requestIdCancellation": true,
                        "jsonRpcCancellationError": true
                    }
                }
            ]
        });
        let method = advertised(&valid).expect("expected advertised method");
        assert!(cancellation_advertised(&valid, method));

        let mut writes = valid.clone();
        writes["methods"][0]["writesWorkspace"] = json!(true);
        assert!(advertised(&writes).is_none());

        let mut duplicate = valid.clone();
        let copy = duplicate["methods"][0].clone();
        duplicate["methods"].as_array_mut().unwrap().push(copy);
        assert!(advertised(&duplicate).is_none());

        let mut no_cancel = valid;
        no_cancel["methods"][1]["features"]["requestIdCancellation"] = json!(false);
        let method = advertised(&no_cancel).unwrap();
        assert!(!cancellation_advertised(&no_cancel, method));
    }

    #[test]
    fn validate_evidence_accepts_ready_cycles_and_refuses_mismatches_or_corrupt_groups() {
        let req = sample_request();
        let snapshot = req.project_context.snapshot_hash.as_str();
        let ctx = sample_context();
        let summary = sample_summary(snapshot, false);

        let ready = json!({
            "schemaVersion": 1,
            "providerId": "maven-effective-v1",
            "dependencyScope": "main-compile",
            "snapshotHash": snapshot,
            "status": "ready",
            "buildModelStatus": "available",
            "cyclicModuleGroups": [["mod-a", "mod-b"]]
        });
        match validate_evidence(&req, &ctx, &summary, ready.clone()).unwrap() {
            Outcome::Ready(groups) => assert_eq!(groups, json!([["mod-a", "mod-b"]])),
            _ => panic!("expected Ready outcome"),
        }
        let encoded = response(&req, Outcome::Ready(json!([["mod-a", "mod-b"]])));
        assert_eq!(encoded["status"], "ready");
        assert_eq!(encoded["dependencyScope"], "main-compile");

        let truncated_summary = sample_summary(snapshot, true);
        match validate_evidence(&req, &ctx, &truncated_summary, ready.clone()).unwrap() {
            Outcome::Refused(reason) => assert_eq!(reason, "architecture.moduleIdentityMismatch"),
            _ => panic!("expected mismatch refusal"),
        }

        let mut unknown_mod = ready.clone();
        unknown_mod["cyclicModuleGroups"] = json!([["mod-a", "ghost"]]);
        assert!(validate_evidence(&req, &ctx, &summary, unknown_mod).is_err());

        let mut duplicate_mod = ready.clone();
        duplicate_mod["cyclicModuleGroups"] = json!([["mod-a"], ["mod-a"]]);
        assert!(validate_evidence(&req, &ctx, &summary, duplicate_mod).is_err());

        let mut empty_group = ready;
        empty_group["cyclicModuleGroups"] = json!([[]]);
        assert!(validate_evidence(&req, &ctx, &summary, empty_group).is_err());

        let stale = json!({
            "schemaVersion": 1,
            "providerId": "maven-effective-v1",
            "dependencyScope": "main-compile",
            "snapshotHash": "d".repeat(64),
            "status": "refused",
            "reason": "architecture.snapshotStale"
        });
        match validate_evidence(&req, &ctx, &summary, stale).unwrap() {
            Outcome::Refused(reason) => assert_eq!(reason, "architecture.snapshotStale"),
            _ => panic!("expected snapshotStale refusal"),
        }

        let mut bad_refusal = json!({
            "schemaVersion": 1,
            "providerId": "maven-effective-v1",
            "dependencyScope": "main-compile",
            "snapshotHash": snapshot,
            "status": "refused",
            "reason": "architecture.unknown"
        });
        assert!(validate_evidence(&req, &ctx, &summary, bad_refusal.clone()).is_err());
        bad_refusal["reason"] = json!("architecture.buildModelPartial");
        bad_refusal["cyclicModuleGroups"] = json!([]);
        assert!(validate_evidence(&req, &ctx, &summary, bad_refusal).is_err());
    }
}
