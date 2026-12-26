use serde_json::{json, Value};

use super::java_navigation::{
    normalize_editor_overlay_authority, result, sha256, JavaNavigationRequest,
};

pub(super) const FEATURE: &str = "javaImmutableEditorOverlayPublicStaticSourceMemberCompletion";
pub(super) const LIMIT: u64 = 32;
const INVALID: &str = "RefactorKit returned an invalid Java static method completion.";

pub(super) fn normalize(
    raw: &Value,
    request: &JavaNavigationRequest,
    snapshot_hash: &str,
) -> Result<Value, String> {
    let context = request.project_context.as_ref().ok_or(INVALID)?;
    let overlay = request.editor_overlay.as_ref().ok_or(INVALID)?;
    if raw["status"] != "ready"
        || raw["providerId"] != "java-jdt-bindings-v1"
        || raw["backend"] != "eclipse-jdt-3.44-bindings-v1"
        || raw["evidence"] != "compiler"
        || raw["contextHash"] != context.context_hash
        || raw
            .get("contextSchemaVersion")
            .is_some_and(|schema| *schema != context.context_schema_version)
        || raw
            .get("platformIdentities")
            .is_some_and(|platform| *platform != json!(context.platform_identities))
        || raw["incomplete"] != true
        || sha256(raw.get("provenanceHash")).is_none()
    {
        return Err(INVALID.into());
    }
    super::schema_validator::validate_completion_response(raw).map_err(|_| INVALID.to_string())?;
    let items = raw["items"]
        .as_array()
        .filter(|items| items.len() as u64 <= request.limit && items.len() as u64 <= LIMIT)
        .ok_or(INVALID)?;
    let items = items
        .iter()
        .map(|item| normalize_item(item, request))
        .collect::<Option<Vec<_>>>()
        .ok_or(INVALID)?;
    let mut response = result(request, "ready", "");
    response["items"] = json!(items);
    response["incomplete"] = json!(true);
    response["snapshotHash"] = json!(snapshot_hash);
    response["indexGeneration"] = raw["indexGeneration"].clone();
    response["editorOverlay"] =
        normalize_editor_overlay_authority(raw, &overlay.documents, snapshot_hash, None)?;
    Ok(response)
}

fn normalize_item(item: &Value, request: &JavaNavigationRequest) -> Option<Value> {
    let label = item["label"].as_str()?;
    let detail = item["detail"].as_str()?;
    let range = &item["replacementRange"];
    let line = request.position.line;
    let end = request.position.character;
    let start = range["start"]["character"].as_u64()?;
    if item["symbolKind"] != "method"
        || item["insertTextFormat"] != "plain-text"
        || item["insertText"] != label
        || !item["commitCharacters"].as_array()?.is_empty()
        || !item["additionalTextEdits"].as_array()?.is_empty()
        || label.is_empty()
        || label.encode_utf16().count() > 512
        || label.chars().any(|character| {
            character.is_whitespace()
                || character.is_control()
                || character.is_ascii()
                    && !(character.is_ascii_alphanumeric() || matches!(character, '_' | '$'))
        })
        || detail.is_empty()
        || detail.encode_utf16().count() > 4096
        || detail.chars().any(char::is_control)
        || range["start"]["line"].as_u64() != Some(line)
        || range["end"]["line"].as_u64() != Some(line)
        || range["end"]["character"].as_u64() != Some(end)
        || start >= end
    {
        return None;
    }
    let text = request.document.text.split('\n').nth(line as usize)?;
    let prefix = text.get(utf16_offset(text, start)?..utf16_offset(text, end)?)?;
    if !label.starts_with(prefix) {
        return None;
    }
    Some(json!({
        "label": label, "detail": detail,
        "range": { "start": { "line": line, "character": start }, "end": { "line": line, "character": end } },
    }))
}

fn utf16_offset(text: &str, position: u64) -> Option<usize> {
    let mut column = 0;
    for (offset, character) in text.char_indices() {
        if column == position {
            return Some(offset);
        }
        column += character.len_utf16() as u64;
        if column > position {
            return None;
        }
    }
    (column == position).then_some(text.len())
}
