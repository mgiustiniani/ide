use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};
#[cfg(target_os = "linux")]
use std::sync::atomic::Ordering;

const STALE: &str = "The workspace folder selection expired. Choose the folder again.";

#[derive(Default)]
pub struct WorkspaceFolderSelectionState(Mutex<Selections>);

#[derive(Default)]
struct Selections {
    sequence: u64,
    picker_open: bool,
    picker_retired: bool,
    pending: Option<SelectedFolder>,
    #[cfg(target_os = "linux")]
    clone: Option<RunningClone>,
}

struct SelectedFolder {
    id: String,
    revision: u64,
    root: PathBuf,
    purpose: Purpose,
}

enum Purpose {
    Open,
    #[cfg(target_os = "linux")]
    CloneParent(super::clone::DirectoryIdentity),
    #[cfg(target_os = "linux")]
    Cloned(super::clone::DirectoryIdentity),
}

impl WorkspaceFolderSelectionState {
    fn lock(&self) -> Result<MutexGuard<'_, Selections>, String> {
        self.0
            .lock()
            .map_err(|_| "Workspace folder selection is unavailable.".into())
    }

    pub(super) fn begin(&self) -> Result<FolderPicker<'_>, String> {
        let mut selections = self.lock()?;
        #[cfg(target_os = "linux")]
        if selections.clone.is_some() {
            return Err("A repository clone is still running.".into());
        }
        if selections.picker_open {
            return Err("A workspace folder chooser is already open.".into());
        }
        selections.sequence = selections
            .sequence
            .checked_add(1)
            .ok_or("Workspace folder selection is unavailable.")?;
        selections.pending = None;
        selections.picker_open = true;
        selections.picker_retired = false;
        Ok(FolderPicker(self))
    }

    pub(super) fn take(&self, id: &str, revision: u64) -> Result<PathBuf, String> {
        let mut selections = self.lock()?;
        if !matches!(&selections.pending, Some(selection) if selection.id == id) {
            return Err(STALE.into());
        }
        let selected = selections.pending.take().ok_or(STALE)?;
        if selected.revision != revision {
            return Err(STALE.into());
        }
        match selected.purpose {
            Purpose::Open => Ok(selected.root),
            #[cfg(target_os = "linux")]
            Purpose::Cloned(identity) if super::clone::directory_identity(&selected.root)? == identity => Ok(selected.root),
            #[cfg(target_os = "linux")]
            _ => Err(STALE.into()),
        }
    }

    pub(super) fn discard(&self, id: &str) -> Result<(), String> {
        let mut selections = self.lock()?;
        if matches!(&selections.pending, Some(selection) if selection.id == id) {
            selections.pending = None;
        }
        Ok(())
    }

    pub fn retire_document(&self) {
        if let Ok(mut selections) = self.lock() {
            selections.pending = None;
            selections.picker_retired = true;
            #[cfg(target_os = "linux")]
            if let Some(job) = &selections.clone {
                job.cancelled.store(true, Ordering::Release);
            }
        }
    }
}

pub(super) struct FolderPicker<'a>(&'a WorkspaceFolderSelectionState);

impl FolderPicker<'_> {
    pub(super) fn retain(self, root: PathBuf, revision: u64) -> Result<String, String> {
        self.retain_as(root, revision, Purpose::Open)
    }

    #[cfg(target_os = "linux")]
    pub(super) fn retain_clone_parent(
        self,
        root: PathBuf,
        revision: u64,
        identity: super::clone::DirectoryIdentity,
    ) -> Result<String, String> {
        self.retain_as(root, revision, Purpose::CloneParent(identity))
    }

    fn retain_as(self, root: PathBuf, revision: u64, purpose: Purpose) -> Result<String, String> {
        let mut selections = self.0.lock()?;
        if selections.picker_retired {
            return Err(STALE.into());
        }
        let id = selections.sequence.to_string();
        selections.pending = Some(SelectedFolder {
            id: id.clone(),
            revision,
            root,
            purpose,
        });
        Ok(id)
    }
}

#[cfg(target_os = "linux")]
mod clone_job;
#[cfg(target_os = "linux")]
use clone_job::RunningClone;

impl Drop for FolderPicker<'_> {
    fn drop(&mut self) {
        if let Ok(mut selections) = self.0.lock() {
            selections.picker_open = false;
        }
    }
}
