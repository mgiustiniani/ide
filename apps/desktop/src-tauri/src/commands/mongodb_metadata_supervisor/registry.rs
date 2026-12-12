use super::{Failure, MetadataSupervisor};
use std::{
    collections::HashMap,
    process::Child,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};

const MAX_ACTIVE: usize = 2;

#[derive(Default)]
pub(super) struct Registry {
    next: u64,
    active: HashMap<u64, Entry>,
}

struct Entry {
    owner: Arc<AtomicBool>,
    shutdown: Arc<AtomicBool>,
    retired: Option<Child>,
}

impl Registry {
    pub(super) fn pending(&self, owner: &Arc<AtomicBool>) -> usize {
        self.active
            .values()
            .filter(|entry| Arc::ptr_eq(&entry.owner, owner))
            .count()
    }
    pub(super) fn pending_total(&self) -> usize {
        self.active.len()
    }
    pub(super) fn shutdown(&mut self, owner: &Arc<AtomicBool>) -> usize {
        owner.store(true, Ordering::Release);
        for entry in self
            .active
            .values()
            .filter(|entry| Arc::ptr_eq(&entry.owner, owner))
        {
            entry.shutdown.store(true, Ordering::Release);
        }
        self.retry_cleanup();
        self.pending(owner)
    }

    pub(super) fn retry_cleanup(&mut self) -> usize {
        let mut reaped = Vec::new();
        for (id, entry) in &mut self.active {
            let Some(child) = entry.retired.as_mut() else {
                continue;
            };
            match child.try_wait() {
                Ok(Some(_)) => reaped.push(*id),
                Ok(None) => {
                    let _ = child.kill();
                }
                Err(_) => {}
            }
        }
        for id in reaped {
            self.active.remove(&id);
        }
        self.active.len()
    }
}

pub(super) struct Permit<'a> {
    owner: &'a MetadataSupervisor,
    id: u64,
    shutdown: Arc<AtomicBool>,
    retained: bool,
}

impl<'a> Permit<'a> {
    pub(super) fn reserve(
        owner: &'a MetadataSupervisor,
        token: Arc<AtomicBool>,
    ) -> Result<Self, Failure> {
        let mut registry = owner.registry.lock().unwrap_or_else(|e| e.into_inner());
        registry.retry_cleanup();
        if owner.closed.load(Ordering::Acquire) {
            return Err(Failure::Shutdown);
        }
        if token.load(Ordering::Acquire) {
            return Err(Failure::Cancelled);
        }
        if registry.active.len() >= MAX_ACTIVE {
            return Err(Failure::Busy);
        }
        let id = registry.next.checked_add(1).ok_or(Failure::Busy)?;
        registry.next = id;
        let shutdown = Arc::new(AtomicBool::new(false));
        registry.active.insert(
            id,
            Entry {
                owner: Arc::clone(&owner.closed),
                shutdown: Arc::clone(&shutdown),
                retired: None,
            },
        );
        Ok(Self {
            owner,
            id,
            shutdown,
            retained: false,
        })
    }

    pub(super) fn cancelled(&self, token: &AtomicBool) -> bool {
        token.load(Ordering::Acquire) || self.shutdown.load(Ordering::Acquire)
    }

    pub(super) fn retain(&mut self, child: Child) {
        let mut registry = self
            .owner
            .registry
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        registry
            .active
            .get_mut(&self.id)
            .expect("admitted worker exists")
            .retired = Some(child);
        self.retained = true;
    }
}

impl Drop for Permit<'_> {
    fn drop(&mut self) {
        if !self.retained {
            self.owner
                .registry
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .active
                .remove(&self.id);
        }
    }
}
