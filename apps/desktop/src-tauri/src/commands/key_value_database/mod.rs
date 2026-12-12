//! Read-only key browsing for a local standalone Valkey or Redis server.
mod connection;
mod inspection;
mod protocol;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use connection::{Cancellation, Connection, DeadlineConnection};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{BufReader, Write};
use std::sync::{Arc, Mutex};
use tauri::{Manager, WebviewWindow};

use crate::app_config::workspace_registry_path;
use crate::commands::workspace_registry::{
    active_workspace_generation, current_workspace_binding_at,
    current_workspace_binding_is_current, CurrentWorkspaceBinding,
};
use crate::workspace::workspace_root;

const MAX_SESSIONS: usize = 4;
const MAX_IDENTITIES: usize = 4096;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenRequest {
    workspace_id: String,
    generation: u64,
    request_id: String,
    session_id: String,
    port: u16,
    trusted: bool,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionRequest {
    workspace_id: String,
    generation: u64,
    request_id: String,
    session_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScanRequest {
    session: SessionRequest,
    restart: bool,
    #[serde(default)]
    pattern: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InspectRequest {
    session: SessionRequest,
    key_base64: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenResult {
    workspace_id: String,
    generation: u64,
    request_id: String,
    session_id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    workspace_id: String,
    generation: u64,
    request_id: String,
    session_id: String,
    keys_base64: Vec<String>,
    done: bool,
    pattern: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectResult {
    workspace_id: String,
    generation: u64,
    request_id: String,
    session_id: String,
    key_base64: String,
    key_type: String,
    expiry: KeyExpiry,
    value_base64: Option<String>,
    value_status: &'static str,
}

#[derive(Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
enum KeyExpiry {
    Missing,
    Persistent,
    Expires { milliseconds: String },
}

#[derive(Clone)]
struct Authority {
    binding: CurrentWorkspaceBinding,
    activation: u64,
    generation: u64,
}

struct Client {
    input: BufReader<DeadlineConnection>,
    cursor: u64,
    started: bool,
    pattern: String,
    keys: Vec<Vec<u8>>,
}

struct Session {
    authority: Authority,
    client: Mutex<Client>,
}

fn scan_command(cursor: u64, pattern: &str) -> Vec<u8> {
    let cursor = cursor.to_string();
    if pattern == "*" {
        return format!(
            "*4\r\n$4\r\nSCAN\r\n${}\r\n{}\r\n$5\r\nCOUNT\r\n$2\r\n32\r\n",
            cursor.len(),
            cursor
        )
        .into_bytes();
    }
    format!(
        "*6\r\n$4\r\nSCAN\r\n${}\r\n{}\r\n$5\r\nCOUNT\r\n$2\r\n32\r\n$5\r\nMATCH\r\n${}\r\n{}\r\n",
        cursor.len(),
        cursor,
        pattern.len(),
        pattern
    )
    .into_bytes()
}

#[derive(Default)]
pub struct KeyValueDatabaseState {
    registry: Mutex<Registry>,
}

#[derive(Default)]
struct Registry {
    sessions: HashMap<String, Arc<Session>>,
    identities: HashMap<String, Identity>,
    opening: usize,
    revision: u64,
}

struct Identity {
    workspace_id: String,
    generation: u64,
    cancelled: bool,
    connection: Option<Cancellation>,
}

struct OpenPermit<'a> {
    state: &'a KeyValueDatabaseState,
    revision: u64,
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

fn authorize(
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
    let activation = active_workspace_generation();
    let binding = current_workspace_binding_at(&workspace_root()?, &workspace_registry_path()?)?;
    if binding.workspace_id != workspace_id || activation != active_workspace_generation() {
        return Err("The active workspace changed before the database operation.".into());
    }
    Ok(Authority {
        binding,
        activation,
        generation,
    })
}

fn current(authority: &Authority) -> bool {
    authority.activation == active_workspace_generation()
        && current_workspace_binding_is_current(&authority.binding)
}

#[cfg(test)]
fn token() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| "Cannot create a database session.".to_owned())?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

impl KeyValueDatabaseState {
    fn reserve(&self, request: &OpenRequest) -> Result<OpenPermit<'_>, String> {
        let mut registry = self
            .registry
            .lock()
            .map_err(|_| "Database sessions are unavailable.")?;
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
            revision: registry.revision,
            id: request.session_id.clone(),
        })
    }

    fn open(&self, authority: Authority, request: &OpenRequest) -> Result<OpenResult, String> {
        if !request.trusted || request.port == 0 {
            return Err("Confirm the local read-only connection and enter a valid port.".into());
        }
        let permit = self.reserve(request)?;
        let stream = Connection::tcp(request.port)
            .map_err(|_| "Cannot connect to the local database.".to_owned())?;
        let cancellation = stream
            .cancellation()
            .map_err(|_| "Cannot manage the local database connection.".to_owned())?;
        self.attach(&permit, &authority, &request.session_id, cancellation)?;
        let mut input = BufReader::new(DeadlineConnection::new(stream));
        input
            .get_mut()
            .write_all(b"*1\r\n$4\r\nPING\r\n")
            .map_err(|_| "The local database did not respond.".to_owned())?;
        protocol::pong(&mut input)?;
        if !input.buffer().is_empty() {
            return Err("The local server returned an unexpected response.".into());
        }
        if !current(&authority) {
            return Err("The active workspace changed during the database operation.".into());
        }
        let id = request.session_id.clone();
        let mut registry = self
            .registry
            .lock()
            .map_err(|_| "Database sessions are unavailable.")?;
        if registry.revision != permit.revision
            || !current(&authority)
            || registry
                .identities
                .get(&id)
                .is_none_or(|identity| identity.cancelled)
        {
            return Err("The key browser was closed during connection.".into());
        }
        if registry.sessions.contains_key(&id) {
            return Err("Cannot create a database session.".into());
        }
        registry.sessions.insert(
            id.clone(),
            Arc::new(Session {
                authority,
                client: Mutex::new(Client {
                    input,
                    cursor: 0,
                    started: false,
                    pattern: "*".to_owned(),
                    keys: Vec::new(),
                }),
            }),
        );
        drop(registry);
        Ok(OpenResult {
            workspace_id: request.workspace_id.clone(),
            generation: request.generation,
            request_id: request.request_id.clone(),
            session_id: id,
        })
    }

    fn attach(
        &self,
        permit: &OpenPermit<'_>,
        authority: &Authority,
        id: &str,
        connection: Cancellation,
    ) -> Result<(), String> {
        let mut registry = self
            .registry
            .lock()
            .map_err(|_| "Database sessions are unavailable.")?;
        if registry.revision != permit.revision || !current(authority) {
            return Err("The key browser was closed during connection.".into());
        }
        let identity = registry
            .identities
            .get_mut(id)
            .ok_or("The key browser was closed during connection.")?;
        if identity.cancelled {
            return Err("The key browser was closed during connection.".into());
        }
        identity.connection = Some(connection);
        Ok(())
    }

    fn lookup(&self, request: &SessionRequest) -> Result<Arc<Session>, String> {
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

    fn scan(&self, request: ScanRequest) -> Result<ScanResult, String> {
        let pattern = request.pattern.as_deref().unwrap_or("*");
        if pattern.len() > 256 {
            return Err("The key pattern exceeds 256 UTF-8 bytes.".into());
        }
        let session = self.lookup(&request.session)?;
        let mut client = session
            .client
            .try_lock()
            .map_err(|_| "A key scan is already in progress.")?;
        if client.started && client.cursor == 0 && !request.restart {
            return Err("Restart the scan to browse again.".into());
        }
        if client.started && !request.restart && client.pattern != pattern {
            return Err("Restart the scan to change the key pattern.".into());
        }
        let cursor = if request.restart { 0 } else { client.cursor };
        client.input.get_mut().renew();
        let command = scan_command(cursor, pattern);
        let result = client
            .input
            .get_mut()
            .write_all(&command)
            .map_err(|_| "The local database did not respond.".to_owned())
            .and_then(|_| protocol::scan(&mut client.input))
            .and_then(|page| {
                if client.input.buffer().is_empty() {
                    Ok(page)
                } else {
                    Err("The local server returned an unexpected response.".into())
                }
            });
        let page = match result {
            Ok(page) => page,
            Err(error) => {
                self.remove_if_same(&request.session.session_id, &session);
                return Err(error);
            }
        };
        if !current(&session.authority) || !self.is_same(&request.session.session_id, &session) {
            self.retire_if_same(&request.session.session_id, &session)?;
            return Err("The database session is no longer current.".into());
        }
        client.cursor = page.cursor;
        client.started = true;
        client.pattern = pattern.to_owned();
        let keys_base64 = page.keys.iter().map(|key| BASE64.encode(key)).collect();
        client.keys = page.keys;
        Ok(ScanResult {
            workspace_id: request.session.workspace_id,
            generation: request.session.generation,
            request_id: request.session.request_id,
            session_id: request.session.session_id,
            keys_base64,
            done: page.cursor == 0,
            pattern: pattern.to_owned(),
        })
    }

    fn inspect(&self, request: InspectRequest) -> Result<InspectResult, String> {
        let session = self.lookup(&request.session)?;
        let mut client = session
            .client
            .try_lock()
            .map_err(|_| "A database operation is already in progress.")?;
        if request.key_base64.len() > 10_924 {
            return Err("The key is invalid.".into());
        }
        let key = BASE64
            .decode(&request.key_base64)
            .map_err(|_| "The key is invalid.")?;
        if key.len() > 8192
            || BASE64.encode(&key) != request.key_base64
            || !client.keys.contains(&key)
        {
            return Err("The key is not in the current page.".into());
        }
        let observation = match inspection::read(&mut client.input, &key, || {
            current(&session.authority) && self.is_same(&request.session.session_id, &session)
        }) {
            Ok(value) => value,
            Err(error) => {
                self.remove_if_same(&request.session.session_id, &session);
                return Err(error);
            }
        };
        if !current(&session.authority) || !self.is_same(&request.session.session_id, &session) {
            self.retire_if_same(&request.session.session_id, &session)?;
            return Err("The database session is no longer current.".into());
        }
        Ok(InspectResult {
            workspace_id: request.session.workspace_id,
            generation: request.session.generation,
            request_id: request.session.request_id,
            session_id: request.session.session_id,
            key_base64: request.key_base64,
            key_type: observation.key_type,
            expiry: match observation.ttl {
                -2 => KeyExpiry::Missing,
                -1 => KeyExpiry::Persistent,
                value => KeyExpiry::Expires {
                    milliseconds: value.to_string(),
                },
            },
            value_base64: observation.value.map(|value| BASE64.encode(value)),
            value_status: observation.value_status,
        })
    }

    fn is_same(&self, id: &str, expected: &Arc<Session>) -> bool {
        self.registry.lock().is_ok_and(|registry| {
            registry
                .sessions
                .get(id)
                .is_some_and(|session| Arc::ptr_eq(session, expected))
        })
    }
    fn remove_if_same(&self, id: &str, expected: &Arc<Session>) {
        let _ = self.retire_if_same(id, expected);
    }
    fn retire_if_same(&self, id: &str, expected: &Arc<Session>) -> Result<(), String> {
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
    fn retire_stale_request(&self, request: &SessionRequest) -> Result<(), String> {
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
    fn close(&self, request: &SessionRequest) -> Result<(), String> {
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
    pub fn shutdown_all(&self) {
        if let Ok(mut registry) = self.registry.lock() {
            registry.revision = registry.revision.saturating_add(1);
            let ids: Vec<String> = registry.identities.keys().cloned().collect();
            for id in ids {
                let _ = retire(&mut registry, &id);
            }
        }
    }
}

async fn authorize_session(window: &WebviewWindow, request: &SessionRequest) -> Result<(), String> {
    match authorize(
        window,
        &request.workspace_id,
        request.generation,
        &request.request_id,
    ) {
        Ok(_) => Ok(()),
        Err(error) if window.label() == "main" => {
            let owner = window.clone();
            let request = request.clone();
            super::blocking::run(move || {
                owner
                    .state::<KeyValueDatabaseState>()
                    .retire_stale_request(&request)
            })
            .await
            .map_err(|cleanup| format!("{error} {cleanup}"))?;
            Err(error)
        }
        Err(error) => Err(error),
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

#[tauri::command]
pub async fn open_local_key_value_database(
    window: WebviewWindow,
    request: OpenRequest,
) -> Result<OpenResult, String> {
    let authority = authorize(
        &window,
        &request.workspace_id,
        request.generation,
        &request.request_id,
    )?;
    super::blocking::run(move || {
        window
            .state::<KeyValueDatabaseState>()
            .open(authority, &request)
    })
    .await
}

#[tauri::command]
pub async fn scan_local_key_value_database(
    window: WebviewWindow,
    request: ScanRequest,
) -> Result<ScanResult, String> {
    authorize_session(&window, &request.session).await?;
    super::blocking::run(move || window.state::<KeyValueDatabaseState>().scan(request)).await
}

#[tauri::command]
pub async fn inspect_local_key_value_database(
    window: WebviewWindow,
    request: InspectRequest,
) -> Result<InspectResult, String> {
    authorize_session(&window, &request.session).await?;
    super::blocking::run(move || window.state::<KeyValueDatabaseState>().inspect(request)).await
}

#[tauri::command]
pub async fn close_local_key_value_database(
    window: WebviewWindow,
    request: SessionRequest,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Database tools are restricted to the main window.".into());
    }
    super::blocking::run(move || window.state::<KeyValueDatabaseState>().close(&request)).await
}

#[cfg(test)]
mod tests;
