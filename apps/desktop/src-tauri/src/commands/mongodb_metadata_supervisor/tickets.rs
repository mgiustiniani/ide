//! One-shot native authorizations for read-only MongoDB metadata requests.
use super::{
    workspace::{valid_request_id, AccessFailure, WorkspaceLease, WorkspaceMetadataService},
    Failure, MongoDocumentId, MongoReadResult,
};
use crate::mongodb_metadata_request::WorkerRequest;
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc, Arc, Mutex,
    },
    time::Duration,
};

const MAX_AUTHORIZATIONS: usize = 4096;
const MAX_DOCUMENT_ATTESTATIONS: usize = 8;
const DOCUMENT_ATTESTATION_TIMEOUT: Duration = Duration::from_secs(5);
const DOCUMENT_ID_SCRIPT: &str = "globalThis.__ideMongoMetadataDocumentId ?? null";

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MetadataOperation {
    ListIndexes,
}

/// Paths must be supplied by the native workspace owner, never by a renderer.
pub struct MetadataRequest<'a> {
    pub workspace_id: &'a str,
    pub generation: u64,
    pub request_id: &'a str,
    pub port: u16,
    pub database: Option<&'a str>,
    pub collection: Option<&'a str>,
    pub lookup: Option<&'a MongoDocumentId>,
    pub operation: Option<MetadataOperation>,
    pub trusted: bool,
    pub root: &'a Path,
    pub registry: &'a Path,
}

pub struct MetadataRequestBroker {
    service: Arc<WorkspaceMetadataService>,
    // Preparation takes workspace authority before this lock; do not call the service while holding it.
    state: Mutex<State>,
    document_attestations: AtomicUsize,
}

#[derive(Default)]
struct State {
    authorizations: HashMap<String, Authorization>,
    request_ids: HashSet<String>,
}

struct Authorization {
    lease: WorkspaceLease,
    document_id: Option<String>,
    request_id: String,
    worker_request: WorkerRequest,
    cancel: Arc<AtomicBool>,
    phase: Phase,
}

#[derive(PartialEq, Eq)]
enum Phase {
    Prepared,
    Running,
    CancelledBeforeStart,
    Cancelling,
    Finished,
    CleanupPending,
}

/// A cancellation request is distinct from confirmed completion or cleanup.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MetadataRequestStatus {
    Prepared,
    Running,
    Cancelling,
    Settled,
    CleanupPending,
}

impl Phase {
    fn status(&self) -> MetadataRequestStatus {
        match self {
            Self::Prepared => MetadataRequestStatus::Prepared,
            Self::Running => MetadataRequestStatus::Running,
            Self::Cancelling => MetadataRequestStatus::Cancelling,
            Self::CancelledBeforeStart | Self::Finished => MetadataRequestStatus::Settled,
            Self::CleanupPending => MetadataRequestStatus::CleanupPending,
        }
    }
}

fn valid_handle(handle: &str) -> bool {
    handle.len() == 32
        && handle
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

impl MetadataRequestBroker {
    pub fn new(service: Arc<WorkspaceMetadataService>) -> Self {
        Self {
            service,
            state: Mutex::new(State::default()),
            document_attestations: AtomicUsize::new(0),
        }
    }

    /// Called off the UI thread: the callback observes the webview's current document.
    pub fn prepare_for_document<R: tauri::Runtime>(
        &self,
        request: MetadataRequest<'_>,
        document_id: &str,
        expected_authority_revision: u64,
        webview: &tauri::Webview<R>,
    ) -> Result<String, AccessFailure> {
        if webview.label() != "main"
            || expected_authority_revision == 0
            || expected_authority_revision > 9_007_199_254_740_991
        {
            return Err(AccessFailure::Invalid);
        }
        self.prepare_with_document(
            request,
            document_id,
            expected_authority_revision,
            DOCUMENT_ATTESTATION_TIMEOUT,
            |callback| {
                webview
                    .eval_with_callback(DOCUMENT_ID_SCRIPT, callback)
                    .map_err(|_| ())
            },
        )
    }

    pub(super) fn prepare_with_document(
        &self,
        request: MetadataRequest<'_>,
        document_id: &str,
        expected_authority_revision: u64,
        timeout: Duration,
        evaluate: impl FnOnce(Box<dyn Fn(String) + Send>) -> Result<(), ()>,
    ) -> Result<String, AccessFailure> {
        if !request.trusted
            || request.port == 0
            || !valid_request_id(request.request_id)
            || !valid_request_id(document_id)
            || timeout.is_zero()
        {
            return Err(AccessFailure::Invalid);
        }
        let lease = self.service.capture(
            request.workspace_id,
            request.generation,
            request.root,
            request.registry,
        )?;
        if !lease.has_authority_revision(expected_authority_revision) {
            return Err(AccessFailure::Stale);
        }
        self.attest_document(document_id, timeout, evaluate)?;
        self.commit_prepared(request, lease, Some(document_id))
    }

    fn attest_document(
        &self,
        document_id: &str,
        timeout: Duration,
        evaluate: impl FnOnce(Box<dyn Fn(String) + Send>) -> Result<(), ()>,
    ) -> Result<(), AccessFailure> {
        let _slot = AttestationSlot::acquire(&self.document_attestations)?;
        let (sender, receiver) = mpsc::sync_channel(1);
        evaluate(Box::new(move |value| {
            let _ = sender.try_send(value);
        }))
        .map_err(|_| AccessFailure::Unavailable)?;
        let observed = receiver
            .recv_timeout(timeout)
            .map_err(|_| AccessFailure::Unavailable)?;
        if observed.len() > 64 {
            return Err(AccessFailure::Stale);
        }
        let observed: String = serde_json::from_str(&observed).map_err(|_| AccessFailure::Stale)?;
        if observed != document_id {
            return Err(AccessFailure::Stale);
        }
        Ok(())
    }

    #[cfg(test)]
    pub(super) fn poison_state_for_test(&self) {
        let _state = self.state.lock().unwrap();
        panic!("controlled broker state failure");
    }

    /// Capture authority without starting a worker or contacting a database.
    pub fn prepare(&self, request: MetadataRequest<'_>) -> Result<String, AccessFailure> {
        if !request.trusted || request.port == 0 || !valid_request_id(request.request_id) {
            return Err(AccessFailure::Invalid);
        }
        let lease = self.service.capture(
            request.workspace_id,
            request.generation,
            request.root,
            request.registry,
        )?;
        self.commit_prepared(request, lease, None)
    }

    #[cfg(test)]
    pub(super) fn prepare_captured(
        &self,
        request: MetadataRequest<'_>,
        lease: WorkspaceLease,
    ) -> Result<String, AccessFailure> {
        self.commit_prepared(request, lease, None)
    }

    fn commit_prepared(
        &self,
        request: MetadataRequest<'_>,
        lease: WorkspaceLease,
        document_id: Option<&str>,
    ) -> Result<String, AccessFailure> {
        if !request.trusted || request.port == 0 || !valid_request_id(request.request_id) {
            return Err(AccessFailure::Invalid);
        }
        let worker_request = match (request.operation, request.database, request.collection, request.lookup) {
            (Some(MetadataOperation::ListIndexes), Some(database), Some(collection), None) => WorkerRequest::ListIndexes {
                port: request.port,
                database: database.to_owned(),
                collection: collection.to_owned(),
            },
            (None, Some(database), Some(collection), Some(lookup)) => WorkerRequest::FindDocument {
                port: request.port,
                database: database.to_owned(),
                collection: collection.to_owned(),
                lookup: lookup.clone(),
            },
            (None, Some(database), Some(collection), None) => WorkerRequest::SampleDocuments {
                port: request.port,
                database: database.to_owned(),
                collection: collection.to_owned(),
            },
            (None, Some(database), None, None) => WorkerRequest::ListCollections {
                port: request.port,
                database: database.to_owned(),
            },
            (None, None, None, None) => WorkerRequest::ListDatabases { port: request.port },
            _ => return Err(AccessFailure::Invalid),
        };
        if !worker_request.is_valid() {
            return Err(AccessFailure::Invalid);
        }
        let mut random = [0u8; 128];
        getrandom::fill(&mut random).map_err(|_| AccessFailure::Unavailable)?;
        let candidates: Vec<String> = random
            .chunks_exact(16)
            .map(|bytes| bytes.iter().map(|byte| format!("{byte:02x}")).collect())
            .collect();
        self.service.with_current_lease(&lease, || {
            let mut state = self.state.lock().map_err(|_| AccessFailure::Unavailable)?;
            if state.request_ids.contains(request.request_id) {
                return Err(AccessFailure::Duplicate);
            }
            if state.authorizations.len() >= MAX_AUTHORIZATIONS {
                return Err(AccessFailure::Exhausted);
            }
            let handle = candidates
                .into_iter()
                .find(|candidate| !state.authorizations.contains_key(candidate))
                .ok_or(AccessFailure::Unavailable)?;
            state.request_ids.insert(request.request_id.to_owned());
            state.authorizations.insert(
                handle.clone(),
                Authorization {
                    lease: lease.clone(),
                    document_id: document_id.map(str::to_owned),
                    request_id: request.request_id.to_owned(),
                    worker_request,
                    cancel: Arc::new(AtomicBool::new(false)),
                    phase: Phase::Prepared,
                },
            );
            Ok(handle)
        })
    }

    pub fn execute(&self, handle: &str) -> Result<MongoReadResult, AccessFailure> {
        self.execute_scoped(handle, None)
    }

    /// Recheck the originating document before allowing the handle to start a worker.
    pub fn execute_for_document<R: tauri::Runtime>(
        &self,
        handle: &str,
        document_id: &str,
        webview: &tauri::Webview<R>,
    ) -> Result<MongoReadResult, AccessFailure> {
        if webview.label() != "main" || !valid_handle(handle) || !valid_request_id(document_id) {
            return Err(AccessFailure::Invalid);
        }
        self.execute_with_document(handle, document_id, |callback| {
            webview
                .eval_with_callback(DOCUMENT_ID_SCRIPT, callback)
                .map_err(|_| ())
        })
    }

    pub(super) fn execute_with_document(
        &self,
        handle: &str,
        document_id: &str,
        evaluate: impl FnOnce(Box<dyn Fn(String) + Send>) -> Result<(), ()>,
    ) -> Result<MongoReadResult, AccessFailure> {
        self.attest_document(document_id, DOCUMENT_ATTESTATION_TIMEOUT, evaluate)?;
        self.execute_scoped(handle, Some(document_id))
    }

    fn execute_scoped(
        &self,
        handle: &str,
        document_id: Option<&str>,
    ) -> Result<MongoReadResult, AccessFailure> {
        self.run_prepared(handle, document_id, |lease, request_id, request, cancel| {
            self.service
                .read_with_cancellation(lease, request_id, request, cancel)
        })
    }

    #[cfg(test)]
    pub(super) fn execute_using(
        &self,
        handle: &str,
        run: impl FnOnce(
            &WorkspaceLease,
            &str,
            &WorkerRequest,
            Arc<AtomicBool>,
        ) -> Result<MongoReadResult, AccessFailure>,
    ) -> Result<MongoReadResult, AccessFailure> {
        self.run_prepared(handle, None, run)
    }

    fn run_prepared(
        &self,
        handle: &str,
        document_id: Option<&str>,
        run: impl FnOnce(
            &WorkspaceLease,
            &str,
            &WorkerRequest,
            Arc<AtomicBool>,
        ) -> Result<MongoReadResult, AccessFailure>,
    ) -> Result<MongoReadResult, AccessFailure> {
        if !valid_handle(handle) {
            return Err(AccessFailure::Invalid);
        }
        let (lease, request_id, worker_request, cancel) = {
            let mut state = self.state.lock().map_err(|_| AccessFailure::Unavailable)?;
            let authorization = state
                .authorizations
                .get_mut(handle)
                .ok_or(AccessFailure::Stale)?;
            if authorization.document_id.as_deref() != document_id {
                return Err(AccessFailure::Stale);
            }
            match authorization.phase {
                Phase::Prepared => authorization.phase = Phase::Running,
                Phase::CancelledBeforeStart => return Err(AccessFailure::Cancelled),
                Phase::Running | Phase::Cancelling | Phase::Finished | Phase::CleanupPending => {
                    return Err(AccessFailure::Duplicate);
                }
            }
            (
                authorization.lease.clone(),
                authorization.request_id.clone(),
                authorization.worker_request.clone(),
                Arc::clone(&authorization.cancel),
            )
        };
        let mut flight = InFlight {
            broker: self,
            handle,
            cancel: Arc::clone(&cancel),
            finished: false,
        };
        let result = run(&lease, &request_id, &worker_request, cancel);
        let cleanup_pending = matches!(result, Err(AccessFailure::Worker(Failure::CleanupPending)));
        let committed = (|| {
            let mut state = self.state.lock().map_err(|_| AccessFailure::Unavailable)?;
            let authorization = state
                .authorizations
                .get_mut(handle)
                .ok_or(AccessFailure::Unavailable)?;
            let cancelled = authorization.phase == Phase::Cancelling;
            authorization.phase = if cleanup_pending {
                Phase::CleanupPending
            } else {
                Phase::Finished
            };
            flight.finished = true;
            if cancelled {
                return Err(AccessFailure::Cancelled);
            }
            result
        })();
        if cleanup_pending {
            Err(AccessFailure::Worker(Failure::CleanupPending))
        } else {
            committed
        }
    }

    /// Cancel a prepared or running request without waiting for workspace activation.
    pub fn cancel(&self, handle: &str) -> Result<bool, AccessFailure> {
        if !valid_handle(handle) {
            return Err(AccessFailure::Invalid);
        }
        let mut state = self.state.lock().map_err(|_| AccessFailure::Unavailable)?;
        let authorization = state
            .authorizations
            .get_mut(handle)
            .ok_or(AccessFailure::Stale)?;
        match authorization.phase {
            Phase::Prepared | Phase::Running => {
                authorization.phase = if authorization.phase == Phase::Prepared {
                    Phase::CancelledBeforeStart
                } else {
                    Phase::Cancelling
                };
                authorization.cancel.store(true, Ordering::Release);
                Ok(true)
            }
            Phase::CancelledBeforeStart
            | Phase::Cancelling
            | Phase::Finished
            | Phase::CleanupPending => Ok(false),
        }
    }

    /// Read lifecycle state without treating a cancellation request as a reaped worker.
    pub fn status(&self, handle: &str) -> Result<MetadataRequestStatus, AccessFailure> {
        if !valid_handle(handle) {
            return Err(AccessFailure::Invalid);
        }
        let state = self.state.lock().map_err(|_| AccessFailure::Unavailable)?;
        Ok(state
            .authorizations
            .get(handle)
            .ok_or(AccessFailure::Stale)?
            .phase
            .status())
    }

    /// Retry retained workers; a running authorization is never reported as settled.
    pub fn retry_cleanup(&self, handle: &str) -> Result<MetadataRequestStatus, AccessFailure> {
        if self.status(handle)? != MetadataRequestStatus::CleanupPending {
            return self.status(handle);
        }
        self.service.retry_cleanup();
        let no_owned_workers = self.service.pending() == 0;
        let mut state = self.state.lock().map_err(|_| AccessFailure::Unavailable)?;
        let authorization = state
            .authorizations
            .get_mut(handle)
            .ok_or(AccessFailure::Stale)?;
        if no_owned_workers && authorization.phase == Phase::CleanupPending {
            authorization.phase = Phase::Finished;
        }
        Ok(authorization.phase.status())
    }
}

struct AttestationSlot<'a>(&'a AtomicUsize);

impl<'a> AttestationSlot<'a> {
    fn acquire(active: &'a AtomicUsize) -> Result<Self, AccessFailure> {
        active
            .fetch_update(Ordering::AcqRel, Ordering::Acquire, |count| {
                (count < MAX_DOCUMENT_ATTESTATIONS).then_some(count + 1)
            })
            .map_err(|_| AccessFailure::Exhausted)?;
        Ok(Self(active))
    }
}

impl Drop for AttestationSlot<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Release);
    }
}

struct InFlight<'a> {
    broker: &'a MetadataRequestBroker,
    handle: &'a str,
    cancel: Arc<AtomicBool>,
    finished: bool,
}

impl Drop for InFlight<'_> {
    fn drop(&mut self) {
        if self.finished {
            return;
        }
        self.cancel.store(true, Ordering::Release);
        if let Ok(mut state) = self.broker.state.lock() {
            if let Some(authorization) = state.authorizations.get_mut(self.handle) {
                if matches!(authorization.phase, Phase::Running | Phase::Cancelling) {
                    authorization.phase = Phase::CleanupPending;
                }
            }
        }
    }
}

#[cfg(test)]
mod document_tests {
    use super::*;

    #[test]
    fn attestation_admission_is_bounded_and_slots_are_released() {
        let active = AtomicUsize::new(0);
        let mut slots: Vec<_> = (0..MAX_DOCUMENT_ATTESTATIONS)
            .map(|_| AttestationSlot::acquire(&active).unwrap())
            .collect();
        assert!(matches!(
            AttestationSlot::acquire(&active),
            Err(AccessFailure::Exhausted)
        ));
        drop(slots.pop());
        slots.push(AttestationSlot::acquire(&active).unwrap());
        drop(slots);
        assert_eq!(active.load(Ordering::Acquire), 0);
    }
}
