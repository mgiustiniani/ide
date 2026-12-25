//! Owns admission, workspace and document retirement, and socket cleanup for the key browser.
use super::{connection::Cancellation, Client, OpenRequest, Session, SessionRequest};
use crate::{
    app_config::workspace_registry_path,
    commands::workspace_registry::{
        active_workspace_generation, current_workspace_binding_at,
        current_workspace_binding_is_current, with_root_activation, CurrentWorkspaceBinding,
    },
    workspace::workspace_root,
};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::{Manager, WebviewWindow};

const MAX_SESSIONS: usize = 4;
const MAX_IDENTITIES: usize = 4096;

#[derive(Clone)]
pub(super) struct Authority {
    pub(super) binding: CurrentWorkspaceBinding,
    pub(super) activation: u64,
    pub(super) generation: u64,
    pub(super) retirement_revision: u64,
}

#[derive(Default)]
pub struct KeyValueDatabaseState {
    pub(super) registry: Mutex<Registry>,
}

#[derive(Default)]
pub(super) struct Registry {
    pub(super) sessions: HashMap<String, Arc<Session>>,
    pub(super) identities: HashMap<String, Identity>,
    pub(super) opening: usize,
    pub(super) revision: u64,
}

pub(super) struct Identity {
    workspace_id: String,
    generation: u64,
    pub(super) cancelled: bool,
    pub(super) connection: Option<Cancellation>,
}

pub(super) struct OpenPermit<'a> {
    state: &'a KeyValueDatabaseState,
    id: String,
}

impl Drop for OpenPermit<'_> {
    fn drop(&mut self) {
        if let Ok(mut registry) = self.state.registry.lock() {
            registry.opening = registry.opening.saturating_sub(1);
            if !registry.sessions.contains_key(&self.id) {
                let _ = retire(&mut registry, &self.id);
            }
        }
    }
}

fn validate_identity(value: &str) -> bool {
    !value.is_empty() && value.len() <= 256 && !value.chars().any(char::is_control)
}

fn valid_session_id(value: &str) -> bool {
    value.len() == 32
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

pub(super) fn authorize(
    window: &WebviewWindow,
    workspace_id: &str,
    generation: u64,
    request_id: &str,
) -> Result<Authority, String> {
    if window.label() != "main"
        || generation == 0
        || generation > 9_007_199_254_740_991
        || !validate_identity(workspace_id)
        || !validate_identity(request_id)
    {
        return Err("The database request does not belong to the active workspace.".into());
    }
    let state = window.state::<KeyValueDatabaseState>();
    let retirement_revision = state.retirement_revision()?;
    let activation = active_workspace_generation();
    let binding = current_workspace_binding_at(&workspace_root()?, &workspace_registry_path()?)?;
    if binding.workspace_id != workspace_id
        || activation != active_workspace_generation()
        || retirement_revision != state.retirement_revision()?
    {
        return Err("The active workspace changed before the database operation.".into());
    }
    Ok(Authority {
        binding,
        activation,
        generation,
        retirement_revision,
    })
}

pub(super) fn current(authority: &Authority) -> bool {
    authority.activation == active_workspace_generation()
        && current_workspace_binding_is_current(&authority.binding)
}

impl KeyValueDatabaseState {
    pub(super) fn retirement_revision(&self) -> Result<u64, String> {
        self.registry
            .lock()
            .map(|registry| registry.revision)
            .map_err(|_| "Database sessions are unavailable.".into())
    }

    pub(super) fn reserve(
        &self,
        authority: &Authority,
        request: &OpenRequest,
    ) -> Result<OpenPermit<'_>, String> {
        // Use the same lock order as workspace activation before admitting a socket.
        with_root_activation(|| self.reserve_current(authority, request))
    }

    fn reserve_current(
        &self,
        authority: &Authority,
        request: &OpenRequest,
    ) -> Result<OpenPermit<'_>, String> {
        let mut registry = self
            .registry
            .lock()
            .map_err(|_| "Database sessions are unavailable.")?;
        if authority.retirement_revision != registry.revision || !current(authority) {
            return Err("The key browser changed before opening the connection.".into());
        }
        let stale: Vec<String> = registry
            .sessions
            .iter()
            .filter(|(_, session)| !current(&session.authority))
            .map(|(id, _)| id.clone())
            .collect();
        for id in stale {
            retire(&mut registry, &id)?;
        }
        let unfinished: Vec<String> = registry
            .identities
            .iter()
            .filter(|(_, identity)| identity.cancelled && identity.connection.is_some())
            .map(|(id, _)| id.clone())
            .collect();
        for id in unfinished {
            retire(&mut registry, &id)?;
        }
        if registry.sessions.len() + registry.opening >= MAX_SESSIONS {
            return Err("Disconnect a key browser before opening another.".into());
        }
        if !valid_session_id(&request.session_id)
            || registry.identities.contains_key(&request.session_id)
        {
            return Err("The key browser identity is unavailable.".into());
        }
        if registry.identities.len() >= MAX_IDENTITIES {
            return Err("Restart the IDE before opening more key browsers.".into());
        }
        registry.identities.insert(
            request.session_id.clone(),
            Identity {
                workspace_id: request.workspace_id.clone(),
                generation: request.generation,
                cancelled: false,
                connection: None,
            },
        );
        registry.opening += 1;
        Ok(OpenPermit {
            state: self,
            id: request.session_id.clone(),
        })
    }

    pub(super) fn attach(
        &self,
        permit: &OpenPermit<'_>,
        authority: &Authority,
        connection: Cancellation,
    ) -> Result<(), String> {
        let mut registry = self
            .registry
            .lock()
            .map_err(|_| "Database sessions are unavailable.")?;
        if registry.revision != authority.retirement_revision || !current(authority) {
            return Err("The key browser was closed during connection.".into());
        }
        let identity = registry
            .identities
            .get_mut(&permit.id)
            .ok_or("The key browser was closed during connection.")?;
        if identity.cancelled {
            return Err("The key browser was closed during connection.".into());
        }
        identity.connection = Some(connection);
        Ok(())
    }

    pub(super) fn adopt(
        &self,
        permit: &OpenPermit<'_>,
        authority: Authority,
        client: Client,
    ) -> Result<(), String> {
        let mut registry = self
            .registry
            .lock()
            .map_err(|_| "Database sessions are unavailable.")?;
        if registry.revision != authority.retirement_revision
            || !current(&authority)
            || registry
                .identities
                .get(&permit.id)
                .is_none_or(|identity| identity.cancelled)
        {
            return Err("The key browser was closed during connection.".into());
        }
        if registry.sessions.contains_key(&permit.id) {
            return Err("Cannot create a database session.".into());
        }
        registry.sessions.insert(
            permit.id.clone(),
            Arc::new(Session {
                authority,
                client: Mutex::new(client),
            }),
        );
        Ok(())
    }

    pub(super) fn lookup(&self, request: &SessionRequest) -> Result<Arc<Session>, String> {
        if !valid_session_id(&request.session_id) {
            return Err("The key browser is disconnected.".into());
        }
        let registry = self
            .registry
            .lock()
            .map_err(|_| "Database sessions are unavailable.")?;
        let session = registry
            .sessions
            .get(&request.session_id)
            .ok_or("The key browser is disconnected.")?;
        if session.authority.binding.workspace_id != request.workspace_id
            || session.authority.generation != request.generation
            || !validate_identity(&request.request_id)
        {
            return Err("The database session is no longer current.".into());
        }
        let session = Arc::clone(session);
        drop(registry);
        if !current(&session.authority) {
            self.retire_if_same(&request.session_id, &session)?;
            return Err("The database session is no longer current.".into());
        }
        Ok(session)
    }

    pub(super) fn is_same(&self, id: &str, expected: &Arc<Session>) -> bool {
        self.registry.lock().is_ok_and(|registry| {
            registry
                .sessions
                .get(id)
                .is_some_and(|session| Arc::ptr_eq(session, expected))
        })
    }
    pub(super) fn remove_if_same(&self, id: &str, expected: &Arc<Session>) {
        let _ = self.retire_if_same(id, expected);
    }
    pub(super) fn retire_if_same(&self, id: &str, expected: &Arc<Session>) -> Result<(), String> {
        let mut registry = self
            .registry
            .lock()
            .map_err(|_| "Database sessions are unavailable.")?;
        if registry
            .sessions
            .get(id)
            .is_some_and(|session| Arc::ptr_eq(session, expected))
        {
            retire(&mut registry, id)?;
        }
        Ok(())
    }
    pub(super) fn retire_stale_request(&self, request: &SessionRequest) -> Result<(), String> {
        let session = {
            let registry = self
                .registry
                .lock()
                .map_err(|_| "Database sessions are unavailable.")?;
            registry
                .sessions
                .get(&request.session_id)
                .filter(|session| {
                    session.authority.binding.workspace_id == request.workspace_id
                        && session.authority.generation == request.generation
                })
                .cloned()
        };
        if let Some(session) = session {
            if !current(&session.authority) {
                self.retire_if_same(&request.session_id, &session)?;
            }
        }
        Ok(())
    }
    pub(super) fn close(&self, request: &SessionRequest) -> Result<(), String> {
        if !valid_session_id(&request.session_id)
            || !validate_identity(&request.workspace_id)
            || !validate_identity(&request.request_id)
            || request.generation == 0
            || request.generation > 9_007_199_254_740_991
        {
            return Err("The key browser identity is invalid.".into());
        }
        let mut registry = self
            .registry
            .lock()
            .map_err(|_| "Database sessions are unavailable.")?;
        if let Some(identity) = registry.identities.get_mut(&request.session_id) {
            if identity.workspace_id != request.workspace_id
                || identity.generation != request.generation
            {
                return Err("The database session is no longer current.".into());
            }
        } else {
            if registry.identities.len() >= MAX_IDENTITIES {
                return Err("Restart the IDE before opening more key browsers.".into());
            }
            registry.identities.insert(
                request.session_id.clone(),
                Identity {
                    workspace_id: request.workspace_id.clone(),
                    generation: request.generation,
                    cancelled: true,
                    connection: None,
                },
            );
        }
        retire(&mut registry, &request.session_id)
    }
    pub(crate) fn retire_all(&self) -> Result<(), String> {
        let mut registry = self
            .registry
            .lock()
            .map_err(|_| "Database sessions are unavailable.")?;
        registry.revision = registry
            .revision
            .checked_add(1)
            .ok_or("Key browser retirement identities are exhausted.")?;
        let ids: Vec<_> = registry
            .identities
            .iter()
            .filter(|(_, identity)| !identity.cancelled || identity.connection.is_some())
            .map(|(id, _)| id.clone())
            .collect();
        let mut result = Ok(());
        for id in ids {
            let closed = retire(&mut registry, &id);
            result = result.and(closed);
        }
        result
    }
}

fn retire(registry: &mut Registry, id: &str) -> Result<(), String> {
    let result = if let Some(identity) = registry.identities.get_mut(id) {
        identity.cancelled = true;
        let result = identity
            .connection
            .as_ref()
            .map_or(Ok(()), Cancellation::stop);
        if result.is_ok() {
            identity.connection = None;
        }
        result
    } else {
        Ok(())
    };
    registry.sessions.remove(id);
    result.map_err(|_| "The key browser could not be disconnected; retry cleanup.".into())
}
