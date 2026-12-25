//! Decode and verify the provider's proposed edits against the captured Java documents.

use super::{normalize_relative, RefactorKitLspDocument, RefactorKitLspDocumentChange, RefactorKitLspTextEdit, RefactorKitLspWorkspaceEdit, MAX_TEXT_BYTES};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use url::Url;

const MAX_EDIT_COUNT: usize = 64;
const REFUSE: &str = "RefactorKit LSP returned an unsupported or stale Java edit.";

pub(super) fn normalize_workspace_edit(
    root: &Path,
    documents: &[RefactorKitLspDocument],
    target_path: &str,
    operation: &str,
    result: &Value,
) -> Result<RefactorKitLspWorkspaceEdit, String> {
    let field_proposal = matches!(operation, "refactorkit.changeType" | "refactorkit.encapsulateField");
    let encapsulate = operation == "refactorkit.encapsulateField";
    if result.get("status").and_then(Value::as_str) != Some("PREVIEW")
        || result
            .get("refactorkitEditOwnership")
            .and_then(Value::as_str)
            != Some("client-managed")
        || result
            .get("refactorkitRollbackAvailable")
            .and_then(Value::as_bool)
            != Some(false)
        || result
            .get("refactorkitDocumentVersionsChecked")
            .and_then(Value::as_bool)
            != Some(true)
        || (field_proposal
            && (result["operation"].as_str() != operation.strip_prefix("refactorkit.")
                || result["refactorkitManagedApplyAvailable"].as_bool() != Some(false)
                || result.get("refactorkitPlanId").is_some()
                || result.get("changes").is_some()))
    {
        return Err(REFUSE.to_string());
    }
    let raw_changes = result
        .get("documentChanges")
        .and_then(Value::as_array)
        .ok_or_else(|| REFUSE.to_string())?;
    if raw_changes.is_empty() || raw_changes.len() > 8 {
        return Err(REFUSE.to_string());
    }
    let current: HashMap<_, _> = documents
        .iter()
        .map(|doc| (doc.path.as_str(), doc))
        .collect();
    let mut creates = HashMap::<String, String>::new();
    let mut changes = Vec::new();
    let mut edited = HashSet::new();
    for raw in raw_changes {
        if field_proposal && raw.get("kind").is_some() {
            return Err(REFUSE.into());
        }
        if raw.get("kind").and_then(Value::as_str) == Some("create") {
            let uri = raw
                .get("uri")
                .and_then(Value::as_str)
                .ok_or_else(|| REFUSE.to_string())?;
            let path = workspace_path_from_uri(root, uri)?;
            let options = raw.get("options");
            if options.is_some_and(|value| !value.is_object())
                || options.is_some_and(|value| {
                    ["overwrite", "ignoreIfExists"].iter().any(|key| {
                        value
                            .get(key)
                            .is_some_and(|option| option.as_bool() != Some(false))
                    })
                })
                || current.contains_key(path.as_str())
                || creates.insert(path.clone(), String::new()).is_some()
            {
                return Err(REFUSE.to_string());
            }
            let target = root.join(&path);
            if Path::new(&path).parent() != Path::new(target_path).parent() {
                return Err(REFUSE.to_string());
            }
            if target.exists() {
                return Err(
                    "The proposed Java file already exists; refresh the workspace before retrying."
                        .to_string(),
                );
            }
            let parent = target
                .parent()
                .ok_or_else(|| REFUSE.to_string())?
                .canonicalize()
                .map_err(|_| REFUSE.to_string())?;
            if !parent.starts_with(root) {
                return Err(REFUSE.to_string());
            }
            continue;
        }
        let text_document = raw.get("textDocument").ok_or_else(|| REFUSE.to_string())?;
        let uri = text_document
            .get("uri")
            .and_then(Value::as_str)
            .ok_or_else(|| REFUSE.to_string())?;
        let path = workspace_path_from_uri(root, uri)?;
        let version_value = text_document.get("version");
        let version = version_value.and_then(Value::as_i64);
        let edits = raw
            .get("edits")
            .and_then(Value::as_array)
            .ok_or_else(|| REFUSE.to_string())?;
        if edits.is_empty() || edits.len() > MAX_EDIT_COUNT || !edited.insert(path.clone()) {
            return Err(REFUSE.to_string());
        }
        let mut parsed = Vec::with_capacity(edits.len());
        for edit in edits {
            parsed.push(RefactorKitLspTextEdit {
                range: serde_json::from_value(
                    edit.get("range")
                        .cloned()
                        .ok_or_else(|| REFUSE.to_string())?,
                )
                .map_err(|_| REFUSE.to_string())?,
                new_text: edit
                    .get("newText")
                    .and_then(Value::as_str)
                    .filter(|text| text.len() <= MAX_TEXT_BYTES)
                    .ok_or_else(|| REFUSE.to_string())?
                    .to_string(),
            });
        }
        if let Some(expected) = current.get(path.as_str()) {
            if version != Some(expected.version as i64) || (!encapsulate && path != target_path) {
                return Err(REFUSE.to_string());
            }
            changes.push(RefactorKitLspDocumentChange::Edit {
                path,
                version: expected.version,
                edits: parsed,
            });
        } else if creates.contains_key(&path) && version_value.is_some_and(Value::is_null) {
            let text = apply_lsp_edits_to_empty(&parsed)?;
            creates.insert(path, text);
        } else {
            return Err(REFUSE.to_string());
        }
    }
    if changes.is_empty() {
        return Err(REFUSE.to_string());
    }
    for (path, text) in creates {
        if text.is_empty()
            || text.len() > MAX_TEXT_BYTES
            || !path.to_ascii_lowercase().ends_with(".java")
        {
            return Err(REFUSE.to_string());
        }
        changes.push(RefactorKitLspDocumentChange::Create { path, text });
    }
    let edit_count: usize = changes
        .iter()
        .map(|change| match change {
            RefactorKitLspDocumentChange::Edit { edits, .. } => edits.len(),
            RefactorKitLspDocumentChange::Create { .. } => 0,
        })
        .sum();
    match operation {
        "refactorkit.changeVisibility" | "refactorkit.changeType"
            if changes.len() == 1 && edit_count == 1 => {}
        "refactorkit.encapsulateField" if edited.contains(target_path) => {}
        "refactorkit.extractParameter" if changes.len() == 1 && edit_count == 3 => {}
        "refactorkit.extractSuperclass"
            if changes.len() == 2
                && edit_count == 2
                && changes.iter().any(|change| {
                    matches!(change, RefactorKitLspDocumentChange::Create { .. })
                }) => {}
        _ => return Err(REFUSE.to_string()),
    }
    Ok(RefactorKitLspWorkspaceEdit {
        document_changes: changes,
    })
}

fn apply_lsp_edits_to_empty(edits: &[RefactorKitLspTextEdit]) -> Result<String, String> {
    if edits.len() != 1
        || edits[0].range.start.line != 0
        || edits[0].range.start.character != 0
        || edits[0].range.end.line != 0
        || edits[0].range.end.character != 0
    {
        return Err(REFUSE.to_string());
    }
    Ok(edits[0].new_text.clone())
}

fn workspace_path_from_uri(root: &Path, raw_uri: &str) -> Result<String, String> {
    let uri = Url::parse(raw_uri).map_err(|_| REFUSE.to_string())?;
    if uri.scheme() != "file" || uri.query().is_some() || uri.fragment().is_some() {
        return Err(REFUSE.to_string());
    }
    let path = uri
        .to_file_path()
        .map_err(|_| REFUSE.to_string())?
        .normalize();
    if !path.starts_with(root) || path == root {
        return Err(REFUSE.to_string());
    }
    let relative = path.strip_prefix(root).map_err(|_| REFUSE.to_string())?;
    normalize_relative(&relative.to_string_lossy().replace('\\', "/"))
}

trait NormalizePath {
    fn normalize(&self) -> PathBuf;
}
impl NormalizePath for Path {
    fn normalize(&self) -> PathBuf {
        self.components().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn field_result(root: &Path) -> Value {
        let changed = |path, version, replacement| {
            json!({
                "textDocument": {"uri": Url::from_file_path(root.join(path)).unwrap().to_string(), "version": version},
                "edits": [{"range": {"start": {"line": 0, "character": 0},
                    "end": {"line": 0, "character": 1}}, "newText": replacement}]
            })
        };
        json!({
            "status": "PREVIEW",
            "operation": "encapsulateField",
            "refactorkitEditOwnership": "client-managed",
            "refactorkitDocumentVersionsChecked": true,
            "refactorkitManagedApplyAvailable": false,
            "refactorkitRollbackAvailable": false,
            "documentChanges": [
                changed("Reader.java", 17, "reader"),
                changed("Counter.java", 11, "counter"),
            ],
        })
    }

    #[test]
    fn accepts_captured_field_edits_in_either_order_and_refuses_contradictory_evidence() {
        let root = std::env::temp_dir().canonicalize().unwrap();
        let documents = [
            RefactorKitLspDocument { path: "Counter.java".into(), text: "counter".into(), version: 11 },
            RefactorKitLspDocument { path: "Reader.java".into(), text: "reader".into(), version: 17 },
        ];
        let decode = |evidence: &Value, documents: &[RefactorKitLspDocument]| {
            normalize_workspace_edit(&root, documents, "Counter.java", "refactorkit.encapsulateField", evidence)
        };
        let current = field_result(&root);
        assert_eq!(decode(&current, &documents).unwrap().document_changes.len(), 2);
        assert!(decode(&current, &documents[..1]).is_err());
        let mut stale_peer = current.clone();
        stale_peer["documentChanges"][0]["textDocument"]["version"] = json!(16);
        assert!(decode(&stale_peer, &documents).is_err());
        let mut duplicate_peer = current.clone();
        duplicate_peer["documentChanges"][1] = duplicate_peer["documentChanges"][0].clone();
        assert!(decode(&duplicate_peer, &documents).is_err());
        let mut missing_target = current.clone();
        missing_target["documentChanges"].as_array_mut().unwrap().pop();
        assert!(decode(&missing_target, &documents).is_err());
        let mut resource = current.clone();
        resource["documentChanges"][0]["kind"] = json!("create");
        assert!(decode(&resource, &documents).is_err());
        let mut retained = current;
        retained["refactorkitPlanId"] = json!("untrusted");
        assert!(decode(&retained, &documents).is_err());
    }
}
