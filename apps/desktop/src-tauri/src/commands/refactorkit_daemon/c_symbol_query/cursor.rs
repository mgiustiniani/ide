//! Saved compiler-position requests and their source-bound responses.
use std::collections::BTreeSet;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::projection::{self, Location, Point, ResultProjection, INVALID, RESULT_LIMIT};
use super::{Operation, QuerySession, SavedSnapshot, QUERY_TIMEOUT, STALE};

pub(super) const METHOD: &str = "intelligence.query";
pub(super) const FEATURE: &str = "cSavedCompilerPositionNavigationV1";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct CursorSource {
    pub(super) path: String,
    pub(super) position: Point,
    pub(super) text: String,
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct CursorAuthority {
    path: String,
    position: Point,
    sha256: String,
    symbol: String,
    snapshot_hash: String,
    compilation_context_hash: String,
}

struct Binding {
    path: String,
    position: Point,
    sha256: String,
}

fn sha256(content: &str) -> String {
    format!("{:x}", Sha256::digest(content.as_bytes()))
}

impl Binding {
    fn new(root: &Path, source: CursorSource) -> Result<Self, String> {
        let captured = projection::read_source(root, &source.path)?;
        if captured != source.text {
            return Err(STALE.to_owned());
        }
        projection::check_point(&captured, &source.position)?;
        Ok(Self {
            path: source.path,
            position: source.position,
            sha256: sha256(&captured),
        })
    }

    fn from_selection(selected: &CursorAuthority) -> Self {
        Self {
            path: selected.path.clone(),
            position: selected.position.clone(),
            sha256: selected.sha256.clone(),
        }
    }

    fn check(&self, root: &Path) -> Result<(), String> {
        let text = projection::read_source(root, &self.path)?;
        if sha256(&text) != self.sha256 {
            return Err(STALE.to_owned());
        }
        projection::check_point(&text, &self.position)
    }
}

pub(super) fn query(
    session: &mut QuerySession<'_>,
    root: &Path,
    snapshot: &SavedSnapshot,
    request_id: &str,
    operation: Operation,
    mut arguments: Value,
    parallel: bool,
) -> Result<ResultProjection, String> {
    let (kind, binding, target) = match operation {
        Operation::DefinitionAtCursor { source } => {
            ("definition", Binding::new(root, source)?, None)
        }
        Operation::ReferencesAtCursor { source } => {
            ("references", Binding::new(root, source)?, None)
        }
        Operation::OpenCursorReference { selected, location } => {
            if selected.snapshot_hash != snapshot.hash {
                return Err(STALE.to_owned());
            }
            (
                "references",
                Binding::from_selection(&selected),
                Some((selected, location)),
            )
        }
        Operation::OpenCursorDefinition { selected, location } => {
            if selected.snapshot_hash != snapshot.hash {
                return Err(STALE.to_owned());
            }
            (
                "definition",
                Binding::from_selection(&selected),
                Some((selected, location)),
            )
        }
        _ => return Err(INVALID.to_owned()),
    };
    if projection::workspace_file(root, &binding.path)? != binding.path {
        return Err(INVALID.to_owned());
    }
    binding.check(root)?;
    prepare_arguments(&mut arguments, snapshot, &binding, request_id, kind)?;
    if kind == "references" && target.is_none() && parallel {
        return reference_family(session, root, snapshot, request_id, &binding, arguments);
    }

    let response = session.call(METHOD, arguments, QUERY_TIMEOUT)?;
    let (authority, locations) = decode(root, snapshot, request_id, kind, &binding, &response)?;
    binding.check(root)?;

    if let Some((selected, location)) = target {
        if authority != selected || !locations.contains(&location) {
            return Err(STALE.to_owned());
        }
        return session.location_for_open(root, &snapshot.hash, location);
    }
    if kind == "definition" {
        return session.location_for_open(
            root,
            &snapshot.hash,
            locations.into_iter().next().ok_or(INVALID)?,
        );
    }
    Ok(ResultProjection::CursorReferences {
        locations,
        authority,
        definition: None,
    })
}

fn prepare_arguments(
    arguments: &mut Value,
    snapshot: &SavedSnapshot,
    binding: &Binding,
    request_id: &str,
    kind: &str,
) -> Result<(), String> {
    let index_generation = snapshot.index_generation.ok_or(INVALID)?;
    arguments["requestId"] = json!(request_id);
    arguments["kind"] = json!(kind);
    arguments["path"] = json!(binding.path);
    arguments["position"] = json!(binding.position);
    arguments["sourceAuthority"] = json!({"kind":"saved-snapshot"});
    arguments["expectedSnapshotHash"] = json!(snapshot.hash);
    arguments["expectedIndexGeneration"] = json!(index_generation);
    arguments["cSavedPosition"] = json!({"expectedSourceSha256":binding.sha256});
    arguments["priority"] = json!("interactive");
    arguments["limit"] = json!(RESULT_LIMIT);
    arguments["includeDeclaration"] = json!(false);
    Ok(())
}

fn reference_family(
    session: &mut QuerySession<'_>,
    root: &Path,
    snapshot: &SavedSnapshot,
    request_id: &str,
    binding: &Binding,
    mut references: Value,
) -> Result<ResultProjection, String> {
    let definition_id = format!("{request_id}:definition");
    references["parallelCSavedPosition"] = json!(true);
    let mut definition = references.clone();
    definition["requestId"] = json!(definition_id);
    definition["kind"] = json!("definition");

    let [references, definition] = session.cursor_pair([references, definition])?;
    let (authority, locations) = decode(
        root,
        snapshot,
        request_id,
        "references",
        binding,
        &references,
    )?;
    let (definition_authority, declarations) = decode(
        root,
        snapshot,
        &definition_id,
        "definition",
        binding,
        &definition,
    )?;
    if authority != definition_authority {
        return Err(INVALID.to_owned());
    }
    binding.check(root)?;
    Ok(ResultProjection::CursorReferences {
        locations,
        authority,
        definition: Some(declarations.into_iter().next().ok_or(INVALID)?),
    })
}

fn decode(
    root: &Path,
    snapshot: &SavedSnapshot,
    request_id: &str,
    kind: &str,
    binding: &Binding,
    response: &Value,
) -> Result<(CursorAuthority, Vec<Location>), String> {
    if response["schemaVersion"] != 1
        || response["requestId"] != request_id
        || response["kind"] != kind
    {
        return Err(INVALID.to_owned());
    }
    if response["status"] == "refused" && response.get("items").is_none() {
        return Err(match response["error"]["code"].as_str() {
            Some(
                "c.navigation.snapshotStale"
                | "c.navigation.snapshotChanged"
                | "c.navigation.sourceStale"
                | "intelligence.indexStale",
            ) => STALE,
            Some("c.navigation.cursorUnavailable") => {
                "RefactorKit found no unique captured C declaration at the cursor."
            }
            Some("c.navigation.cursorSourceUnavailable") => {
                "This C file is outside the saved compiler capture."
            }
            Some("c.search.sourceUnsupported") => {
                "The C sources are outside the provider's supported input scope."
            }
            _ => "RefactorKit could not verify the saved C cursor.",
        }
        .to_owned());
    }
    if response["status"] != "ready"
        || response["providerId"] != "clang.c-saved-position.v1"
        || response["evidence"] != "compiler"
        || response["coverage"] != "captured-family"
        || response["snapshotHash"] != snapshot.hash
        || response["indexGeneration"].as_u64() != snapshot.index_generation
        || response["sourceAuthority"]
            != json!({"kind":"saved-snapshot","path":binding.path,
            "position":binding.position,"sha256":binding.sha256})
    {
        return Err(INVALID.to_owned());
    }
    super::super::schema_validator::validate_c_saved_position_navigation_response(response)
        .map_err(|_| INVALID.to_owned())?;
    let symbol = projection::field(response, "symbolId", 72)?;
    if !projection::is_symbol(symbol) {
        return Err(INVALID.to_owned());
    }
    let rows = response["items"]
        .as_array()
        .filter(|rows| {
            if kind == "definition" {
                rows.len() == 1
            } else {
                rows.len() <= RESULT_LIMIT
            }
        })
        .ok_or(INVALID)?;
    let locations = rows
        .iter()
        .map(|row| location(root, row))
        .collect::<Result<Vec<_>, _>>()?;
    if locations.iter().collect::<BTreeSet<_>>().len() != locations.len() {
        return Err(INVALID.to_owned());
    }
    Ok((
        CursorAuthority {
            path: binding.path.clone(),
            position: binding.position.clone(),
            sha256: binding.sha256.clone(),
            symbol: symbol.to_owned(),
            snapshot_hash: snapshot.hash.clone(),
            compilation_context_hash: projection::hash(response, "compilationContextHash")?
                .to_owned(),
        },
        locations,
    ))
}

fn location(root: &Path, row: &Value) -> Result<Location, String> {
    let path = projection::field(row, "path", 4096)?;
    let safe = projection::workspace_file(root, path)?;
    let units = row["translationUnits"]
        .as_array()
        .filter(|units| !units.is_empty())
        .ok_or(INVALID)?;
    for unit in units {
        let unit = unit.as_str().ok_or(INVALID)?;
        if unit.len() > 4096 || projection::workspace_file(root, unit)? != unit {
            return Err(INVALID.to_owned());
        }
    }
    let range = row["range"]
        .as_object()
        .filter(|range| range.len() == 2)
        .ok_or(INVALID)?;
    let point = |name| {
        serde_json::from_value::<Point>(range.get(name).ok_or(INVALID)?.clone())
            .map_err(|_| INVALID)
    };
    let start = point("start")?;
    let end = point("end")?;
    if safe != path || end <= start {
        return Err(INVALID.to_owned());
    }
    Ok(Location {
        path: safe,
        start,
        end,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_c_cursor_binds_empty_references_to_the_exact_origin_and_index() {
        let binding = || Binding {
            path: "first.c".to_owned(),
            position: serde_json::from_value(json!({"line": 1, "character": 17})).unwrap(),
            sha256: "a".repeat(64),
        };
        let snapshot = SavedSnapshot {
            hash: "b".repeat(64),
            index_generation: Some(5),
        };
        let mut response = json!({
            "schemaVersion": 1, "requestId": "query", "kind": "references", "status": "ready",
            "providerId": "clang.c-saved-position.v1", "evidence": "compiler", "coverage": "captured-family",
            "symbolId": format!("c-decl:{}", "c".repeat(64)), "snapshotHash": snapshot.hash,
            "compilationContextHash": "d".repeat(64), "indexGeneration": 5, "items": [],
            "sourceAuthority": {"kind":"saved-snapshot","path":"first.c","position":binding().position,"sha256":binding().sha256}
        });
        let decode_refs = |response: &Value| {
            decode(
                Path::new("/"),
                &snapshot,
                "query",
                "references",
                &binding(),
                response,
            )
        };
        let (authority, locations) = decode_refs(&response).unwrap();
        assert_eq!(authority.sha256, binding().sha256);
        assert!(locations.is_empty());
        response["indexGeneration"] = json!(6);
        assert!(decode_refs(&response).is_err());
        response["indexGeneration"] = json!(5);
        response["sourceAuthority"]["position"]["character"] = json!(18);
        assert!(decode_refs(&response).is_err());
    }
}
