use super::{text, Request, STALE};
use crate::commands::refactorkit_daemon::java_project_context::provider_qualified_context_schema;
use crate::commands::refactorkit_daemon::java_navigation::{
    digest, point, sha256, source, valid_position,
};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;

const INVALID: &str = "RefactorKit returned invalid saved Java symbol evidence.";
const MAX_RETURNED_SOURCE_BYTES: usize = 16 * 1024 * 1024;

pub(super) fn correlate(wire: &Value, request: &Request, index: u64) -> Result<(), String> {
    if wire["schemaVersion"] != 1
        || wire["kind"] != "workspaceSymbols"
        || wire["requestId"] != request.request_id
    {
        return Err(INVALID.into());
    }
    if is_refusal(wire) {
        return Ok(());
    }
    let context = &request.project_context;
    if wire["status"] != "ready"
        || wire["snapshotHash"] != context.snapshot_hash
        || wire["indexGeneration"] != index
        || wire["contextHash"] != context.context_hash
        || wire["contextSchemaVersion"] != context.context_schema_version
        || wire["platformIdentities"] != json!(context.platform_identities)
    {
        return Err(INVALID.into());
    }
    Ok(())
}

pub(super) fn is_refusal(wire: &Value) -> bool {
    wire["status"] == "refused"
        && wire.get("items").is_none()
        && wire["error"]["code"]
            .as_str()
            .is_some_and(|code| text(code, 128))
}

pub(super) fn refusal_message(wire: &Value) -> &'static str {
    match wire["error"]["code"].as_str() {
        Some("intelligence.indexStale" | "intelligence.snapshotStale" | "java.context.snapshotStale"
            | "java.context.contextStale" | "java.context.sourceSetUnavailable") => STALE,
        Some("java.savedWorkspaceSymbols.analysisIncomplete") => "Compiler analysis is incomplete for this source set. Resolve source errors or missing dependencies and search again.",
        Some("java.savedWorkspaceSymbols.scopeUnsupported") => "This Java source set is outside the provider's saved-symbol support.",
        _ => "RefactorKit refused the saved Java symbol search.",
    }
}

struct Capture<'a> {
    root: &'a Path,
    source_set: &'a Value,
    files: HashMap<String, (String, String)>,
    bytes: usize,
}

impl Capture<'_> {
    fn file(&mut self, path: &str, scope_path: &str) -> Result<&(String, String), String> {
        use std::collections::hash_map::Entry;
        match self.files.entry(path.to_owned()) {
            Entry::Occupied(entry) => Ok(entry.into_mut()),
            Entry::Vacant(entry) => {
                let under_root = self.source_set["sourceRoots"]
                    .as_array()
                    .is_some_and(|roots| {
                        roots.iter().filter_map(Value::as_str).any(|root| {
                            root == "." || Path::new(scope_path).starts_with(root.trim_end_matches('/'))
                        })
                    });
                if !path.ends_with(".java") || !under_root {
                    return Err(INVALID.into());
                }
                let saved = source(self.root, path)?;
                self.bytes += saved.len();
                if self.bytes > MAX_RETURNED_SOURCE_BYTES {
                    return Err("The matched Java source files exceed the search read limit. Narrow the query.".into());
                }
                let sha = digest(saved.as_bytes());
                Ok(entry.insert((saved, sha)))
            }
        }
    }
}

fn item_location(
    item: &Value,
    capture: &mut Capture<'_>,
    request: &Request,
) -> Result<Value, String> {
    let path = item["location"]["path"].as_str().ok_or(INVALID)?;
    let range = &item["location"]["range"];
    let start = point(&range["start"])?;
    let end = point(&range["end"])?;
    let context = &request.project_context;
    let project = &context.project_path;
    let full_path = if project.is_empty() || project == "." {
        path.to_owned()
    } else {
        format!("{project}/{path}")
    };
    let scope_path = if provider_qualified_context_schema(&context.context_schema_version) {
        &full_path
    } else {
        path
    };
    let (source, saved_digest) = capture.file(path, scope_path)?;
    if (start.line, start.character) >= (end.line, end.character)
        || !valid_position(source, &start)
        || !valid_position(source, &end)
        || sha256(item.get("contentSha256")) != Some(saved_digest.as_str())
    {
        return Err(INVALID.into());
    }
    Ok(json!({"path": full_path, "range": range, "contentSha256": saved_digest}))
}

pub(super) fn project(
    wire: &Value,
    request: &Request,
    root: &Path,
    set: &Value,
) -> Result<Value, String> {
    let authority = &wire["sourceAuthority"];
    let proof = &authority["javaSavedWorkspaceSymbols"];
    let provenance = sha256(proof.get("provenanceHash")).ok_or(INVALID)?;
    if authority["kind"] != "saved-snapshot"
        || proof["scopeAnalysisComplete"] != true
        || proof["providerId"] != request.scope.provider_id
        || proof["moduleId"] != request.scope.module_id
        || proof["sourceSetId"] != request.scope.source_set_id
        || proof["sourceSetKind"] != set["kind"]
        || wire["coverage"] != "declarations"
        || wire["missingProviderLanguages"] != json!([])
    {
        return Err(INVALID.into());
    }
    let items = wire["items"].as_array().ok_or(INVALID)?;
    let returned = items.len() as u64;
    let total = wire["total"].as_u64().ok_or(INVALID)?;
    if returned > request.limit
        || returned > total
        || wire["returned"] != returned
        || wire["truncated"] != (total > returned)
    {
        return Err(INVALID.into());
    }
    let mut ids = HashSet::new();
    let mut capture = Capture {
        root,
        source_set: set,
        files: HashMap::new(),
        bytes: 0,
    };
    let symbols = items
        .iter()
        .map(|item| {
            let id = item["id"]
                .as_str()
                .filter(|id| text(id, 4096))
                .ok_or(INVALID)?;
            let name = item["name"]
                .as_str()
                .filter(|name| text(name, 1024))
                .ok_or(INVALID)?;
            let kind = item["symbolKind"]
                .as_str()
                .filter(|kind| text(kind, 64))
                .ok_or(INVALID)?;
            if item["languageId"] != "java"
                || item["providerId"] != "java-jdt-bindings-v1"
                || item["evidence"] != "compiler"
                || item["completeness"] != "semantic"
                || item["provenanceHash"] != provenance
                || !ids.insert(id)
            {
                return Err(INVALID.to_owned());
            }
            let location = item_location(item, &mut capture, request)?;
            Ok(json!({"id": id, "name": name, "kind": kind, "location": location}))
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok(
        json!({"snapshotHash": wire["snapshotHash"], "contextHash": wire["contextHash"],
        "scope": request.scope, "sourceSetKind": set["kind"], "indexGeneration": wire["indexGeneration"],
        "provenanceHash": provenance, "coverage": "declarations", "total": total,
        "truncated": total > returned, "symbols": symbols}),
    )
}
