//! Admission for the provider's saved Java Safe Delete reference analysis.

use serde_json::{json, Value};

use super::capability_policy::unique_operation_capability;
use super::contract::PROTOCOL_FAILED;

const SCHEMA: &str = "java-safe-delete-reference-analysis-v1";
const SCOPE: &str = "workspace-text-v1";
const CONDITIONAL: &str = "conditional-snapshot-bound";
const MAVEN_REQUIREMENTS: [&str; 9] = [
    "maven-effective-v1",
    "complete-source-ownership",
    "complete-text-scan",
    "clean-jdt-bindings",
    "no-generated-sources",
    "no-binary-resources",
    "no-unmodeled-inputs",
    "no-dynamic-lookup",
    "sdk-bound-java-context",
];

pub(super) fn reference_analysis_authority(java_context: &Value) -> Option<&'static str> {
    let row = unique_operation_capability(java_context, "safeDelete")?;
    let analysis = &row["referenceAnalysis"];
    if analysis["schemaVersion"] != SCHEMA
        || analysis["scope"] != SCOPE
        || analysis["resultField"] != "referenceAnalysis"
        || analysis["statusValues"] != json!(["complete", "incomplete"])
        || analysis["completeProject"] != false
    {
        return None;
    }
    match analysis["managedApplyAuthority"].as_str() {
        Some("none") => Some("none"),
        Some(CONDITIONAL) if maven_capability_matches(row, analysis) => Some(CONDITIONAL),
        _ => None,
    }
}

fn maven_capability_matches(row: &Value, analysis: &Value) -> bool {
    row["stability"] == "stable"
        && row["evidence"] == "compiler"
        && row["mutationAuthority"] == "managed-stable"
        && analysis["referenceClosureValues"] == json!(["incomplete", "maven-reactor-complete"])
        && analysis["managedApplyRequirements"]
            .as_array()
            .is_some_and(|requirements| {
                requirements.len() == MAVEN_REQUIREMENTS.len()
                    && MAVEN_REQUIREMENTS
                        .iter()
                        .all(|required| requirements.iter().any(|entry| entry == *required))
            })
}

fn legacy_authority(capabilities: &Value) -> bool {
    capabilities["safeDeleteReferenceAnalysis"] == "complete-project"
        && !capabilities["javaContextRefactoring"]["operationCapabilities"]
            .as_array()
            .is_some_and(|rows| {
                rows.iter().any(|row| {
                    row["operation"] == "safeDelete" && row.get("referenceAnalysis").is_some()
                })
            })
}

pub(super) fn apply_advertised(capabilities: &Value) -> bool {
    reference_analysis_authority(&capabilities["javaContextRefactoring"]) == Some(CONDITIONAL)
        || legacy_authority(capabilities)
}

pub(super) fn apply_matches_analysis(capabilities: &Value, analysis: &Value) -> bool {
    if has_maven_reactor_authority(analysis) {
        return reference_analysis_authority(&capabilities["javaContextRefactoring"])
            == Some(CONDITIONAL);
    }
    analysis.is_null() && legacy_authority(capabilities)
}

pub(super) fn has_maven_reactor_authority(analysis: &Value) -> bool {
    analysis["managedApplyAuthority"] == "snapshot-bound"
        && analysis["completeProject"] == true
        && analysis["referenceClosure"] == "maven-reactor-complete"
        && analysis["status"] == "complete"
}

pub(super) fn normalize_analysis(analysis: &Value, snapshot_hash: &str) -> Result<Value, String> {
    let input_count = &analysis["inputCount"];
    let verified_bytes = &analysis["verifiedBytes"];
    let status = analysis["status"].as_str();
    let read_only = analysis["managedApplyAuthority"] == "none"
        && analysis["completeProject"] == false
        && analysis["referenceClosure"] == "incomplete";
    if analysis["schemaVersion"] != SCHEMA
        || analysis["operation"] != "safeDelete"
        || analysis["scope"] != SCOPE
        || !matches!(status, Some("complete" | "incomplete"))
        || !bounded_count(input_count, 8_192)
        || !bounded_count(verified_bytes, 32 * 1024 * 1024)
        || (status == Some("complete") && (input_count.is_null() || verified_bytes.is_null()))
        || analysis["snapshotHash"] != snapshot_hash
        || (!read_only && !has_maven_reactor_authority(analysis))
    {
        return Err(PROTOCOL_FAILED.into());
    }
    Ok(json!({
        "schemaVersion": SCHEMA, "operation": "safeDelete", "scope": SCOPE, "status": status,
        "inputCount": input_count, "verifiedBytes": verified_bytes, "snapshotHash": snapshot_hash,
        "managedApplyAuthority": analysis["managedApplyAuthority"],
        "completeProject": analysis["completeProject"], "referenceClosure": analysis["referenceClosure"]
    }))
}

fn bounded_count(value: &Value, maximum: u64) -> bool {
    value.is_null() || value.as_u64().is_some_and(|count| count <= maximum)
}
