//! Navigation evidence and locations in the captured script.
use std::collections::BTreeSet;

use serde_json::{json, Value};

use super::super::super::{
    definition_range_matches_name, kotlin_binding_name, output_range, KotlinEditorReadError,
    Request, MAX_REFERENCES,
};
use super::{script_range, INVALID_SCRIPT_ANALYSIS};

fn checked_script_navigation_location(
    request_path: &str,
    path: &str,
    text: &str,
    location: &Value,
    name: &str,
) -> Result<Value, String> {
    let range = script_range(text, &location["range"], true)?;
    if location["path"] != path
        || (!definition_range_matches_name(text, &range.start, &range.end, name)
            && !definition_range_matches_name(text, &range.start, &range.end, &format!("`{name}`")))
    {
        return Err(INVALID_SCRIPT_ANALYSIS.into());
    }
    Ok(json!({"path": request_path, "range": output_range(range)}))
}

fn checked_script_declaration(
    request: &Request,
    document: &Value,
    text: &str,
    declaration: &Value,
) -> Result<Value, String> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    let path = document["path"].as_str().ok_or(invalid)?;
    let name = declaration["name"]
        .as_str()
        .filter(|name| kotlin_binding_name(name))
        .ok_or(invalid)?;
    if !declaration["id"]
        .as_str()
        .is_some_and(|id| !id.is_empty() && id.len() <= 4096)
        || declaration["contentSha256"] != document["contentSha256"]
    {
        return Err(invalid.into());
    }
    let mut result = checked_script_navigation_location(
        &request.path,
        path,
        text,
        &declaration["location"],
        name,
    )?;
    result["name"] = json!(name);
    Ok(result)
}

fn script_navigation_items<'a>(
    result: &'a Value,
    scope: &str,
) -> Result<(&'a [Value], bool), String> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    let items = result["items"]
        .as_array()
        .filter(|items| items.len() <= MAX_REFERENCES)
        .ok_or(invalid)?;
    let total = result["total"].as_u64().ok_or(invalid)?;
    let truncated = total > items.len() as u64;
    if result["scope"] != scope
        || result["complete"] != false
        || result["scopeComplete"] != !truncated
        || result["truncated"] != truncated
        || result["returned"] != items.len()
        || items.len() as u64 != total.min(MAX_REFERENCES as u64)
    {
        return Err(invalid.into());
    }
    Ok((items, !truncated))
}

pub(in super::super::super) fn normalize_script_call_hierarchy(
    request: &Request,
    source: &Value,
    draft: Option<(&str, u64)>,
    incoming: &Value,
    outgoing: &Value,
) -> Result<Value, String> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    if incoming["scriptContextHash"] != outgoing["scriptContextHash"]
        || incoming["root"] != outgoing["root"]
    {
        return Err(invalid.into());
    }
    let text = draft.map(|(text, _)| text).unwrap_or(&request.text);
    let document = if draft.is_some() {
        &source["documents"][0]
    } else {
        source
    };
    let path = document["path"].as_str().ok_or(invalid)?;
    let hash = &document["contentSha256"];
    let checked_declaration =
        |declaration: &Value| checked_script_declaration(request, document, text, declaration);
    let root = checked_declaration(&incoming["root"])?;
    let root_name = root["name"].as_str().ok_or(invalid)?;
    let entries = |result: &Value, direction: &str| {
        let (items, scope_complete) =
            script_navigation_items(result, "same-script-kotlin-direct-calls")?;
        if result["direction"] != direction {
            return Err(invalid.into());
        }
        let mut declaration_ids = BTreeSet::new();
        let mut site_positions = BTreeSet::new();
        let mut output = Vec::with_capacity(items.len());
        for item in items {
            let method = &item["method"];
            let mut entry = checked_declaration(method)?;
            let id = method["id"].as_str().ok_or(invalid)?;
            if !declaration_ids.insert(id) {
                return Err(invalid.into());
            }
            let name = if direction == "incoming" {
                root_name
            } else {
                entry["name"].as_str().ok_or(invalid)?
            };
            let sites = item["callSites"]
                .as_array()
                .filter(|sites| !sites.is_empty())
                .ok_or(invalid)?;
            let mut call_sites = Vec::with_capacity(sites.len());
            for site in sites {
                let location =
                    checked_script_navigation_location(&request.path, path, text, site, name)?;
                let start = &location["range"]["start"];
                let line = start["line"].as_u64().ok_or(invalid)?;
                let character = start["character"].as_u64().ok_or(invalid)?;
                if site["contentSha256"] != *hash || !site_positions.insert((line, character)) {
                    return Err(invalid.into());
                }
                call_sites.push(location);
            }
            entry["callSites"] = json!(call_sites);
            output.push(entry);
        }
        Ok::<_, String>((output, scope_complete))
    };
    let (callers, incoming_complete) = entries(incoming, "incoming")?;
    let (callees, outgoing_complete) = entries(outgoing, "outgoing")?;
    let mut response = json!({
        "requestId": request.request_id, "path": request.path, "root": root,
        "scopeComplete": incoming_complete && outgoing_complete, "callers": callers, "callees": callees,
        "savedFiles": {},
    });
    if let Some((_, version)) = draft {
        response["kind"] = json!("callHierarchy");
        response["version"] = json!(version);
        response["draftVersions"] = json!({(&request.path): version});
    } else {
        response["savedFiles"] = json!({(&request.path): text});
    }
    Ok(response)
}

pub(super) fn type_relationships(
    result: &Value,
    request: &Request,
    document: &Value,
    text: &str,
    draft_version: Option<u64>,
    implementations: bool,
    response: &mut Value,
) -> Result<(), KotlinEditorReadError> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    let scope = if implementations {
        "same-script-kotlin-direct-implementations"
    } else {
        "same-script-kotlin-type-hierarchy"
    };
    let (items, scope_complete) = script_navigation_items(result, scope)?;
    if !implementations && result["direction"] != "both" {
        return Err(invalid.into());
    }
    let root = checked_script_declaration(request, document, text, &result["root"])?;
    let mut ids = BTreeSet::new();
    ids.insert(result["root"]["id"].as_str().ok_or(invalid)?);
    let mut primary = Vec::with_capacity(items.len());
    let mut subtypes = Vec::new();
    for item in items {
        let group = match (implementations, item["relation"].as_str()) {
            (true, Some("concreteType")) | (false, Some("supertype")) => &mut primary,
            (false, Some("subtype")) => &mut subtypes,
            _ => return Err(invalid.into()),
        };
        let symbol = &item["symbol"];
        if !ids.insert(symbol["id"].as_str().ok_or(invalid)?) {
            return Err(invalid.into());
        }
        group.push(checked_script_declaration(request, document, text, symbol)?);
    }
    response["scopeComplete"] = json!(scope_complete);
    response["savedFiles"] = json!({});
    if let Some(version) = draft_version {
        response["draftVersions"] = json!({(&request.path): version});
    } else {
        response["savedFiles"] = json!({(&request.path): text});
    }
    if implementations {
        response["rootName"] = root["name"].clone();
        response["implementations"] = json!(primary);
    } else {
        response["root"] = root;
        response["supertypes"] = json!(primary);
        response["subtypes"] = json!(subtypes);
    }
    Ok(())
}

pub(super) fn references(
    result: &Value,
    request: &Request,
    document: &Value,
    text: &str,
    draft_version: Option<u64>,
    response: &mut Value,
) -> Result<(), KotlinEditorReadError> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    let rows = result["references"]
        .as_array()
        .filter(|rows| rows.len() <= MAX_REFERENCES)
        .ok_or(invalid)?;
    let total = result["total"].as_u64().ok_or(invalid)?;
    let truncated = total > rows.len() as u64;
    let coverage = result["coverage"]
        .as_str()
        .filter(|coverage| {
            matches!(
                *coverage,
                "same-script-kotlin-direct-calls"
                    | "same-script-kotlin-property-accesses"
                    | "same-script-kotlin-parameter-references"
                    | "same-script-kotlin-type-references"
            )
        })
        .ok_or(invalid)?;
    if result["complete"] != false
        || result["returned"] != rows.len()
        || result["truncated"] != truncated
        || rows.len() as u64 != total.min(MAX_REFERENCES as u64)
    {
        return Err(invalid.into());
    }
    let path = document["path"].as_str().ok_or(invalid)?;
    let hashes = if rows.is_empty() {
        json!({})
    } else {
        json!({(path): document["contentSha256"]})
    };
    if result["referenceContentSha256"] != hashes {
        return Err(invalid.into());
    }
    let includes_callable = match result.get("includesCallableReferences") {
        None => false,
        Some(Value::Bool(true)) => true,
        _ => return Err(invalid.into()),
    };
    let mut spans = BTreeSet::new();
    let mut has_callable_site = false;
    let mut references = Vec::with_capacity(rows.len());
    for row in rows {
        let range = script_range(text, &row["range"], true)?;
        if row["path"] != path
            || range.start.line != range.end.line
            || !spans.insert((range.start.line, range.start.character, range.end.character))
        {
            return Err(invalid.into());
        }
        let mut reference = json!({"path": request.path, "range": output_range(range)});
        match row.get("accessKind") {
            None => {}
            Some(kind) if kind == "callable-reference" && includes_callable => {
                reference["accessKind"] = kind.clone();
                has_callable_site = true;
            }
            _ => return Err(invalid.into()),
        }
        references.push(reference);
    }
    if includes_callable && !truncated && !has_callable_site {
        return Err(invalid.into());
    }
    if includes_callable {
        response["scriptIncludesCallableReferences"] = json!(true);
    }
    response["scriptCoverage"] = json!(coverage);
    response["references"] = json!(references);
    response["total"] = json!(total);
    response["truncated"] = json!(truncated);
    response["complete"] = json!(false);
    response["savedFiles"] = if draft_version.is_none() && !rows.is_empty() {
        json!({(&request.path): text})
    } else {
        json!({})
    };
    if let Some(version) = draft_version {
        response["draftVersions"] = if rows.is_empty() {
            json!({})
        } else {
            json!({(&request.path): version})
        };
    }
    Ok(())
}

pub(super) fn definition(
    result: &Value,
    request: &Request,
    document: &Value,
    text: &str,
    draft_version: Option<u64>,
    response: &mut Value,
) -> Result<(), KotlinEditorReadError> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    let path = document["path"].as_str().ok_or(invalid)?;
    let destinations = result["locations"]
        .as_array()
        .filter(|rows| rows.len() == 1)
        .ok_or(invalid)?;
    let location = &destinations[0];
    if location["path"] != path
        || result["definitionContentSha256"] != json!({(path): document["contentSha256"]})
    {
        return Err(invalid.into());
    }
    let range = script_range(text, &location["range"], true)?;
    if let Some(target) = result.get("definitionTargetKind") {
        if !matches!(target.as_str(), Some("class" | "interface" | "object"))
            || range.start.line != range.end.line
        {
            return Err(invalid.into());
        }
    }
    response["location"] = json!({"path": request.path, "range": output_range(range)});
    if let Some(version) = draft_version {
        response["location"]["version"] = json!(version);
    }
    Ok(())
}
