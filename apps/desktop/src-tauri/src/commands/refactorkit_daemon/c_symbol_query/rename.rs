//! Own the exact C plan across Review and Apply, independently of navigation sessions.
mod projection;
mod state;

use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{Manager, Runtime, State, WebviewWindow};

use super::super::application::is_rollback_conflict;
use super::super::transport::{session_call_detailed, SessionCallError, SessionCallErrorKind};
use super::cursor::CursorSource;
use super::{
    main_linux, open_daemon, projection as symbols, with_root_activation, Authorization,
    QuerySession, SavedCSymbolState, Session, STALE, START_TIMEOUT,
};
pub use projection::ReviewView;
use projection::{changed_only, identifier, preview_capability, review, PREVIEW_METHOD};
use state::Lease;
pub use state::SavedCRenameState;

const INVALID: &str = "RefactorKit returned invalid C rename evidence.";
const MUTATION_TIMEOUT: Duration = Duration::from_secs(45);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RenameRequest {
    review_id: String,
    approval_id: String,
    source: CursorSource,
    new_name: String,
}

struct Review {
    id: String,
    plan_id: String,
    path: String,
    digest: String,
    snapshot: String,
    eligible: bool,
    authorization: Arc<Authorization>,
    session: Session,
}

#[derive(Clone)]
struct Receipt {
    id: String,
    path: String,
    authorization: Arc<Authorization>,
}

#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum MutationResult {
    Applied {
        transaction_id: String,
        path: String,
    },
    RolledBack {
        path: String,
    },
    Refused {
        message: String,
    },
    Uncertain {
        message: String,
    },
}

fn digest(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

fn validate_request(request: &RenameRequest) -> Result<(), String> {
    let name = request.new_name.as_bytes();
    if name.is_empty()
        || name.len() > 128
        || !(name[0].is_ascii_alphabetic() || name[0] == b'_')
        || !name
            .iter()
            .all(|byte| byte.is_ascii_alphanumeric() || *byte == b'_')
    {
        return Err("Enter a C identifier of at most 128 characters.".into());
    }
    if !request.source.path.ends_with(".c") {
        return Err("Select a saved C source file.".into());
    }
    uuid::Uuid::parse_str(&request.review_id).map_err(|_| "Invalid C review identity.")?;
    Ok(())
}

fn arguments(
    request: &RenameRequest,
    mut tools: Value,
    managed: bool,
    snapshot: &str,
    hash: &str,
) -> Result<Value, String> {
    let source = &request.source;
    tools.as_object_mut().ok_or(INVALID)?.remove("languageId");
    tools["operation"] = json!("renameSymbol");
    if managed {
        tools["expectedSnapshotHash"] = json!(snapshot);
        tools["cSavedRename"] = json!({"path":source.path, "position":source.position,
            "expectedSourceSha256":hash, "newName":request.new_name});
    } else {
        let token = cursor_identifier(source)
            .ok_or("Place the C cursor on an identifier before requesting a rename preview.")?;
        tools["arguments"] = json!({"file":source.path,"line":source.position.line.to_string(),
            "character":source.position.character.to_string(),"symbol":token,"newName":request.new_name});
    }
    Ok(tools)
}

// Legacy c.preview requires the exact token spelling along with its position.
fn cursor_identifier(source: &CursorSource) -> Option<&str> {
    let line = source.text.split('\n').nth(source.position.line as usize)?;
    let bytes = line.as_bytes();
    let caret = source.position.character as usize;
    let identifier_byte = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'_';
    if !identifier_byte(*bytes.get(caret)?) {
        return None;
    }
    let start = bytes[..caret]
        .iter()
        .rposition(|byte| !identifier_byte(*byte))
        .map_or(0, |i| i + 1);
    let end = bytes[caret..]
        .iter()
        .position(|byte| !identifier_byte(*byte))
        .map_or(bytes.len(), |i| caret + i);
    (bytes[start].is_ascii_alphabetic() || bytes[start] == b'_').then(|| &line[start..end])
}

fn prepare(
    request: RenameRequest,
    state: SavedCSymbolState,
    lease: Lease,
) -> Result<ReviewView, String> {
    let authorization = state.approved_toolchain(&request.approval_id)?;
    let scope = &authorization.scope;
    scope.check()?;
    let root = &scope.binding.canonical_root;
    if symbols::workspace_file(root, &request.source.path)? != request.source.path
        || symbols::read_source(root, &request.source.path)? != request.source.text
    {
        return Err(STALE.into());
    }
    symbols::check_point(&request.source.text, &request.source.position)?;
    let source_digest = digest(&request.source.text);
    let mut session = QuerySession {
        daemon: open_daemon(scope, None)?,
        cancelled: &lease.cancelled,
    };
    let capabilities = session.call("server.capabilities", json!({}), START_TIMEOUT)?;
    let managed = preview_capability(&capabilities)?;
    let snapshot = session.snapshot(root)?.hash;
    let input = arguments(
        &request,
        authorization.tool_arguments()?,
        managed,
        &snapshot,
        &source_digest,
    )?;
    let reply = session.call(PREVIEW_METHOD, input, MUTATION_TIMEOUT)?;
    let (view, plan_id) = review(
        &reply,
        request.review_id.clone(),
        &request.source,
        &snapshot,
        &source_digest,
        managed,
    )?;
    scope.check()?;
    if !state.still_approved(&authorization)
        || digest(&symbols::read_source(root, &request.source.path)?) != source_digest
    {
        return Err(STALE.into());
    }
    if view.apply_eligible {
        lease.publish(Review {
            id: request.review_id,
            plan_id,
            path: request.source.path,
            digest: source_digest,
            snapshot,
            eligible: true,
            authorization,
            session: session.daemon,
        })?;
    }
    Ok(view)
}

fn uncertainty(operation: &str) -> MutationResult {
    MutationResult::Uncertain {
        message: format!("RefactorKit did not confirm {operation}. Compare the saved source with the review before taking another action."),
    }
}

fn refusal(message: &str) -> MutationResult {
    MutationResult::Refused {
        message: message.to_owned(),
    }
}

fn apply_error(error: &SessionCallError, plan_id: &str) -> MutationResult {
    if error.kind == SessionCallErrorKind::Rejected {
        return match error.rpc_code {
            Some(-32002) => refusal("The saved C project changed. Create a fresh review."),
            Some(-32008 | -32015) => refusal("RefactorKit refused the reviewed C rename."),
            Some(-32602)
                if error
                    .rpc_message
                    .as_deref()
                    .and_then(|message| message.strip_prefix("Plan not found: "))
                    == Some(plan_id) =>
            {
                refusal("RefactorKit retired the reviewed C plan. Create a fresh review.")
            }
            _ => uncertainty("Apply"),
        };
    }
    uncertainty("Apply")
}

fn apply(
    state: &SavedCRenameState,
    approvals: &SavedCSymbolState,
    id: &str,
) -> Result<MutationResult, String> {
    with_root_activation(|| {
        let mut review = state.take_review(id)?;
        let scope = &review.authorization.scope;
        scope.check_locked()?;
        let root = &scope.binding.canonical_root;
        if !approvals.still_approved(&review.authorization)
            || digest(&symbols::read_source(root, &review.path)?) != review.digest
        {
            return Ok(refusal(STALE));
        }
        review.authorization.tool_arguments()?;
        let reply = match session_call_detailed(
            &mut review.session,
            "refactor.apply",
            json!({"planId":review.plan_id}),
            MUTATION_TIMEOUT,
        ) {
            Ok(reply) => reply,
            Err(error) => return Ok(apply_error(&error, &review.plan_id)),
        };
        let Some(receipt) = applied_receipt(reply, review) else {
            return Ok(uncertainty("Apply"));
        };
        if state.remember(Some(receipt.clone())).is_err() {
            return Ok(uncertainty("Apply"));
        }
        Ok(MutationResult::Applied {
            transaction_id: receipt.id,
            path: receipt.path,
        })
    })
}

fn applied_receipt(reply: Value, review: Review) -> Option<Receipt> {
    let after = symbols::hash(&reply, "snapshotHash").ok()?;
    if reply["status"] != "applied"
        || reply["planId"] != review.plan_id
        || after == review.snapshot
        || !changed_only(&reply, &review.path)
    {
        return None;
    }
    Some(Receipt {
        id: identifier(&reply, "transactionId", "transaction-").ok()?,
        path: review.path,
        authorization: review.authorization,
    })
}

fn rollback(state: &SavedCRenameState, transaction_id: &str) -> Result<MutationResult, String> {
    with_root_activation(|| {
        let receipt = state.receipt(transaction_id)?;
        let scope = &receipt.authorization.scope;
        scope.check_locked()?;
        let root = &scope.binding.canonical_root;
        let cancelled = AtomicBool::new(false);
        let mut session = QuerySession {
            daemon: open_daemon(scope, None)?,
            cancelled: &cancelled,
        };
        session.snapshot(root)?;
        match session_call_detailed(
            &mut session.daemon,
            "patch.rollback",
            json!({"transactionId":receipt.id}),
            MUTATION_TIMEOUT,
        ) {
            Ok(reply)
                if reply["status"] == "rolledBack"
                    && reply["rolledBack"] == true
                    && reply["transactionId"] == receipt.id
                    && changed_only(&reply, &receipt.path) =>
            {
                state.remember(None)?;
                Ok(MutationResult::RolledBack { path: receipt.path })
            }
            Err(error) if is_rollback_conflict(&error) => Ok(refusal(
                "The renamed source has changed on disk. RefactorKit left it unchanged.",
            )),
            _ => {
                let _ = state.remember(None);
                Ok(uncertainty("Undo"))
            }
        }
    })
}

#[tauri::command]
pub async fn preview_saved_c_rename<R: Runtime>(
    window: WebviewWindow<R>,
    request: RenameRequest,
) -> Result<ReviewView, String> {
    main_linux(&window)?;
    validate_request(&request)?;
    let approvals = window.state::<SavedCSymbolState>().inner().clone();
    let lease = window
        .state::<SavedCRenameState>()
        .begin(Some(request.review_id.clone()))?;
    super::super::super::blocking::run(move || prepare(request, approvals, lease)).await
}

#[tauri::command]
pub fn discard_saved_c_rename<R: Runtime>(
    window: WebviewWindow<R>,
    review_id: String,
    state: State<'_, SavedCRenameState>,
) {
    if main_linux(&window).is_ok() {
        state.discard(&review_id);
    }
}

#[tauri::command]
pub async fn apply_saved_c_rename<R: Runtime>(
    window: WebviewWindow<R>,
    review_id: String,
) -> Result<MutationResult, String> {
    main_linux(&window)?;
    let state = window.state::<SavedCRenameState>().inner().clone();
    let approvals = window.state::<SavedCSymbolState>().inner().clone();
    let lease = state.begin(None)?;
    super::super::super::blocking::run(move || {
        let _lease = lease;
        apply(&state, &approvals, &review_id)
    })
    .await
}

#[tauri::command]
pub async fn rollback_saved_c_rename<R: Runtime>(
    window: WebviewWindow<R>,
    transaction_id: String,
) -> Result<MutationResult, String> {
    main_linux(&window)?;
    let state = window.state::<SavedCRenameState>().inner().clone();
    let lease = state.begin(None)?;
    super::super::super::blocking::run(move || {
        let _lease = lease;
        rollback(&state, &transaction_id)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retired_apply_is_a_refusal_only_for_the_reviewed_plan() {
        let plan = "plan-2c998c83-d5e8-4690-8c37-aa3b5115d15d";
        let mut reply = SessionCallError {
            kind: SessionCallErrorKind::Rejected,
            rpc_code: Some(-32602),
            rpc_message: Some(format!("Plan not found: {plan}")),
            rpc_refusal_code: None,
        };
        assert!(matches!(
            apply_error(&reply, plan),
            MutationResult::Refused { .. }
        ));
        assert!(matches!(
            apply_error(&reply, "other-plan"),
            MutationResult::Uncertain { .. }
        ));
        reply.kind = SessionCallErrorKind::Session;
        assert!(matches!(
            apply_error(&reply, plan),
            MutationResult::Uncertain { .. }
        ));
    }
}
