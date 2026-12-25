//! Codex app-server conversation authority and stored text projection.
use super::{
    provider::{
        canonical_uuid as valid_id, ConversationProvider, ProviderProcess, TurnInput, TurnResult,
    },
    stdio::{self, Client},
    Conversation, History, Message, Role,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    process::Command,
};

const THREADS: usize = 20;
const TURNS: usize = 10;
const MESSAGES: usize = 40;
const SHAPE: &str = "Codex returned history outside the requested conversation scope.";

mod follow_up;

pub(in crate::commands::terminal) static PROVIDER: ConversationProvider = ConversationProvider {
    valid_id,
    history: Some(load_history),
    follow_up: Some(send_turn),
    start: Some(send_turn),
};

fn command(executable: &str) -> Command {
    let mut command = Command::new(executable);
    command.args([
        "app-server",
        "--listen",
        "stdio://",
        "-c",
        "analytics.enabled=false",
    ]);
    command
}

fn load_history(
    process: ProviderProcess<'_>,
    root: &Path,
    id: Option<&str>,
) -> Result<History, String> {
    stdio::exchange(
        process.pending,
        command(process.executable),
        process.cancelled,
        |client| read_history(client, root, id),
    )
}

fn send_turn(process: ProviderProcess<'_>, input: TurnInput<'_>) -> Result<TurnResult, String> {
    let mut command = command(process.executable);
    command.args(follow_up::OPTIONS);
    stdio::exchange(process.pending, command, process.cancelled, |client| {
        follow_up::run(client, input)
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Page<T> {
    data: Vec<T>,
    next_cursor: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Thread {
    id: String,
    cwd: PathBuf,
    ephemeral: bool,
    name: Option<String>,
    preview: String,
    updated_at: u64,
}

#[derive(Deserialize)]
struct ThreadRead {
    thread: Thread,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Turn {
    items: Vec<Item>,
    items_view: String,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Item {
    UserMessage {
        content: Vec<Input>,
    },
    AgentMessage {
        text: String,
    },
    #[serde(other)]
    Other,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Input {
    Text {
        text: String,
    },
    #[serde(other)]
    Other,
}

fn read_history(client: &mut Client<'_>, root: &Path, id: Option<&str>) -> Result<History, String> {
    initialize(client)?;
    let page = list(client, root)?;
    let conversations = workspace_threads(root, page.data)?;
    let Some(id) = id else {
        return Ok(History::List {
            conversations,
            has_more: page.next_cursor.is_some(),
        });
    };
    require_listed(&conversations, id)?;
    let turns: Page<Turn> = client.request(
        "thread/turns/list",
        json!({
            "threadId": id, "limit": TURNS, "sortDirection": "desc", "itemsView": "full"
        }),
    )?;
    let current: ThreadRead = client.request(
        "thread/read",
        json!({ "threadId": id, "includeTurns": false }),
    )?;
    if current.thread.id != id || !current.thread.in_workspace(root) {
        return Err(SHAPE.into());
    }
    let (messages, partial) = transcript(turns)?;
    Ok(History::Conversation {
        conversation: current.thread.into_summary(),
        messages,
        partial,
    })
}

fn initialize(client: &mut Client<'_>) -> Result<(), String> {
    let _: Value = client.request("initialize", json!({
        "clientInfo": { "name": "paranoid_ide", "title": "Paranoid IDE", "version": env!("CARGO_PKG_VERSION") }
    }))?;
    client.notify("initialized")
}

fn list(client: &mut Client<'_>, root: &Path) -> Result<Page<Thread>, String> {
    client.request("thread/list", json!({
        "cwd": root, "limit": THREADS, "sortKey": "updated_at", "archived": false,
        "sourceKinds": ["cli", "vscode", "appServer", "exec"], "modelProviders": [], "useStateDbOnly": true
    }))
}

fn require_listed(conversations: &[Conversation], id: &str) -> Result<(), String> {
    if conversations.iter().any(|entry| entry.id == id) {
        return Ok(());
    }
    Err("The conversation is outside the current workspace history. Refresh the list.".into())
}

fn workspace_threads(root: &Path, entries: Vec<Thread>) -> Result<Vec<Conversation>, String> {
    let mut ids = HashSet::new();
    if entries.len() > THREADS
        || entries
            .iter()
            .any(|thread| !thread.in_workspace(root) || !ids.insert(&thread.id))
    {
        return Err(SHAPE.into());
    }
    Ok(entries.into_iter().map(Thread::into_summary).collect())
}

impl Thread {
    fn in_workspace(&self, root: &Path) -> bool {
        self.cwd == root
            && !self.ephemeral
            && valid_id(&self.id)
            && self.updated_at <= 253_402_300_799
    }

    fn into_summary(self) -> Conversation {
        let title = self
            .name
            .as_deref()
            .filter(|name| !name.trim().is_empty())
            .unwrap_or(&self.preview);
        let title = if title.trim().is_empty() {
            "Untitled conversation"
        } else {
            title.trim()
        };
        Conversation {
            id: self.id,
            title: bounded(title, 256).0.to_owned(),
            updated_at: self.updated_at,
        }
    }
}

fn transcript(turns: Page<Turn>) -> Result<(Vec<Message>, bool), String> {
    if turns.data.len() > TURNS || turns.data.iter().any(|turn| turn.items_view != "full") {
        return Err(SHAPE.into());
    }
    let mut partial = turns.next_cursor.is_some();
    let mut messages = Vec::new();
    for (role, text) in turns
        .data
        .into_iter()
        .flat_map(|turn| turn.items.into_iter().rev())
        .filter_map(Item::message)
    {
        if messages.len() == MESSAGES {
            partial = true;
            break;
        }
        let (text, truncated) = bounded(&text, 4096);
        partial |= truncated;
        messages.push(Message {
            role,
            text: text.to_owned(),
        });
    }
    messages.reverse();
    Ok((messages, partial))
}

impl Item {
    fn message(self) -> Option<(Role, String)> {
        match self {
            Self::UserMessage { content } => {
                let text = content
                    .into_iter()
                    .filter_map(|input| match input {
                        Input::Text { text } => Some(text),
                        Input::Other => None,
                    })
                    .collect::<Vec<_>>()
                    .join("\n");
                (!text.is_empty()).then_some((Role::User, text))
            }
            Self::AgentMessage { text } => (!text.is_empty()).then_some((Role::Assistant, text)),
            Self::Other => None,
        }
    }
}

fn bounded(text: &str, limit: usize) -> (&str, bool) {
    let mut end = text.len().min(limit);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    (&text[..end], end != text.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_foreign_and_duplicate_conversations_before_projection() {
        let entry = |cwd| {
            serde_json::from_value::<Thread>(json!({
                "id":"01a2a781-e343-7353-ae7d-ca21a30691b6", "cwd":cwd, "ephemeral":false,
                "name":null, "preview":"saved request", "updatedAt":1800000000
            }))
            .unwrap()
        };
        let workspace = Path::new("/current");
        assert_eq!(
            workspace_threads(workspace, vec![entry("/current")]).unwrap()[0].title,
            "saved request"
        );
        assert!(workspace_threads(workspace, vec![entry("/unrelated")]).is_err());
        assert!(workspace_threads(workspace, vec![entry("/current"), entry("/current")]).is_err());
    }

    #[test]
    fn projects_only_text_in_chronological_order_with_utf8_bounds() {
        let page = serde_json::from_value(json!({"data":[
            {"itemsView":"full", "items":[{"type":"agentMessage", "text":"🌿".repeat(1025)}]},
            {"itemsView":"full", "items":[{"type":"userMessage", "content":[{"type":"text", "text":"Earlier"}]},
                {"type":"commandExecution", "command":"not part of the text transcript"}]}
        ], "nextCursor":null})).unwrap();
        let (messages, partial) = transcript(page).unwrap();
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0].text, "Earlier");
        assert_eq!(messages[1].text, "🌿".repeat(1024));
        assert!(partial);
    }
}
