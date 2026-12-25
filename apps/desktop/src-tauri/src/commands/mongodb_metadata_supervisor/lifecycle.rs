//! Native ownership of the optional local MongoDB metadata service.
use super::{
    tickets::MetadataRequestBroker,
    workspace::{AccessFailure, WorkspaceMetadataService},
};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

const WORKER_NAME: &str = "ide-mongodb-metadata-worker";

/// A missing executable path leaves the optional service unavailable.
pub struct MongoMetadataLifecycle {
    service: Option<Arc<WorkspaceMetadataService>>,
    broker: Option<MetadataRequestBroker>,
}

impl Default for MongoMetadataLifecycle {
    fn default() -> Self {
        Self::from_executable(std::env::current_exe().ok().as_deref())
    }
}

impl MongoMetadataLifecycle {
    /// The executable path must come from native application composition.
    pub fn from_executable(executable: Option<&Path>) -> Self {
        let service = executable
            .and_then(worker_beside_executable)
            .and_then(|path| WorkspaceMetadataService::new(path, Duration::from_secs(10)).ok())
            .map(Arc::new);
        Self::from_service(service)
    }

    fn from_service(service: Option<Arc<WorkspaceMetadataService>>) -> Self {
        let broker = service
            .as_ref()
            .map(|value| MetadataRequestBroker::new(Arc::clone(value)));
        Self { service, broker }
    }

    /// Only native composition receives this service; no renderer chooses the worker path.
    pub fn service(&self) -> Option<&WorkspaceMetadataService> {
        self.service.as_deref()
    }

    /// Native callers can prepare a one-shot request without exposing the worker path.
    pub fn broker(&self) -> Option<&MetadataRequestBroker> {
        self.broker.as_ref()
    }

    pub fn worker_available(&self) -> bool {
        self.service()
            .is_some_and(WorkspaceMetadataService::worker_available)
    }

    #[cfg(test)]
    pub(super) fn with_service(service: Arc<WorkspaceMetadataService>) -> Self {
        Self::from_service(Some(service))
    }

    /// Invalidate the current document or workspace without making the service terminal.
    pub fn retire(&self) -> Result<(), AccessFailure> {
        match &self.service {
            Some(service) => service.retire(),
            None => Ok(()),
        }
    }

    /// Signal terminal shutdown; the returned count is not a cleanup deadline.
    pub fn shutdown(&self) -> Result<usize, AccessFailure> {
        match &self.service {
            Some(service) => service.shutdown(),
            None => Ok(0),
        }
    }
}

fn worker_beside_executable(executable: &Path) -> Option<PathBuf> {
    if !executable.is_absolute() || executable.file_name().is_none() {
        return None;
    }
    Some(executable.parent()?.join(WORKER_NAME))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chooses_only_a_fixed_sibling_of_an_absolute_executable() {
        assert_eq!(
            worker_beside_executable(Path::new("/opt/ide/ide")),
            Some(PathBuf::from("/opt/ide/ide-mongodb-metadata-worker"))
        );
        assert_eq!(worker_beside_executable(Path::new("ide")), None);
        assert_eq!(worker_beside_executable(Path::new("/")), None);
        assert!(MongoMetadataLifecycle::from_executable(None)
            .service()
            .is_none());
    }
}
