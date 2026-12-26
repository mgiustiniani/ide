//! Read-only declarations from one provider-owned Java source set.
mod response;

use super::java_navigation::{java_context_authority, ProjectContext};
use super::java_project_context::{self as project, Active, JavaProjectContextState};
use super::java_read_requests::{JavaRead, JavaReadRequests};
use super::transport::{session_call_detailed, session_call_detailed_cancellable, REQUEST_TIMEOUT};
use crate::app_config::workspace_registry_path;
use crate::commands::workspace_registry::{current_workspace_binding_at, CurrentWorkspaceBinding};
use crate::workspace::workspace_root;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

const FEATURE: &str = "javaSavedWorkspaceSymbolsV1";
const CONTENT_DIGEST: &str = "javaSavedWorkspaceSymbolsContentSha256";
const EVALUATED_GRADLE: &str = "javaSavedWorkspaceSymbolsEvaluatedGradleV1";
const MAVEN: &str = "maven-effective-v1";
const GRADLE: &str = "gradle-effective-v1";
const STALE: &str = "Saved inputs changed. Synchronize the Java project and search again.";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    workspace_id: String,
    generation: u64,
    request_id: String,
    project_context: ProjectContext,
    scope: Scope,
    query: String,
    limit: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Scope {
    provider_id: String,
    module_id: String,
    source_set_id: String,
}

impl Request {
    fn reply(&self, status: &str, message: &str, result: Option<Value>) -> Value {
        json!({"workspaceId": self.workspace_id, "generation": self.generation,
            "requestId": self.request_id, "status": status, "message": message, "result": result})
    }

    fn validate(&self) -> Result<(), String> {
        if !matches!(self.scope.provider_id.as_str(), MAVEN | GRADLE)
            || !text(&self.scope.module_id, 1024)
            || !text(&self.scope.source_set_id, 1024)
            || !text(&self.request_id, 128)
            || !text(self.query.trim(), 256)
            || self.generation == 0
            || !(1..=50).contains(&self.limit)
        {
            return Err("Invalid saved Java symbol search request.".into());
        }
        Ok(())
    }
}

fn text(value: &str, max: usize) -> bool {
    !value.is_empty() && value.len() <= max && !value.chars().any(char::is_control)
}

fn advertised(capabilities: &Value, provider_id: &str) -> bool {
    capabilities["name"] == "RefactorKit"
        && capabilities["apiVersion"] == "0.2"
        && capabilities["protocol"] == "json-rpc-2.0"
        && capabilities["transport"] == "stdio"
        && capabilities["methods"].as_array().is_some_and(|methods| {
            let mut matching = methods
                .iter()
                .filter(|method| method["name"] == "intelligence.query");
            matching.next().is_some_and(|method| {
                method["requiresProject"] == true
                    && method["writesWorkspace"] == false
                    && method["features"][FEATURE] == true
                    && method["features"][CONTENT_DIGEST] == true
                    && (provider_id == MAVEN || method["features"][EVALUATED_GRADLE] == true)
            }) && matching.next().is_none()
        })
}

fn source_set<'a>(context: &'a Value, scope: &Scope) -> Option<&'a Value> {
    let mut matching = context["modules"].as_array()?.iter().filter(|module| {
        module["providerId"] == scope.provider_id && module["id"] == scope.module_id
    });
    let module = matching.next()?;
    if matching.next().is_some() {
        return None;
    }
    let mut sets = module["sourceSets"]
        .as_array()?
        .iter()
        .filter(|set| set["id"] == scope.source_set_id);
    let set = sets.next()?;
    (sets.next().is_none()
        && matches!(set["kind"].as_str(), Some("main" | "test"))
        && set["compilerOptionsAvailability"] == "complete")
        .then_some(set)
}

fn refresh(active: &mut Active, context: &ProjectContext) -> Result<Option<u64>, String> {
    let result = session_call_detailed(
        &mut active.session,
        "workspace.refresh",
        json!({}),
        REQUEST_TIMEOUT,
    )
    .map_err(|_| "RefactorKit could not refresh the Java workspace.")?;
    super::schema_validator::validate_workspace_refresh_response(&result)
        .map_err(|_| "RefactorKit did not confirm the saved Java snapshot.".to_string())?;
    if result["snapshotHash"] != context.snapshot_hash {
        return Ok(None);
    }
    if !matches!(result["status"].as_str(), Some("ready" | "unchanged")) {
        return Err("RefactorKit did not confirm the saved Java snapshot.".into());
    }
    result["generation"]
        .as_u64()
        .filter(|value| *value > 0 && *value <= 9_007_199_254_740_991)
        .map(Some)
        .ok_or_else(|| "RefactorKit did not confirm the Java index generation.".into())
}

fn run(
    active: &mut Active,
    request: &Request,
    root: &Path,
    sdk: &Path,
    cancelled: &AtomicBool,
) -> Result<Value, String> {
    if cancelled.load(Ordering::SeqCst) {
        return Ok(request.reply("cancelled", "Search cancelled.", None));
    }
    if !advertised(&active.capabilities, &request.scope.provider_id) {
        return Ok(request.reply(
            "unavailable",
            "RefactorKit does not advertise saved Java symbol search.",
            None,
        ));
    }
    let context = &request.project_context;
    if request.scope.provider_id == GRADLE
        && (!active.has_gradle_evaluation()
            || context.context_schema_version != "java-project-context-v3")
    {
        return Ok(request.reply("refused", "Evaluate the Gradle project before searching.", None));
    }
    let Some(set) = active
        .observed_context()
        .and_then(|context| source_set(context, &request.scope))
        .cloned()
    else {
        return Ok(request.reply(
            "refused",
            "Select a Java main or test source set with complete compiler options.",
            None,
        ));
    };
    let Some(index) = refresh(active, context)? else {
        return Ok(request.reply("refused", STALE, None));
    };
    if cancelled.load(Ordering::SeqCst) {
        return Ok(request.reply("cancelled", "Search cancelled.", None));
    }
    let arguments = json!({"kind": "workspaceSymbols", "languageId": "java", "query": request.query.trim(),
        "requestId": request.request_id, "expectedSnapshotHash": context.snapshot_hash, "expectedIndexGeneration": index,
        "sourceAuthority": {"kind": "saved-snapshot"}, "javaContext": java_context_authority(context, sdk),
        "javaSavedWorkspaceSymbols": request.scope, "limit": request.limit});
    let wire = match session_call_detailed_cancellable(
        &mut active.session,
        "intelligence.query",
        arguments,
        REQUEST_TIMEOUT,
        cancelled,
    ) {
        Ok(value) => value,
        Err(error) if cancelled.load(Ordering::SeqCst) && error.rpc_code == Some(-32800) => {
            return Ok(request.reply("cancelled", "Search cancelled.", None));
        }
        Err(_) => return Err("RefactorKit could not complete saved Java symbol search.".into()),
    };
    if cancelled.load(Ordering::SeqCst) {
        return Ok(request.reply("cancelled", "Search cancelled.", None));
    }
    response::correlate(&wire, request, index)?;
    if response::is_refusal(&wire) {
        return Ok(request.reply("refused", &response::refusal_message(&wire), None));
    }
    let result = response::project(&wire, request, root, &set)?;
    if refresh(active, context)? != Some(index) {
        return Ok(request.reply("refused", STALE, None));
    }
    if cancelled.load(Ordering::SeqCst) {
        return Ok(request.reply("cancelled", "Search cancelled.", None));
    }
    Ok(request.reply("ready", "Saved Java declarations", Some(result)))
}

pub(super) fn prepare(
    request: Request,
    state: &JavaProjectContextState,
    requests: &JavaReadRequests,
) -> Result<impl FnOnce() -> Result<Value, String> + Send + 'static, String> {
    let binding = current_workspace_binding_at(&workspace_root()?, &workspace_registry_path()?)?;
    prepare_bound(request, state, requests, binding)
}

pub(super) fn prepare_bound(
    request: Request,
    state: &JavaProjectContextState,
    requests: &JavaReadRequests,
    binding: CurrentWorkspaceBinding,
) -> Result<impl FnOnce() -> Result<Value, String> + Send + 'static, String> {
    request.validate()?;
    if binding.workspace_id != request.workspace_id {
        return Err("The Java workspace changed.".into());
    }
    let registration = requests.register(
        JavaRead::SavedSymbols,
        request.workspace_id.clone(),
        request.generation,
        request.request_id.clone(),
    )?;
    let shared = state.shared();
    Ok(move || {
        let context = &request.project_context;
        let (root, sdk) = project::validate_operation_settings(
            &binding,
            request.generation,
            &context.context_schema_version,
            &context.project_path,
            &context.sdk_home,
            &context.maven_repository,
            &context.active_maven_profiles,
            &context.inactive_maven_profiles,
        )?;
        let expected = serde_json::to_value(context).map_err(|_| "Invalid Java search context.")?;
        let result = project::with_selected_session(
            &shared,
            &binding,
            request.generation,
            &expected,
            |active| run(active, &request, &root, &sdk, &registration.cancelled),
        );
        drop(registration);
        result
    })
}
