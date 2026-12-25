//! Serializes library tests that depend on process-wide state.
//!
//! Rust runs library tests concurrently, while production code reads values such as the `HOME`,
//! `IDE_HOME` and workspace-root environment variables or the active workspace generation
//! implicitly. A test therefore cannot rely on that state staying stable while another test is
//! running. The lock is recursive because a test that already holds it can call a helper that
//! acquires it again, and it keeps working after a panic so one failing test is not reported as
//! several unrelated ones.

use std::sync::{Condvar, Mutex, PoisonError};
use std::thread::{self, ThreadId};

#[derive(Default)]
struct LockState {
    owner: Option<ThreadId>,
    depth: u32,
}

struct RecursiveLock {
    state: Mutex<LockState>,
    changed: Condvar,
}

impl RecursiveLock {
    const fn new() -> Self {
        Self {
            state: Mutex::new(LockState { owner: None, depth: 0 }),
            changed: Condvar::new(),
        }
    }

    fn acquire(&'static self) -> EnvironmentGuard<'static> {
        let current = thread::current().id();
        let mut state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        while let Some(owner) = state.owner {
            if owner == current {
                state.depth += 1;
                return EnvironmentGuard { lock: self };
            }
            state = self.changed.wait(state).unwrap_or_else(PoisonError::into_inner);
        }
        state.owner = Some(current);
        state.depth = 1;
        EnvironmentGuard { lock: self }
    }

    fn release(&self) {
        let mut state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        state.depth -= 1;
        if state.depth == 0 {
            state.owner = None;
            self.changed.notify_all();
        }
    }
}

/// A held acquisition of the shared test environment lock.
pub(crate) struct EnvironmentGuard<'lock> {
    lock: &'lock RecursiveLock,
}

impl Drop for EnvironmentGuard<'_> {
    fn drop(&mut self) {
        self.lock.release();
    }
}

static ENVIRONMENT: RecursiveLock = RecursiveLock::new();

/// Holds the process-wide test environment until the returned guard is dropped.
pub(crate) fn environment_lock() -> EnvironmentGuard<'static> {
    ENVIRONMENT.acquire()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{channel, RecvTimeoutError};
    use std::time::Duration;

    #[test]
    fn the_same_thread_may_acquire_the_environment_lock_twice() {
        static LOCK: RecursiveLock = RecursiveLock::new();
        let outer = LOCK.acquire();
        let inner = LOCK.acquire();
        drop(inner);
        assert_eq!(
            LOCK.state.lock().unwrap().owner,
            Some(thread::current().id())
        );
        drop(outer);
        assert!(LOCK.state.lock().unwrap().owner.is_none());
    }

    #[test]
    fn another_thread_waits_until_the_environment_lock_is_released() {
        static LOCK: RecursiveLock = RecursiveLock::new();
        let outer = LOCK.acquire();
        let (started_tx, started_rx) = channel();
        let (acquired_tx, acquired_rx) = channel();
        let worker = thread::spawn(move || {
            started_tx.send(()).unwrap();
            let _guard = LOCK.acquire();
            acquired_tx.send(()).unwrap();
        });
        started_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(
            acquired_rx.recv_timeout(Duration::from_millis(300)),
            Err(RecvTimeoutError::Timeout)
        );
        assert_eq!(
            LOCK.state.lock().unwrap().owner,
            Some(thread::current().id())
        );
        drop(outer);
        acquired_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        worker.join().unwrap();
        assert!(LOCK.state.lock().unwrap().owner.is_none());
    }
}
