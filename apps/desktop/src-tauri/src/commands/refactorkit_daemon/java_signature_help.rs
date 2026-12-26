use serde_json::{json, Value};

use super::java_navigation::{
    normalize_editor_overlay_authority, result, sha256, JavaNavigationRequest,
};

pub(super) const FEATURE: &str = "javaImmutableEditorOverlaySignatureHelp";
pub(super) const OPEN_CALL_FEATURE: &str = "javaImmutableEditorOverlayOpenCallSignatureHelp";
const INVALID: &str = "RefactorKit did not attest a complete signature for the captured Java call.";

pub(super) fn supports_open_call(capabilities: &Value) -> bool {
    capabilities["methods"].as_array().is_some_and(|methods| {
        methods.iter().any(|method| {
            method["name"] == "intelligence.query" && method["features"][OPEN_CALL_FEATURE] == true
        })
    })
}

pub(super) fn open_call_retry_id(request_id: &str) -> String {
    let id = format!(
        "java-open-{}",
        super::java_navigation::digest(request_id.as_bytes())
    );
    if id == request_id {
        format!("{id}-retry")
    } else {
        id
    }
}

pub(super) fn valid_open_call_marker(raw: &Value, retried: bool) -> bool {
    match raw.get("openCallResolution") {
        None => !retried || raw["status"] != "ready",
        Some(value) => {
            retried && raw["status"] == "ready" && value == "unique-synthetic-completion"
        }
    }
}

pub(super) fn normalize(
    raw: &Value,
    request: &JavaNavigationRequest,
    snapshot_hash: &str,
    version: &str,
) -> Result<Value, String> {
    let context = request.project_context.as_ref().ok_or(INVALID)?;
    let overlay = request.editor_overlay.as_ref().ok_or(INVALID)?;
    if raw["status"] != "ready"
        || raw["providerId"] != "java-jdt-bindings-v1"
        || raw["backend"] != "eclipse-jdt-3.44-bindings-v1"
        || raw["evidence"] != "compiler"
        || raw["contextHash"] != context.context_hash
        || raw["contextSchemaVersion"] != context.context_schema_version
        || raw["platformIdentities"] != json!(context.platform_identities)
        || sha256(raw.get("provenanceHash")).is_none()
    {
        return Err(INVALID.into());
    }
    super::schema_validator::validate_signature_help_response(raw)
        .map_err(|_| INVALID.to_string())?;
    let signature = signature(raw).ok_or(INVALID)?;
    let mut response = result(request, "ready", "");
    response["signatures"] = json!([signature]);
    response["activeSignature"] = json!(0);
    response["activeParameter"] = raw["activeParameter"].clone();
    response["snapshotHash"] = json!(snapshot_hash);
    response["indexGeneration"] = raw["indexGeneration"].clone();
    response["editorOverlay"] =
        normalize_editor_overlay_authority(raw, &overlay.documents, snapshot_hash, None)?;
    response["provider"] = json!({
        "name": "RefactorKit", "version": version,
        "backend": raw["backend"], "evidence": "compiler"
    });
    Ok(response)
}

fn signature(raw: &Value) -> Option<Value> {
    let [signature] = raw["signatures"].as_array()?.as_slice() else {
        return None;
    };
    let label = signature["label"].as_str()?;
    let parameters = signature["parameters"].as_array()?;
    if raw["activeSignature"] != 0
        || parameters.len() > 64
        || !valid_active_parameter(raw.get("activeParameter")?, parameters.len())
        || !valid_spans(label, parameters)
    {
        return None;
    }
    Some(json!({"label": label, "parameters": parameters}))
}

fn valid_active_parameter(active: &Value, parameters: usize) -> bool {
    if parameters == 0 {
        return active.is_null();
    }
    active
        .as_u64()
        .is_some_and(|ordinal| ordinal < parameters as u64)
}

fn valid_spans(label: &str, parameters: &[Value]) -> bool {
    let boundaries: Vec<_> = std::iter::once(0)
        .chain(label.chars().scan(0, |offset, character| {
            *offset += character.len_utf16() as u64;
            Some(*offset)
        }))
        .collect();
    if label.is_empty() || boundaries.last().is_some_and(|length| *length > 8192) {
        return false;
    }
    let mut previous_end = 0;
    parameters.iter().all(|parameter| {
        let (Some(start), Some(end)) = (
            parameter["labelStart"].as_u64(),
            parameter["labelEnd"].as_u64(),
        ) else {
            return false;
        };
        let valid = start >= previous_end
            && start < end
            && boundaries.binary_search(&start).is_ok()
            && boundaries.binary_search(&end).is_ok();
        previous_end = end;
        valid
    })
}

#[cfg(test)]
#[path = "java_signature_help_tests.rs"]
mod tests;
