//! Owns one structured turn and its renderer registration.
use super::{
    capture,
    provider::{
        canonical_uuid, ConversationProvider, Outcome, ProviderProcess, SendTurn, TurnInput,
    },
    workspace_authority_revision, HistoryRequest, HistoryState, STALE,
};
use crate::commands::blocking;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{ipc::JavaScriptChannelId, Manager, Runtime, WebviewWindow};

const MAX_REQUESTS: usize = 4096;
const BUSY: &str = "An agent conversation request is already in progress.";

#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TurnIdentity {
    scope: HistoryRequest,
    request_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TurnRequest {
    identity: TurnIdentity,
    text: String,
    #[serde(default)]
    start_conversation: bool,
}

impl TurnRequest {
    fn select_operation(&self, provider: &ConversationProvider) -> Result<SendTurn, String> {
        let operation = match self.identity.scope.conversation_id.as_deref() {
            None if self.start_conversation => provider.start,
            Some(id) if !self.start_conversation && (provider.valid_id)(id) => provider.follow_up,
            _ => None,
        };
        operation.ok_or_else(|| "The conversation selection is invalid.".into())
    }
}

#[derive(Default)]
pub(super) struct TurnSlot {
    document: u64,
    active: Option<Registration>,
    used: HashSet<String>,
}

struct Registration {
    identity: TurnIdentity,
    stopped: Arc<AtomicBool>,
}

impl TurnSlot {
    fn stop(&self, identity: &TurnIdentity) {
        if let Some(active) = &self.active {
            if active.identity == *identity {
                active.stopped.store(true, Ordering::Release);
            }
        }
    }
}

struct Permit<'a> {
    slot: &'a Mutex<TurnSlot>,
    stopped: Arc<AtomicBool>,
}

impl<'a> Permit<'a> {
    fn register(
        slot: &'a Mutex<TurnSlot>,
        document: u64,
        identity: &TurnIdentity,
    ) -> Result<Self, String> {
        let mut state = slot.lock().map_err(|_| BUSY)?;
        if state.active.is_some() {
            return Err(BUSY.into());
        }
        if state.document != document {
            state.document = document;
            state.used.clear();
        }
        if state.used.len() >= MAX_REQUESTS || !state.used.insert(identity.request_id.clone()) {
            return Err("The agent turn identity is no longer available.".into());
        }
        let stopped = Arc::new(AtomicBool::new(false));
        state.active = Some(Registration {
            identity: identity.clone(),
            stopped: stopped.clone(),
        });
        Ok(Self { slot, stopped })
    }

    fn stopped(&self) -> bool {
        self.stopped.load(Ordering::Acquire)
    }
}

impl Drop for Permit<'_> {
    fn drop(&mut self) {
        if let Ok(mut state) = self.slot.lock() {
            state.active = None;
        }
    }
}

#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(super) enum Progress {
    Registered,
    Created { conversation_id: String },
    Accepted { turn_id: String },
    Delta { turn_id: String, text: String },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnResponse {
    request_id: String,
    conversation_id: Option<String>,
    outcome: Outcome,
}

#[tauri::command]
pub async fn send_agent_conversation_turn<R: Runtime>(
    window: WebviewWindow<R>,
    request: TurnRequest,
    progress: JavaScriptChannelId,
) -> Result<TurnResponse, String> {
    let scope = &request.identity.scope;
    const INVALID_MESSAGE: &str = "Enter a message of up to 8 KiB in the trusted workspace.";
    if window.label() != "main"
        || !scope.trusted
        || !canonical_uuid(&request.identity.request_id)
        || request.text.trim().is_empty()
        || request.text.len() > 8192
        || request.text.contains('\0')
    {
        return Err(INVALID_MESSAGE.into());
    }
    let provider = scope.harness.conversations().ok_or(INVALID_MESSAGE)?;
    let send = request.select_operation(provider)?;
    let document = window
        .state::<HistoryState>()
        .document
        .load(Ordering::Acquire);
    blocking::run(move || execute_turn(window, document, request, send, progress)).await
}

fn execute_turn<R: Runtime>(
    window: WebviewWindow<R>,
    document: u64,
    request: TurnRequest,
    send: SendTurn,
    progress: JavaScriptChannelId,
) -> Result<TurnResponse, String> {
    let state = window.state::<HistoryState>();
    let scope = &request.identity.scope;
    let mut process = state.process.try_lock().map_err(|_| BUSY)?;
    let expected = capture(&window, scope)?;
    let stale = || {
        document != state.document.load(Ordering::Acquire)
            || scope.authority_revision != workspace_authority_revision()
    };
    if stale() {
        return Err(STALE.into());
    }
    let permit = Permit::register(&state.turn, document, &request.identity)?;
    let channel = progress.channel_on::<_, Progress>(window.as_ref().clone());
    let emit = |event| {
        if stale() {
            return Err(STALE.into());
        }
        channel
            .send(event)
            .map_err(|_| "The agent conversation view is no longer available.".to_owned())
    };
    emit(Progress::Registered)?;
    let check_before_send = || {
        if stale() || capture(&window, scope)? != expected || stale() {
            return Err(STALE.into());
        }
        Ok(())
    };
    let (conversation_id, outcome) = send(
        ProviderProcess {
            pending: &mut process,
            executable: &expected.executable,
            cancelled: &stale,
        },
        TurnInput {
            root: &expected.binding.canonical_root,
            conversation_id: scope.conversation_id.as_deref(),
            text: &request.text,
            stopped: &|| permit.stopped(),
            check_authority: &check_before_send,
            emit: &emit,
        },
    )?;
    check_before_send()?;
    Ok(TurnResponse {
        request_id: request.identity.request_id,
        conversation_id,
        outcome,
    })
}

#[tauri::command]
pub fn stop_agent_conversation_turn<R: Runtime>(
    window: WebviewWindow<R>,
    identity: TurnIdentity,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err(STALE.into());
    }
    let state = window.state::<HistoryState>();
    let slot = state.turn.lock().map_err(|_| BUSY)?;
    slot.stop(&identity);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn identity(id: &str, generation: u64) -> TurnIdentity {
        serde_json::from_value(serde_json::json!({"scope": {
            "context":{"workspaceId":"workspace","generation":generation,"clientId":"renderer"},
            "authorityRevision":11,"harness":"codex","discoveryId":"2","trusted":true,
            "conversationId":"01a2a781-e343-7353-ae7d-ca21a30691b6"
        }, "requestId": id}))
        .unwrap()
    }

    #[test]
    fn stop_affects_only_the_exact_registration_and_reused_requests_are_refused() {
        let slot = Mutex::new(TurnSlot::default());
        let first = identity("00000000-0000-4000-8000-000000000001", 1);
        let wrong_client = identity(&first.request_id, 2);
        let permit = Permit::register(&slot, 1, &first).unwrap();
        slot.lock().unwrap().stop(&wrong_client);
        assert!(!permit.stopped());
        slot.lock().unwrap().stop(&first);
        assert!(permit.stopped());
        drop(permit);
        assert!(Permit::register(&slot, 1, &first).is_err());
        let next = identity("00000000-0000-4000-8000-000000000002", 1);
        let permit = Permit::register(&slot, 1, &next).unwrap();
        slot.lock().unwrap().stop(&first);
        assert!(!permit.stopped());
    }

    #[test]
    fn missing_history_selection_needs_explicit_start_and_cannot_reuse_a_selected_id() {
        let mut request = TurnRequest {
            identity: identity("00000000-0000-4000-8000-000000000001", 1),
            text: "First message".into(),
            start_conversation: false,
        };
        let provider = request.identity.scope.harness.conversations().unwrap();
        assert!(request.select_operation(provider).is_ok());
        request.start_conversation = true;
        assert!(request.select_operation(provider).is_err());
        request.identity.scope.conversation_id = None;
        assert!(request.select_operation(provider).is_ok());
        request.start_conversation = false;
        assert!(request.select_operation(provider).is_err());
    }

    #[test]
    fn registering_start_does_not_authorize_a_follow_up() {
        let mut request = TurnRequest {
            identity: identity("00000000-0000-4000-8000-000000000001", 1),
            text: "Follow-up".into(),
            start_conversation: false,
        };
        let codex = request.identity.scope.harness.conversations().unwrap();
        let start_only = ConversationProvider {
            valid_id: codex.valid_id,
            history: None,
            follow_up: None,
            start: codex.start,
        };
        assert!(request.select_operation(&start_only).is_err());
        request.identity.scope.conversation_id = None;
        request.start_conversation = true;
        assert!(request.select_operation(&start_only).is_ok());
    }
}
