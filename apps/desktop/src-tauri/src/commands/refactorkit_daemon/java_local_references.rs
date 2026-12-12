//! Admission for bounded compiler-backed local-reference queries.
use super::java_navigation::{digest, JavaNavigationRequest};
use serde_json::Value;

pub(super) const FEATURE: &str = "javaOrdinaryLocalVariableReferences";
pub(super) const PRESERVES_PARTIAL: &str =
    "javaOrdinaryLocalVariableReferencesPreservesNonemptyPartial";

pub(super) fn may_prepare(request: &JavaNavigationRequest, params: &Value) -> bool {
    request.kind == "references"
        && request.project_context.is_some()
        && request.editor_overlay.as_ref().is_none_or(|overlay| {
            overlay
                .documents
                .iter()
                .all(|document| document.path.ends_with(".java"))
        })
        && params.get("kotlinDefinitionToolchain").is_none()
}

pub(super) fn may_retry(request: &JavaNavigationRequest, params: &Value, raw: &Value) -> bool {
    may_prepare(request, params)
        && raw["status"] == "ready"
        && raw["completeness"] == "partial"
        && raw["complete"] == false
        && raw["warningCount"] == 0
        && raw["total"] == 0
        && raw["returned"] == 0
        && raw["truncated"] == false
        && raw["references"].as_array().is_some_and(Vec::is_empty)
}

pub(super) fn may_query_direct(
    request: &JavaNavigationRequest,
    params: &Value,
    available: bool,
    preserves_partial: bool,
) -> bool {
    available && preserves_partial && may_prepare(request, params)
}

pub(super) fn retry_id(id: &str) -> String {
    let derived = format!("java-local-{}", digest(id.as_bytes()));
    if derived == id {
        format!("{derived}-retry")
    } else {
        derived
    }
}
