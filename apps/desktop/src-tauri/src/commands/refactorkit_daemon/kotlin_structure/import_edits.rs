//! Pure validation for Kotlin import preambles, missing-import edits, and import organization.

use serde_json::Value;

use super::{saved_parameter_offset, Position};

pub(super) fn kotlin_import_identifier(name: &str) -> bool {
    let mut bytes = name.bytes();
    bytes.next().is_some_and(|byte| byte.is_ascii_alphabetic() || byte == b'_')
        && bytes.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

fn kotlin_after_header_comments(mut text: &str) -> Option<&str> {
    loop {
        text = text.trim_start_matches([' ', '\t', '\r', '\n']);
        if text.starts_with("//") {
            text = text.split_once('\n')?.1;
        } else if let Some(comment) = text.strip_prefix("/*") {
            let mut depth = 1;
            text = comment;
            while depth != 0 {
                let marker = &text[text.find(['/', '*'])?..];
                if marker.starts_with("/*") {
                    depth += 1;
                    text = &marker[2..];
                } else if marker.starts_with("*/") {
                    depth -= 1;
                    text = &marker[2..];
                } else {
                    text = &marker[1..];
                }
            }
        } else {
            return Some(text);
        }
    }
}

fn kotlin_after_annotation_literal(text: &str) -> Option<&str> {
    if let Some(raw) = text.strip_prefix("\"\"\"") {
        let (body, rest) = raw.split_once("\"\"\"")?;
        return (!body.contains("${")).then_some(rest);
    }
    let quote = text.chars().next()?;
    let mut escaped = false;
    for (offset, ch) in text[1..].char_indices() {
        if matches!(ch, '\r' | '\n') {
            return None;
        }
        if escaped {
            escaped = false;
        } else if ch == quote {
            return Some(&text[offset + 2..]);
        } else if ch == '\\' {
            escaped = true;
        } else if quote == '"' && ch == '$' && text[offset + 2..].starts_with('{') {
            return None;
        }
    }
    None
}

fn kotlin_after_annotation_arguments(mut text: &str) -> Option<&str> {
    let mut closing = Vec::new();
    loop {
        if text.starts_with("//") || text.starts_with("/*") {
            text = kotlin_after_header_comments(text)?;
            continue;
        }
        let ch = text.chars().next()?;
        if matches!(ch, '"' | '\'') {
            text = kotlin_after_annotation_literal(text)?;
            continue;
        }
        text = &text[ch.len_utf8()..];
        match ch {
            '(' => closing.push(')'),
            '[' => closing.push(']'),
            ')' | ']' => {
                if closing.pop() != Some(ch) {
                    return None;
                }
                if closing.is_empty() {
                    return Some(text);
                }
            }
            '{' | '}' | '`' => return None,
            _ => {}
        }
    }
}

pub(super) fn kotlin_after_file_header(mut text: &str) -> Option<&str> {
    loop {
        text = kotlin_after_header_comments(text)?;
        let Some(annotation) = text.strip_prefix("@file").and_then(|tail| tail.trim_start_matches([' ', '\t']).strip_prefix(':'))
        else { return Some(text) };
        let annotation = annotation.trim_start_matches([' ', '\t']);
        let after = if annotation.starts_with('[') {
            kotlin_after_annotation_arguments(annotation)?
        } else {
            let end = annotation.find(|ch: char| !(ch.is_ascii_alphanumeric() || ch == '_' || ch == '.'))
                .unwrap_or(annotation.len());
            if !annotation[..end].split('.').all(kotlin_import_identifier) {
                return None;
            }
            let after_name = annotation[end..].trim_start_matches([' ', '\t']);
            if after_name.starts_with('(') { kotlin_after_annotation_arguments(after_name)? } else { after_name }
        };
        let after = after.trim_start_matches([' ', '\t', '\r']);
        if !after.starts_with('\n') && !after.starts_with("//") {
            return None;
        }
        text = after;
    }
}

fn kotlin_package_directive(line: &str) -> bool {
    let mut words = line.split_ascii_whitespace();
    words.next() == Some("package")
        && words.next().is_some_and(|name| name.split('.').all(kotlin_import_identifier))
        && words.next().is_none()
}

fn kotlin_import_preamble(prefix: &str) -> bool {
    kotlin_after_file_header(prefix).is_some_and(|header| {
        header.is_empty() || header.split_once('\n').is_some_and(|(line, remaining)| {
            kotlin_package_directive(line) && remaining.trim_matches([' ', '\t', '\r', '\n']).is_empty()
        })
    })
}

pub(super) fn check_missing_import_edit(source: &str, edit: &Value, name: &str, invalid: &'static str) -> Result<(), String> {
    let start: Position = serde_json::from_value(edit["range"]["start"].clone()).map_err(|_| invalid)?;
    let from = saved_parameter_offset(source, &start).ok_or(invalid)?;
    let header = kotlin_after_file_header(source).filter(|text| !text.is_empty()).ok_or(invalid)?;
    let (line, after_line) = header.split_once('\n').map_or((header, None), |(line, rest)| (line, Some(rest)));
    let token_offset = source.len() - header.len();
    let line_start = source[..token_offset].rfind('\n').map_or(0, |offset| offset + 1);
    if source[line_start..token_offset].contains(|ch| ch != ' ' && ch != '\t') {
        return Err(invalid.into());
    }
    let expected = if kotlin_package_directive(line) {
        source.len() - after_line.ok_or(invalid)?.len()
    } else {
        if line.starts_with("@file") || line.split_ascii_whitespace().next() == Some("package") {
            return Err(invalid.into());
        }
        line_start
    };
    let eol = if line.ends_with('\r') { "\r\n" } else { "\n" };
    if from != expected || start.character != 0 || edit["range"]["start"] != edit["range"]["end"]
        || edit["newText"] != format!("{eol}import {name}{eol}")
    {
        return Err(invalid.into());
    }
    Ok(())
}

pub(super) fn check_import_organization_edit(source: &str, edit: &Value, invalid: &'static str) -> Result<(), String> {
    let start: Position = serde_json::from_value(edit["range"]["start"].clone()).map_err(|_| invalid)?;
    let end: Position = serde_json::from_value(edit["range"]["end"].clone()).map_err(|_| invalid)?;
    let from = saved_parameter_offset(source, &start).ok_or(invalid)?;
    let to = saved_parameter_offset(source, &end).ok_or(invalid)?;
    if start.character != 0 || from >= to
        || !kotlin_import_preamble(&source[..from])
        || !matches!(source.as_bytes().get(to), None | Some(b'\n' | b'\r'))
    {
        return Err(invalid.into());
    }
    let directives = |text: &str| -> Option<Vec<String>> {
        text.lines().filter(|line| !line.trim().is_empty()).map(|line| {
            let fields: Vec<_> = line.split_ascii_whitespace().collect();
            let name = match fields.as_slice() {
                ["import", name] => *name,
                ["import", name, "as", alias] if kotlin_import_identifier(alias) && !name.ends_with(".*") => *name,
                _ => return None,
            };
            let name = name.strip_suffix(".*").unwrap_or(name);
            name.contains('.').then_some(())?;
            name.split('.').all(kotlin_import_identifier).then(|| fields.join(" "))
        }).collect()
    };
    let mut before = directives(&source[from..to]).filter(|rows| !rows.is_empty()).ok_or(invalid)?;
    let replacement = edit["newText"].as_str().filter(|text| text.len() <= 64 * 1024).ok_or(invalid)?;
    for directive in directives(replacement).ok_or(invalid)? {
        let index = before.iter().position(|old| *old == directive).ok_or(invalid)?;
        before.swap_remove(index);
    }
    Ok(())
}
