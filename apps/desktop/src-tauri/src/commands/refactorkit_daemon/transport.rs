//! Owned daemon process and bounded NDJSON JSON-RPC transport.

use std::env;
use std::fmt;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::RecvTimeoutError;
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::capability_policy::{ManagedCapabilityMetadata, UNAVAILABLE};
use super::contract::PROTOCOL_FAILED;
use super::rpc_responses::{PendingReply, ResponseFailure, RpcResponses};

const DAEMON_NAME: &str = "refactorkit-daemon";
pub(super) const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
pub(super) const START_TIMEOUT: Duration = Duration::from_secs(15);
// RefactorKit bounds the UTF-8 JSON request, excluding the NDJSON delimiter.
const MAX_REQUEST_BYTES: usize = 1024 * 1024;
const MAX_RPC_ERROR_MESSAGE_CHARS: usize = 512;
pub(super) const CANCELLATION_ACK_TIMEOUT: Duration = Duration::from_secs(1);
pub(super) const SESSION_FAILED: &str = "RefactorKit daemon session failed safely.";
const SCRATCH_UNAVAILABLE: &str =
    "Cannot create temporary storage for RefactorKit in the IDE data directory.";
const REQUEST_REJECTED: &str = "RefactorKit daemon rejected the request.";
pub(super) const PARAMETER_REMOVAL_EFFECTS_MESSAGE: &str =
    "Removing this argument could remove a side effect. RefactorKit supports removing literals and reads of local variables or parameters when their bindings are known";

fn should_trace_rpc(method: &str, context_enabled: bool, editor_enabled: bool) -> bool {
    context_enabled
        && (matches!(
            method,
            "server.version"
                | "server.capabilities"
                | "project.summary"
                | "project.dependencyCycles"
                | "project.sync"
                | "project.context.aggregate"
                | "project.context"
                | "project.context.v6"
                | "project.context.v7"
                | "intelligence.query"
                | "kotlin.symbols" | "kotlin.entryPoints"
                | "kotlin.testSource"
                | "kotlin.script.query"
                | "refactor.preview"
                | "refactor.apply"
                | "refactor.rollback"
                | "patch.rollback"
                | "patch.recover"
        ) || (editor_enabled && matches!(method, "refactor.editor.preview" | "kotlin.dependencySource")))
}

#[cfg(test)]
mod rpc_trace_tests {
    use super::should_trace_rpc;
    #[test]
    fn editor_buffer_requests_require_both_explicit_trace_options() {
        for (context, editor) in [(false, false), (false, true), (true, false)] {
            assert!(!should_trace_rpc(
                "refactor.editor.preview",
                context,
                editor
            ));
        }
        assert!(should_trace_rpc("refactor.editor.preview", true, true));
        assert!(should_trace_rpc("kotlin.dependencySource", true, true));
        assert!(!should_trace_rpc("kotlin.dependencySource", true, false));
        assert!(should_trace_rpc("project.context.v7", true, false));
        assert!(!should_trace_rpc("project.context.v7", false, true));
        assert!(should_trace_rpc("patch.recover", true, false));
        assert!(!should_trace_rpc("patch.recover", false, true));
        assert!(!should_trace_rpc("unlisted.method", true, true));
    }
}

#[cfg(test)]
mod request_budget_tests {
    use super::*;

    #[test]
    fn admits_an_exact_limit_json_body_without_counting_its_newline() {
        let method = "server.version";
        let empty = prepare_call(9, method, json!({"padding": "é"})).unwrap();
        let remaining = MAX_REQUEST_BYTES + 1 - empty.frame.len();
        let padding = format!("é{}{}", "\"".repeat(remaining / 2), " ".repeat(remaining % 2));
        assert!(padding.len() < MAX_REQUEST_BYTES);
        let prepared = prepare_call(9, method, json!({"padding": padding})).unwrap();
        assert_eq!(prepared.id, 10);
        assert_eq!(prepared.frame.len(), MAX_REQUEST_BYTES + 1);
        assert_eq!(prepared.frame.last(), Some(&b'\n'));
        let error = prepare_call(9, method, json!({"padding": format!("{padding} ")}))
            .err()
            .expect("one extra serialized byte must be refused");
        assert_eq!(error.kind, SessionCallErrorKind::RequestTooLarge);
    }

    #[cfg(unix)]
    #[test]
    fn an_oversized_second_read_leaves_the_daemon_ready_for_a_fresh_request() {
        let mut child = Command::new("/bin/sh")
            .arg("-c")
            .arg(r#"IFS= read -r line || exit 1
case "$line" in
    *'"method":"server.version"'*) printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":"ready"}' ;;
    *) exit 2 ;;
esac"#)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take().unwrap();
        let responses = RpcResponses::read_from(child.stdout.take().unwrap());
        let mut session = Session {
            workspace_id: "workspace".into(),
            generation: 1,
            root: env::temp_dir(),
            executable: PathBuf::from("/bin/sh"),
            executable_sha256: None,
            child,
            stdin,
            responses,
            next_id: 0,
            capabilities: None,
            scratch: None,
        };
        let error = session_call_pair_until_shutdown(
            &mut session,
            "intelligence.query",
            [json!({}), json!({"padding": "x".repeat(MAX_REQUEST_BYTES)})],
            Duration::from_secs(2),
            &AtomicBool::new(false),
        )
        .unwrap_err();
        assert_eq!(error.kind, SessionCallErrorKind::RequestTooLarge);
        assert_eq!(session.next_id, 0);
        assert!(session.child.try_wait().unwrap().is_none());
        assert_eq!(
            session_call_detailed(&mut session, "server.version", json!({}), Duration::from_secs(2)).unwrap(),
            "ready"
        );
        assert!(session.child.wait().unwrap().success());
    }
}

fn trace_transport_terminal(
    session: &mut Session,
    trace_rpc: bool,
    request_id: u64,
    method: &str,
    reason: &str,
    started: std::time::Instant,
    cancellation_sent_at: Option<std::time::Instant>,
) {
    if !trace_rpc {
        return;
    }
    let process = match session.child.try_wait() {
        Ok(Some(status)) => {
            json!({"state":"exited","success":status.success(),"code":status.code()})
        }
        Ok(None) => json!({"state":"running"}),
        Err(_) => json!({"state":"unknown"}),
    };
    super::java_project_context::trace_snapshot(
        "refactorkit.daemon.rpc.terminal",
        json!({
            "daemonPath": session.executable.display().to_string(),
            "daemonSha256": session.executable_sha256.clone(),
            "requestId": request_id,
            "method": method,
            "reason": reason,
            "elapsedMs": started.elapsed().as_millis(),
            "cancellationElapsedMs": cancellation_sent_at.map(|at| at.elapsed().as_millis()),
            "process": process,
        }),
    );
}

pub(super) struct Session {
    pub(super) workspace_id: String,
    pub(super) generation: u64,
    pub(super) root: PathBuf,
    pub(super) executable: PathBuf,
    pub(super) executable_sha256: Option<String>,
    pub(super) child: Child,
    pub(super) stdin: ChildStdin,
    pub(super) responses: RpcResponses,
    pub(super) next_id: u64,
    pub(super) capabilities: Option<ManagedCapabilityMetadata>,
    pub(super) scratch: Option<SessionScratch>,
}

pub(super) struct SessionScratch(PathBuf);

impl SessionScratch {
    fn create() -> Result<Self, String> {
        let home = crate::app_config::ide_home_dir()?;
        fs::create_dir_all(&home).map_err(|_| SCRATCH_UNAVAILABLE)?;
        let home = fs::canonicalize(home).map_err(|_| SCRATCH_UNAVAILABLE)?;
        let mut random = [0; 16];
        getrandom::fill(&mut random).map_err(|_| SCRATCH_UNAVAILABLE)?;
        let directory = home.join(format!(
            ".refactorkit-daemon-{:032x}",
            u128::from_be_bytes(random)
        ));
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(&directory).map_err(|_| SCRATCH_UNAVAILABLE)?;
        Ok(Self(directory))
    }
}

impl Drop for SessionScratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        if self.scratch.is_some() && !matches!(self.child.try_wait(), Ok(Some(_))) {
            terminate(&mut self.child);
        }
    }
}

pub(super) fn spawn_session(
    workspace_id: &str,
    generation: u64,
    root: &Path,
) -> Result<Session, String> {
    let executable = discover_daemon().ok_or_else(|| UNAVAILABLE.to_string())?;
    let scratch = SessionScratch::create()?;
    let executable_sha256 = (std::env::var("IDE_JAVA_CONTEXT_TRACE").as_deref() == Ok("1"))
        .then(|| {
            std::fs::read(&executable)
                .ok()
                .map(|bytes| format!("{:x}", Sha256::digest(bytes)))
        })
        .flatten();
    let mut command = Command::new(executable);
    command
        .args([] as [&str; 0])
        .current_dir(root)
        .env_clear()
        .env("LANG", "C.UTF-8")
        .env("LC_ALL", "C.UTF-8")
        .env("PATH", "/usr/bin:/bin")
        .env("TMPDIR", &scratch.0)
        .env("TEMP", &scratch.0)
        .env("TMP", &scratch.0)
        .env("REFRACTORKIT_DAEMON_TMPDIR", &scratch.0)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    unsafe {
        use std::os::unix::process::CommandExt;
        command.pre_exec(|| {
            if libc::setpgid(0, 0) == 0 {
                Ok(())
            } else {
                Err(std::io::Error::last_os_error())
            }
        });
    }
    let mut child = command.spawn().map_err(|_| UNAVAILABLE.to_string())?;
    let (Some(stdin), Some(stdout), Some(mut stderr)) =
        (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        terminate(&mut child);
        return Err(SESSION_FAILED.to_string());
    };
    let responses = RpcResponses::read_from(stdout);
    thread::spawn(move || {
        let mut buffer = [0_u8; 4096];
        while let Ok(count) = stderr.read(&mut buffer) {
            if count == 0 {
                break;
            }
        }
    });
    Ok(Session {
        workspace_id: workspace_id.to_string(),
        generation,
        root: root.to_path_buf(),
        executable: command.get_program().into(),
        executable_sha256,
        child,
        stdin,
        responses,
        next_id: 0,
        capabilities: None,
        scratch: Some(scratch),
    })
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum SessionCallErrorKind {
    Session,
    Protocol,
    RequestTooLarge,
    Rejected,
}

#[derive(Eq, PartialEq)]
pub(super) struct SessionCallError {
    pub(super) kind: SessionCallErrorKind,
    pub(super) rpc_code: Option<i64>,
    pub(super) rpc_message: Option<String>,
    pub(super) rpc_refusal_code: Option<String>,
}

impl fmt::Debug for SessionCallError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("SessionCallError")
            .field("kind", &self.kind)
            .field("rpc_code", &self.rpc_code)
            .field(
                "rpc_message",
                &self.rpc_message.as_ref().map(|_| "[redacted]"),
            )
            .finish()
    }
}

pub(super) fn safe_rpc_error_message(value: Option<&Value>) -> Option<String> {
    let message = value?.as_str()?;
    let normalized = message
        .chars()
        .map(|character| {
            if character.is_control() {
                ' '
            } else {
                character
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    // This known refusal contains a slash. Translate the whole message so
    // arbitrary paths remain subject to the redaction below.
    if normalized.trim_end_matches('.')
        == "Removed call-site argument may have observable effects; only literals and exact JDT-bound local/parameter reads are supported"
    {
        return Some(PARAMETER_REMOVAL_EFFECTS_MESSAGE.into());
    }
    let lower = normalized.to_ascii_lowercase();
    if normalized.is_empty()
        || normalized.contains('/')
        || normalized.contains('\\')
        || [
            "password",
            "secret",
            "credential",
            "token",
            "authorization",
            "api key",
        ]
        .iter()
        .any(|marker| lower.contains(marker))
        || !normalized.chars().all(|character| {
            character.is_alphanumeric()
                || character.is_whitespace()
                || ".,:;()'_-.".contains(character)
        })
    {
        return None;
    }
    let mut characters = normalized.chars();
    let bounded = characters
        .by_ref()
        .take(MAX_RPC_ERROR_MESSAGE_CHARS)
        .collect::<String>();
    if characters.next().is_some() {
        Some(format!("{}…", bounded.trim_end()))
    } else {
        Some(bounded)
    }
}

impl SessionCallError {
    pub(super) fn message(self) -> &'static str {
        match self.kind {
            SessionCallErrorKind::Session => SESSION_FAILED,
            SessionCallErrorKind::Protocol => PROTOCOL_FAILED,
            SessionCallErrorKind::RequestTooLarge => {
                "The RefactorKit daemon request exceeds its 1 MiB JSON limit."
            }
            SessionCallErrorKind::Rejected => REQUEST_REJECTED,
        }
    }
}

pub(super) fn session_call(
    session: &mut Session,
    method: &str,
    params: Value,
    timeout: Duration,
) -> Result<Value, String> {
    session_call_detailed(session, method, params, timeout)
        .map_err(|error| error.message().to_string())
}

pub(super) fn session_call_detailed(
    session: &mut Session,
    method: &str,
    params: Value,
    timeout: Duration,
) -> Result<Value, SessionCallError> {
    session_call_detailed_inner(session, method, params, timeout, None)
}

pub(super) fn session_call_detailed_cancellable(
    session: &mut Session,
    method: &str,
    params: Value,
    timeout: Duration,
    cancelled: &AtomicBool,
) -> Result<Value, SessionCallError> {
    session_call_detailed_cancellable_with_grace(session, method, params, timeout, cancelled, CANCELLATION_ACK_TIMEOUT)
}

pub(super) fn session_call_detailed_cancellable_with_grace(
    session: &mut Session,
    method: &str,
    params: Value,
    timeout: Duration,
    cancelled: &AtomicBool,
    cancellation_grace: Duration,
) -> Result<Value, SessionCallError> {
    if !matches!(
        method,
        "intelligence.query" | "project.dependencyCycles" | "kotlin.script.query" |
        "kotlin.dependencySource" | "kotlin.symbols" | "kotlin.entryPoints"
    ) {
        return session_call_detailed(session, method, params, timeout);
    }
    let Some(request_id) = params
        .get("requestId")
        .and_then(Value::as_str)
        .map(str::to_owned)
    else {
        return Err(SessionCallError {
            kind: SessionCallErrorKind::Protocol,
            rpc_code: None,
            rpc_message: None,
            rpc_refusal_code: None,
        });
    };
    session_call_detailed_inner(
        session,
        method,
        params,
        timeout,
        Some((cancelled, Some((&request_id, cancellation_grace)))),
    )
}

pub(super) fn session_call_until_shutdown(
    session: &mut Session,
    method: &str,
    params: Value,
    timeout: Duration,
    shutdown: &AtomicBool,
) -> Result<Value, String> {
    session_call_until_shutdown_detailed(session, method, params, timeout, shutdown)
        .map_err(|error| error.message().to_string())
}

pub(super) fn session_call_until_shutdown_detailed(
    session: &mut Session,
    method: &str,
    params: Value,
    timeout: Duration,
    shutdown: &AtomicBool,
) -> Result<Value, SessionCallError> {
    session_call_detailed_inner(session, method, params, timeout, Some((shutdown, None)))
}

fn retire_after_response_failure(
    session: &mut Session,
    trace_rpc: bool,
    id: u64,
    method: &str,
    failure: ResponseFailure,
    started: std::time::Instant,
    cancellation_sent_at: Option<std::time::Instant>,
) -> SessionCallError {
    trace_transport_terminal(session, trace_rpc, id, method, failure.trace_reason(), started, cancellation_sent_at);
    terminate(&mut session.child);
    SessionCallError {
        kind: if failure.is_protocol_error() { SessionCallErrorKind::Protocol } else { SessionCallErrorKind::Session },
        rpc_code: None,
        rpc_message: None,
        rpc_refusal_code: None,
    }
}

fn session_call_detailed_inner(
    session: &mut Session,
    method: &str,
    params: Value,
    timeout: Duration,
    cancellation: Option<(&AtomicBool, Option<(&str, Duration)>)>,
) -> Result<Value, SessionCallError> {
    if cancellation.is_some_and(|(flag, _)| flag.load(Ordering::SeqCst)) {
        return Err(SessionCallError {
            kind: SessionCallErrorKind::Rejected,
            rpc_code: Some(-32800),
            rpc_message: None,
            rpc_refusal_code: None,
        });
    }
    let prepared = prepare_call(session.next_id, method, params)?;
    let call = begin_call(session, method, prepared)?;
    finish_call(session, method, call, timeout, cancellation)
}

/// Both reads own their response slots before waiting for either result.
pub(super) fn session_call_pair_until_shutdown(
    session: &mut Session,
    method: &str,
    params: [Value; 2],
    timeout: Duration,
    shutdown: &AtomicBool,
) -> Result<[Value; 2], SessionCallError> {
    let result = (|| {
        let [first, second] = params;
        let cancellation = Some((shutdown, None));
        if shutdown.load(Ordering::Acquire) {
            return Err(SessionCallError {
                kind: SessionCallErrorKind::Rejected,
                rpc_code: Some(-32800),
                rpc_message: None,
                rpc_refusal_code: None,
            });
        }
        let first = prepare_call(session.next_id, method, first)?;
        let second = prepare_call(first.id, method, second)?;
        let first = begin_call(session, method, first)?;
        let second = begin_call(session, method, second)?;
        let first_result = finish_call(session, method, first, timeout, cancellation)?;
        let second_result = finish_call(session, method, second, timeout, cancellation)?;
        Ok([first_result, second_result])
    })();
    if result.as_ref().is_err_and(|error| error.kind != SessionCallErrorKind::RequestTooLarge)
        && !matches!(session.child.try_wait(), Ok(Some(_)))
    {
        terminate(&mut session.child);
    }
    result
}

struct InFlight {
    id: u64,
    trace_rpc: bool,
    pending: PendingReply,
    started: Instant,
}

struct PreparedCall {
    id: u64,
    message: Value,
    frame: Vec<u8>,
}

fn prepare_call(previous_id: u64, method: &str, params: Value) -> Result<PreparedCall, SessionCallError> {
    let id = previous_id.checked_add(1).ok_or(SessionCallError {
        kind: SessionCallErrorKind::Session,
        rpc_code: None,
        rpc_message: None,
        rpc_refusal_code: None,
    })?;
    let message = json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params});
    let mut frame = serde_json::to_vec(&message).map_err(|_| SessionCallError {
        kind: SessionCallErrorKind::Session,
        rpc_code: None,
        rpc_message: None,
        rpc_refusal_code: None,
    })?;
    if frame.len() > MAX_REQUEST_BYTES {
        return Err(SessionCallError {
            kind: SessionCallErrorKind::RequestTooLarge,
            rpc_code: None,
            rpc_message: None,
            rpc_refusal_code: None,
        });
    }
    frame.push(b'\n');
    Ok(PreparedCall { id, message, frame })
}

fn begin_call(
    session: &mut Session,
    method: &str,
    prepared: PreparedCall,
) -> Result<InFlight, SessionCallError> {
    let PreparedCall { id, message, frame } = prepared;
    session.next_id = id;
    let params = &message["params"];
    let trace_editor = std::env::var("IDE_JAVA_EDITOR_TRACE").as_deref() == Ok("1");
    let trace_rpc = should_trace_rpc(
        method,
        std::env::var("IDE_JAVA_CONTEXT_TRACE").as_deref() == Ok("1"),
        trace_editor,
    ) && (method != "kotlin.script.query"
        || params["sourceAuthority"]["kind"] != "immutable-editor-overlay"
        || trace_editor)
        && (method != "kotlin.symbols" || params["workspaceSymbols"] == true);

    if trace_rpc {
        super::java_project_context::trace_snapshot(
            "refactorkit.daemon.rpc.request",
            json!({
                "daemonPath": session.executable.display().to_string(),
                "daemonSha256": session.executable_sha256.clone(),
                "requestId": id,
                "method": method,
                "params": params.clone(),
            }),
        );
    }
    let pending = match session.responses.expect(id) {
        Ok(pending) => pending,
        Err(failure) => return Err(retire_after_response_failure(
            session, trace_rpc, id, method, failure, std::time::Instant::now(), None,
        )),
    };
    if session.stdin.write_all(&frame).is_err() || session.stdin.flush().is_err() {
        trace_transport_terminal(
            session,
            trace_rpc,
            id,
            method,
            "request_write_failed",
            std::time::Instant::now(),
            None,
        );
        terminate(&mut session.child);
        return Err(SessionCallError {
            kind: SessionCallErrorKind::Session,
            rpc_code: None,
            rpc_message: None,
            rpc_refusal_code: None,
        });
    }
    Ok(InFlight { id, trace_rpc, pending, started: Instant::now() })
}

fn finish_call(
    session: &mut Session,
    method: &str,
    call: InFlight,
    timeout: Duration,
    cancellation: Option<(&AtomicBool, Option<(&str, Duration)>)>,
) -> Result<Value, SessionCallError> {
    let InFlight { id, trace_rpc, pending, started: response_wait_started } = call;
    let response = if let Some((cancelled, semantic_request_id)) = cancellation {
        let started = response_wait_started;
        let mut cancellation_sent_at = None;
        loop {
            if cancelled.load(Ordering::SeqCst) && cancellation_sent_at.is_none() {
                let Some((semantic_request_id, _)) = semantic_request_id else {
                    return Err(SessionCallError {
                        kind: SessionCallErrorKind::Session,
                        rpc_code: None,
                        rpc_message: None,
                        rpc_refusal_code: None,
                    });
                };
                let mut notification = serde_json::to_vec(&json!({
                    "jsonrpc": "2.0",
                    "method": "intelligence.cancel",
                    "params": {"requestId": semantic_request_id}
                }))
                .map_err(|_| SessionCallError {
                    kind: SessionCallErrorKind::Protocol,
                    rpc_code: None,
                    rpc_message: None,
                    rpc_refusal_code: None,
                })?;
                notification.push(b'\n');
                if session.stdin.write_all(&notification).is_err() || session.stdin.flush().is_err()
                {
                    trace_transport_terminal(
                        session,
                        trace_rpc,
                        id,
                        method,
                        "cancellation_write_failed",
                        started,
                        cancellation_sent_at,
                    );
                    terminate(&mut session.child);
                    return Err(SessionCallError {
                        kind: SessionCallErrorKind::Session,
                        rpc_code: None,
                        rpc_message: None,
                        rpc_refusal_code: None,
                    });
                }
                cancellation_sent_at = Some(std::time::Instant::now());
                if trace_rpc {
                    super::java_project_context::trace_snapshot(
                        "refactorkit.daemon.rpc.cancel",
                        json!({
                            "daemonPath": session.executable.display().to_string(),
                            "daemonSha256": session.executable_sha256.clone(),
                            "requestId": id,
                            "method": method,
                            "semanticRequestId": semantic_request_id,
                            "elapsedMs": started.elapsed().as_millis(),
                            "notificationWritten": true,
                        }),
                    );
                }
            }
            let mut remaining = timeout.saturating_sub(started.elapsed());
            if let (Some(sent_at), Some((_, grace))) = (cancellation_sent_at, semantic_request_id) {
                let cancellation_remaining = grace.saturating_sub(sent_at.elapsed());
                remaining = remaining.min(cancellation_remaining);
            }
            if remaining.is_zero() {
                trace_transport_terminal(
                    session,
                    trace_rpc,
                    id,
                    method,
                    if cancellation_sent_at.is_some() {
                        "cancellation_deadline"
                    } else {
                        "request_timeout"
                    },
                    started,
                    cancellation_sent_at,
                );
                terminate(&mut session.child);
                return Err(SessionCallError {
                    kind: SessionCallErrorKind::Session,
                    rpc_code: None,
                    rpc_message: None,
                    rpc_refusal_code: None,
                });
            }
            match pending.inbox.recv_timeout(remaining.min(Duration::from_millis(25))) {
                Ok(Ok(response)) => break response,
                Ok(Err(failure)) => return Err(retire_after_response_failure(
                    session, trace_rpc, id, method, failure, started, cancellation_sent_at,
                )),
                Err(RecvTimeoutError::Disconnected) => return Err(retire_after_response_failure(
                    session, trace_rpc, id, method, ResponseFailure::StreamClosed,
                    started, cancellation_sent_at,
                )),
                Err(RecvTimeoutError::Timeout) => {}
            }
        }
    } else {
        match pending.inbox.recv_timeout(timeout.saturating_sub(response_wait_started.elapsed())) {
            Ok(Ok(response)) => response,
            Ok(Err(failure)) => return Err(retire_after_response_failure(
                session, trace_rpc, id, method, failure, response_wait_started, None,
            )),
            Err(RecvTimeoutError::Disconnected) => return Err(retire_after_response_failure(
                session, trace_rpc, id, method, ResponseFailure::StreamClosed, response_wait_started, None,
            )),
            Err(RecvTimeoutError::Timeout) => {
                trace_transport_terminal(
                    session, trace_rpc, id, method, "request_timeout", response_wait_started, None,
                );
                terminate(&mut session.child);
                return Err(SessionCallError {
                    kind: SessionCallErrorKind::Session,
                    rpc_code: None,
                    rpc_message: None,
                    rpc_refusal_code: None,
                });
            }
        }
    };
    let object = response.as_object().expect("RPC dispatcher validated the reply envelope");
    if trace_rpc {
        super::java_project_context::trace_snapshot(
            "refactorkit.daemon.rpc.response",
            json!({
                "daemonPath": session.executable.display().to_string(),
                "daemonSha256": session.executable_sha256.clone(),
                "requestId": id,
                "method": method,
                "response": response.clone(),
            }),
        );
    }
    if let Some(error) = object.get("error").filter(|value| !value.is_null()) {
        let Some(error) = error.as_object() else {
            terminate(&mut session.child);
            return Err(SessionCallError {
                kind: SessionCallErrorKind::Protocol,
                rpc_code: None,
                rpc_message: None,
                rpc_refusal_code: None,
            });
        };
        let Some(rpc_code) = error.get("code").and_then(Value::as_i64) else {
            terminate(&mut session.child);
            return Err(SessionCallError {
                kind: SessionCallErrorKind::Protocol,
                rpc_code: None,
                rpc_message: None,
                rpc_refusal_code: None,
            });
        };
        return Err(SessionCallError {
            kind: SessionCallErrorKind::Rejected,
            rpc_code: Some(rpc_code),
            rpc_message: safe_rpc_error_message(error.get("message")),
            rpc_refusal_code: (!object.contains_key("result"))
                .then(|| {
                    let data = error.get("data")?;
                    data.get("refusalCode").and_then(Value::as_str).or_else(|| {
                        let codes = data.get("diagnosticCodes")?.as_array()?;
                        (method == "kotlin.semantic.start" && codes.len() == 1)
                            .then(|| codes[0].as_str())
                            .flatten()
                    })
                })
                .flatten()
                .filter(|code| {
                    !code.is_empty()
                        && code.len() <= 128
                        && code.bytes().all(|byte| {
                            byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-')
                        })
                })
                .map(str::to_owned),
        });
    }
    match object.get("result").filter(|value| !value.is_null()) {
        Some(result) => {
            let result = result.clone();
            if trace_rpc && method == "server.capabilities" {
                let server_version = session_call_detailed_inner(
                    session,
                    "server.version",
                    json!({}),
                    timeout,
                    None,
                );
                super::java_project_context::trace_snapshot(
                    "refactorkit.daemon.server.version",
                    json!({
                        "daemonPath": session.executable.display().to_string(),
                        "daemonSha256": session.executable_sha256.clone(),
                        "version": server_version.ok(),
                    }),
                );
            }
            Ok(result)
        }
        None => {
            terminate(&mut session.child);
            Err(SessionCallError {
                kind: SessionCallErrorKind::Protocol,
                rpc_code: None,
                rpc_message: None,
                rpc_refusal_code: None,
            })
        }
    }
}

pub(super) fn discover_daemon() -> Option<PathBuf> {
    if let Some(selected) = crate::commands::refactorkit::runtime::active().ok()? {
        return selected.launcher(daemon_filename());
    }
    if let Some(override_path) = env::var_os("IDE_REFACTORKIT_DAEMON") {
        let path = PathBuf::from(override_path);
        let allowed =
            cfg!(test) || env::var("IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE").as_deref() == Ok("1");
        if allowed && path.is_absolute() && executable(&path) {
            return path.canonicalize().ok();
        }
    }
    if let Some(refactorkit) = crate::commands::refactorkit::find_refactorkit_on_path() {
        if let Some(parent) = refactorkit.parent() {
            let sibling = parent.join(daemon_filename());
            if executable(&sibling) {
                return sibling.canonicalize().ok();
            }
        }
    }
    let canonical =
        crate::commands::refactorkit::standard_refactorkit_bin()?.join(daemon_filename());
    executable(&canonical)
        .then(|| canonical.canonicalize().ok())
        .flatten()
}
#[cfg(windows)]
pub(super) fn daemon_filename() -> &'static str {
    "refactorkit-daemon.exe"
}
#[cfg(not(windows))]
pub(super) fn daemon_filename() -> &'static str {
    DAEMON_NAME
}
pub(super) fn executable(path: &Path) -> bool {
    let Ok(metadata) = path.metadata() else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}
pub(super) fn terminate(child: &mut Child) {
    #[cfg(unix)]
    unsafe {
        libc::kill(-(child.id() as i32), libc::SIGKILL);
    }
    let _ = child.kill();
    let _ = child.wait();
}
