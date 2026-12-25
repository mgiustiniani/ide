//! Validation and projection of script replies for the editor.
use std::collections::BTreeMap;

use serde_json::{json, Value};

use super::super::{
    checked_formatted_text, checked_source_range, definition_range_matches_name, hash,
    kotlin_buffer_format_refusal, output_range, KotlinEditorReadError, KotlinExpressionRange,
    LineRange, Request,
};
use super::ScriptQuery;

mod assistance;
mod navigation;

pub(in super::super) use navigation::normalize_script_call_hierarchy;

fn script_range(
    text: &str,
    value: &Value,
    require_nonempty: bool,
) -> Result<KotlinExpressionRange, String> {
    checked_source_range(text, value, require_nonempty)
        .ok_or_else(|| INVALID_SCRIPT_ANALYSIS.into())
}

pub(in super::super) fn validate_standalone_script_response(
    result: &Value,
    request_id: &str,
    kind: &str,
    host: &str,
    source: &Value,
    snapshot: &Value,
) -> Result<(), KotlinEditorReadError> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    if result["schemaVersion"] != 1 || result["requestId"] != request_id || result["kind"] != kind {
        return Err(invalid.into());
    }
    if result["status"] == "refused" {
        return Err(match result["error"]["code"].as_str() {
            Some("kotlin.scriptAuthorityStale") => "The saved Kotlin script changed. Reload it and retry.",
            Some("kotlin.scriptOverlayStale") => "The Kotlin script draft changed. Check the current buffer again.",
            Some("kotlin.scriptGradleDslUnsupported") => "Kotlin script analysis is unavailable for Gradle Kotlin DSL files.",
            Some("kotlin.scriptDirectiveUnsupported") => "Kotlin script analysis is unavailable for scripts with external dependencies or directives.",
            Some("kotlin.scriptHostUnsupported") => "Kotlin script analysis requires a supported standalone script.",
            Some("kotlin.scriptDefinitionUnavailable") => "No local declaration could be verified at the Kotlin script cursor.",
            Some("kotlin.scriptReferencesUnavailable") => "Select a function, property or type declared in this Kotlin script, or a resolved use of it.",
            Some("kotlin.scriptCallHierarchyUnavailable") => "Kotlin call hierarchy requires a locally resolved function in a script the compiler can analyze.",
            Some("kotlin.scriptImplementationsUnavailable") => "Kotlin implementations require a resolved declaration in this script.",
            Some("kotlin.scriptTypeHierarchyUnavailable") => "Kotlin type hierarchy requires a resolved declaration in this script.",
            Some("kotlin.scriptOutlineUnavailable") => "The Kotlin compiler could not verify this script's declarations.",
            Some("kotlin.scriptHoverUnavailable") => "No local binding could be verified at the Kotlin script cursor.",
            Some("kotlin.scriptCompletionUnavailable") => "No local Kotlin script completion could be verified.",
            Some("kotlin.scriptSignatureHelpUnavailable") => "No local Kotlin script signature could be verified.",
            Some("kotlin.scriptParameterHintsUnavailable") => "The Kotlin script parameter hints could not be verified.",
            Some("kotlin.scriptToolchainUnavailable") => {
                if result["host"] != host || result["snapshotHash"] != *snapshot {
                    return Err(invalid.into());
                }
                return Err(KotlinEditorReadError::SettingsRequired {
                    code: "kotlin.scriptToolchainRequired",
                    message: "RefactorKit could not use the configured JDK and compiler for this Kotlin script. Check both settings.".into(),
                });
            }
            code if kind == "format" => return Err(kotlin_buffer_format_refusal(code)),
            _ => "RefactorKit could not analyze this saved Kotlin script.",
        }.into());
    }
    let analysis_mode = match (kind, host) {
        ("format", _) => "ktlint-kotlin-syntax",
        ("diagnostics", "gradle-kotlin-dsl") => "kotlin-psi-syntax-only",
        _ => "k2-psi-frontend-only",
    };
    if result["status"] != "ready"
        || result["host"] != host
        || result["snapshotHash"] != *snapshot
        || result["sourceAuthority"] != *source
        || result["analysisMode"] != analysis_mode
        || !hash(&result["scriptContextHash"])
    {
        return Err(invalid.into());
    }

    Ok(())
}

pub(in super::super) const INVALID_SCRIPT_ANALYSIS: &str =
    "RefactorKit returned invalid Kotlin script analysis.";

pub(in super::super) fn normalize_standalone_script(
    result: &Value,
    request: &Request,
    query: ScriptQuery<'_>,
    source: &Value,
    snapshot: &Value,
    draft: Option<(&str, u64)>,
) -> Result<Value, KotlinEditorReadError> {
    let (kind, _, _, _) = query.parameters(&request.path);
    validate_standalone_script_response(
        result,
        &request.request_id,
        kind,
        query.host(&request.path),
        source,
        snapshot,
    )?;
    let text = draft.map(|(text, _)| text).unwrap_or(&request.text);
    let mut response = json!({"requestId": request.request_id, "path": request.path});
    if let Some((_, version)) = draft {
        response["kind"] = json!(kind);
        response["version"] = json!(version);
    }
    let document = if draft.is_some() {
        &source["documents"][0]
    } else {
        source
    };
    let draft_version = draft.map(|(_, version)| version);
    match query {
        ScriptQuery::Diagnostics => diagnostics(result, text, draft_version, &mut response)?,
        ScriptQuery::Format(lines) => {
            format(result, document, text, lines, draft_version, &mut response)?
        }
        ScriptQuery::Definition(_) => navigation::definition(
            result,
            request,
            document,
            text,
            draft_version,
            &mut response,
        )?,
        ScriptQuery::References(_) => navigation::references(
            result,
            request,
            document,
            text,
            draft_version,
            &mut response,
        )?,
        ScriptQuery::Implementations(_) | ScriptQuery::TypeHierarchy(_) => {
            let implementations = matches!(query, ScriptQuery::Implementations(_));
            navigation::type_relationships(
                result,
                request,
                document,
                text,
                draft_version,
                implementations,
                &mut response,
            )?;
        }
        ScriptQuery::Outline {
            include_types,
            include_nested_types,
        } => {
            outline(
                result,
                text,
                include_types,
                include_nested_types,
                &mut response,
            )?;
        }
        ScriptQuery::Hover(position) => {
            assistance::hover(result, text, position, &mut response)?;
            response["kind"] = json!(kind);
        }
        ScriptQuery::Completion(position) => {
            assistance::completion(result, text, position, &mut response)?;
            response["kind"] = json!(kind);
        }
        ScriptQuery::SignatureHelp(_) => {
            assistance::signature_help(result, &mut response)?;
            response["kind"] = json!(kind);
        }
        ScriptQuery::ParameterHints(lines) => {
            assistance::parameter_hints(result, text, lines, &mut response)?
        }
        ScriptQuery::CallHierarchy(_) => return Err(INVALID_SCRIPT_ANALYSIS.into()),
    }
    Ok(response)
}

fn format(
    result: &Value,
    document: &Value,
    text: &str,
    lines: Option<LineRange>,
    draft_version: Option<u64>,
    response: &mut Value,
) -> Result<(), KotlinEditorReadError> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    if draft_version.is_none()
        || result["path"] != document["path"]
        || result["writeAuthority"] != "editor-buffer"
    {
        return Err(invalid.into());
    }
    response["formattedText"] = json!(checked_formatted_text(result, text, lines, invalid)?);
    Ok(())
}

fn outline(
    result: &Value,
    text: &str,
    include_types: bool,
    include_nested_types: bool,
    response: &mut Value,
) -> Result<(), KotlinEditorReadError> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    let rows = result["symbols"]
        .as_array()
        .filter(|rows| rows.len() <= 500)
        .ok_or(invalid)?;
    let mut symbols = Vec::with_capacity(rows.len());
    let mut containers: BTreeMap<_, String> = BTreeMap::new();
    let mut last_start = None;
    for row in rows {
        let name = row["name"]
            .as_str()
            .filter(|name| {
                !name.is_empty() && name.len() <= 512 && !name.chars().any(char::is_control)
            })
            .ok_or(invalid)?;
        let declaration = match row["kind"].as_str() {
            Some(kind @ ("function" | "property")) => kind,
            Some(kind @ ("class" | "interface")) if include_types => kind,
            Some("object") if include_nested_types => "object",
            _ => return Err(invalid.into()),
        };
        let range = script_range(text, &row["range"], true)?;
        let start = (range.start.line, range.start.character);
        if last_start.is_some_and(|previous| previous >= start) {
            return Err(invalid.into());
        }
        last_start = Some(start);
        if !definition_range_matches_name(text, &range.start, &range.end, name)
            && !definition_range_matches_name(text, &range.start, &range.end, &format!("`{name}`"))
        {
            return Err(invalid.into());
        }
        let is_container = matches!(declaration, "class" | "interface" | "object");
        let key = (start.0, start.1, range.end.line, range.end.character);
        let mut symbol = json!({"name":name,"kind":declaration,"range":output_range(range)});
        if is_container {
            let qualified = if let Some(container) = row.get("containerRange") {
                if !include_nested_types {
                    return Err(invalid.into());
                }
                let owner = script_range(text, container, true)?;
                let owner_key = (
                    owner.start.line,
                    owner.start.character,
                    owner.end.line,
                    owner.end.character,
                );
                let owner_name = containers.get(&owner_key).ok_or(invalid)?;
                let qualified = format!("{owner_name}.{name}");
                symbol["qualifiedName"] = json!(qualified);
                qualified
            } else {
                name.to_owned()
            };
            containers.insert(key, qualified);
        } else if row.get("containerRange").is_some() {
            return Err(invalid.into());
        }
        symbols.push(symbol);
    }
    response["symbols"] = json!(symbols);
    response["truncated"] = json!(result["truncated"].as_bool().ok_or(invalid)?);
    Ok(())
}

fn diagnostics(
    result: &Value,
    text: &str,
    draft_version: Option<u64>,
    response: &mut Value,
) -> Result<(), KotlinEditorReadError> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    let diagnostic_source = if result["analysisMode"] == "kotlin-psi-syntax-only" {
        response["analysisMode"] = json!("syntax-only");
        "Gradle script syntax"
    } else {
        "Kotlin compiler"
    };
    let rows = result["diagnostics"]
        .as_array()
        .filter(|rows| rows.len() <= 2000)
        .ok_or(invalid)?;
    let mut diagnostics = Vec::with_capacity(rows.len());
    for row in rows {
        let severity = match row["severity"].as_str() {
            Some("error") => "error",
            Some("warning") => "warning",
            Some("info" | "information") => "information",
            Some("hint") => "hint",
            _ => return Err(invalid.into()),
        };
        let message = row["message"]
            .as_str()
            .filter(|text| !text.is_empty() && text.len() <= 4096)
            .ok_or(invalid)?;
        let code = row["code"]
            .as_str()
            .filter(|text| !text.is_empty() && text.len() <= 128)
            .ok_or(invalid)?;
        if let Some(range) = row.get("range") {
            diagnostics.push(json!({"source":diagnostic_source, "range":output_range(script_range(text, range, false)?),
                                     "severity":severity, "message":message, "code":code}));
        }
    }
    response["otherDiagnostics"] = json!(rows.len() - diagnostics.len());
    response["diagnostics"] = json!(diagnostics);
    if draft_version.is_some() {
        response["total"] = json!(rows.len());
        response["truncated"] = json!(false);
    }
    Ok(())
}
