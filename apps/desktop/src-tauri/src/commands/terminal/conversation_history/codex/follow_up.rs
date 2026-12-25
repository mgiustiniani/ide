//! Run one turn in a fresh or saved Codex conversation with a pinned read-only policy.
use super::{bounded, initialize, list, require_listed, valid_id, workspace_threads, Item, Thread};
use crate::commands::terminal::conversation_history::{
    provider::{Outcome, TurnInput, TurnResult},
    stdio::{Client, Notification, Packet},
    turns::Progress,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    thread,
    time::Duration,
};

pub(super) const OPTIONS: &[&str] = &[
    "--disable",
    "shell_tool",
    "--disable",
    "apps",
    "--disable",
    "plugins",
    "--disable",
    "hooks",
    "--disable",
    "goals",
    "--disable",
    "browser_use",
    "--disable",
    "in_app_browser",
    "-c",
    "web_search=\"disabled\"",
    "-c",
    "mcp_servers={}",
];

const MAX_REPLY: usize = 64 * 1024;
const UNCONFIRMED: &str =
    "Codex did not confirm the turn outcome. Check saved messages before sending again.";

#[derive(Deserialize)]
struct EffectiveConfig {
    config: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenedConversation {
    thread: OpenedThread,
    cwd: PathBuf,
    approval_policy: String,
    sandbox: Value,
}

#[derive(Deserialize)]
struct OpenedThread {
    #[serde(flatten)]
    record: Thread,
    status: Value,
}

#[derive(Deserialize)]
struct Reply {
    turn: Turn,
}

#[derive(Deserialize)]
struct Turn {
    id: String,
    status: String,
    items: Vec<Item>,
}

pub(super) fn run(client: &mut Client<'_>, input: TurnInput<'_>) -> Result<TurnResult, String> {
    let TurnInput {
        root,
        conversation_id: selected,
        text,
        stopped,
        check_authority,
        emit,
    } = input;
    if stopped() {
        return Ok((selected.map(str::to_owned), Outcome::NotSent));
    }
    client.set_deadline(Duration::from_secs(30));
    initialize(client)?;
    if let Some(id) = selected {
        let page = list(client, root)?;
        require_listed(&workspace_threads(root, page.data)?, id)?;
    }
    check_configuration(client, root)?;
    if stopped() {
        return Ok((selected.map(str::to_owned), Outcome::NotSent));
    }
    check_authority()?;
    let id = open_conversation(client, root, selected)?;
    if selected.is_none() {
        emit(Progress::Created {
            conversation_id: id.clone(),
        })?;
    }
    if stopped() {
        return Ok((Some(id), Outcome::NotSent));
    }
    check_authority()?;
    let outcome = send(client, root, &id, text, stopped, emit)?;
    Ok((Some(id), outcome))
}

fn check_configuration(client: &mut Client<'_>, root: &Path) -> Result<(), String> {
    let effective: EffectiveConfig =
        client.request("config/read", json!({"cwd": root, "includeLayers": false}))?;
    let safe_mcp = effective
        .config
        .get("mcp_servers")
        .and_then(Value::as_object)
        .is_some_and(|servers| {
            servers
                .values()
                .all(|server| server.get("enabled").and_then(Value::as_bool) == Some(false))
        });
    if !safe_mcp {
        return Err(
            "The Codex profile must have its MCP servers disabled for a read-only conversation."
                .into(),
        );
    }
    Ok(())
}

fn open_conversation(
    client: &mut Client<'_>,
    root: &Path,
    selected: Option<&str>,
) -> Result<String, String> {
    let (method, params) = if let Some(id) = selected {
        (
            "thread/resume",
            json!({
                "cwd": root, "threadId": id, "excludeTurns": true,
                "approvalPolicy": "never", "sandbox": "read-only"
            }),
        )
    } else {
        (
            "thread/start",
            json!({
                "cwd": root, "ephemeral": false,
                "approvalPolicy": "never", "sandbox": "read-only"
            }),
        )
    };
    let opened: OpenedConversation = client.request(method, params)?;
    opened.confirm(root, selected)
}

impl OpenedConversation {
    fn confirm(self, root: &Path, selected: Option<&str>) -> Result<String, String> {
        if selected.is_some_and(|id| id != self.thread.record.id)
            || !self.thread.record.in_workspace(root)
            || self.cwd != root
            || self.thread.status.get("type").and_then(Value::as_str) != Some("idle")
            || self.approval_policy != "never"
            || self.sandbox.get("type").and_then(Value::as_str) != Some("readOnly")
            || self.sandbox.get("networkAccess").and_then(Value::as_bool) != Some(false)
        {
            return Err(
                "Codex did not confirm the selected workspace and read-only policy.".into(),
            );
        }
        Ok(self.thread.record.id)
    }
}

fn send(
    client: &mut Client<'_>,
    root: &Path,
    id: &str,
    text: &str,
    stopped: impl Fn() -> bool,
    emit: &dyn Fn(Progress) -> Result<(), String>,
) -> Result<Outcome, String> {
    let mut before_ack = Vec::new();
    let reply: Reply = client.request_events("turn/start", json!({
        "cwd": root, "threadId": id, "input": [{"type": "text", "text": text}],
        "approvalPolicy": "never", "sandboxPolicy": {"type": "readOnly", "networkAccess": false}
    }), |event| {
        if matches!(event.method.as_str(), "item/agentMessage/delta" | "turn/completed") {
            if before_ack.len() == 128 { return Err(UNCONFIRMED.into()); }
            before_ack.push(event);
        }
        Ok(())
    }).map_err(|_| UNCONFIRMED)?;
    if reply.turn.status != "inProgress" || !valid_id(&reply.turn.id) {
        return Err(UNCONFIRMED.into());
    }
    let mut live = LiveTurn {
        thread_id: id,
        turn_id: reply.turn.id,
        streamed: String::new(),
        truncated: false,
        last_item: None,
    };
    emit(Progress::Accepted {
        turn_id: live.turn_id.clone(),
    })?;
    for event in before_ack {
        if let Some(outcome) = live.observe(event, emit)? {
            return Ok(outcome);
        }
    }
    client.set_deadline(Duration::from_secs(120));
    wait_for_turn(client, &mut live, stopped, emit).map_err(|_| UNCONFIRMED.into())
}

fn wait_for_turn(
    client: &mut Client<'_>,
    live: &mut LiveTurn<'_>,
    stopped: impl Fn() -> bool,
    emit: &dyn Fn(Progress) -> Result<(), String>,
) -> Result<Outcome, String> {
    let mut interrupt = None;
    loop {
        if stopped() && interrupt.is_none() {
            client.set_deadline(Duration::from_secs(5));
            interrupt = Some(client.begin_request(
                "turn/interrupt",
                json!({
                    "threadId": live.thread_id, "turnId": live.turn_id
                }),
            )?);
        }
        match client.poll()? {
            Some(Packet::Notification(event)) => {
                if let Some(outcome) = live.observe(event, emit)? {
                    return Ok(outcome);
                }
            }
            Some(Packet::Response(response)) => {
                let id = interrupt.ok_or(UNCONFIRMED)?;
                let _: Value = response.decode(id)?;
            }
            None => thread::sleep(Duration::from_millis(5)),
        }
    }
}

struct LiveTurn<'a> {
    thread_id: &'a str,
    turn_id: String,
    streamed: String,
    truncated: bool,
    last_item: Option<String>,
}

impl LiveTurn<'_> {
    fn observe(
        &mut self,
        event: Notification,
        emit: &dyn Fn(Progress) -> Result<(), String>,
    ) -> Result<Option<Outcome>, String> {
        if event.params.get("threadId").and_then(Value::as_str) != Some(self.thread_id) {
            return Ok(None);
        }
        match event.method.as_str() {
            "item/agentMessage/delta"
                if event.params.get("turnId").and_then(Value::as_str)
                    == Some(self.turn_id.as_str()) =>
            {
                self.append(event.params, emit)?;
                Ok(None)
            }
            "turn/completed" => {
                let reply: Reply = serde_json::from_value(event.params).map_err(|_| UNCONFIRMED)?;
                if reply.turn.id != self.turn_id {
                    return Ok(None);
                }
                Ok(Some(self.finish(reply.turn)?))
            }
            _ => Ok(None),
        }
    }

    fn append(
        &mut self,
        params: Value,
        emit: &dyn Fn(Progress) -> Result<(), String>,
    ) -> Result<(), String> {
        let delta = params
            .get("delta")
            .and_then(Value::as_str)
            .ok_or(UNCONFIRMED)?;
        let item = params
            .get("itemId")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty() && id.len() <= 256)
            .ok_or(UNCONFIRMED)?;
        if delta.is_empty() || self.truncated {
            return Ok(());
        }
        let fragment = if self
            .last_item
            .as_deref()
            .is_some_and(|previous| previous != item)
        {
            format!("\n\n{delta}")
        } else {
            delta.into()
        };
        self.last_item = Some(item.into());
        let (fragment, truncated) = bounded(&fragment, MAX_REPLY - self.streamed.len());
        self.truncated = truncated;
        if fragment.is_empty() {
            return Ok(());
        }
        self.streamed.push_str(fragment);
        emit(Progress::Delta {
            turn_id: self.turn_id.clone(),
            text: fragment.into(),
        })
    }

    fn finish(&mut self, turn: Turn) -> Result<Outcome, String> {
        let turn_id = turn.id;
        match turn.status.as_str() {
            "completed" => {
                let text = turn
                    .items
                    .into_iter()
                    .filter_map(|item| match item {
                        Item::AgentMessage { text } => Some(text),
                        _ => None,
                    })
                    .collect::<Vec<_>>()
                    .join("\n\n");
                let (text, truncated) = if text.is_empty() {
                    (std::mem::take(&mut self.streamed), self.truncated)
                } else {
                    let (text, truncated) = bounded(&text, MAX_REPLY);
                    (text.to_owned(), truncated)
                };
                Ok(Outcome::Completed {
                    turn_id,
                    text,
                    truncated,
                })
            }
            "interrupted" => Ok(Outcome::Interrupted { turn_id }),
            "failed" => Ok(Outcome::Failed { turn_id }),
            _ => Err(UNCONFIRMED.into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[test]
    fn newly_created_thread_must_confirm_persistence_workspace_and_sandbox() {
        let id = "00000000-0000-4000-8000-000000000001";
        let root = Path::new("/workspace");
        let confirm = |ephemeral, cwd, network_access, selected| {
            let opened: OpenedConversation = serde_json::from_value(json!({
                "thread": { "id": id, "cwd": cwd, "ephemeral": ephemeral, "preview": "",
                    "updatedAt": 1, "status": { "type": "idle" } },
                "cwd": root, "approvalPolicy": "never",
                "sandbox": { "type": "readOnly", "networkAccess": network_access }
            }))
            .unwrap();
            opened.confirm(root, selected)
        };
        assert_eq!(confirm(false, "/workspace", false, None).unwrap(), id);
        assert!(confirm(true, "/workspace", false, None).is_err());
        assert!(confirm(false, "/other", false, None).is_err());
        assert!(confirm(false, "/workspace", true, None).is_err());
        assert!(confirm(false, "/workspace", false, Some("other")).is_err());
    }

    #[test]
    fn displays_only_under_the_matching_turn_and_takes_final_text_from_the_completion() {
        let mut live = LiveTurn {
            thread_id: "target",
            turn_id: "turn".into(),
            streamed: String::new(),
            truncated: false,
            last_item: None,
        };
        let emitted = RefCell::new(Vec::new());
        let emit = |event| {
            emitted
                .borrow_mut()
                .push(serde_json::to_value(event).unwrap());
            Ok(())
        };
        let delta = |thread, turn, text| Notification {
            method: "item/agentMessage/delta".into(),
            params: json!({"threadId":thread,"turnId":turn,"itemId":"assistant-1","delta":text}),
        };
        assert!(live
            .observe(delta("other", "turn", "outside thread"), &emit)
            .unwrap()
            .is_none());
        assert!(live
            .observe(delta("target", "other", "outside turn"), &emit)
            .unwrap()
            .is_none());
        assert!(live
            .observe(delta("target", "turn", "preview"), &emit)
            .unwrap()
            .is_none());
        assert_eq!(
            *emitted.borrow(),
            vec![json!({"kind":"delta","turnId":"turn","text":"preview"})]
        );
        let done = Notification {
            method: "turn/completed".into(),
            params: json!({
                "threadId":"target", "turn":{"id":"turn","status":"completed","items":[{"type":"agentMessage","text":"final"}]}
            }),
        };
        let outcome = live.observe(done, &emit).unwrap().unwrap();
        assert_eq!(
            serde_json::to_value(outcome).unwrap(),
            json!({"status":"completed","turnId":"turn","text":"final","truncated":false})
        );
    }
}
