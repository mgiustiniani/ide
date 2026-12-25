//! Read-only key browsing for a local standalone Valkey or Redis server.
mod collections;
mod connection;
mod inspection;
mod lifecycle;
mod protocol;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use connection::{Connection, DeadlineConnection};
pub use lifecycle::KeyValueDatabaseState;
use lifecycle::{authorize, current, Authority};
use serde::{Deserialize, Serialize};
use std::io::{BufReader, Write};
use std::sync::Mutex;
use tauri::{Manager, WebviewWindow};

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
    #[serde(skip_serializing_if = "Option::is_none")]
    collection_sample: Option<collections::CollectionSample>,
}

#[derive(Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
enum KeyExpiry {
    Missing,
    Persistent,
    Expires { milliseconds: String },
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

#[cfg(test)]
fn token() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| "Cannot create a database session.".to_owned())?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

impl KeyValueDatabaseState {
    fn open(&self, authority: Authority, request: &OpenRequest) -> Result<OpenResult, String> {
        if !request.trusted || request.port == 0 {
            return Err("Confirm the local read-only connection and enter a valid port.".into());
        }
        let permit = self.reserve(&authority, request)?;
        let stream = Connection::tcp(request.port)
            .map_err(|_| "Cannot connect to the local database.".to_owned())?;
        let cancellation = stream
            .cancellation()
            .map_err(|_| "Cannot manage the local database connection.".to_owned())?;
        self.attach(&permit, &authority, cancellation)?;
        let mut input = BufReader::new(DeadlineConnection::new(stream));
        input
            .get_mut()
            .write_all(b"*1\r\n$4\r\nPING\r\n")
            .map_err(|_| "The local database did not respond.".to_owned())?;
        protocol::pong(&mut input)?;
        if !input.buffer().is_empty() {
            return Err("The local server returned an unexpected response.".into());
        }
        let client = Client {
            input,
            cursor: 0,
            started: false,
            pattern: "*".to_owned(),
            keys: Vec::new(),
        };
        self.adopt(&permit, authority, client)?;
        Ok(OpenResult {
            workspace_id: request.workspace_id.clone(),
            generation: request.generation,
            request_id: request.request_id.clone(),
            session_id: request.session_id.clone(),
        })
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
        use inspection::Content;
        let (value_status, value_base64, collection_sample) = match observation.content {
            Content::Scalar(bytes) => ("available", Some(BASE64.encode(bytes)), None),
            Content::Collection(sample) => ("sampled", None, Some(sample)),
            Content::Missing => ("missing", None, None),
            Content::Unsupported => ("unsupported", None, None),
        };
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
            value_base64,
            value_status,
            collection_sample,
        })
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
