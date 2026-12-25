use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use tauri::{Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use super::{
    ensure_safe_marker_file, ensure_workspace_at, read_marker_at, read_registry_at,
    transition_workspace, with_root_activation, workspace_authority_revision,
    workspace_id_for_path, WorkspaceActivation, WorkspaceInfo, WORKSPACE_MARKER_FILE,
    WORKSPACE_MARKER_FOLDER,
};
use crate::workspace::{set_workspace_root_override, workspace_root};

mod selection;
pub use selection::WorkspaceFolderSelectionState;
#[cfg(target_os = "linux")]
pub mod clone;

#[tauri::command]
pub fn workspace_clone_available() -> bool {
    cfg!(target_os = "linux")
}

#[tauri::command]
pub async fn choose_workspace_folder(window: WebviewWindow) -> Result<Option<String>, String> {
    require_main(&window)?;
    super::super::blocking::run(move || {
        let state = window.state::<WorkspaceFolderSelectionState>();
        let picker = state.begin()?;
        let (revision, current_root) =
            with_root_activation(|| Ok((workspace_authority_revision(), workspace_root().ok())))?;
        let Some(root) = pick_folder(&window, "Open Workspace Folder", current_root)? else {
            return Ok(None);
        };
        with_root_activation(|| {
            if revision != workspace_authority_revision() {
                return Err(
                    "The workspace changed while choosing a folder. Choose it again.".into(),
                );
            }
            verify_folder_registration(&root, &super::workspace_registry_path()?)?;
            picker.retain(root, revision).map(Some)
        })
    })
    .await
}

fn pick_folder(
    window: &WebviewWindow,
    title: &str,
    initial: Option<PathBuf>,
) -> Result<Option<PathBuf>, String> {
    let mut dialog = window.dialog().file().set_parent(window).set_title(title);
    if let Some(initial) = initial {
        dialog = dialog.set_directory(initial);
    }
    dialog.blocking_pick_folder().map(|selected| {
        let path = selected.into_path().map_err(|_| "Select a local folder.")?;
        canonical_folder(&path)
    }).transpose()
}

#[tauri::command]
pub async fn activate_workspace_folder(
    window: WebviewWindow,
    selection_id: String,
) -> Result<WorkspaceActivation, String> {
    require_main(&window)?;
    super::super::blocking::run(move || {
        with_root_activation(|| {
            let root = window
                .state::<WorkspaceFolderSelectionState>()
                .take(&selection_id, workspace_authority_revision())?;
            if canonical_folder(&root)? != root {
                return Err("The selected folder moved. Choose it again.".into());
            }
            transition_workspace(window.app_handle(), |registry| {
                register_selected_folder(&root, registry, set_workspace_root_override)
            })
        })
    })
    .await
}

#[tauri::command]
pub fn discard_workspace_folder(window: WebviewWindow, selection_id: String) -> Result<(), String> {
    require_main(&window)?;
    window
        .state::<WorkspaceFolderSelectionState>()
        .discard(&selection_id)
}

fn require_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Opening a workspace folder requires the main window.".into());
    }
    Ok(())
}

fn canonical_folder(path: &Path) -> Result<PathBuf, String> {
    let root = path
        .canonicalize()
        .map_err(|error| format!("Cannot open the selected folder: {error}"))?;
    if !root.is_dir() {
        return Err("The selected path is no longer a folder.".into());
    }
    if root.to_str().is_none() {
        return Err("The selected folder path is not valid Unicode.".into());
    }
    Ok(root)
}

fn selected_workspace_id(root: &Path) -> Result<String, String> {
    let path = root
        .join(WORKSPACE_MARKER_FOLDER)
        .join(WORKSPACE_MARKER_FILE);
    match fs::symlink_metadata(&path) {
        Ok(_) => {
            ensure_safe_marker_file(root, &path)?;
            Ok(read_marker_at(&path)?.id)
        }
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(workspace_id_for_path(root)),
        Err(error) => Err(format!(
            "Cannot inspect the selected folder's workspace marker: {error}"
        )),
    }
}

fn register_selected_folder(
    root: &Path,
    registry_path: &Path,
    activate: impl FnOnce(PathBuf) -> Result<(), String>,
) -> Result<WorkspaceInfo, String> {
    verify_folder_registration(root, registry_path)?;
    let workspace = ensure_workspace_at(root, registry_path)?;
    activate(root.to_path_buf())?;
    Ok(workspace)
}

fn verify_folder_registration(root: &Path, registry_path: &Path) -> Result<(), String> {
    let id = selected_workspace_id(root)?;
    let registry = read_registry_at(registry_path)?;
    let conflicts = registry.workspaces.iter().any(|entry| {
        let same_root = Path::new(&entry.root_path) == root;
        if entry.id == id {
            !same_root
        } else {
            same_root
        }
    });
    if id.trim().is_empty() || conflicts {
        return Err(
            "The selected folder's workspace marker conflicts with the workspace registry.".into(),
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests;
