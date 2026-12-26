//! Per-workspace open editor tab persistence (separate from crash-recovery drafts).
//!
//! Stores only bounded, workspace-relative saved file paths under
//! `<ide_home>/editor-sessions/<sha256(canonical_workspace_root)>.json`.
//! Deleted files, symlinks escaping the workspace, and traversal paths are pruned
//! on read and rejected on write.

use crate::app_config::{ensure_parent_dir, ide_home_dir};
use crate::workspace::{resolve_existing_path_in_root, workspace_root};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static TMP_SEQUENCE: AtomicU64 = AtomicU64::new(0);

pub const EDITOR_SESSION_VERSION: u32 = 1;
pub const MAX_OPEN_TABS: usize = 64;
const MAX_PATH_BYTES: usize = 4_096;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorSessionSnapshot {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub open_files: Vec<String>,
    #[serde(default)]
    pub active_file_path: Option<String>,
}

fn default_version() -> u32 {
    EDITOR_SESSION_VERSION
}

impl Default for EditorSessionSnapshot {
    fn default() -> Self {
        Self {
            version: EDITOR_SESSION_VERSION,
            open_files: Vec::new(),
            active_file_path: None,
        }
    }
}

fn session_file_path(ide_home: &Path, canonical_root: &Path) -> PathBuf {
    let mut hasher = Sha256::new();
    hasher.update(canonical_root.to_string_lossy().as_bytes());
    let digest = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    ide_home.join("editor-sessions").join(format!("{digest}.json"))
}

fn normalize_relative_path(path: &str) -> Option<String> {
    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_PATH_BYTES || trimmed.contains('\0') {
        return None;
    }
    if Path::new(trimmed).is_absolute() || trimmed.contains('\\') {
        return None;
    }
    Some(trimmed.to_string())
}

fn sanitize_snapshot(root: &Path, raw: EditorSessionSnapshot) -> EditorSessionSnapshot {
    let mut seen = HashSet::new();
    let mut open_files = Vec::new();
    for entry in raw.open_files {
        if open_files.len() >= MAX_OPEN_TABS {
            break;
        }
        let Some(rel) = normalize_relative_path(&entry) else {
            continue;
        };
        if !seen.insert(rel.clone()) {
            continue;
        }
        if let Ok(resolved) = resolve_existing_path_in_root(root, &rel) {
            if resolved.is_file() {
                open_files.push(rel);
            }
        }
    }
    let active_file_path = raw
        .active_file_path
        .as_deref()
        .and_then(normalize_relative_path)
        .filter(|active| open_files.iter().any(|item| item == active));
    EditorSessionSnapshot {
        version: EDITOR_SESSION_VERSION,
        open_files,
        active_file_path,
    }
}

fn ensure_safe_file_target(path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if parent.exists() {
            let meta = fs::symlink_metadata(parent)
                .map_err(|e| format!("Cannot inspect editor session directory: {e}"))?;
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err("Editor session directory must be a real directory.".into());
            }
        }
    }
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() || !meta.is_file() {
            return Err("Editor session file must be a regular file.".into());
        }
    }
    Ok(())
}

fn read_session_at(ide_home: &Path, root: &Path) -> Result<EditorSessionSnapshot, String> {
    let canonical_root = root
        .canonicalize()
        .map_err(|e| format!("Cannot resolve workspace root: {e}"))?;
    let path = session_file_path(ide_home, &canonical_root);
    match fs::symlink_metadata(&path) {
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            return Ok(EditorSessionSnapshot::default());
        }
        Err(err) => return Err(format!("Cannot inspect editor session: {err}")),
        Ok(meta) if meta.file_type().is_symlink() || !meta.is_file() => {
            return Err("Editor session file must be a regular file.".into());
        }
        Ok(_) => {}
    }
    ensure_safe_file_target(&path)?;
    let bytes = fs::read(&path).map_err(|e| format!("Cannot read editor session: {e}"))?;
    let parsed = match serde_json::from_slice::<EditorSessionSnapshot>(&bytes) {
        Ok(snapshot) if snapshot.version == EDITOR_SESSION_VERSION => snapshot,
        _ => return Ok(EditorSessionSnapshot::default()),
    };
    Ok(sanitize_snapshot(&canonical_root, parsed))
}

fn save_session_at(
    ide_home: &Path,
    root: &Path,
    snapshot: EditorSessionSnapshot,
) -> Result<EditorSessionSnapshot, String> {
    let canonical_root = root
        .canonicalize()
        .map_err(|e| format!("Cannot resolve workspace root: {e}"))?;
    let clean = sanitize_snapshot(&canonical_root, snapshot);
    let path = session_file_path(ide_home, &canonical_root);
    ensure_parent_dir(&path)?;
    ensure_safe_file_target(&path)?;
    let mut bytes = serde_json::to_vec_pretty(&clean)
        .map_err(|e| format!("Cannot serialize editor session: {e}"))?;
    bytes.push(b'\n');
    let seq = TMP_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_extension(format!("json.tmp-{}-{seq}", std::process::id()));
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts
        .open(&tmp)
        .map_err(|e| format!("Cannot write temporary editor session: {e}"))?;
    if let Err(err) = file.write_all(&bytes).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&tmp);
        return Err(format!("Cannot flush temporary editor session: {err}"));
    }
    drop(file);
    ensure_safe_file_target(&path)?;
    if let Err(err) = fs::rename(&tmp, &path) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Cannot commit editor session: {err}"));
    }
    Ok(clean)
}

#[tauri::command]
pub async fn read_editor_session() -> Result<EditorSessionSnapshot, String> {
    super::blocking::run(|| {
        let ide_home = ide_home_dir()?;
        let root = workspace_root()?;
        read_session_at(&ide_home, &root)
    })
    .await
}

#[tauri::command]
pub async fn save_editor_session(
    snapshot: EditorSessionSnapshot,
) -> Result<EditorSessionSnapshot, String> {
    super::blocking::run(move || {
        let ide_home = ide_home_dir()?;
        let root = workspace_root()?;
        save_session_at(&ide_home, &root, snapshot)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(prefix: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("{prefix}-{}-{nanos}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn round_trips_tabs_per_workspace_and_isolates_workspaces() {
        let home = temp_dir("ide-editor-session-home");
        let ws_a = temp_dir("ide-editor-session-a");
        let ws_b = temp_dir("ide-editor-session-b");
        fs::create_dir_all(ws_a.join("src")).unwrap();
        fs::write(ws_a.join("src/Main.java"), "class Main {}").unwrap();
        fs::write(ws_a.join("README.md"), "# A").unwrap();
        fs::write(ws_b.join("README.md"), "# B").unwrap();

        let saved_a = save_session_at(
            &home,
            &ws_a,
            EditorSessionSnapshot {
                version: EDITOR_SESSION_VERSION,
                open_files: vec!["src/Main.java".into(), "README.md".into()],
                active_file_path: Some("src/Main.java".into()),
            },
        )
        .unwrap();
        assert_eq!(saved_a.open_files, vec!["src/Main.java", "README.md"]);
        assert_eq!(saved_a.active_file_path.as_deref(), Some("src/Main.java"));

        let loaded_a = read_session_at(&home, &ws_a).unwrap();
        assert_eq!(loaded_a, saved_a);

        let loaded_b = read_session_at(&home, &ws_b).unwrap();
        assert!(loaded_b.open_files.is_empty());
        assert!(loaded_b.active_file_path.is_none());

        let _ = fs::remove_dir_all(home);
        let _ = fs::remove_dir_all(ws_a);
        let _ = fs::remove_dir_all(ws_b);
    }

    #[test]
    fn prunes_deleted_duplicate_and_escaping_paths_and_caps_open_tabs() {
        let home = temp_dir("ide-editor-session-prune-home");
        let ws = temp_dir("ide-editor-session-prune-ws");
        let outside = temp_dir("ide-editor-session-prune-outside");
        fs::write(ws.join("keep.txt"), "ok").unwrap();
        fs::write(outside.join("secret.txt"), "no").unwrap();

        let mut list = vec![
            "keep.txt".to_string(),
            "keep.txt".to_string(),
            "deleted.txt".to_string(),
            "../secret.txt".to_string(),
            outside.join("secret.txt").to_string_lossy().into_owned(),
        ];
        for i in 0..(MAX_OPEN_TABS + 5) {
            let name = format!("f{i}.txt");
            fs::write(ws.join(&name), "x").unwrap();
            list.push(name);
        }

        let saved = save_session_at(
            &home,
            &ws,
            EditorSessionSnapshot {
                version: EDITOR_SESSION_VERSION,
                open_files: list,
                active_file_path: Some("deleted.txt".into()),
            },
        )
        .unwrap();
        assert_eq!(saved.open_files.len(), MAX_OPEN_TABS);
        assert_eq!(saved.open_files[0], "keep.txt");
        assert!(saved.active_file_path.is_none());

        fs::remove_file(ws.join("keep.txt")).unwrap();
        let reloaded = read_session_at(&home, &ws).unwrap();
        assert!(!reloaded.open_files.iter().any(|p| p == "keep.txt"));

        let _ = fs::remove_dir_all(home);
        let _ = fs::remove_dir_all(ws);
        let _ = fs::remove_dir_all(outside);
    }

    #[test]
    fn handles_corrupt_json_wrong_version_and_refuses_symlinks() {
        let home = temp_dir("corrupt-home");
        let root = temp_dir("corrupt-root");
        let canonical = root.canonicalize().unwrap();
        let path = session_file_path(&home, &canonical);
        ensure_parent_dir(&path).unwrap();

        fs::write(&path, b"{not valid json").unwrap();
        assert_eq!(read_session_at(&home, &root).unwrap(), EditorSessionSnapshot::default());

        fs::write(&path, br#"{"version":99,"openFiles":["a.txt"]}"#).unwrap();
        assert_eq!(read_session_at(&home, &root).unwrap(), EditorSessionSnapshot::default());

        #[cfg(unix)]
        {
            fs::remove_file(&path).unwrap();
            std::os::unix::fs::symlink(root.join("missing.json"), &path).unwrap();
            assert!(read_session_at(&home, &root).is_err());
            assert!(save_session_at(&home, &root, EditorSessionSnapshot::default()).is_err());
        }

        let _ = fs::remove_dir_all(home);
        let _ = fs::remove_dir_all(root);
    }
}
