//! Internal Linux supervisor; callers must supply a trusted worker and workspace authority.
mod process;
mod registry;

use registry::Registry;
use std::{
    path::Path,
    sync::{atomic::AtomicBool, Arc, Mutex},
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

#[derive(Default)]
pub struct MetadataSupervisor {
    registry: Mutex<Registry>,
}

impl MetadataSupervisor {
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
            .shutdown()
    }

    /// Retry retirement of workers whose termination was not confirmed.
    pub fn retry_cleanup(&self) -> usize {
        self.registry
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .retry_cleanup()
    }

    /// Count active or not-yet-reaped workers.
    pub fn pending(&self) -> usize {
        self.registry
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pending()
    }
}

#[cfg(test)]
mod tests;
