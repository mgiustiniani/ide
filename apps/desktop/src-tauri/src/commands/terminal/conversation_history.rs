//! Read-only conversation operations on the installed agent discovered by the Workbench.
use super::{
    authorize, with_root_activation, Context, CurrentWorkspaceBinding, TerminalHarness,
    WorkspaceTerminalState,
};
use crate::commands::{blocking, workspace_registry::workspace_authority_revision};
use serde::{Deserialize, Serialize};
use std::process::Child;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex,
};
use tauri::{Manager, Runtime};

mod codex;
mod provider;
mod stdio;
pub mod turns;

pub(super) use codex::PROVIDER as CODEX_CONVERSATIONS;
pub(super) use provider::ConversationProvider;
use provider::ProviderProcess;

const STALE: &str = "The workspace or agent changed while reading conversation history.";

#[derive(Default)]
pub struct HistoryState {
    document: AtomicU64,
    process: Mutex<Option<Child>>,
    turn: Mutex<turns::TurnSlot>,
}

impl HistoryState {
    pub fn retire_document(&self) {
        self.document.fetch_add(1, Ordering::AcqRel);
    }
}

#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HistoryRequest {
    context: Context,
    authority_revision: u64,
    harness: TerminalHarness,
    discovery_id: String,
    trusted: bool,
    conversation_id: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryResponse {
    workspace_id: String,
    generation: u64,
    client_id: String,
    authority_revision: u64,
    discovery_id: String,
    history: History,
}

#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum History {
    List {
        conversations: Vec<Conversation>,
        has_more: bool,
    },
    Conversation {
        conversation: Conversation,
        messages: Vec<Message>,
        partial: bool,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Conversation {
    id: String,
    title: String,
    updated_at: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Message {
    role: Role,
    text: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
enum Role {
    User,
    Assistant,
}

#[derive(PartialEq, Eq)]
struct Authority {
    binding: CurrentWorkspaceBinding,
    executable: String,
}

fn capture<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    request: &HistoryRequest,
) -> Result<Authority, String> {
    with_root_activation(|| {
        if request.authority_revision != workspace_authority_revision()
            || request.authority_revision == 0
        {
            return Err(STALE.into());
        }
        let binding = authorize(window, &request.context)?;
        let executable = window
            .state::<WorkspaceTerminalState>()
            .sessions
            .resolve_harness(
                &binding,
                &request.context,
                request.harness,
                &request.discovery_id,
            )?;
        Ok(Authority {
            binding,
            executable,
        })
    })
}

#[tauri::command]
pub async fn read_agent_conversation_history<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    request: HistoryRequest,
) -> Result<HistoryResponse, String> {
    const UNAVAILABLE: &str =
        "Conversation history requires a trusted workspace and an available provider.";
    if window.label() != "main" || !request.trusted {
        return Err(UNAVAILABLE.into());
    }
    let provider = request.harness.conversations().ok_or(UNAVAILABLE)?;
    let read = provider.history.ok_or(UNAVAILABLE)?;
    if request
        .conversation_id
        .as_deref()
        .is_some_and(|id| !(provider.valid_id)(id))
    {
        return Err("The selected conversation is invalid.".into());
    }
    let document = window
        .state::<HistoryState>()
        .document
        .load(Ordering::Acquire);
    blocking::run(move || {
        let state = window.state::<HistoryState>();
        let mut process = state
            .process
            .try_lock()
            .map_err(|_| "A conversation history request is already in progress.")?;
        let expected = capture(&window, &request)?;
        let cancelled = || {
            document != state.document.load(Ordering::Acquire)
                || request.authority_revision != workspace_authority_revision()
        };
        let history = read(
            ProviderProcess {
                pending: &mut process,
                executable: &expected.executable,
                cancelled: &cancelled,
            },
            &expected.binding.canonical_root,
            request.conversation_id.as_deref(),
        )?;
        if cancelled() || capture(&window, &request)? != expected || cancelled() {
            return Err(STALE.into());
        }
        Ok(HistoryResponse {
            workspace_id: request.context.workspace_id,
            generation: request.context.generation,
            client_id: request.context.client_id,
            authority_revision: request.authority_revision,
            discovery_id: request.discovery_id,
            history,
        })
    })
    .await
}
