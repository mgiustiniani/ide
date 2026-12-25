use serde::Serialize;
use serde_json::{json, Value};

use super::super::{cursor::CursorSource, projection as symbols};
use super::INVALID;

pub(super) const PREVIEW_METHOD: &str = "c.preview";
pub(super) const MANAGED_FEATURE: &str = "cSavedStaticFunctionRenameV1";
const DIFF_LIMIT: usize = 256 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewView {
    pub(super) review_id: String,
    rendered_diff: String,
    affected_files: Vec<String>,
    warnings: Vec<String>,
    diagnostics: Vec<Diagnostic>,
    pub(super) apply_eligible: bool,
}

#[derive(Serialize)]
struct Diagnostic {
    severity: &'static str,
    message: String,
}

pub(super) fn preview_capability(value: &Value) -> Result<bool, String> {
    if value["apiVersion"] != "0.2"
        || value["transport"] != "stdio"
        || value["protocol"] != "json-rpc-2.0"
    {
        return Err(INVALID.into());
    }
    let methods = value["methods"].as_array().ok_or(INVALID)?;
    let method = |name| {
        let mut rows = methods.iter().filter(|row| row["name"] == name);
        let matching = rows.next()?;
        (rows.next().is_none() && matching["requiresProject"] == true).then_some(matching)
    };
    let preview = method(PREVIEW_METHOD)
        .filter(|row| row["writesWorkspace"] == false)
        .ok_or("The selected RefactorKit runtime does not advertise C rename preview.")?;
    Ok(preview["features"][MANAGED_FEATURE] == true
        && method("refactor.apply").is_some_and(|row| row["writesWorkspace"] == true)
        && method("patch.rollback").is_some_and(|row| row["writesWorkspace"] == true))
}

pub(super) fn review(
    reply: &Value,
    review_id: String,
    source: &CursorSource,
    snapshot: &str,
    digest: &str,
    managed: bool,
) -> Result<(ReviewView, String), String> {
    let path = source.path.as_str();
    if reply["operation"] != "renameSymbol"
        || reply["status"] != "PREVIEW"
        || reply["provider"]["name"] != "refactorkit-c"
        || reply["evidence"] != "COMPILER_PROVEN"
        || reply["snapshot"]["hash"] != snapshot
        || reply["snapshot"]["validatedOnApply"] != true
        || reply["affectedFiles"] != json!([path])
        || reply["structuredDiff"] != json!([{"type":"modifyFile","path":path}])
        || reply["diffTruncated"] != false
    {
        return Err(INVALID.into());
    }
    let diff = reply["renderedDiff"]
        .as_str()
        .filter(|text| !text.is_empty() && text.len() <= DIFF_LIMIT)
        .ok_or(INVALID)?
        .to_owned();
    let plan = identifier(reply, "planId", "plan-")?;
    let eligible = managed && reply["managedWriteEligibility"] == "ELIGIBLE";
    if eligible {
        check_authority(&reply["cSavedRenameAuthority"], source, snapshot, digest)?;
    }
    let warnings = strings(&reply["warnings"])?;
    let diagnostics = reply["diagnosticsAfterPreview"]
        .as_array()
        .filter(|values| values.len() <= 100)
        .ok_or(INVALID)?
        .iter()
        .map(diagnostic)
        .collect::<Result<Vec<_>, _>>()?;
    Ok((
        ReviewView {
            review_id,
            rendered_diff: diff,
            affected_files: vec![path.to_owned()],
            warnings,
            apply_eligible: eligible && diagnostics.iter().all(|item| item.severity != "error"),
            diagnostics,
        },
        plan,
    ))
}

fn check_authority(
    value: &Value,
    source: &CursorSource,
    snapshot: &str,
    digest: &str,
) -> Result<(), String> {
    if value["schemaVersion"] != 1
        || value["snapshotHash"] != snapshot
        || value["sourceSha256"] != digest
        || value["path"] != source.path
        || value["position"] != json!(source.position)
        || !value["symbolId"].as_str().is_some_and(symbols::is_symbol)
    {
        return Err(INVALID.into());
    }
    symbols::hash(value, "compilationContextHash")?;
    Ok(())
}

pub(super) fn identifier(value: &Value, field: &str, prefix: &str) -> Result<String, String> {
    let raw = value[field].as_str().ok_or(INVALID)?;
    if raw
        .strip_prefix(prefix)
        .and_then(|id| uuid::Uuid::parse_str(id).ok())
        .is_none()
    {
        return Err(INVALID.into());
    }
    Ok(raw.to_owned())
}

fn message(value: &Value) -> Result<String, String> {
    value
        .as_str()
        .filter(|item| {
            !item.trim().is_empty()
                && item.len() <= 2048
                && !item
                    .chars()
                    .any(|character| character.is_control() && !character.is_whitespace())
        })
        .map(str::to_owned)
        .ok_or_else(|| INVALID.into())
}

fn strings(value: &Value) -> Result<Vec<String>, String> {
    value
        .as_array()
        .filter(|values| values.len() <= 100)
        .ok_or(INVALID)?
        .iter()
        .map(message)
        .collect()
}

fn diagnostic(value: &Value) -> Result<Diagnostic, String> {
    let severity = match value["severity"].as_str() {
        Some("ERROR") => "error",
        Some("WARNING") => "warning",
        Some("INFO" | "INFORMATION") => "information",
        Some("HINT") => "hint",
        _ => return Err(INVALID.into()),
    };
    Ok(Diagnostic {
        severity,
        message: message(&value["message"])?,
    })
}

pub(super) fn changed_only(reply: &Value, path: &str) -> bool {
    reply["changedFilePaths"] == json!([path])
        && reply["changedFiles"].as_array().is_some_and(|changes| {
            matches!(changes.as_slice(), [item] if item["change"] == "modify" &&
                item["path"] == path && item["previousPath"].is_null())
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn managed_c_rename_requires_discovery_and_an_attestation_for_the_saved_cursor() {
        let source: CursorSource = serde_json::from_value(json!({
            "path":"first.c","position":{"line":0,"character":11},"text":"static int square(int x) { return x; }\n"
        })).unwrap();
        let snapshot = "a".repeat(64);
        let digest = "b".repeat(64);
        let mut reply = json!({
            "operation":"renameSymbol","status":"PREVIEW","provider":{"name":"refactorkit-c"},
            "evidence":"COMPILER_PROVEN","snapshot":{"hash":snapshot,"validatedOnApply":true},
            "affectedFiles":["first.c"],"structuredDiff":[{"type":"modifyFile","path":"first.c"}],
            "diffTruncated":false,"renderedDiff":"-square\n+square_local","warnings":[],"diagnosticsAfterPreview":[],
            "planId":"plan-2c998c83-d5e8-4690-8c37-aa3b5115d15d",
            "managedWriteEligibility":"ELIGIBLE",
            "cSavedRenameAuthority":{"schemaVersion":1,"snapshotHash":snapshot,"sourceSha256":digest,"path":"first.c",
                "position":source.position,"symbolId":format!("c-decl:{}", "c".repeat(64)),"compilationContextHash":"d".repeat(64)}
        });
        let decode = |plan: &Value, discovered| {
            review(
                plan,
                "shown".to_owned(),
                &source,
                &snapshot,
                &digest,
                discovered,
            )
        };
        assert!(!decode(&reply, false).unwrap().0.apply_eligible);
        assert!(decode(&reply, true).unwrap().0.apply_eligible);
        reply["cSavedRenameAuthority"]["position"]["character"] = json!(12);
        assert!(decode(&reply, true).is_err());
        reply["managedWriteEligibility"] = Value::Null;
        assert!(!decode(&reply, true).unwrap().0.apply_eligible);
        reply["affectedFiles"] = json!(["first.c", "second.c"]);
        assert!(decode(&reply, false).is_err());
    }
}
