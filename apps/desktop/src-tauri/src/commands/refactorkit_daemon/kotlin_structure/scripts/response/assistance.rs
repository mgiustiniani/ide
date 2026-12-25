//! Validation of completions, signatures, hints and hover text.
use serde_json::{json, Value};

use super::super::super::{
    draft_parameter_hints, inferred_type_hints, normalize_kotlin_completion,
    normalize_kotlin_signature_help, output_range, KotlinEditorReadError, LineRange, Position,
};
use super::{script_range, INVALID_SCRIPT_ANALYSIS};

pub(super) fn completion(
    result: &Value,
    text: &str,
    position: &Position,
    response: &mut Value,
) -> Result<(), KotlinEditorReadError> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    normalize_kotlin_completion(result, response, |range, label, new_text| {
        let range = script_range(text, range, false).map_err(|_| invalid)?;
        if range.start.line != position.line
            || range.end.line != position.line
            || range.end.character != position.character
            || !label.chars().all(|ch| ch == '_' || ch.is_alphanumeric())
            || (new_text != label
                && new_text.strip_suffix("()") != Some(label)
                && new_text.strip_suffix(" = ") != Some(label))
        {
            return Err(invalid);
        }
        let line = text
            .split('\n')
            .nth(position.line as usize)
            .ok_or(invalid)?;
        let length = (range.end.character - range.start.character) as usize;
        if length == 0 {
            let preceding = line.encode_utf16().take(position.character as usize);
            let anchored = if new_text.strip_suffix(" = ") == Some(label) {
                let non_space =
                    |unit: &u16| !char::from_u32(u32::from(*unit)).is_some_and(char::is_whitespace);
                let delimiter = preceding.filter(non_space).last().or_else(|| {
                    text.split('\n')
                        .take(position.line as usize)
                        .filter_map(|row| row.encode_utf16().filter(non_space).last())
                        .last()
                });
                delimiter.is_some_and(|unit| unit == u16::from(b'(') || unit == u16::from(b','))
            } else {
                preceding.last() == Some(u16::from(b'.'))
            };
            if !anchored {
                return Err(invalid);
            }
        }
        let prefix = line
            .encode_utf16()
            .skip(range.start.character as usize)
            .take(length);
        if label.encode_utf16().count() < length || !prefix.eq(label.encode_utf16().take(length)) {
            return Err(invalid);
        }
        Ok(())
    })?;
    Ok(())
}

pub(super) fn parameter_hints(
    result: &Value,
    text: &str,
    lines: LineRange,
    response: &mut Value,
) -> Result<(), KotlinEditorReadError> {
    response["parameterHintLines"] = json!(lines);
    response["parameterHints"] = draft_parameter_hints(result, text, Some(lines))?;
    if let Some(hints) = inferred_type_hints(result, text, lines)? {
        response["inferredTypeHints"] = hints;
    }
    response["symbols"] = json!([]);
    response["truncated"] = json!(false);
    Ok(())
}

pub(super) fn signature_help(
    result: &Value,
    response: &mut Value,
) -> Result<(), KotlinEditorReadError> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    let signatures = result["signatures"].as_array().ok_or(invalid)?;
    if result["activeSignature"] != 0
        || signatures.is_empty()
        || signatures.len() > 8
        || signatures.len() > 1
            && signatures
                .iter()
                .any(|row| row["activeParameter"].as_u64().is_none())
    {
        return Err(invalid.into());
    }
    normalize_kotlin_signature_help(result, response)?;
    Ok(())
}

pub(super) fn hover(
    result: &Value,
    text: &str,
    position: &Position,
    response: &mut Value,
) -> Result<(), KotlinEditorReadError> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    let hover = &result["hover"];
    let range = script_range(text, &hover["range"], true)?;
    let cursor = (position.line, position.character);
    if cursor < (range.start.line, range.start.character)
        || cursor >= (range.end.line, range.end.character)
    {
        return Err(invalid.into());
    }
    let label = hover["text"]
        .as_str()
        .filter(|label| !label.trim().is_empty() && label.len() <= 4096)
        .ok_or(invalid)?;
    response["text"] = json!(label);
    response["range"] = output_range(range);
    Ok(())
}
