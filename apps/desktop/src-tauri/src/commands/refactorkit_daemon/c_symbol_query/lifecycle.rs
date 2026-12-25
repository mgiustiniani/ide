use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use super::{Authorization, Session, CANCELLED};

const SHUTDOWN_WAIT: Duration = Duration::from_secs(2);

#[derive(Clone, Default)]
pub struct SavedCSymbolState(Arc<Service>);

#[derive(Default)]
struct Service {
    state: Mutex<Lifecycle>,
    retired: Condvar,
}

#[derive(Default)]
struct Lifecycle {
    closed: bool,
    pending_approval: Option<String>,
    approved: Option<Approved>,
    active: Option<Job>,
    retiring: usize,
}

struct Approved {
    authority: Arc<Authorization>,
    idle: Option<Session>,
}

struct Job {
    approval_id: String,
    request_id: String,
    cancelled: Arc<AtomicBool>,
}

pub(super) struct Lease {
    owner: SavedCSymbolState,
    pub(super) authority: Arc<Authorization>,
    pub(super) cancelled: Arc<AtomicBool>,
}

impl SavedCSymbolState {
    pub(super) fn approved_toolchain(
        &self,
        approval_id: &str,
    ) -> Result<Arc<Authorization>, String> {
        self.lock()?
            .approved
            .as_ref()
            .filter(|approved| approved.authority.id == approval_id)
            .map(|approved| approved.authority.clone())
            .ok_or_else(|| "Approve the C toolchain for this workspace again.".into())
    }

    pub(super) fn still_approved(&self, authority: &Arc<Authorization>) -> bool {
        self.approved_toolchain(&authority.id)
            .is_ok_and(|current| Arc::ptr_eq(authority, &current))
    }
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Lifecycle>, String> {
        self.0
            .state
            .lock()
            .map_err(|_| "C symbol service is unavailable.".to_owned())
    }

    pub(super) fn reserve_approval(&self, id: &str) -> Result<(), String> {
        let mut state = self.lock()?;
        if state.closed
            || state
                .approved
                .as_ref()
                .is_some_and(|approved| approved.authority.id == id)
        {
            return Err(CANCELLED.to_owned());
        }
        state.pending_approval = Some(id.to_owned());
        Ok(())
    }

    pub(super) fn approve(&self, authority: Authorization) -> Result<(), String> {
        let session = {
            let mut state = self.lock()?;
            if state.closed || state.pending_approval.as_ref() != Some(&authority.id) {
                return Err(CANCELLED.to_owned());
            }
            state.pending_approval = None;
            state.revoke(None);
            let previous = state.approved.replace(Approved {
                authority: Arc::new(authority),
                idle: None,
            });
            state.take_for_retirement(previous)
        };
        self.finish_retirement(session);
        Ok(())
    }

    pub(super) fn begin(
        &self,
        approval_id: &str,
        request_id: String,
    ) -> Result<(Lease, Option<Session>), String> {
        let mut state = self.lock()?;
        if state.closed || state.active.is_some() || state.retiring != 0 {
            return Err("The C symbol service is busy or closing.".to_owned());
        }
        let approved = state
            .approved
            .as_mut()
            .filter(|approved| approved.authority.id == approval_id)
            .ok_or("Approve the C toolchain for this workspace again.")?;
        let authority = Arc::clone(&approved.authority);
        let idle = approved.idle.take();
        let cancelled = Arc::new(AtomicBool::new(false));
        state.active = Some(Job {
            approval_id: approval_id.to_owned(),
            request_id,
            cancelled: Arc::clone(&cancelled),
        });
        Ok((
            Lease {
                owner: self.clone(),
                authority,
                cancelled,
            },
            idle,
        ))
    }

    pub(super) fn cancel(&self, request_id: &str) {
        if let Ok(state) = self.lock() {
            if let Some(job) = state
                .active
                .as_ref()
                .filter(|job| job.request_id == request_id)
            {
                job.cancelled.store(true, Ordering::Release);
            }
        }
    }

    pub(super) fn withdraw(&self, approval_id: &str) {
        let retired = self.lock().ok().and_then(|mut state| {
            if state.pending_approval.as_deref() == Some(approval_id) {
                state.pending_approval = None;
            }
            state.revoke(Some(approval_id));
            let approved = if state
                .approved
                .as_ref()
                .is_some_and(|approved| approved.authority.id == approval_id)
            {
                state.approved.take()
            } else {
                None
            };
            state.take_for_retirement(approved)
        });
        self.retire_in_background(retired);
    }

    pub fn retire_document(&self) {
        let retired = self.lock().ok().and_then(|mut state| {
            state.pending_approval = None;
            state.revoke(None);
            let approved = state.approved.take();
            state.take_for_retirement(approved)
        });
        self.retire_in_background(retired);
    }

    pub fn shutdown(&self) {
        let Ok(mut state) = self.lock() else { return };
        state.closed = true;
        state.pending_approval = None;
        state.revoke(None);
        let approved = state.approved.take();
        drop(state);
        drop(approved);
        if let Ok(state) = self.lock() {
            drop(
                self.0
                    .retired
                    .wait_timeout_while(state, SHUTDOWN_WAIT, |state| {
                        state.active.is_some() || state.retiring != 0
                    }),
            );
        }
    }
    fn retire_in_background(&self, session: Option<Session>) {
        if let Some(session) = session {
            let owner = self.clone();
            tauri::async_runtime::spawn_blocking(move || owner.finish_retirement(Some(session)));
        }
    }

    fn finish_retirement(&self, session: Option<Session>) {
        if let Some(session) = session {
            drop(session);
            if let Ok(mut state) = self.lock() {
                state.retiring -= 1;
                self.0.retired.notify_all();
            }
        }
    }
}

impl Lifecycle {
    fn take_for_retirement(&mut self, approved: Option<Approved>) -> Option<Session> {
        let session = approved.and_then(|approved| approved.idle);
        self.retiring += usize::from(session.is_some());
        session
    }

    fn revoke(&self, approval_id: Option<&str>) {
        if let Some(job) = self
            .active
            .as_ref()
            .filter(|job| approval_id.is_none_or(|id| job.approval_id == id))
        {
            job.cancelled.store(true, Ordering::Release);
        }
    }
}

impl Lease {
    pub(super) fn retain(&self, session: Session) -> Result<(), String> {
        let mut state = self.owner.lock()?;
        let approved = state
            .approved
            .as_mut()
            .filter(|approved| Arc::ptr_eq(&approved.authority, &self.authority))
            .ok_or(CANCELLED)?;
        if self.cancelled.load(Ordering::Acquire) {
            return Err(CANCELLED.to_owned());
        }
        approved.idle = Some(session);
        Ok(())
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        if let Ok(mut state) = self.owner.lock() {
            state.active = None;
            self.owner.0.retired.notify_all();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::refactorkit_daemon::c_symbol_query::{Toolchain, WorkspaceScope};
    use crate::commands::workspace_registry::current_workspace_binding_at;
    use serde_json::json;

    #[test]
    fn saved_c_symbol_approval_and_cancellation_belong_to_the_current_owner() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let workspace = std::env::temp_dir().join(format!(
            "ide-saved-c-approval-{}-{nonce}",
            std::process::id()
        ));
        std::fs::create_dir(&workspace).unwrap();
        let registry = workspace.join("registry.json");
        std::fs::write(
            &registry,
            json!({
                "version": 1, "currentWorkspaceId": "fixture",
                "workspaces": [{"id":"fixture","name":"Fixture","rootPath":workspace}],
            })
            .to_string(),
        )
        .unwrap();
        let binding = current_workspace_binding_at(&workspace, &registry).unwrap();
        let authority = |id: &str| Authorization {
            id: id.into(),
            scope: WorkspaceScope {
                binding: binding.clone(),
                revision: 1,
            },
            toolchain: Toolchain {
                clang: String::new(),
                clangd: String::new(),
                clang_format: String::new(),
            },
            tools: json!({}),
        };
        let state = SavedCSymbolState::default();
        assert!(state.begin("old", "first".into()).is_err());
        state.reserve_approval("old").unwrap();
        state.reserve_approval("current").unwrap();
        assert!(state.approve(authority("old")).is_err());
        state.approve(authority("current")).unwrap();
        let (first, _) = state.begin("current", "first".into()).unwrap();
        state.withdraw("old");
        state.cancel("other");
        assert!(!first.cancelled.load(Ordering::Acquire));
        assert!(state.begin("current", "second".into()).is_err());
        state.cancel("first");
        assert!(first.cancelled.load(Ordering::Acquire));
        drop(first);
        let (second, _) = state.begin("current", "second".into()).unwrap();
        state.cancel("first");
        assert!(!second.cancelled.load(Ordering::Acquire));
        state.reserve_approval("delayed").unwrap();
        state.retire_document();
        assert!(second.cancelled.load(Ordering::Acquire));
        assert!(state.approve(authority("delayed")).is_err());
        drop(second);
        assert!(state.begin("current", "late".into()).is_err());
        state.reserve_approval("withdrawn").unwrap();
        state.withdraw("withdrawn");
        assert!(state.approve(authority("withdrawn")).is_err());
        state.shutdown();
        assert!(state.reserve_approval("after-close").is_err());
        std::fs::remove_dir_all(workspace).unwrap();
    }
}
