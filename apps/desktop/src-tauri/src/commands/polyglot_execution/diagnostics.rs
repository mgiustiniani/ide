use std::collections::HashSet;
use std::path::Path;
use std::sync::OnceLock;

use regex::Regex;
use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PolyglotOutputLocation {
    pub file: String,
    pub line: u32,
    pub column: u32,
    pub severity: &'static str,
    pub message: String,
}

const MAX_LOCATIONS: usize = 100;

fn rust_arrow_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\s*-->\s+([^:\r\n]+):(\d+):(\d+)\s*$").unwrap())
}

fn csharp_roslyn_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^\s*([^\r\n(]+)\((\d+),(\d+)\):\s*(error|warning|info)\s+([^:\r\n]*:\s*.*)$")
            .unwrap()
    })
}

fn tsc_pretty_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^\s*([^\r\n:]+):(\d+):(\d+)\s+-\s+(error|warning)\s+(TS\d+:\s*.*)$").unwrap()
    })
}

fn v8_stack_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^\s*at\s+(?:([^\r\n(]+)\s+\()?([^\r\n():]+):(\d+):(\d+)\)?$").unwrap()
    })
}

fn python_trace_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r#"^\s*File "([^"]+)", line (\d+)(?:, in (.*))?$"#).unwrap())
}

fn colon_line_col_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"^\s*([A-Za-z0-9_./\\-]+\.[A-Za-z0-9_+]+):(\d+)(?::(\d+))?:\s*(.+)$",
        )
        .unwrap()
    })
}

fn normalize_workspace_file(
    raw_file: &str,
    working_dir: &Path,
    workspace_root: &Path,
) -> Option<String> {
    let trimmed = raw_file.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return None;
    }
    let candidate = Path::new(trimmed);
    let joined = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        working_dir.join(candidate)
    };
    let canonical = joined.canonicalize().ok()?;
    if !canonical.is_file() || !canonical.starts_with(workspace_root) {
        return None;
    }
    let rel = canonical.strip_prefix(workspace_root).ok()?;
    let parts: Vec<String> = rel
        .components()
        .filter_map(|c| c.as_os_str().to_str().map(str::to_string))
        .collect();
    if parts.is_empty() {
        return None;
    }
    Some(parts.join("/"))
}

fn classify_severity(text: &str) -> &'static str {
    let lower = text.to_ascii_lowercase();
    if lower.contains("warning") || lower.starts_with("warn") {
        "warning"
    } else if lower.contains("note:") || lower.starts_with("info") {
        "info"
    } else {
        "error"
    }
}

pub fn extract_output_locations(
    output: &str,
    working_dir: &Path,
    workspace_root: &Path,
) -> Vec<PolyglotOutputLocation> {
    let mut results = Vec::new();
    let mut seen: HashSet<(String, u32, u32)> = HashSet::new();
    let mut pending_rust_header: Option<(&'static str, String)> = None;

    for raw_line in output.lines() {
        if results.len() >= MAX_LOCATIONS {
            break;
        }
        let trimmed = raw_line.trim();
        if trimmed.starts_with("error") {
            pending_rust_header = Some(("error", trimmed.chars().take(220).collect()));
            continue;
        } else if trimmed.starts_with("warning:") || trimmed.starts_with("warning[") {
            pending_rust_header = Some(("warning", trimmed.chars().take(220).collect()));
            continue;
        }

        if let Some(caps) = rust_arrow_re().captures(raw_line) {
            if let Some(file) = normalize_workspace_file(&caps[1], working_dir, workspace_root) {
                let line = caps[2].parse::<u32>().unwrap_or(1).max(1);
                let column = caps[3].parse::<u32>().unwrap_or(1).max(1);
                if seen.insert((file.clone(), line, column)) {
                    let (severity, message) = pending_rust_header
                        .take()
                        .unwrap_or(("error", format!("{file}:{line}:{column}")));
                    results.push(PolyglotOutputLocation {
                        file,
                        line,
                        column,
                        severity,
                        message,
                    });
                }
            }
            continue;
        }

        if let Some(caps) = csharp_roslyn_re().captures(raw_line) {
            if let Some(file) = normalize_workspace_file(&caps[1], working_dir, workspace_root) {
                let line = caps[2].parse::<u32>().unwrap_or(1).max(1);
                let column = caps[3].parse::<u32>().unwrap_or(1).max(1);
                if seen.insert((file.clone(), line, column)) {
                    let sev = match &caps[4] {
                        "warning" => "warning",
                        "info" => "info",
                        _ => "error",
                    };
                    results.push(PolyglotOutputLocation {
                        file,
                        line,
                        column,
                        severity: sev,
                        message: caps[5].trim().chars().take(220).collect(),
                    });
                }
            }
            continue;
        }

        if let Some(caps) = tsc_pretty_re().captures(raw_line) {
            if let Some(file) = normalize_workspace_file(&caps[1], working_dir, workspace_root) {
                let line = caps[2].parse::<u32>().unwrap_or(1).max(1);
                let column = caps[3].parse::<u32>().unwrap_or(1).max(1);
                if seen.insert((file.clone(), line, column)) {
                    let sev = if &caps[4] == "warning" {
                        "warning"
                    } else {
                        "error"
                    };
                    results.push(PolyglotOutputLocation {
                        file,
                        line,
                        column,
                        severity: sev,
                        message: caps[5].trim().chars().take(220).collect(),
                    });
                }
            }
            continue;
        }

        if let Some(caps) = v8_stack_re().captures(raw_line) {
            let raw_path = caps[2].strip_prefix("file://").unwrap_or(&caps[2]);
            if let Some(file) = normalize_workspace_file(raw_path, working_dir, workspace_root) {
                let line = caps[3].parse::<u32>().unwrap_or(1).max(1);
                let column = caps[4].parse::<u32>().unwrap_or(1).max(1);
                if seen.insert((file.clone(), line, column)) {
                    let fn_label = caps
                        .get(1)
                        .map(|m| format!("at {}", m.as_str().trim()))
                        .unwrap_or_else(|| "V8 stack frame".to_string());
                    results.push(PolyglotOutputLocation {
                        file,
                        line,
                        column,
                        severity: "error",
                        message: fn_label.chars().take(220).collect(),
                    });
                }
            }
            continue;
        }

        if let Some(caps) = python_trace_re().captures(raw_line) {
            if let Some(file) = normalize_workspace_file(&caps[1], working_dir, workspace_root) {
                let line = caps[2].parse::<u32>().unwrap_or(1).max(1);
                if seen.insert((file.clone(), line, 1)) {
                    let scope = caps
                        .get(3)
                        .map(|m| format!("in {}", m.as_str().trim()))
                        .unwrap_or_else(|| "Python traceback".to_string());
                    results.push(PolyglotOutputLocation {
                        file,
                        line,
                        column: 1,
                        severity: "error",
                        message: scope.chars().take(220).collect(),
                    });
                }
            }
            continue;
        }

        if let Some(caps) = colon_line_col_re().captures(raw_line) {
            if let Some(file) = normalize_workspace_file(&caps[1], working_dir, workspace_root) {
                let line = caps[2].parse::<u32>().unwrap_or(1).max(1);
                let column = caps
                    .get(3)
                    .and_then(|m| m.as_str().parse::<u32>().ok())
                    .unwrap_or(1)
                    .max(1);
                if seen.insert((file.clone(), line, column)) {
                    let msg = caps[4].trim();
                    results.push(PolyglotOutputLocation {
                        file,
                        line,
                        column,
                        severity: classify_severity(msg),
                        message: msg.chars().take(220).collect(),
                    });
                }
            }
        }
    }

    results
}

#[cfg(test)]
mod tests {
    use super::extract_output_locations;
    use std::fs;

    #[test]
    fn extracts_workspace_confined_locations_across_rust_python_go_dotnet_and_clang() {
        let tmp = std::env::temp_dir().join(format!("ide-polyglot-diag-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(tmp.join("src")).unwrap();
        fs::write(tmp.join("src/lib.rs"), "pub fn broken() {}\n").unwrap();
        fs::write(tmp.join("app.py"), "def f(): pass\n").unwrap();
        fs::write(tmp.join("main.go"), "package main\n").unwrap();
        fs::write(tmp.join("Program.cs"), "class Program {}\n").unwrap();
        fs::write(tmp.join("src/calc.cpp"), "int main() {}\n").unwrap();
        let root = tmp.canonicalize().unwrap();

        let sample = [
            "error[E0308]: mismatched types",
            "  --> src/lib.rs:14:9",
            "  --> ../outside.rs:1:1",
            r#"  File "app.py", line 27, in compute"#,
            "main.go:8:12: undefined: missingSymbol",
            "Program.cs(19,15): error CS0029: Cannot implicitly convert type 'string' to 'int'",
            "src/calc.cpp:5:3: warning: unused variable 'x' [-Wunused-variable]",
        ]
        .join("\n");

        let locs = extract_output_locations(&sample, &root, &root);
        assert_eq!(locs.len(), 5);
        assert_eq!(locs[0].file, "src/lib.rs");
        assert_eq!(locs[0].line, 14);
        assert_eq!(locs[0].column, 9);
        assert_eq!(locs[0].severity, "error");
        assert!(locs[0].message.contains("E0308"));

        assert_eq!(locs[1].file, "app.py");
        assert_eq!(locs[1].line, 27);

        assert_eq!(locs[2].file, "main.go");
        assert_eq!(locs[2].line, 8);
        assert_eq!(locs[2].column, 12);

        assert_eq!(locs[3].file, "Program.cs");
        assert_eq!(locs[3].line, 19);
        assert_eq!(locs[3].column, 15);
        assert_eq!(locs[3].severity, "error");

        assert_eq!(locs[4].file, "src/calc.cpp");
        assert_eq!(locs[4].severity, "warning");

        let _ = fs::remove_dir_all(&tmp);
    }
}
