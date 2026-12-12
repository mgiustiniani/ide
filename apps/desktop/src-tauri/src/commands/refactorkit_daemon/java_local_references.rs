//! Admission for bounded compiler-backed local-reference queries.
use super::java_navigation::{digest, has_kotlin_jvm_static_identity, JavaNavigationRequest};
use serde_json::Value;

pub(super) const FEATURE: &str = "javaOrdinaryLocalVariableReferences";
pub(super) const PRESERVES_PARTIAL: &str =
    "javaOrdinaryLocalVariableReferencesPreservesNonemptyPartial";
pub(super) const COMPLETE_REQUIRES_TARGET: &str =
    "javaReferenceCompletenessRequiresSelectedSourceTarget";

/// Older providers can report an unresolved local as a complete empty result.
pub(super) fn unverified_legacy_empty(
    request: &JavaNavigationRequest,
    raw: &Value,
    complete_requires_target: bool,
) -> bool {
    if complete_requires_target
        || request.kind != "references"
        || raw["status"] != "ready"
        || raw["complete"] != true
        || raw["total"] != 0
        || raw["returned"] != 0
        || raw["truncated"] != false
        || !raw["references"].as_array().is_some_and(Vec::is_empty)
    {
        return false;
    }
    !has_kotlin_jvm_static_identity(raw)
        && [
            "kotlinSourceName",
            "sameModuleJavaMethodReferencesAnalyzed",
            "downstreamMainKotlinFunctionAnalyzed",
        ]
        .iter()
        .all(|field| raw.get(*field).is_none())
}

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
