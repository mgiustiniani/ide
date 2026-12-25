use std::collections::BTreeSet;
use std::io::Read;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::super::path_policy::safe_path;

pub(super) const INVALID: &str = "RefactorKit returned invalid C symbol evidence.";
pub(super) const RESULT_LIMIT: usize = 50;
const MAX_SOURCE_BYTES: u64 = 1024 * 1024;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(deny_unknown_fields)]
pub(super) struct Point {
    pub(super) line: u32,
    pub(super) character: u32,
}

#[derive(Debug, Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(deny_unknown_fields)]
pub(super) struct Location {
    pub(super) path: String,
    pub(super) start: Point,
    pub(super) end: Point,
}

#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct SymbolAuthority {
    pub(super) symbol: String,
    pub(super) snapshot_hash: String,
    compilation_context_hash: String,
    compiler_sha256: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Declaration {
    name: String,
    kind: String,
    translation_unit: String,
    location: Location,
    authority: SymbolAuthority,
}

#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(super) struct Coverage {
    total: usize,
    truncated: bool,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(super) enum ResultProjection {
    Search {
        declarations: Vec<Declaration>,
        coverage: Option<Coverage>,
    },
    References {
        locations: Vec<Location>,
        coverage: Option<Coverage>,
    },
    CursorReferences {
        locations: Vec<Location>,
        authority: super::cursor::CursorAuthority,
        #[serde(skip_serializing_if = "Option::is_none")]
        definition: Option<Location>,
    },
    Open {
        location: Location,
        content: String,
    },
}

pub(super) fn is_hash(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

pub(super) fn is_symbol(value: &str) -> bool {
    value.strip_prefix("c-decl:").is_some_and(is_hash)
}

impl SymbolAuthority {
    pub(super) fn validate(&self) -> Result<(), String> {
        if is_symbol(&self.symbol)
            && [
                &self.snapshot_hash,
                &self.compilation_context_hash,
                &self.compiler_sha256,
            ]
            .iter()
            .all(|value| is_hash(value))
        {
            return Ok(());
        }
        Err("Search again before using this C symbol.".to_owned())
    }

    fn from_row(row: &Value, id_field: &str) -> Result<Self, String> {
        Ok(Self {
            symbol: field(row, id_field, 72)?.to_owned(),
            snapshot_hash: hash(row, "snapshotHash")?.to_owned(),
            compilation_context_hash: hash(row, "compilationContextHash")?.to_owned(),
            compiler_sha256: hash(row, "compilerSha256")?.to_owned(),
        })
    }
}

pub(super) fn hash<'a>(row: &'a Value, key: &str) -> Result<&'a str, String> {
    row[key]
        .as_str()
        .filter(|value| is_hash(value))
        .ok_or_else(invalid)
}

fn invalid() -> String {
    INVALID.to_owned()
}

pub(super) fn field<'a>(row: &'a Value, name: &str, max: usize) -> Result<&'a str, String> {
    row[name]
        .as_str()
        .filter(|value| {
            !value.trim().is_empty() && value.len() <= max && !value.chars().any(char::is_control)
        })
        .ok_or_else(invalid)
}

fn rows(result: &Value) -> Result<&[Value], String> {
    result
        .as_array()
        .filter(|rows| rows.len() <= RESULT_LIMIT)
        .map(Vec::as_slice)
        .ok_or_else(invalid)
}

fn check_row(row: &Value, provider: &str, completeness: &str) -> Result<(), String> {
    if row["languageId"] != "c"
        || row["providerId"] != provider
        || row["evidence"] != "compiler"
        || row["completeness"] != completeness
        || row.get("sdkInputsIdentity").is_some()
    {
        return Err(invalid());
    }
    let _ = field(row, "compilerVersion", 128)?;
    Ok(())
}

fn coverage(rows: &[Value]) -> Result<Option<Coverage>, String> {
    if rows.is_empty() {
        return Ok(None);
    }
    fn counts(row: &Value) -> Option<(usize, bool)> {
        Some((
            usize::try_from(row["queryTotal"].as_u64()?).ok()?,
            row["queryTruncated"].as_bool()?,
        ))
    }
    let (total, truncated) = counts(&rows[0]).ok_or_else(invalid)?;
    if total < rows.len()
        || truncated != (total > rows.len())
        || (truncated && rows.len() != RESULT_LIMIT)
        || rows
            .iter()
            .any(|row| counts(row) != Some((total, truncated)))
    {
        return Err(invalid());
    }
    Ok(Some(Coverage { total, truncated }))
}

pub(super) fn workspace_file(root: &Path, path: &str) -> Result<String, String> {
    let relative = safe_path(path, root).map_err(|_| invalid())?;
    let expected = root.join(&relative);
    if expected.canonicalize().ok().as_ref() != Some(&expected) || !expected.is_file() {
        return Err(invalid());
    }
    Ok(relative)
}

fn coordinate(row: &Value, key: &str) -> Result<u32, String> {
    row[key]
        .as_u64()
        .and_then(|value| u32::try_from(value).ok())
        .ok_or_else(invalid)
}

fn location(row: &Value, root: &Path) -> Result<Location, String> {
    let path = workspace_file(root, field(row, "file", 4096)?)?;
    let start = Point {
        line: coordinate(row, "line")?
            .checked_sub(1)
            .ok_or_else(invalid)?,
        character: coordinate(row, "character")?,
    };
    let end = Point {
        line: coordinate(row, "endLine")?
            .checked_sub(1)
            .ok_or_else(invalid)?,
        character: coordinate(row, "endCharacter")?,
    };
    if end <= start {
        return Err(invalid());
    }
    Ok(Location { path, start, end })
}

pub(super) fn declarations(
    root: &Path,
    snapshot: &str,
    value: &Value,
) -> Result<ResultProjection, String> {
    let rows = rows(value)?;
    let mut identities = BTreeSet::new();
    let declarations = rows
        .iter()
        .map(|row| {
            check_row(row, "clang.c-declarations.v1", "declarations")?;
            let authority = SymbolAuthority::from_row(row, "id")?;
            if authority.snapshot_hash != snapshot
                || !is_symbol(&authority.symbol)
                || !identities.insert(authority.symbol.clone())
            {
                return Err(invalid());
            }
            Ok(Declaration {
                name: field(row, "name", 512)?.to_owned(),
                kind: field(row, "cKind", 80)?.to_owned(),
                translation_unit: workspace_file(root, field(row, "translationUnit", 4096)?)?,
                location: location(row, root)?,
                authority,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok(ResultProjection::Search {
        declarations,
        coverage: coverage(rows)?,
    })
}

fn require_family(row: &Value, id_field: &str, selected: &SymbolAuthority) -> Result<(), String> {
    check_row(row, "clang.c-navigation.v1", "captured-family")?;
    if SymbolAuthority::from_row(row, id_field)? != *selected {
        return Err(invalid());
    }
    Ok(())
}

pub(super) fn definition(
    root: &Path,
    selected: &SymbolAuthority,
    row: &Value,
) -> Result<Location, String> {
    require_family(row, "requestedSymbolId", selected)?;
    if !is_symbol(field(row, "id", 72)?) {
        return Err(invalid());
    }
    location(row, root)
}

pub(super) fn references(
    root: &Path,
    selected: &SymbolAuthority,
    value: &Value,
) -> Result<(Vec<Location>, Option<Coverage>), String> {
    let rows = rows(value)?;
    let locations = rows
        .iter()
        .map(|row| {
            require_family(row, "symbol", selected)?;
            location(row, root)
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok((locations, coverage(rows)?))
}

pub(super) fn capture_source(root: &Path, location: &Location) -> Result<String, String> {
    let content = read_source(root, &location.path)?;
    check_point(&content, &location.start)?;
    check_point(&content, &location.end)?;
    Ok(content)
}

pub(super) fn read_source(root: &Path, path: &str) -> Result<String, String> {
    let file = workspace_file(root, path)?;
    let handle = crate::commands::rooted_file::open_checked(root, &file).map_err(|_| invalid())?;
    if !handle.metadata().map_err(|_| invalid())?.is_file() {
        return Err(invalid());
    }
    let mut content = String::new();
    handle
        .take(MAX_SOURCE_BYTES + 1)
        .read_to_string(&mut content)
        .map_err(|_| invalid())?;
    if content.len() as u64 > MAX_SOURCE_BYTES || !content.is_ascii() {
        return Err(invalid());
    }
    Ok(content)
}

pub(super) fn check_point(content: &str, point: &Point) -> Result<(), String> {
    let line = content
        .split('\n')
        .nth(point.line as usize)
        .ok_or_else(invalid)?;
    let width = line.strip_suffix('\r').unwrap_or(line).len();
    if point.character as usize > width {
        return Err(invalid());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn saved_c_references_require_the_search_authority_but_empty_results_have_no_coverage() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let workspace =
            std::env::temp_dir().join(format!("ide-saved-c-{}-{nonce}", std::process::id()));
        std::fs::create_dir(&workspace).unwrap();
        let root = workspace.canonicalize().unwrap();
        std::fs::write(root.join("source.c"), b"int f(void) { return 0; }\n").unwrap();
        let selected = SymbolAuthority {
            symbol: format!("c-decl:{}", "a".repeat(64)),
            snapshot_hash: "b".repeat(64),
            compilation_context_hash: "c".repeat(64),
            compiler_sha256: "d".repeat(64),
        };
        let mut row = json!({"symbol":selected.symbol,"snapshotHash":selected.snapshot_hash,
            "compilationContextHash":selected.compilation_context_hash,"compilerSha256":selected.compiler_sha256,
            "compilerVersion":"22.1.8","languageId":"c","providerId":"clang.c-navigation.v1",
            "evidence":"compiler","completeness":"captured-family","queryTotal":1,"queryTruncated":false,
            "file":"source.c","line":1,"character":4,"endLine":1,"endCharacter":5});
        let (locations, scope) = references(&root, &selected, &json!([row.clone()])).unwrap();
        assert_eq!(scope.unwrap().total, 1);
        assert_eq!(
            locations[0].start,
            Point {
                line: 0,
                character: 4
            }
        );
        assert_eq!(
            capture_source(&root, &locations[0]).unwrap(),
            "int f(void) { return 0; }\n"
        );
        assert_eq!(
            references(&root, &selected, &json!([])).unwrap(),
            (vec![], None)
        );
        row["compilationContextHash"] = json!("0".repeat(64));
        assert!(references(&root, &selected, &json!([row.clone()])).is_err());
        row["compilationContextHash"] = json!(selected.compilation_context_hash);
        row["file"] = json!("../source.c");
        assert!(references(&root, &selected, &json!([row])).is_err());
        std::fs::remove_dir_all(workspace).unwrap();
    }
}
