use super::super::{Document, KotlinExpressionRange};
use super::markers::{marker, SourceLines};
use serde::Deserialize;
use serde_json::{json, Value};

pub(in crate::commands::refactorkit_daemon::kotlin_structure) const DRAFT_DIAGNOSTIC_LIMIT: usize =
    200;

pub(in crate::commands::refactorkit_daemon::kotlin_structure) fn draft_diagnostics(
    result: &Value,
    document: &Document,
) -> Result<Value, &'static str> {
    let invalid = "RefactorKit returned invalid Kotlin draft diagnostics.";
    let items = result["items"].as_array().ok_or(invalid)?;
    let total = result["total"]
        .as_u64()
        .filter(|total| *total <= u64::from(u32::MAX))
        .ok_or(invalid)?;
    let returned = items.len() as u64;
    let truncated = returned < total;
    if result["path"] != document.path
        || result["coverage"] != "compiler-diagnostics"
        || result["returned"] != returned
        || returned != total.min(DRAFT_DIAGNOSTIC_LIMIT as u64)
        || result["truncated"] != truncated
        || result["complete"] != !truncated
    {
        return Err(invalid);
    }
    let lines = SourceLines::new(&document.text);
    let diagnostics = items
        .iter()
        .map(|item| draft_marker(item, &document.path, &lines).ok_or(invalid))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(json!({
        "diagnostics": diagnostics, "total": total, "truncated": truncated,
    }))
}

fn draft_marker(item: &Value, path: &str, lines: &SourceLines<'_>) -> Option<Value> {
    let location = &item["location"];
    if location["path"] != path {
        return None;
    }
    let range = KotlinExpressionRange::deserialize(&location["range"]).ok()?;
    let (start, end) = (range.start, range.end);
    if !lines.contains_range(&start, &end) {
        return None;
    }
    let (start, end, source) = match item["locationPrecision"].as_str()? {
        "exact-range" => (start, end, "Kotlin compiler (draft)"),
        "line-only" if start.line == end.line => {
            let (start, end) = lines.line_range(start.line)?;
            (start, end, "Kotlin compiler (draft, line only)")
        }
        _ => return None,
    };
    let mut diagnostic = marker(item, source, start, end)?;
    if !item["code"].is_null() {
        let code = item["code"]
            .as_str()
            .filter(|value| !value.is_empty() && value.len() <= 256)?;
        diagnostic["code"] = json!(code);
    }
    Some(diagnostic)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draft_diagnostics_validate_utf16_locations_and_coverage() {
        let document = Document {
            path: "Probe.kt".into(),
            version: 8,
            text: "ab😀xyz".into(),
        };
        let mut result = json!({
            "path":"Probe.kt", "coverage":"compiler-diagnostics", "complete":true,
            "total":1, "returned":1, "truncated":false, "items":[{
                "severity":"error", "code":"KOTLIN_UNRESOLVED_REFERENCE", "message":"Unresolved reference xyz",
                "locationPrecision":"exact-range", "location":{"path":"Probe.kt","range":{
                    "start":{"line":0,"character":4},"end":{"line":0,"character":7}
                }}
            }]
        });
        let diagnostics = draft_diagnostics(&result, &document).unwrap();
        assert_eq!(
            diagnostics["diagnostics"][0]["range"]["start"]["character"],
            4
        );
        assert_eq!(
            diagnostics["diagnostics"][0]["range"]["end"]["character"],
            7
        );
        result["items"][0]["locationPrecision"] = json!("line-only");
        let diagnostics = draft_diagnostics(&result, &document).unwrap();
        assert_eq!(
            diagnostics["diagnostics"][0]["range"]["start"]["character"],
            0
        );
        result["items"][0]["location"]["range"]["start"]["character"] = json!(3);
        assert!(draft_diagnostics(&result, &document).is_err());
        result["items"][0]["location"]["range"]["start"]["character"] = json!(4);
        result["total"] = json!(2);
        assert!(draft_diagnostics(&result, &document).is_err());
    }
}
