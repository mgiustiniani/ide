//! Workspace-bound admission for the local, read-only MongoDB metadata worker.
//!
//! The caller must obtain the root and registry from the native workspace owner,
//! not from a renderer. This module does not expose a Tauri command or choose a worker.
use super::{Failure, MetadataSupervisor, MongoReadResult};
use crate::commands::workspace_registry::{
    active_workspace_generation, current_workspace_binding_at,
    current_workspace_binding_is_current, with_root_activation, workspace_authority_revision,
    CurrentWorkspaceBinding,
};
use crate::mongodb_metadata_request::WorkerRequest;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

const MAX_IDENTITIES: usize = 4096;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

#[derive(Debug, PartialEq, Eq)]
pub enum AccessFailure {
    Invalid,
    Stale,
    Duplicate,
    Cancelled,
    Exhausted,
    Unavailable,
    Worker(Failure),
}

#[derive(Clone)]
pub struct WorkspaceLease {
    owner: Arc<()>,
    binding: CurrentWorkspaceBinding,
    activation: u64,
    authority_revision: u64,
    generation: u64,
    revision: u64,
}

impl PartialEq for WorkspaceLease {
    fn eq(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.owner, &other.owner)
            && self.binding == other.binding
            && self.activation == other.activation
            && self.authority_revision == other.authority_revision
            && self.generation == other.generation
            && self.revision == other.revision
    }
}
impl Eq for WorkspaceLease {}

impl WorkspaceLease {
    /// The caller must obtain this value from the native workspace activation result.
    pub(super) fn has_authority_revision(&self, revision: u64) -> bool {
        self.authority_revision == revision
    }
}

pub struct WorkspaceMetadataService {
    owner: Arc<()>,
    worker: PathBuf,
    timeout: Duration,
    supervisor: MetadataSupervisor,
    ledger: Mutex<Ledger>,
}

#[derive(Default)]
struct Ledger {
    revision: u64,
    closed: bool,
    identities: HashMap<String, Entry>,
}

struct Entry {
    lease: WorkspaceLease,
    status: Status,
}

enum Status {
    ReservedCancellation,
    Running(Arc<AtomicBool>),
    Finished,
}

fn under_workspace_lock<T>(
    work: impl FnOnce() -> Result<T, AccessFailure>,
) -> Result<T, AccessFailure> {
    with_root_activation(|| Ok(work())).map_err(|_| AccessFailure::Unavailable)?
}

pub(super) fn valid_request_id(value: &str) -> bool {
    uuid::Uuid::parse_str(value).is_ok_and(|id| {
        id.to_string() == value
            && id.get_version_num() == 4
            && id.get_variant() == uuid::Variant::RFC4122
    })
}

impl WorkspaceMetadataService {
    pub(super) fn worker_available(&self) -> bool {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(&self.worker)
            .is_ok_and(|metadata| metadata.is_file() && metadata.permissions().mode() & 0o111 != 0)
    }

    /// The worker path is chosen by trusted native composition, never by a renderer.
    pub fn new(worker: PathBuf, timeout: Duration) -> Result<Self, AccessFailure> {
        if !worker.is_absolute() || timeout.is_zero() || timeout > Duration::from_secs(30) {
            return Err(AccessFailure::Invalid);
        }
        Ok(Self {
            owner: Arc::new(()),
            worker,
            timeout,
            supervisor: MetadataSupervisor::default(),
            ledger: Mutex::new(Ledger::default()),
        })
    }

    /// Capture the current native workspace. Root and registry must be trusted native paths.
    pub fn capture(
        &self,
        workspace_id: &str,
        generation: u64,
        root: &Path,
        registry: &Path,
    ) -> Result<WorkspaceLease, AccessFailure> {
        if workspace_id.is_empty()
            || workspace_id.len() > 256
            || workspace_id.chars().any(char::is_control)
            || generation == 0
            || generation > MAX_SAFE_INTEGER
        {
            return Err(AccessFailure::Invalid);
        }
        under_workspace_lock(|| {
            let binding =
                current_workspace_binding_at(root, registry).map_err(|_| AccessFailure::Stale)?;
            if binding.workspace_id != workspace_id {
                return Err(AccessFailure::Stale);
            }
            let ledger = self.ledger.lock().map_err(|_| AccessFailure::Unavailable)?;
            if ledger.closed {
                return Err(AccessFailure::Unavailable);
            }
            Ok(WorkspaceLease {
                owner: Arc::clone(&self.owner),
                binding,
                activation: active_workspace_generation(),
                authority_revision: workspace_authority_revision(),
                generation,
                revision: ledger.revision,
            })
        })
    }

    fn current(&self, lease: &WorkspaceLease, ledger: &Ledger) -> bool {
        Arc::ptr_eq(&self.owner, &lease.owner)
            && !ledger.closed
            && ledger.revision == lease.revision
            && active_workspace_generation() == lease.activation
            && workspace_authority_revision() == lease.authority_revision
            && current_workspace_binding_is_current(&lease.binding)
    }

    /// Commit a native authorization only while its captured workspace is still current.
    pub(super) fn with_current_lease<T>(
        &self,
        lease: &WorkspaceLease,
        commit: impl FnOnce() -> Result<T, AccessFailure>,
    ) -> Result<T, AccessFailure> {
        under_workspace_lock(|| {
            let ledger = self.ledger.lock().map_err(|_| AccessFailure::Unavailable)?;
            if !self.current(lease, &ledger) {
                return Err(AccessFailure::Stale);
            }
            commit()
        })
    }

    /// Read names only after explicit consent; each request identity is single-use.
    pub fn list(
        &self,
        lease: &WorkspaceLease,
        request_id: &str,
        port: u16,
        trusted: bool,
    ) -> Result<Vec<String>, AccessFailure> {
        self.execute(lease, request_id, port, trusted, |token| {
            self.supervisor
                .list(&self.worker, port, self.timeout, token)
        })
    }

    pub(super) fn read_with_cancellation(
        &self,
        lease: &WorkspaceLease,
        request_id: &str,
        request: &WorkerRequest,
        token: Arc<AtomicBool>,
    ) -> Result<MongoReadResult, AccessFailure> {
        self.execute_with_token(
            lease,
            request_id,
            request.port(),
            true,
            Some(token),
            |token| {
                self.supervisor
                    .read(&self.worker, request, self.timeout, token)
            },
        )
    }

    fn execute(
        &self,
        lease: &WorkspaceLease,
        request_id: &str,
        port: u16,
        trusted: bool,
        run: impl FnOnce(Arc<AtomicBool>) -> Result<Vec<String>, Failure>,
    ) -> Result<Vec<String>, AccessFailure> {
        self.execute_with_token(lease, request_id, port, trusted, None, run)
    }

    fn execute_with_token<T>(
        &self,
        lease: &WorkspaceLease,
        request_id: &str,
        port: u16,
        trusted: bool,
        external: Option<Arc<AtomicBool>>,
        run: impl FnOnce(Arc<AtomicBool>) -> Result<T, Failure>,
    ) -> Result<T, AccessFailure> {
        if !trusted || port == 0 || !valid_request_id(request_id) {
            return Err(AccessFailure::Invalid);
        }
        let token = under_workspace_lock(|| {
            let mut ledger = self.ledger.lock().map_err(|_| AccessFailure::Unavailable)?;
            if !self.current(lease, &ledger) {
                return Err(AccessFailure::Stale);
            }
            if let Some(entry) = ledger.identities.get(request_id) {
                return Err(
                    if entry.lease == *lease && matches!(entry.status, Status::ReservedCancellation)
                    {
                        AccessFailure::Cancelled
                    } else {
                        AccessFailure::Duplicate
                    },
                );
            }
            if ledger.identities.len() >= MAX_IDENTITIES {
                return Err(AccessFailure::Exhausted);
            }
            let token = external.unwrap_or_else(|| Arc::new(AtomicBool::new(false)));
            ledger.identities.insert(
                request_id.to_owned(),
                Entry {
                    lease: lease.clone(),
                    status: Status::Running(Arc::clone(&token)),
                },
            );
            Ok(token)
        })?;
        let mut in_flight = InFlight {
            service: self,
            id: request_id,
            finished: false,
        };
        let result = run(Arc::clone(&token));
        let cleanup_pending = matches!(result, Err(Failure::CleanupPending));
        let committed = under_workspace_lock(|| {
            let mut ledger = self.ledger.lock().map_err(|_| AccessFailure::Unavailable)?;
            let current = self.current(lease, &ledger);
            let entry = ledger
                .identities
                .get_mut(request_id)
                .ok_or(AccessFailure::Unavailable)?;
            if entry.lease != *lease || !matches!(entry.status, Status::Running(_)) {
                return Err(AccessFailure::Unavailable);
            }
            let cancelled = token.load(Ordering::Acquire);
            entry.status = Status::Finished;
            in_flight.finished = true;
            if matches!(result, Err(Failure::CleanupPending)) {
                return Err(AccessFailure::Worker(Failure::CleanupPending));
            }
            if !current {
                return Err(AccessFailure::Stale);
            }
            if cancelled {
                return Err(AccessFailure::Cancelled);
            }
            result.map_err(AccessFailure::Worker)
        });
        if cleanup_pending {
            Err(AccessFailure::Worker(Failure::CleanupPending))
        } else {
            committed
        }
    }

    /// An early cancellation reserves the identity so a delayed request cannot start.
    pub fn cancel(&self, lease: &WorkspaceLease, request_id: &str) -> Result<bool, AccessFailure> {
        if !valid_request_id(request_id) {
            return Err(AccessFailure::Invalid);
        }
        under_workspace_lock(|| {
            let mut ledger = self.ledger.lock().map_err(|_| AccessFailure::Unavailable)?;
            if !self.current(lease, &ledger) {
                return Err(AccessFailure::Stale);
            }
            if let Some(entry) = ledger.identities.get_mut(request_id) {
                if entry.lease != *lease {
                    return Err(AccessFailure::Duplicate);
                }
                return match &entry.status {
                    Status::ReservedCancellation => Ok(true),
                    Status::Running(token) => {
                        token.store(true, Ordering::Release);
                        Ok(true)
                    }
                    Status::Finished => Ok(false),
                };
            }
            if ledger.identities.len() >= MAX_IDENTITIES {
                return Err(AccessFailure::Exhausted);
            }
            ledger.identities.insert(
                request_id.to_owned(),
                Entry {
                    lease: lease.clone(),
                    status: Status::ReservedCancellation,
                },
            );
            Ok(true)
        })
    }

    /// Revoke captured leases and signal their outstanding workers without claiming immediate exit.
    pub fn retire(&self) -> Result<(), AccessFailure> {
        // Admission and publication hold this same ledger lock.  Taking the workspace lock here
        // would deadlock callers retiring the service while a workspace activation is in progress.
        let mut ledger = self.ledger.lock().map_err(|_| AccessFailure::Unavailable)?;
        for entry in ledger.identities.values() {
            if let Status::Running(token) = &entry.status {
                token.store(true, Ordering::Release);
            }
        }
        match ledger.revision.checked_add(1) {
            Some(revision) => {
                ledger.revision = revision;
                Ok(())
            }
            None => {
                ledger.closed = true;
                Err(AccessFailure::Exhausted)
            }
        }
    }

    /// Permanently refuse new requests and signal owned workers to stop.
    /// The returned count is not a deadline or a guarantee that cleanup has completed.
    pub fn shutdown(&self) -> Result<usize, AccessFailure> {
        let admission = (|| {
            let mut ledger = self.ledger.lock().map_err(|_| AccessFailure::Unavailable)?;
            ledger.closed = true;
            for entry in ledger.identities.values() {
                if let Status::Running(token) = &entry.status {
                    token.store(true, Ordering::Release);
                }
            }
            Ok(())
        })();
        let pending = self.supervisor.shutdown();
        admission.map(|()| pending)
    }

    /// Retry retirement of workers retained by the supervisor after cleanup failed.
    pub fn retry_cleanup(&self) -> usize {
        self.supervisor.retry_cleanup()
    }

    /// Count workers still owned by this service, including those awaiting cleanup.
    pub fn pending(&self) -> usize {
        self.supervisor.pending()
    }
}

struct InFlight<'a> {
    service: &'a WorkspaceMetadataService,
    id: &'a str,
    finished: bool,
}

impl Drop for InFlight<'_> {
    fn drop(&mut self) {
        if self.finished {
            return;
        }
        if let Ok(mut ledger) = self.service.ledger.lock() {
            if let Some(entry) = ledger.identities.get_mut(self.id) {
                entry.status = Status::Finished;
            }
        }
    }
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod ticket_tests;
