use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

use super::{Receipt, Review};

#[derive(Clone, Default)]
pub struct SavedCRenameState(Arc<Service>);

#[derive(Default)]
struct Service {
    state: Mutex<Slot>,
    changed: Condvar,
}

#[derive(Default)]
struct Slot {
    closed: bool,
    active: Option<Job>,
    review: Option<Review>,
    receipt: Option<Receipt>,
}

struct Job {
    preview_id: Option<String>,
    cancelled: Arc<AtomicBool>,
}

pub(super) struct Lease {
    owner: SavedCRenameState,
    pub(super) cancelled: Arc<AtomicBool>,
}

impl SavedCRenameState {
    fn lock(&self) -> Result<MutexGuard<'_, Slot>, String> {
        self.0
            .state
            .lock()
            .map_err(|_| "The C refactoring service is unavailable.".to_owned())
    }

    pub(super) fn begin(&self, preview_id: Option<String>) -> Result<Lease, String> {
        let mut state = self.lock()?;
        if state.closed || state.active.is_some() {
            return Err("Wait for the current C refactoring request to finish.".into());
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        let previous = if preview_id.is_some() {
            state.review.take()
        } else {
            None
        };
        state.active = Some(Job {
            preview_id,
            cancelled: Arc::clone(&cancelled),
        });
        drop(state);
        retire_async(previous);
        Ok(Lease {
            owner: self.clone(),
            cancelled,
        })
    }

    pub(super) fn take_review(&self, review_id: &str) -> Result<Review, String> {
        let mut state = self.lock()?;
        if state
            .review
            .as_ref()
            .is_some_and(|review| review.id == review_id && review.eligible)
        {
            return state
                .review
                .take()
                .ok_or_else(|| "The C review was retired.".into());
        }
        Err("This C rename preview has no current Apply authority.".into())
    }

    pub(super) fn receipt(&self, id: &str) -> Result<Receipt, String> {
        self.lock()?
            .receipt
            .as_ref()
            .filter(|receipt| receipt.id == id)
            .cloned()
            .ok_or_else(|| "This C rename is no longer available for Undo.".into())
    }

    pub(super) fn remember(&self, receipt: Option<Receipt>) -> Result<(), String> {
        self.lock()?.receipt = receipt;
        Ok(())
    }

    pub(super) fn discard(&self, review_id: &str) {
        let retired = self.lock().ok().and_then(|mut state| {
            if let Some(job) = state
                .active
                .as_ref()
                .filter(|job| job.preview_id.as_deref() == Some(review_id))
            {
                job.cancelled.store(true, Ordering::Release);
            }
            if state
                .review
                .as_ref()
                .is_some_and(|review| review.id == review_id)
            {
                state.review.take()
            } else {
                None
            }
        });
        retire_async(retired);
    }

    pub fn retire(&self) {
        let retired = self.lock().ok().and_then(|mut state| {
            state.cancel_preview();
            state.receipt = None;
            state.review.take()
        });
        retire_async(retired);
    }

    pub fn shutdown(&self) {
        let Ok(mut state) = self.lock() else { return };
        state.closed = true;
        state.cancel_preview();
        let review = state.review.take();
        drop(state);
        drop(review);
        if let Ok(state) = self.lock() {
            drop(
                self.0
                    .changed
                    .wait_timeout_while(state, Duration::from_secs(2), |state| {
                        state.active.is_some()
                    }),
            );
        }
    }
}

fn retire_async(review: Option<Review>) {
    if let Some(review) = review {
        tauri::async_runtime::spawn_blocking(move || drop(review));
    }
}

impl Slot {
    fn cancel_preview(&self) {
        if let Some(job) = self.active.as_ref().filter(|job| job.preview_id.is_some()) {
            job.cancelled.store(true, Ordering::Release);
        }
    }
}

impl Lease {
    pub(super) fn publish(&self, review: Review) -> Result<(), String> {
        let retired = {
            let mut state = self.owner.lock()?;
            if state.closed || self.cancelled.load(Ordering::Acquire) {
                return Err("The C rename review was cancelled.".into());
            }
            state.review.replace(review)
        };
        drop(retired);
        Ok(())
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        if let Ok(mut state) = self.owner.lock() {
            state.active = None;
            self.owner.0.changed.notify_all();
        }
    }
}
