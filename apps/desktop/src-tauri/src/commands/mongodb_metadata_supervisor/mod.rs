//! Internal Linux supervisor; callers must supply a trusted worker and workspace authority.
mod process;
mod registry;

use registry::Registry;
use std::{
    path::Path,
    sync::{atomic::AtomicBool, Arc, Mutex, OnceLock},
    time::Duration,
};

#[derive(Debug, PartialEq, Eq)]
pub enum Failure {
    Invalid,
    Busy,
    Shutdown,
    Cancelled,
    Timeout,
    Process,
    Output,
    CleanupPending,
}

pub struct MetadataSupervisor {
    registry: Arc<Mutex<Registry>>,
    closed: Arc<AtomicBool>,
}

impl Default for MetadataSupervisor {
    fn default() -> Self {
        static REGISTRY: OnceLock<Arc<Mutex<Registry>>> = OnceLock::new();
        Self::with_registry(Arc::clone(REGISTRY.get_or_init(Default::default)))
    }
}

impl MetadataSupervisor {
    fn with_registry(registry: Arc<Mutex<Registry>>) -> Self {
        Self {
            registry,
            closed: Arc::new(AtomicBool::new(false)),
        }
    }

    #[cfg(test)]
    fn isolated() -> Self {
        Self::with_registry(Arc::new(Mutex::new(Registry::default())))
    }

    pub fn list(
        &self,
        worker: &Path,
        port: u16,
        timeout: Duration,
        cancel: Arc<AtomicBool>,
    ) -> Result<Vec<String>, Failure> {
        if !worker.is_absolute()
            || port == 0
            || timeout.is_zero()
            || timeout > Duration::from_secs(30)
        {
            return Err(Failure::Invalid);
        }
        let permit = registry::Permit::reserve(self, cancel.clone())?;
        process::list(worker, port, timeout, cancel, permit)
    }

    /// Cancel current requests and reject subsequent admissions.
    pub fn shutdown(&self) -> usize {
        self.registry
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .shutdown(&self.closed)
    }

    /// Retry retained workers and return the total active count across supervisors.
    pub fn retry_cleanup(&self) -> usize {
        self.registry
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .retry_cleanup()
    }

    /// Count active or not-yet-reaped workers belonging to this supervisor.
    pub fn pending(&self) -> usize {
        self.registry
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pending(&self.closed)
    }

    /// Count all active or not-yet-reaped workers sharing the process limit.
    pub fn pending_total(&self) -> usize {
        self.registry
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pending_total()
    }
}

#[cfg(test)]
mod tests;
