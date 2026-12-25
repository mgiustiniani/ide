use serde::Serialize;
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tauri::{Manager, WebviewWindow};

use super::{
    pick_folder, require_main, with_root_activation, workspace_authority_revision,
    WorkspaceFolderSelectionState,
};
use crate::commands::git_diff_review::process::capture_output_cancelable;

mod source;
mod staging;
pub(super) use staging::{directory_identity, DirectoryIdentity};

const DEADLINE: Duration = Duration::from_secs(300);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloneParent {
    selection_id: String,
    parent_path: PathBuf,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClonedRepository {
    selection_id: String,
    path: PathBuf,
}

#[tauri::command]
pub async fn choose_workspace_clone_parent(
    window: WebviewWindow,
) -> Result<Option<CloneParent>, String> {
    require_main(&window)?;
    crate::commands::blocking::run(move || {
        let state = window.state::<WorkspaceFolderSelectionState>();
        let picker = state.begin()?;
        let (revision, current) = with_root_activation(|| {
            Ok((
                workspace_authority_revision(),
                crate::workspace::workspace_root().ok(),
            ))
        })?;
        let Some(parent_path) = pick_folder(
            &window,
            "Select a parent folder for the cloned repository",
            current,
        )?
        else {
            return Ok(None);
        };
        with_root_activation(|| {
            if workspace_authority_revision() != revision {
                return Err("The workspace changed. Choose the destination again.".into());
            }
            let identity = directory_identity(&parent_path)?;
            let selection_id =
                picker.retain_clone_parent(parent_path.clone(), revision, identity)?;
            Ok(Some(CloneParent {
                selection_id,
                parent_path,
            }))
        })
    })
    .await
}

#[tauri::command]
pub async fn clone_workspace_repository(
    window: WebviewWindow,
    selection_id: String,
    source: String,
    directory_name: String,
) -> Result<ClonedRepository, String> {
    require_main(&window)?;
    crate::commands::blocking::run(move || {
        source::validate_directory_name(&directory_name)?;
        let source = source::RepositorySource::parse(&source)?;
        let state = window.state::<WorkspaceFolderSelectionState>();
        let job = with_root_activation(|| state.begin_clone(&selection_id, workspace_authority_revision()))?;
        let stage = staging::CloneStage::create(&job.parent, job.identity, &directory_name)?;
        let result = capture_output_cancelable(
            &mut source.command(&stage.directory()),
            Instant::now() + DEADLINE,
            || job.cancelled(),
        );
        if job.cancelled() {
            return Err("The repository clone was cancelled or its workspace changed.".into());
        }
        let output = result.map_err(|_| "Git did not complete the clone within its time and output limits. Check that Git is installed and retry.".to_owned())?;
        if !output.status.success() {
            return Err("Git could not clone this repository. Check the source, access and network connection.".into());
        }
        let path = job.parent.join(&directory_name);
        let selection_id = with_root_activation(|| job.publish(|| {
            let identity = stage.publish(&job.parent, job.identity, &directory_name)?;
            Ok((path.clone(), identity))
        }))?;
        Ok(ClonedRepository { path, selection_id })
    }).await
}

#[tauri::command]
pub fn cancel_workspace_clone(window: WebviewWindow, selection_id: String) -> Result<(), String> {
    require_main(&window)?;
    window
        .state::<WorkspaceFolderSelectionState>()
        .cancel_clone(&selection_id)
}

#[cfg(test)]
mod tests;
