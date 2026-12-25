use super::super::{valid_position, Position};
use serde_json::{json, Value};

pub(super) struct SourceLines<'a>(Vec<&'a str>);

impl<'a> SourceLines<'a> {
    pub(super) fn new(text: &'a str) -> Self {
        Self(text.split('\n').collect())
    }

    fn line(&self, line: u64) -> Option<&str> {
        self.0.get(usize::try_from(line).ok()?).copied()
    }

    fn contains(&self, point: &Position) -> bool {
        self.line(point.line).is_some_and(|text| {
            valid_position(
                text,
                &Position {
                    line: 0,
                    character: point.character,
                },
            )
        })
    }

    pub(super) fn contains_range(&self, start: &Position, end: &Position) -> bool {
        (start.line, start.character) <= (end.line, end.character)
            && self.contains(start)
            && self.contains(end)
    }

    pub(super) fn line_range(&self, line: u64) -> Option<(Position, Position)> {
        let text = self.line(line)?;
        Some((
            Position { line, character: 0 },
            Position {
                line,
                character: text.trim_end_matches('\r').encode_utf16().count() as u64,
            },
        ))
    }
}

pub(super) fn marker(row: &Value, source: &str, start: Position, end: Position) -> Option<Value> {
    let severity = match row["severity"].as_str()? {
        level @ ("error" | "warning" | "hint") => level,
        "info" | "information" => "information",
        _ => return None,
    };
    let message = row["message"]
        .as_str()
        .filter(|text| !text.is_empty() && text.len() <= 4096)?;
    Some(
        json!({"severity": severity, "message": message, "source": source, "range": {
            "start": {"line": start.line, "character": start.character},
            "end": {"line": end.line, "character": end.character},
        }}),
    )
}
