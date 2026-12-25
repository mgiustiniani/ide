use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};

#[derive(Clone, Copy, Eq, Hash, PartialEq)]
pub(super) enum JavaRead {
    EntryPoints,
    SavedSymbols,
    DependencyCycles,
}

type Key = (JavaRead, String, u64, String);

#[derive(Default, Clone)]
pub struct JavaReadRequests(Arc<Mutex<HashMap<Key, Arc<AtomicBool>>>>);

pub(super) struct Registration {
    state: JavaReadRequests,
    key: Key,
    pub(super) cancelled: Arc<AtomicBool>,
}

impl Drop for Registration {
    fn drop(&mut self) {
        if let Ok(mut requests) = self.state.0.lock() {
            requests.remove(&self.key);
        }
    }
}

impl JavaReadRequests {
    pub fn retire_dependency_cycle_reads(&self) {
        if let Ok(requests) = self.0.lock() {
            for (key, cancelled) in requests.iter() {
                if key.0 == JavaRead::DependencyCycles {
                    cancelled.store(true, Ordering::SeqCst);
                }
            }
        }
    }

    pub(super) fn register(
        &self,
        operation: JavaRead,
        workspace_id: String,
        generation: u64,
        request_id: String,
    ) -> Result<Registration, String> {
        let key = (operation, workspace_id, generation, request_id);
        let cancelled = Arc::new(AtomicBool::new(false));
        let mut pending = self
            .0
            .lock()
            .map_err(|_| "Java discovery is unavailable.")?;
        if pending
            .keys()
            .filter(|existing| existing.0 == operation)
            .count()
            >= 16
            || pending.contains_key(&key)
        {
            return Err("Java discovery is already pending.".into());
        }
        pending.insert(key.clone(), cancelled.clone());
        Ok(Registration {
            state: self.clone(),
            key,
            cancelled,
        })
    }

    pub(super) fn cancel(
        &self,
        operation: JavaRead,
        workspace_id: String,
        generation: u64,
        request_id: String,
    ) -> Result<(), String> {
        if let Some(flag) = self
            .0
            .lock()
            .map_err(|_| "Java discovery is unavailable.")?
            .get(&(operation, workspace_id, generation, request_id))
        {
            flag.store(true, Ordering::SeqCst);
        }
        Ok(())
    }
}
