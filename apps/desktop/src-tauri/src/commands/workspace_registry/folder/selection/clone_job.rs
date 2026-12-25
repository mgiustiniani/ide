use super::{Purpose, SelectedFolder, WorkspaceFolderSelectionState, STALE};
use crate::commands::workspace_registry::folder::clone::DirectoryIdentity;
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

pub(super) struct RunningClone {
    input_id: String,
    pub(super) cancelled: Arc<AtomicBool>,
}

pub(in super::super) struct CloneJob<'a> {
    state: &'a WorkspaceFolderSelectionState,
    pub(in super::super) parent: PathBuf,
    pub(in super::super) identity: DirectoryIdentity,
    cancelled: Arc<AtomicBool>,
    output_id: String,
    revision: u64,
}

impl WorkspaceFolderSelectionState {
    pub(in super::super) fn begin_clone(
        &self,
        id: &str,
        revision: u64,
    ) -> Result<CloneJob<'_>, String> {
        let mut state = self.lock()?;
        if state.clone.is_some() || state.picker_open {
            return Err("Another folder operation is still running.".into());
        }
        let selected = state
            .pending
            .as_ref()
            .filter(|item| item.id == id)
            .ok_or(STALE)?;
        let Purpose::CloneParent(identity) = selected.purpose else {
            return Err(STALE.into());
        };
        let selected = state.pending.take().ok_or(STALE)?;
        if selected.revision != revision {
            return Err(STALE.into());
        }
        state.sequence = state.sequence.checked_add(1).ok_or(STALE)?;
        let cancelled = Arc::new(AtomicBool::new(false));
        state.clone = Some(RunningClone {
            input_id: selected.id,
            cancelled: cancelled.clone(),
        });
        Ok(CloneJob {
            state: self,
            parent: selected.root,
            identity,
            cancelled,
            output_id: state.sequence.to_string(),
            revision,
        })
    }

    pub(in super::super) fn cancel_clone(&self, id: &str) -> Result<(), String> {
        let mut state = self.lock()?;
        if let Some(job) = state.clone.as_ref().filter(|job| job.input_id == id) {
            job.cancelled.store(true, Ordering::Release);
        }
        if matches!(state.pending.as_ref(), Some(item) if item.id == id && matches!(item.purpose, Purpose::CloneParent(_)))
        {
            state.pending = None;
        }
        Ok(())
    }

    pub fn cancel_clone_before_window_close(&self) -> bool {
        let Ok(state) = self.lock() else { return true };
        let Some(job) = state.clone.as_ref() else {
            return false;
        };
        job.cancelled.store(true, Ordering::Release);
        true
    }
}

impl CloneJob<'_> {
    pub(in super::super) fn cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Acquire)
            || self.revision != super::super::workspace_authority_revision()
    }

    pub(in super::super) fn publish(
        &self,
        publish: impl FnOnce() -> Result<(PathBuf, DirectoryIdentity), String>,
    ) -> Result<String, String> {
        let mut state = self.state.lock()?;
        if self.cancelled() {
            return Err("The repository clone was cancelled or its workspace changed.".into());
        }
        let (root, identity) = publish()?;
        state.pending = Some(SelectedFolder {
            id: self.output_id.clone(),
            root,
            revision: self.revision,
            purpose: Purpose::Cloned(identity),
        });
        Ok(self.output_id.clone())
    }
}

impl Drop for CloneJob<'_> {
    fn drop(&mut self) {
        if let Ok(mut state) = self.state.lock() {
            state.clone = None;
        }
    }
}
