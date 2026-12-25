use super::{turns::Progress, History};
use serde::Serialize;
use std::{path::Path, process::Child};

pub(super) struct ProviderProcess<'a> {
    pub pending: &'a mut Option<Child>,
    pub executable: &'a str,
    pub cancelled: &'a dyn Fn() -> bool,
}

pub(super) struct TurnInput<'a> {
    pub root: &'a Path,
    pub conversation_id: Option<&'a str>,
    pub text: &'a str,
    pub stopped: &'a dyn Fn() -> bool,
    pub check_authority: &'a dyn Fn() -> Result<(), String>,
    pub emit: &'a dyn Fn(Progress) -> Result<(), String>,
}

type ReadHistory = fn(ProviderProcess<'_>, &Path, Option<&str>) -> Result<History, String>;
pub(super) type SendTurn = fn(ProviderProcess<'_>, TurnInput<'_>) -> Result<TurnResult, String>;
pub(super) type TurnResult = (Option<String>, Outcome);

pub(super) fn canonical_uuid(id: &str) -> bool {
    uuid::Uuid::parse_str(id).is_ok_and(|parsed| parsed.to_string() == id)
}

pub(in crate::commands::terminal) struct ConversationProvider {
    pub(super) valid_id: fn(&str) -> bool,
    pub(super) history: Option<ReadHistory>,
    pub(super) follow_up: Option<SendTurn>,
    pub(super) start: Option<SendTurn>,
}

impl ConversationProvider {
    pub(in crate::commands::terminal) fn has_history(&self) -> bool {
        self.history.is_some()
    }

    pub(in crate::commands::terminal) fn has_follow_up(&self) -> bool {
        self.follow_up.is_some()
    }

    pub(in crate::commands::terminal) fn has_start(&self) -> bool {
        self.start.is_some()
    }
}

#[derive(Serialize)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(super) enum Outcome {
    NotSent,
    Completed {
        turn_id: String,
        text: String,
        truncated: bool,
    },
    Interrupted {
        turn_id: String,
    },
    Failed {
        turn_id: String,
    },
}
