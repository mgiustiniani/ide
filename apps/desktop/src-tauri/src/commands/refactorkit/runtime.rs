use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;

use serde::Serialize;

use crate::app_config::{ensure_parent_dir, ide_home_dir};

const SETTINGS_LIMIT: u64 = 20 * 1024;
static NEXT_FILE: AtomicU64 = AtomicU64::new(0);
static ACTIVE: OnceLock<Result<Option<Runtime>, String>> = OnceLock::new();

pub(crate) struct Runtime {
    root: PathBuf,
    bin: PathBuf,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimePreference {
    saved_root: Option<PathBuf>,
    active_root: Option<PathBuf>,
    restart_required: bool,
    error: Option<String>,
}

impl Runtime {
    fn open(root: &Path) -> Result<Self, String> {
        if !root.is_absolute()
            || !root
                .to_str()
                .is_some_and(|path| path.len() <= 4096 && !path.chars().any(char::is_control))
        {
            return Err(
                "Enter the absolute path to the extracted RefactorKit distribution.".into(),
            );
        }
        let root = root
            .canonicalize()
            .map_err(|_| "The selected RefactorKit directory could not be opened.")?;
        let bin = root
            .join("bin")
            .canonicalize()
            .ok()
            .filter(|bin| bin.starts_with(&root) && bin.is_dir())
            .ok_or("The selected directory has no bin directory inside the distribution.")?;
        let runtime = Self { root, bin };
        if runtime.launcher(cli_name()).is_none() || runtime.launcher(daemon_name()).is_none() {
            return Err("The selected RefactorKit distribution needs executable CLI and daemon launchers in bin.".into());
        }
        Ok(runtime)
    }

    pub(crate) fn launcher(&self, name: &str) -> Option<PathBuf> {
        let path = self.bin.join(name).canonicalize().ok()?;
        (path.starts_with(&self.root) && super::is_executable_file(&path)).then_some(path)
    }
}

pub(crate) fn cli_name() -> &'static str {
    if cfg!(windows) {
        "refactorkit.exe"
    } else {
        "refactorkit"
    }
}

fn daemon_name() -> &'static str {
    if cfg!(windows) {
        "refactorkit-daemon.exe"
    } else {
        "refactorkit-daemon"
    }
}

fn preference_path() -> Result<PathBuf, String> {
    Ok(ide_home_dir()?.join("refactorkit-runtime.json"))
}

fn read_root(path: &Path) -> Result<Option<PathBuf>, String> {
    let invalid = "The RefactorKit runtime preference could not be read.";
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        _ => return Err(invalid.into()),
    }
    let source = fs::File::open(path).map_err(|_| invalid)?;
    let mut bytes = Vec::new();
    source
        .take(SETTINGS_LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "The RefactorKit runtime preference could not be read.")?;
    if bytes.len() as u64 > SETTINGS_LIMIT {
        return Err("The RefactorKit runtime preference exceeds its size limit.".into());
    }
    serde_json::from_slice(&bytes)
        .map_err(|_| "The RefactorKit runtime preference is invalid.".into())
}

pub(crate) fn active() -> Result<Option<&'static Runtime>, &'static str> {
    ACTIVE
        .get_or_init(|| {
            read_root(&preference_path()?)?
                .as_deref()
                .map(Runtime::open)
                .transpose()
        })
        .as_ref()
        .map(Option::as_ref)
        .map_err(String::as_str)
}

pub(crate) fn initialize() {
    let _ = active();
}

fn write_root(path: &Path, root: Option<&Path>) -> Result<(), String> {
    let bytes =
        serde_json::to_vec(&root).map_err(|_| "The RefactorKit runtime preference is invalid.")?;
    ensure_parent_dir(path)?;
    let temporary = path.with_file_name(format!(
        ".refactorkit-runtime-{}-{}.tmp",
        std::process::id(),
        NEXT_FILE.fetch_add(1, Ordering::Relaxed),
    ));
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&temporary)
        .map_err(|_| "The RefactorKit runtime preference could not be saved.")?;
    let written = file.write_all(&bytes).and_then(|_| file.sync_all());
    drop(file);
    if written.and_then(|_| fs::rename(&temporary, path)).is_err() {
        let _ = fs::remove_file(temporary);
        return Err("The RefactorKit runtime preference could not be saved.".into());
    }
    Ok(())
}

fn preference(saved: Result<Option<PathBuf>, String>) -> RuntimePreference {
    let (active_root, active_error) = match active() {
        Ok(runtime) => (runtime.map(|runtime| runtime.root.clone()), None),
        Err(error) => (None, Some(error.to_string())),
    };
    let (saved_root, saved_error) = match saved {
        Ok(root) => (root, None),
        Err(error) => (None, Some(error)),
    };
    let restart_required =
        saved_error.is_none() && (saved_root != active_root || active_error.is_some());
    RuntimePreference {
        saved_root,
        active_root,
        restart_required,
        error: saved_error.or(active_error),
    }
}

#[tauri::command]
pub async fn read_refactorkit_runtime_preference(
    window: tauri::WebviewWindow,
) -> Result<RuntimePreference, String> {
    if window.label() != "main" {
        return Err("RefactorKit runtime settings require the main IDE window.".into());
    }
    crate::commands::blocking::run(|| Ok(preference(read_root(&preference_path()?)))).await
}

#[tauri::command]
pub async fn save_refactorkit_runtime_preference(
    window: tauri::WebviewWindow,
    root: Option<PathBuf>,
) -> Result<RuntimePreference, String> {
    if window.label() != "main" {
        return Err("RefactorKit runtime settings require the main IDE window.".into());
    }
    crate::commands::blocking::run(move || {
        let root = root
            .as_deref()
            .map(Runtime::open)
            .transpose()?
            .map(|runtime| runtime.root);
        write_root(&preference_path()?, root.as_deref())?;
        Ok(preference(Ok(root)))
    })
    .await
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};

    #[test]
    fn selected_refactorkit_launchers_stay_in_one_distribution() {
        let scratch = std::env::temp_dir().join(format!(
            "ide-refactorkit-runtime-{}-{}",
            std::process::id(),
            NEXT_FILE.fetch_add(1, Ordering::Relaxed),
        ));
        let bin = scratch.join("distribution with spaces/bin");
        let root = bin.parent().unwrap();
        fs::create_dir_all(&bin).unwrap();
        let executable = |path: &Path| {
            fs::write(path, "#!/bin/sh\nexit 0\n").unwrap();
            fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
        };
        executable(&bin.join(cli_name()));
        assert!(Runtime::open(root).is_err());
        executable(&bin.join(daemon_name()));
        let runtime = Runtime::open(root).unwrap();
        assert_eq!(
            runtime.launcher(cli_name()),
            bin.join(cli_name()).canonicalize().ok()
        );
        assert_eq!(
            runtime.launcher(daemon_name()),
            bin.join(daemon_name()).canonicalize().ok()
        );
        assert!(runtime.launcher("refactorkit-lsp").is_none());

        let outside = scratch.join("outside-launcher");
        executable(&outside);
        symlink(outside, bin.join("refactorkit-lsp")).unwrap();
        assert!(runtime.launcher("refactorkit-lsp").is_none());

        let path = scratch.join("preference.json");
        assert_eq!(read_root(&path).unwrap(), None);
        write_root(&path, Some(&runtime.root)).unwrap();
        assert_eq!(read_root(&path).unwrap().as_ref(), Some(&runtime.root));
        write_root(&path, None).unwrap();
        assert_eq!(read_root(&path).unwrap(), None);

        fs::remove_dir_all(scratch).unwrap();
    }
}
