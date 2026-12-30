//! Workspace-scoped multi-language Debug Adapter Protocol (DAP) client.
//!
//! Supports stdio DAP adapters (`lldb-dap`, `codelldb`, GNU `gdb -q -i dap`,
//! `python3 -m debugpy.adapter`, `netcoredbg --interpreter=vscode`) and
//! loopback TCP DAP (`dlv dap --listen=127.0.0.1:<port>`).
//!
//! All source paths, executables, working directories, and returned stack-frame
//! locations are confined to the active authorized workspace root.

pub mod adapters;
pub mod browser_cdp_dap;
pub mod node_inspector_dap;
pub mod protocol;

use std::collections::HashMap;
use std::io::{BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{
    atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering},
    mpsc, Arc, Mutex,
};
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Runtime};

use crate::commands::workspace_registry::current_workspace_binding;
use crate::workspace::{ensure_within_root, resolve_existing_path_in_root, workspace_root};

use self::adapters::{
    discover_dap_adapters, resolve_adapter_for_kind, DapAdapterCapability, NativeAdapterFlavor,
    ResolvedDapLauncher,
};
use self::protocol::{read_dap_message, write_dap_request};

const MAX_OUTPUT_BYTES: usize = 256 * 1024;
const DAP_REQUEST_TIMEOUT: Duration = Duration::from_secs(8);
static NEXT_DAP_SESSION: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DapDebuggerContext {
    pub workspace_id: String,
    pub generation: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DapDebuggerCapabilities {
    pub workspace_id: String,
    pub generation: u64,
    pub adapters: Vec<DapAdapterCapability>,
    pub recommended_adapter: Option<&'static str>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DapSourceBreakpointInput {
    pub file: String,
    pub line: u32,
    #[serde(default)]
    pub condition: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DapVerifiedBreakpoint {
    pub file: String,
    pub line: u32,
    pub verified: bool,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DapThreadInfo {
    pub id: i64,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DapStackFrameInfo {
    pub id: i64,
    pub name: String,
    pub file: Option<String>,
    pub line: Option<u32>,
    pub column: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DapVariableInfo {
    pub scope: String,
    pub name: String,
    pub type_name: Option<String>,
    pub value: String,
    pub variables_reference: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DapEvaluationSummary {
    pub expression: String,
    pub result: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapLaunchRequest {
    pub workspace_id: String,
    pub generation: u64,
    pub adapter: String,
    pub program: String,
    #[serde(default)]
    pub working_directory: Option<String>,
    #[serde(default)]
    pub args: Option<Vec<String>>,
    #[serde(default)]
    pub stop_on_entry: Option<bool>,
    #[serde(default)]
    pub breakpoints: Vec<DapSourceBreakpointInput>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DapSessionSnapshot {
    pub workspace_id: String,
    pub generation: u64,
    pub session_id: u64,
    pub adapter: String,
    pub adapter_name: String,
    pub program: String,
    pub status: String,
    pub stopped_reason: Option<String>,
    pub active_thread_id: Option<i64>,
    pub selected_frame_id: Option<i64>,
    pub threads: Vec<DapThreadInfo>,
    pub frames: Vec<DapStackFrameInfo>,
    pub variables: Vec<serde_json::Value>,
    pub breakpoints: Vec<DapVerifiedBreakpoint>,
    pub output: String,
    pub output_truncated: bool,
    pub exit_code: Option<i32>,
    pub error: Option<String>,
    pub last_evaluation: Option<DapEvaluationSummary>,
}

struct MutableDapState {
    status: &'static str,
    stopped_reason: Option<String>,
    active_thread_id: Option<i64>,
    selected_frame_id: Option<i64>,
    threads: Vec<DapThreadInfo>,
    frames: Vec<DapStackFrameInfo>,
    variables: Vec<DapVariableInfo>,
    requested_breakpoints: Vec<(String, PathBuf, u32, Option<String>)>,
    verified_breakpoints: Vec<DapVerifiedBreakpoint>,
    initialized_received: bool,
    configured_sent: bool,
    output: String,
    output_truncated: bool,
    exit_code: Option<i32>,
    error: Option<String>,
    last_evaluation: Option<DapEvaluationSummary>,
}

pub(crate) struct DapSession {
    session_id: u64,
    workspace_id: String,
    generation: u64,
    workspace_root: PathBuf,
    adapter_kind: String,
    adapter_name: String,
    program_rel: String,
    child_pid: AtomicU32,
    child: Mutex<Option<Child>>,
    writer: Mutex<Option<Box<dyn Write + Send>>>,
    next_seq: AtomicU64,
    pending: Mutex<HashMap<u64, mpsc::Sender<Value>>>,
    closed: AtomicBool,
    state: Mutex<MutableDapState>,
}

#[cfg(unix)]
fn terminate_pgid(pid: u32) {
    let pgid = pid as i32;
    if pgid <= 1 {
        return;
    }
    unsafe {
        let _ = libc::killpg(pgid, libc::SIGTERM);
    }
    for _ in 0..5 {
        thread::sleep(Duration::from_millis(30));
        let alive = unsafe { libc::killpg(pgid, 0) == 0 };
        if !alive {
            return;
        }
    }
    unsafe {
        let _ = libc::killpg(pgid, libc::SIGKILL);
    }
}

#[cfg(not(unix))]
fn terminate_pgid(_pid: u32) {}

impl DapSession {
    fn append_output(&self, text: &str) {
        if text.is_empty() {
            return;
        }
        if let Ok(mut st) = self.state.lock() {
            if st.output_truncated {
                return;
            }
            let rem = MAX_OUTPUT_BYTES.saturating_sub(st.output.len());
            if text.len() <= rem {
                st.output.push_str(text);
            } else {
                let mut end = rem;
                while end > 0 && !text.is_char_boundary(end) {
                    end -= 1;
                }
                st.output.push_str(&text[..end]);
                st.output.push_str("\n[DAP output truncated at 256 KiB]\n");
                st.output_truncated = true;
            }
        }
    }

    pub(crate) fn request(
        &self,
        command: &str,
        arguments: Value,
        timeout: Duration,
    ) -> Result<Value, String> {
        if self.closed.load(Ordering::SeqCst) {
            return Err("DAP debug session has already ended.".to_string());
        }
        let seq = self.next_seq.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = mpsc::channel();
        if let Ok(mut map) = self.pending.lock() {
            map.insert(seq, tx);
        }
        let write_res = {
            let mut guard = self
                .writer
                .lock()
                .map_err(|_| "DAP transport writer unavailable.".to_string())?;
            let Some(w) = guard.as_mut() else {
                return Err("DAP transport is closed.".to_string());
            };
            write_dap_request(w, seq, command, arguments)
        };
        if let Err(err) = write_res {
            if let Ok(mut map) = self.pending.lock() {
                map.remove(&seq);
            }
            return Err(err);
        }

        let resp = rx.recv_timeout(timeout).map_err(|_| {
            if let Ok(mut map) = self.pending.lock() {
                map.remove(&seq);
            }
            format!("Timed out waiting for DAP `{command}` response.")
        })?;

        if resp.get("success").and_then(Value::as_bool) == Some(false) {
            let msg = resp
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("DAP request failed");
            return Err(format!("DAP `{command}` failed: {msg}"));
        }
        Ok(resp.get("body").cloned().unwrap_or_else(|| json!({})))
    }

    fn normalize_source_path(&self, raw_path: Option<&str>) -> Option<String> {
        let raw = raw_path?.trim();
        if raw.is_empty() {
            return None;
        }
        let candidate = Path::new(raw);
        let joined = if candidate.is_absolute() {
            candidate.to_path_buf()
        } else {
            self.workspace_root.join(candidate)
        };
        let canonical = joined.canonicalize().ok()?;
        if !canonical.starts_with(&self.workspace_root) {
            return None;
        }
        let rel = canonical.strip_prefix(&self.workspace_root).ok()?;
        let parts: Vec<String> = rel
            .components()
            .filter_map(|c| c.as_os_str().to_str().map(str::to_string))
            .collect();
        if parts.is_empty() {
            None
        } else {
            Some(parts.join("/"))
        }
    }

    fn sync_breakpoints_to_adapter(&self) -> Result<(), String> {
        let grouped = {
            let Ok(st) = self.state.lock() else {
                return Ok(());
            };
            let mut by_file: HashMap<PathBuf, Vec<(String, u32, Option<String>)>> = HashMap::new();
            for (rel, abs, line, cond) in &st.requested_breakpoints {
                by_file
                    .entry(abs.clone())
                    .or_default()
                    .push((rel.clone(), *line, cond.clone()));
            }
            by_file
        };

        let mut verified_all = Vec::new();
        for (abs_path, entries) in grouped {
            let bps_json: Vec<Value> = entries
                .iter()
                .map(|(_, line, cond)| {
                    let mut obj = json!({ "line": line });
                    if let Some(c) = cond.as_deref().filter(|s| !s.trim().is_empty()) {
                        obj["condition"] = Value::String(c.to_string());
                    }
                    obj
                })
                .collect();
            let body = self.request(
                "setBreakpoints",
                json!({
                    "source": { "path": abs_path.to_string_lossy() },
                    "breakpoints": bps_json,
                }),
                DAP_REQUEST_TIMEOUT,
            )?;
            let returned = body
                .get("breakpoints")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            for (idx, (rel, req_line, _)) in entries.iter().enumerate() {
                let item = returned.get(idx);
                let verified = item
                    .and_then(|v| v.get("verified"))
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let actual_line = item
                    .and_then(|v| v.get("line"))
                    .and_then(Value::as_u64)
                    .map(|n| n as u32)
                    .unwrap_or(*req_line);
                let message = item
                    .and_then(|v| v.get("message").or_else(|| v.get("reason")))
                    .and_then(Value::as_str)
                    .map(str::to_string);
                verified_all.push(DapVerifiedBreakpoint {
                    file: rel.clone(),
                    line: actual_line,
                    verified,
                    message,
                });
            }
        }

        if let Ok(mut st) = self.state.lock() {
            st.verified_breakpoints = verified_all;
        }
        Ok(())
    }

    fn complete_initial_configuration(&self) {
        let should_configure = {
            let Ok(mut st) = self.state.lock() else {
                return;
            };
            if !st.initialized_received || st.configured_sent {
                false
            } else {
                st.configured_sent = true;
                true
            }
        };
        if !should_configure {
            return;
        }
        if let Err(err) = self.sync_breakpoints_to_adapter() {
            self.append_output(&format!("[DAP breakpoint warning] {err}\n"));
        }
        if let Err(err) = self.request("configurationDone", json!({}), DAP_REQUEST_TIMEOUT) {
            self.append_output(&format!("[DAP configurationDone warning] {err}\n"));
        }
    }

    pub(crate) fn refresh_stopped_state(&self, preferred_thread: Option<i64>, preferred_frame: Option<i64>) {
        let threads_body = self.request("threads", json!({}), DAP_REQUEST_TIMEOUT).ok();
        let threads: Vec<DapThreadInfo> = threads_body
            .as_ref()
            .and_then(|b| b.get("threads"))
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .take(64)
                    .filter_map(|t| {
                        let id = t.get("id")?.as_i64()?;
                        let name = t
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or("thread")
                            .to_string();
                        Some(DapThreadInfo { id, name })
                    })
                    .collect()
            })
            .unwrap_or_default();

        let thread_id = preferred_thread
            .or_else(|| threads.first().map(|t| t.id))
            .unwrap_or(1);

        let stack_body = self
            .request(
                "stackTrace",
                json!({ "threadId": thread_id, "startFrame": 0, "levels": 32 }),
                DAP_REQUEST_TIMEOUT,
            )
            .ok();

        let frames: Vec<DapStackFrameInfo> = stack_body
            .as_ref()
            .and_then(|b| b.get("stackFrames"))
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .take(32)
                    .filter_map(|f| {
                        let id = f.get("id")?.as_i64()?;
                        let name = f
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or("<frame>")
                            .to_string();
                        let src_path = f
                            .get("source")
                            .and_then(|s| s.get("path"))
                            .and_then(Value::as_str);
                        let file = self.normalize_source_path(src_path);
                        let line = f
                            .get("line")
                            .and_then(Value::as_u64)
                            .filter(|&n| n > 0)
                            .map(|n| n as u32);
                        let column = f
                            .get("column")
                            .and_then(Value::as_u64)
                            .filter(|&n| n > 0)
                            .map(|n| n as u32);
                        Some(DapStackFrameInfo {
                            id,
                            name,
                            file,
                            line,
                            column,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();

        let selected_frame = preferred_frame
            .filter(|id| frames.iter().any(|f| f.id == *id))
            .or_else(|| frames.iter().find(|f| f.file.is_some()).map(|f| f.id))
            .or_else(|| frames.first().map(|f| f.id));

        let mut variables = Vec::new();
        if let Some(frame_id) = selected_frame {
            if let Ok(scopes_body) =
                self.request("scopes", json!({ "frameId": frame_id }), DAP_REQUEST_TIMEOUT)
            {
                if let Some(scopes) = scopes_body.get("scopes").and_then(Value::as_array) {
                    for scope in scopes.iter().take(4) {
                        let expensive = scope
                            .get("expensive")
                            .and_then(Value::as_bool)
                            .unwrap_or(false);
                        if expensive {
                            continue;
                        }
                        let scope_name = scope
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or("Locals")
                            .to_string();
                        let Some(vref) = scope.get("variablesReference").and_then(Value::as_i64)
                        else {
                            continue;
                        };
                        if vref <= 0 {
                            continue;
                        }
                        if let Ok(vars_body) = self.request(
                            "variables",
                            json!({ "variablesReference": vref }),
                            DAP_REQUEST_TIMEOUT,
                        ) {
                            if let Some(var_arr) =
                                vars_body.get("variables").and_then(Value::as_array)
                            {
                                for v in var_arr.iter().take(64) {
                                    let Some(name) = v.get("name").and_then(Value::as_str) else {
                                        continue;
                                    };
                                    let value = v
                                        .get("value")
                                        .and_then(Value::as_str)
                                        .unwrap_or("")
                                        .chars()
                                        .take(240)
                                        .collect();
                                    let type_name = v
                                        .get("type")
                                        .and_then(Value::as_str)
                                        .map(str::to_string);
                                    let child_ref = v
                                        .get("variablesReference")
                                        .and_then(Value::as_i64)
                                        .unwrap_or(0);
                                    variables.push(DapVariableInfo {
                                        scope: scope_name.clone(),
                                        name: name.to_string(),
                                        type_name,
                                        value,
                                        variables_reference: child_ref,
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }

        if let Ok(mut st) = self.state.lock() {
            st.active_thread_id = Some(thread_id);
            st.selected_frame_id = selected_frame;
            st.threads = threads;
            st.frames = frames;
            st.variables = variables;
        }
    }

    pub(crate) fn shutdown(&self) {
        if self.closed.swap(true, Ordering::SeqCst) {
            return;
        }
        let _ = self.writer.lock().map(|mut w| w.take());
        if let Ok(mut map) = self.pending.lock() {
            map.clear();
        }
        let pid = self.child_pid.swap(0, Ordering::SeqCst);
        if pid != 0 {
            terminate_pgid(pid);
        }
        if let Ok(mut child_slot) = self.child.lock() {
            if let Some(mut c) = child_slot.take() {
                let _ = c.kill();
                let _ = c.wait();
            }
        }
        if let Ok(mut st) = self.state.lock() {
            if st.status != "terminated" && st.status != "failed" {
                st.status = "terminated";
            }
        }
    }

    pub(crate) fn snapshot(&self) -> DapSessionSnapshot {
        let Ok(st) = self.state.lock() else {
            return DapSessionSnapshot {
                workspace_id: self.workspace_id.clone(),
                generation: self.generation,
                session_id: self.session_id,
                adapter: self.adapter_kind.clone(),
                adapter_name: self.adapter_name.clone(),
                program: self.program_rel.clone(),
                status: "failed".to_string(),
                stopped_reason: None,
                active_thread_id: None,
                selected_frame_id: None,
                threads: Vec::new(),
                frames: Vec::new(),
                variables: Vec::new(),
                breakpoints: Vec::new(),
                output: String::new(),
                output_truncated: false,
                exit_code: None,
                error: Some("DAP state poisoned.".to_string()),
                last_evaluation: None,
            };
        };

        let vars_json: Vec<Value> = st
            .variables
            .iter()
            .map(|v| {
                json!({
                    "scope": v.scope,
                    "name": v.name,
                    "type": v.type_name,
                    "value": v.value,
                    "variablesReference": v.variables_reference,
                })
            })
            .collect();

        DapSessionSnapshot {
            workspace_id: self.workspace_id.clone(),
            generation: self.generation,
            session_id: self.session_id,
            adapter: self.adapter_kind.clone(),
            adapter_name: self.adapter_name.clone(),
            program: self.program_rel.clone(),
            status: st.status.to_string(),
            stopped_reason: st.stopped_reason.clone(),
            active_thread_id: st.active_thread_id,
            selected_frame_id: st.selected_frame_id,
            threads: st.threads.clone(),
            frames: st.frames.clone(),
            variables: vars_json,
            breakpoints: st.verified_breakpoints.clone(),
            output: st.output.clone(),
            output_truncated: st.output_truncated,
            exit_code: st.exit_code,
            error: st.error.clone(),
            last_evaluation: st.last_evaluation.clone(),
        }
    }
}

#[derive(Default)]
pub struct DapDebuggerState {
    active: Mutex<Option<Arc<DapSession>>>,
}

impl DapDebuggerState {
    pub fn shutdown_all(&self) {
        let sess = self.active.lock().ok().and_then(|mut s| s.take());
        if let Some(s) = sess {
            s.shutdown();
        }
    }
}

fn validate_relative_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') || trimmed.contains('\\') {
        return Err("Enter a workspace-relative path using forward slashes.".to_string());
    }
    let path = Path::new(trimmed);
    if path.is_absolute() {
        return Err("Absolute paths are not permitted.".to_string());
    }
    for comp in path.components() {
        if matches!(
            comp,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        ) {
            return Err("Path cannot escape the active workspace.".to_string());
        }
    }
    Ok(path.to_path_buf())
}

fn spawn_reader_loop<R: Read + Send + 'static>(session: Arc<DapSession>, reader_raw: R) {
    thread::spawn(move || {
        let mut reader = BufReader::new(reader_raw);
        while let Ok(Some(msg)) = read_dap_message(&mut reader) {
            let msg_type = msg.get("type").and_then(Value::as_str).unwrap_or("");
            if msg_type == "response" {
                if let Some(req_seq) = msg.get("request_seq").and_then(Value::as_u64) {
                    let tx = session.pending.lock().ok().and_then(|mut m| m.remove(&req_seq));
                    if let Some(sender) = tx {
                        let _ = sender.send(msg);
                    }
                }
                continue;
            }
            if msg_type != "event" {
                continue;
            }
            let event = msg.get("event").and_then(Value::as_str).unwrap_or("");
            let body = msg.get("body").cloned().unwrap_or_else(|| json!({}));
            match event {
                "initialized" => {
                    if let Ok(mut st) = session.state.lock() {
                        st.initialized_received = true;
                    }
                    let sess = Arc::clone(&session);
                    thread::spawn(move || {
                        sess.complete_initial_configuration();
                    });
                }
                "output" => {
                    if let Some(out) = body.get("output").and_then(Value::as_str) {
                        session.append_output(out);
                    }
                }
                "stopped" => {
                    let reason = body
                        .get("reason")
                        .and_then(Value::as_str)
                        .unwrap_or("stopped")
                        .to_string();
                    let tid = body.get("threadId").and_then(Value::as_i64);
                    if let Ok(mut st) = session.state.lock() {
                        st.status = "suspended";
                        st.stopped_reason = Some(reason);
                        if tid.is_some() {
                            st.active_thread_id = tid;
                        }
                    }
                    let sess = Arc::clone(&session);
                    thread::spawn(move || {
                        sess.refresh_stopped_state(tid, None);
                    });
                }
                "continued" => {
                    if let Ok(mut st) = session.state.lock() {
                        st.status = "running";
                        st.stopped_reason = None;
                        st.frames.clear();
                        st.variables.clear();
                    }
                }
                "exited" => {
                    let code = body
                        .get("exitCode")
                        .and_then(Value::as_i64)
                        .map(|n| n as i32);
                    if let Ok(mut st) = session.state.lock() {
                        st.exit_code = code;
                        st.status = "terminated";
                        st.frames.clear();
                        st.variables.clear();
                    }
                }
                "terminated" => {
                    if let Ok(mut st) = session.state.lock() {
                        st.status = "terminated";
                        st.frames.clear();
                        st.variables.clear();
                    }
                }
                _ => {}
            }
        }

        if let Ok(mut st) = session.state.lock() {
            if st.status != "terminated" && st.status != "failed" {
                st.status = "terminated";
            }
        }
        if let Ok(mut map) = session.pending.lock() {
            map.clear();
        }
    });
}

pub(crate) fn launch_session_at(
    workspace_root: &Path,
    request: DapLaunchRequest,
) -> Result<Arc<DapSession>, String> {
    let launcher = resolve_adapter_for_kind(request.adapter.trim(), workspace_root)?;

    let working_dir = match request
        .working_directory
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != ".")
    {
        Some(rel_raw) => {
            let rel = validate_relative_path(rel_raw)?;
            let dir = resolve_existing_path_in_root(workspace_root, &rel)?;
            if !dir.is_dir() {
                return Err(format!("Working directory `{rel_raw}` is not a folder."));
            }
            dir
        }
        None => workspace_root.to_path_buf(),
    };

    let is_browser_cdp = matches!(&launcher, ResolvedDapLauncher::BrowserChromiumCdp { .. });
    let (resolved_program, browser_target_url, program_rel_display) = if is_browser_cdp {
        let validated = self::browser_cdp_dap::validate_browser_debug_target(
            workspace_root,
            &working_dir,
            &request.program,
        )?;
        (
            workspace_root.to_path_buf(),
            Some(validated.target_url),
            validated.display_label,
        )
    } else {
        let prog_rel_path = validate_relative_path(&request.program)?;
        let resolved =
            resolve_existing_path_in_root(workspace_root, working_dir.join(&prog_rel_path))
                .or_else(|_| resolve_existing_path_in_root(workspace_root, &prog_rel_path))
                .map_err(|_| {
                    format!(
                        "Debug target `{}` does not exist in the workspace. Build it first.",
                        request.program
                    )
                })?;
        ensure_within_root(workspace_root, &resolved)?;
        let display = resolved
            .strip_prefix(workspace_root)
            .ok()
            .and_then(|p| p.to_str())
            .unwrap_or(&request.program)
            .to_string();
        (resolved, None, display)
    };

    let mut validated_bps = Vec::new();
    for bp in &request.breakpoints {
        if bp.line == 0 {
            continue;
        }
        let bp_rel = validate_relative_path(&bp.file)?;
        if let Ok(bp_abs) = resolve_existing_path_in_root(workspace_root, &bp_rel) {
            let rel_norm = bp_abs
                .strip_prefix(workspace_root)
                .ok()
                .and_then(|p| p.to_str())
                .unwrap_or(&bp.file)
                .to_string();
            validated_bps.push((rel_norm, bp_abs, bp.line, bp.condition.clone()));
        }
    }

    let args = request.args.unwrap_or_default();
    let stop_on_entry = request.stop_on_entry.unwrap_or(false);

    let (mut child, writer, reader_box, adapter_name, adapter_id, launch_args): (
        Child,
        Box<dyn Write + Send>,
        Box<dyn Read + Send>,
        String,
        &'static str,
        Value,
    ) = match launcher {
        ResolvedDapLauncher::Native {
            binary,
            flavor,
            display_name,
        } => {
            let mut cmd = Command::new(&binary);
            crate::commands::polyglot_execution::toolchains::sanitize_host_toolchain_command(&mut cmd);
            if flavor == NativeAdapterFlavor::GdbDap {
                cmd.args(["-q", "-i", "dap"]);
            }
            cmd.current_dir(&working_dir)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                cmd.process_group(0);
            }
            let mut c = cmd
                .spawn()
                .map_err(|e| format!("Failed to spawn `{display_name}`: {e}"))?;
            let stdin = c.stdin.take().ok_or("Missing DAP stdin")?;
            let stdout = c.stdout.take().ok_or("Missing DAP stdout")?;
            let launch_payload = if flavor == NativeAdapterFlavor::GdbDap {
                json!({
                    "program": resolved_program.to_string_lossy(),
                    "cwd": working_dir.to_string_lossy(),
                    "args": args,
                    "stopAtBeginningOfMainSubprogram": stop_on_entry,
                })
            } else {
                json!({
                    "program": resolved_program.to_string_lossy(),
                    "cwd": working_dir.to_string_lossy(),
                    "args": args,
                    "stopOnEntry": stop_on_entry,
                })
            };
            (
                c,
                Box::new(stdin),
                Box::new(stdout),
                display_name,
                if flavor == NativeAdapterFlavor::GdbDap {
                    "gdb"
                } else {
                    "lldb-dap"
                },
                launch_payload,
            )
        }
        ResolvedDapLauncher::PythonDebugpy {
            python,
            display_name,
        } => {
            let mut cmd = Command::new(&python);
            crate::commands::polyglot_execution::toolchains::sanitize_host_toolchain_command(&mut cmd);
            cmd.args(["-m", "debugpy.adapter"])
                .current_dir(&working_dir)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                cmd.process_group(0);
            }
            let mut c = cmd
                .spawn()
                .map_err(|e| format!("Failed to spawn `debugpy.adapter`: {e}"))?;
            let stdin = c.stdin.take().ok_or("Missing debugpy stdin")?;
            let stdout = c.stdout.take().ok_or("Missing debugpy stdout")?;
            let launch_payload = json!({
                "name": "Paranoid IDE Python Debug",
                "type": "python",
                "request": "launch",
                "python": python.to_string_lossy(),
                "program": resolved_program.to_string_lossy(),
                "cwd": working_dir.to_string_lossy(),
                "args": args,
                "console": "internalConsole",
                "stopOnEntry": stop_on_entry,
                "justMyCode": true,
            });
            (
                c,
                Box::new(stdin),
                Box::new(stdout),
                display_name,
                "debugpy",
                launch_payload,
            )
        }
        ResolvedDapLauncher::GoDelve { dlv, display_name } => {
            let port = TcpListener::bind("127.0.0.1:0")
                .and_then(|l| l.local_addr())
                .map_err(|e| format!("Could not reserve loopback port for Delve: {e}"))?
                .port();
            let addr = format!("127.0.0.1:{port}");
            let mut cmd = Command::new(&dlv);
            crate::commands::polyglot_execution::toolchains::sanitize_host_toolchain_command(&mut cmd);
            cmd.args(["dap", &format!("--listen={addr}")])
                .current_dir(&working_dir)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                cmd.process_group(0);
            }
            let mut c = cmd
                .spawn()
                .map_err(|e| format!("Failed to spawn `dlv dap`: {e}"))?;
            let mut stream_opt = None;
            for _ in 0..40 {
                if let Ok(s) = TcpStream::connect(&addr) {
                    stream_opt = Some(s);
                    break;
                }
                thread::sleep(Duration::from_millis(50));
            }
            let Some(stream) = stream_opt else {
                let _ = c.kill();
                return Err("Timed out connecting to `dlv dap` loopback socket.".to_string());
            };
            let reader_stream = stream
                .try_clone()
                .map_err(|e| format!("Could not clone Delve socket: {e}"))?;
            let mode = if resolved_program.is_dir()
                || resolved_program
                    .extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|e| e == "go")
            {
                "debug"
            } else {
                "exec"
            };
            let launch_payload = json!({
                "request": "launch",
                "mode": mode,
                "program": resolved_program.to_string_lossy(),
                "cwd": working_dir.to_string_lossy(),
                "args": args,
                "stopOnEntry": stop_on_entry,
            });
            (
                c,
                Box::new(stream),
                Box::new(reader_stream),
                display_name,
                "dlv",
                launch_payload,
            )
        }
        ResolvedDapLauncher::DotnetNetCoreDbg {
            netcoredbg,
            display_name,
        } => {
            let mut cmd = Command::new(&netcoredbg);
            crate::commands::polyglot_execution::toolchains::sanitize_host_toolchain_command(&mut cmd);
            cmd.arg("--interpreter=vscode")
                .current_dir(&working_dir)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                cmd.process_group(0);
            }
            let mut c = cmd
                .spawn()
                .map_err(|e| format!("Failed to spawn `netcoredbg`: {e}"))?;
            let stdin = c.stdin.take().ok_or("Missing netcoredbg stdin")?;
            let stdout = c.stdout.take().ok_or("Missing netcoredbg stdout")?;
            let launch_payload = json!({
                "name": ".NET Launch",
                "type": "coreclr",
                "request": "launch",
                "program": resolved_program.to_string_lossy(),
                "cwd": working_dir.to_string_lossy(),
                "args": args,
                "stopAtEntry": stop_on_entry,
            });
            (
                c,
                Box::new(stdin),
                Box::new(stdout),
                display_name,
                "coreclr",
                launch_payload,
            )
        }
        ResolvedDapLauncher::NodeJsInspector { node, display_name } => {
            let mut cmd = Command::new(&node);
            crate::commands::polyglot_execution::toolchains::sanitize_host_toolchain_command(
                &mut cmd,
            );
            cmd.args(["-e", self::node_inspector_dap::NODE_INSPECTOR_DAP_SCRIPT])
                .current_dir(&working_dir)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                cmd.process_group(0);
            }
            let mut c = cmd
                .spawn()
                .map_err(|e| format!("Failed to spawn Node.js V8 Inspector DAP bridge: {e}"))?;
            let stdin = c.stdin.take().ok_or("Missing Node.js DAP stdin")?;
            let stdout = c.stdout.take().ok_or("Missing Node.js DAP stdout")?;
            let launch_payload = json!({
                "name": "Paranoid IDE Node.js / TypeScript Debug",
                "type": "pwa-node",
                "request": "launch",
                "nodeExecutable": node.to_string_lossy(),
                "program": resolved_program.to_string_lossy(),
                "cwd": working_dir.to_string_lossy(),
                "args": args,
                "stopOnEntry": stop_on_entry,
            });
            (
                c,
                Box::new(stdin),
                Box::new(stdout),
                display_name,
                "nodejs-inspector",
                launch_payload,
            )
        }
        ResolvedDapLauncher::BrowserChromiumCdp {
            node,
            browser,
            display_name,
        } => {
            let safe_browser_args = self::browser_cdp_dap::validate_browser_extra_args(&args)?;
            let target_url = browser_target_url
                .ok_or_else(|| "Missing validated browser debug target URL.".to_string())?;
            let mut cmd = Command::new(&node);
            crate::commands::polyglot_execution::toolchains::sanitize_host_toolchain_command(
                &mut cmd,
            );
            cmd.args(["-e", self::browser_cdp_dap::BROWSER_CDP_DAP_SCRIPT])
                .current_dir(&working_dir)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                cmd.process_group(0);
            }
            let mut c = cmd
                .spawn()
                .map_err(|e| format!("Failed to spawn Browser Chromium CDP-DAP bridge: {e}"))?;
            let stdin = c.stdin.take().ok_or("Missing Browser CDP-DAP stdin")?;
            let stdout = c.stdout.take().ok_or("Missing Browser CDP-DAP stdout")?;
            let launch_payload = json!({
                "name": "Paranoid IDE Browser Chromium CDP Debug",
                "type": "pwa-chrome",
                "request": "launch",
                "browserExecutable": browser.to_string_lossy(),
                "targetUrl": target_url,
                "workspaceRoot": workspace_root.to_string_lossy(),
                "cwd": working_dir.to_string_lossy(),
                "args": safe_browser_args,
                "stopOnEntry": stop_on_entry,
            });
            (
                c,
                Box::new(stdin),
                Box::new(stdout),
                display_name,
                "browser-chromium-cdp",
                launch_payload,
            )
        }
    };

    let pid = child.id();
    let stderr_pipe = child.stderr.take();
    let session = Arc::new(DapSession {
        session_id: NEXT_DAP_SESSION.fetch_add(1, Ordering::SeqCst),
        workspace_id: request.workspace_id,
        generation: request.generation,
        workspace_root: workspace_root.to_path_buf(),
        adapter_kind: request.adapter,
        adapter_name,
        program_rel: program_rel_display,
        child_pid: AtomicU32::new(pid),
        child: Mutex::new(Some(child)),
        writer: Mutex::new(Some(writer)),
        next_seq: AtomicU64::new(1),
        pending: Mutex::new(HashMap::new()),
        closed: AtomicBool::new(false),
        state: Mutex::new(MutableDapState {
            status: "starting",
            stopped_reason: None,
            active_thread_id: None,
            selected_frame_id: None,
            threads: Vec::new(),
            frames: Vec::new(),
            variables: Vec::new(),
            requested_breakpoints: validated_bps,
            verified_breakpoints: Vec::new(),
            initialized_received: false,
            configured_sent: false,
            output: String::new(),
            output_truncated: false,
            exit_code: None,
            error: None,
            last_evaluation: None,
        }),
    });

    if let Some(mut err_out) = stderr_pipe {
        let sess_err = Arc::clone(&session);
        thread::spawn(move || {
            let mut buf = [0u8; 2048];
            while let Ok(n) = err_out.read(&mut buf) {
                if n == 0 {
                    break;
                }
                sess_err.append_output(&String::from_utf8_lossy(&buf[..n]));
            }
        });
    }

    spawn_reader_loop(Arc::clone(&session), reader_box);

    if let Err(err) = session.request(
        "initialize",
        json!({
            "clientID": "paranoid-ide",
            "clientName": "Paranoid IDE",
            "adapterID": adapter_id,
            "linesStartAt1": true,
            "columnsStartAt1": true,
            "pathFormat": "path",
            "supportsVariableType": true,
        }),
        DAP_REQUEST_TIMEOUT,
    ) {
        session.shutdown();
        return Err(err);
    }

    if let Ok(mut st) = session.state.lock() {
        if st.status == "starting" {
            st.status = "running";
        }
    }

    // Launch asynchronously on a worker thread because several DAP servers only
    // reply to `launch` AFTER `configurationDone` has been exchanged!
    let sess_launch = Arc::clone(&session);
    thread::spawn(move || {
        if let Err(err) = sess_launch.request("launch", launch_args, Duration::from_secs(15)) {
            if let Ok(mut st) = sess_launch.state.lock() {
                if st.status != "terminated" {
                    st.status = "failed";
                    st.error = Some(err.clone());
                }
            }
            sess_launch.append_output(&format!("[DAP launch error] {err}\n"));
        }
        sess_launch.complete_initial_configuration();
    });

    Ok(session)
}

fn verify_workspace_authority(expected_workspace_id: &str) -> Result<PathBuf, String> {
    let root = workspace_root()?;
    let binding = current_workspace_binding(&root)?;
    if binding.workspace_id != expected_workspace_id {
        return Err("Workspace changed; refresh the active workspace first.".to_string());
    }
    Ok(binding.canonical_root)
}

fn require_active_session<R: Runtime>(
    app: &AppHandle<R>,
    context: &DapDebuggerContext,
    session_id: u64,
) -> Result<Arc<DapSession>, String> {
    let _ = verify_workspace_authority(&context.workspace_id)?;
    let state = app.state::<DapDebuggerState>();
    let current = state.active.lock().ok().and_then(|s| s.clone());
    current
        .filter(|s| {
            s.workspace_id == context.workspace_id
                && s.generation == context.generation
                && s.session_id == session_id
        })
        .ok_or_else(|| "The DAP debug session is no longer active.".to_string())
}

#[tauri::command]
pub async fn get_dap_debugger_capabilities(
    context: DapDebuggerContext,
) -> Result<DapDebuggerCapabilities, String> {
    crate::commands::blocking::run(move || {
        let root = verify_workspace_authority(&context.workspace_id)?;
        let (adapters, recommended_adapter) = discover_dap_adapters(&root);
        Ok(DapDebuggerCapabilities {
            workspace_id: context.workspace_id,
            generation: context.generation,
            adapters,
            recommended_adapter,
        })
    })
    .await
}

#[tauri::command]
pub async fn launch_dap_debugger<R: Runtime>(
    app: AppHandle<R>,
    request: DapLaunchRequest,
) -> Result<DapSessionSnapshot, String> {
    crate::commands::blocking::run(move || {
        let root = verify_workspace_authority(&request.workspace_id)?;
        let state = app.state::<DapDebuggerState>();
        if let Some(prev) = state.active.lock().ok().and_then(|mut s| s.take()) {
            prev.shutdown();
        }
        let session = launch_session_at(&root, request)?;
        let snap = session.snapshot();
        if let Ok(mut slot) = state.active.lock() {
            *slot = Some(session);
        }
        Ok(snap)
    })
    .await
}

#[tauri::command]
pub fn get_dap_debugger_snapshot<R: Runtime>(
    app: AppHandle<R>,
    context: DapDebuggerContext,
) -> Result<Option<DapSessionSnapshot>, String> {
    let _ = verify_workspace_authority(&context.workspace_id)?;
    let state = app.state::<DapDebuggerState>();
    let current = state.active.lock().ok().and_then(|s| s.clone());
    Ok(current
        .filter(|s| s.workspace_id == context.workspace_id && s.generation == context.generation)
        .map(|s| s.snapshot()))
}

#[tauri::command]
pub async fn control_dap_debugger<R: Runtime>(
    app: AppHandle<R>,
    context: DapDebuggerContext,
    session_id: u64,
    action: String,
) -> Result<DapSessionSnapshot, String> {
    crate::commands::blocking::run(move || {
        let sess = require_active_session(&app, &context, session_id)?;
        let thread_id = sess
            .state
            .lock()
            .ok()
            .and_then(|st| st.active_thread_id)
            .unwrap_or(1);
        let dap_cmd = match action.as_str() {
            "continue" => "continue",
            "pause" => "pause",
            "stepOver" => "next",
            "stepIn" => "stepIn",
            "stepOut" => "stepOut",
            other => return Err(format!("Unsupported DAP control action: {other}")),
        };
        if matches!(dap_cmd, "continue" | "next" | "stepIn" | "stepOut") {
            if let Ok(mut st) = sess.state.lock() {
                st.status = "running";
                st.stopped_reason = None;
            }
        }
        sess.request(dap_cmd, json!({ "threadId": thread_id }), DAP_REQUEST_TIMEOUT)?;
        Ok(sess.snapshot())
    })
    .await
}

#[tauri::command]
pub async fn select_dap_debugger_frame<R: Runtime>(
    app: AppHandle<R>,
    context: DapDebuggerContext,
    session_id: u64,
    thread_id: i64,
    frame_id: i64,
) -> Result<DapSessionSnapshot, String> {
    crate::commands::blocking::run(move || {
        let sess = require_active_session(&app, &context, session_id)?;
        sess.refresh_stopped_state(Some(thread_id), Some(frame_id));
        Ok(sess.snapshot())
    })
    .await
}

#[tauri::command]
pub async fn set_dap_debugger_breakpoints<R: Runtime>(
    app: AppHandle<R>,
    context: DapDebuggerContext,
    session_id: u64,
    breakpoints: Vec<DapSourceBreakpointInput>,
) -> Result<DapSessionSnapshot, String> {
    crate::commands::blocking::run(move || {
        let sess = require_active_session(&app, &context, session_id)?;
        let mut validated = Vec::new();
        for bp in &breakpoints {
            if bp.line == 0 {
                continue;
            }
            let rel = validate_relative_path(&bp.file)?;
            if let Ok(abs) = resolve_existing_path_in_root(&sess.workspace_root, &rel) {
                let norm = abs
                    .strip_prefix(&sess.workspace_root)
                    .ok()
                    .and_then(|p| p.to_str())
                    .unwrap_or(&bp.file)
                    .to_string();
                validated.push((norm, abs, bp.line, bp.condition.clone()));
            }
        }
        if let Ok(mut st) = sess.state.lock() {
            st.requested_breakpoints = validated;
        }
        sess.sync_breakpoints_to_adapter()?;
        Ok(sess.snapshot())
    })
    .await
}

#[tauri::command]
pub async fn evaluate_dap_debugger_expression<R: Runtime>(
    app: AppHandle<R>,
    context: DapDebuggerContext,
    session_id: u64,
    expression: String,
) -> Result<DapSessionSnapshot, String> {
    crate::commands::blocking::run(move || {
        let trimmed = expression.trim().to_string();
        if trimmed.is_empty() {
            return Err("Enter an expression to evaluate.".to_string());
        }
        let sess = require_active_session(&app, &context, session_id)?;
        let frame_id = sess.state.lock().ok().and_then(|st| st.selected_frame_id);
        let mut args = json!({
            "expression": trimmed,
            "context": "watch",
        });
        if let Some(fid) = frame_id {
            args["frameId"] = json!(fid);
        }
        let eval_summary = match sess.request("evaluate", args, DAP_REQUEST_TIMEOUT) {
            Ok(body) => DapEvaluationSummary {
                expression: trimmed,
                result: Some(
                    body.get("result")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string(),
                ),
                error: None,
            },
            Err(err) => DapEvaluationSummary {
                expression: trimmed,
                result: None,
                error: Some(err),
            },
        };
        if let Ok(mut st) = sess.state.lock() {
            st.last_evaluation = Some(eval_summary);
        }
        Ok(sess.snapshot())
    })
    .await
}

#[tauri::command]
pub async fn stop_dap_debugger<R: Runtime>(
    app: AppHandle<R>,
    context: DapDebuggerContext,
    session_id: u64,
) -> Result<Option<DapSessionSnapshot>, String> {
    crate::commands::blocking::run(move || {
        let _ = verify_workspace_authority(&context.workspace_id)?;
        let state = app.state::<DapDebuggerState>();
        let current = state.active.lock().ok().and_then(|s| s.clone());
        let Some(sess) = current.filter(|s| {
            s.workspace_id == context.workspace_id
                && s.generation == context.generation
                && s.session_id == session_id
        }) else {
            return Ok(None);
        };
        let _ = sess.request(
            "disconnect",
            json!({ "terminateDebuggee": true }),
            Duration::from_millis(800),
        );
        sess.shutdown();
        Ok(Some(sess.snapshot()))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::{
        adapters::resolve_native_adapter, launch_session_at, DapLaunchRequest,
        DapSourceBreakpointInput, DAP_REQUEST_TIMEOUT,
    };
    use crate::commands::polyglot_execution::toolchains::{find_binary, user_toolchain_dirs};
    use serde_json::json;
    use std::fs;
    use std::process::Command;
    use std::thread;
    use std::time::Duration;

    #[test]
    fn live_native_dap_hits_breakpoint_reads_locals_evaluates_and_resumes_to_exit() {
        if resolve_native_adapter().is_none() {
            return;
        }
        let Some(cc) = find_binary("clang", &user_toolchain_dirs())
            .or_else(|| find_binary("gcc", &user_toolchain_dirs()))
            .or_else(|| find_binary("cc", &user_toolchain_dirs()))
        else {
            return;
        };

        let tmp = std::env::temp_dir().join(format!("ide-dap-live-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let root = tmp.canonicalize().unwrap();

        let src_path = root.join("demo.c");
        let exe_path = root.join("demo_bin");
        fs::write(
            &src_path,
            [
                "int compute_sum(int a, int b) {",
                "    int total = a + b;",
                "    return total;",
                "}",
                "int main(void) {",
                "    int res = compute_sum(20, 22);",
                "    return res == 42 ? 0 : 1;",
                "}",
                "",
            ]
            .join("\n"),
        )
        .unwrap();

        let status = Command::new(cc)
            .args(["-g", "-O0", "demo.c", "-o", "demo_bin"])
            .current_dir(&root)
            .status()
            .unwrap();
        assert!(status.success(), "Failed compiling demo.c with debug info");
        assert!(exe_path.is_file());

        let sess = launch_session_at(
            &root,
            DapLaunchRequest {
                workspace_id: "ws-dap".to_string(),
                generation: 1,
                adapter: "native-lldb-gdb".to_string(),
                program: "demo_bin".to_string(),
                working_directory: None,
                args: None,
                stop_on_entry: Some(false),
                breakpoints: vec![DapSourceBreakpointInput {
                    file: "demo.c".to_string(),
                    line: 3,
                    condition: None,
                }],
            },
        )
        .unwrap();

        // Wait until breakpoint is hit and variables are populated
        let mut suspended_snap = None;
        for _ in 0..80 {
            let snap = sess.snapshot();
            if snap.status == "suspended" && !snap.frames.is_empty() && !snap.variables.is_empty() {
                suspended_snap = Some(snap);
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }

        let snap = suspended_snap.expect("Expected DAP session to suspend at demo.c:3 with stack & variables");
        assert_eq!(snap.frames[0].name, "compute_sum");
        assert_eq!(snap.frames[0].file.as_deref(), Some("demo.c"));
        assert_eq!(snap.frames[0].line, Some(3));
        assert!(
            snap.variables
                .iter()
                .any(|v| v["name"] == "a" && v["value"] == "20"),
            "Expected variable a=20, got {:?}",
            snap.variables
        );
        assert!(
            snap.variables
                .iter()
                .any(|v| v["name"] == "b" && v["value"] == "22"),
            "Expected variable b=22, got {:?}",
            snap.variables
        );

        // Evaluate `a + b` in top frame
        let fid = snap.selected_frame_id.unwrap();
        let eval_res = sess
            .request(
                "evaluate",
                json!({ "expression": "a + b", "frameId": fid, "context": "watch" }),
                DAP_REQUEST_TIMEOUT,
            )
            .unwrap();
        assert!(
            eval_res["result"].as_str().unwrap_or("").contains("42"),
            "Unexpected evaluate result: {eval_res}"
        );

        // Continue to clean exit
        let tid = snap.active_thread_id.unwrap_or(1);
        sess.request("continue", json!({ "threadId": tid }), DAP_REQUEST_TIMEOUT)
            .unwrap();

        for _ in 0..60 {
            if sess.snapshot().status == "terminated" {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        assert_eq!(sess.snapshot().status, "terminated");
        sess.shutdown();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn live_nodejs_inspector_dap_hits_typescript_breakpoint_reads_locals_evaluates_and_resumes() {
        if super::adapters::resolve_nodejs_inspector().is_none() {
            return;
        }

        let tmp = std::env::temp_dir().join(format!("ide-dap-node-ts-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let root = tmp.canonicalize().unwrap();

        let src_path = root.join("demo.ts");
        fs::write(
            &src_path,
            [
                "function computeTotal(a: number, b: number): number {",
                "  const total = a + b;",
                "  return total;",
                "}",
                "const result = computeTotal(20, 22);",
                "console.log('node-dap-ok', result);",
                "",
            ]
            .join("\n"),
        )
        .unwrap();

        let sess = launch_session_at(
            &root,
            DapLaunchRequest {
                workspace_id: "ws-node-dap".to_string(),
                generation: 1,
                adapter: "nodejs-inspector".to_string(),
                program: "demo.ts".to_string(),
                working_directory: None,
                args: None,
                stop_on_entry: Some(false),
                breakpoints: vec![DapSourceBreakpointInput {
                    file: "demo.ts".to_string(),
                    line: 3,
                    condition: None,
                }],
            },
        )
        .unwrap();

        let mut suspended_snap = None;
        for _ in 0..80 {
            let snap = sess.snapshot();
            if snap.status == "suspended" && !snap.frames.is_empty() && !snap.variables.is_empty() {
                suspended_snap = Some(snap);
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }

        let snap = suspended_snap
            .expect("Expected Node.js V8 Inspector DAP session to suspend at demo.ts:3");
        assert_eq!(snap.frames[0].name, "computeTotal");
        assert_eq!(snap.frames[0].file.as_deref(), Some("demo.ts"));
        assert_eq!(snap.frames[0].line, Some(3));
        assert!(
            snap.variables
                .iter()
                .any(|v| v["name"] == "total" && v["value"] == "42"),
            "Expected local variable total=42, got {:?}",
            snap.variables
        );

        let fid = snap.selected_frame_id.unwrap();
        let eval_res = sess
            .request(
                "evaluate",
                json!({ "expression": "total * 2", "frameId": fid, "context": "watch" }),
                DAP_REQUEST_TIMEOUT,
            )
            .unwrap();
        assert_eq!(eval_res["result"].as_str(), Some("84"));

        let tid = snap.active_thread_id.unwrap_or(1);
        sess.request("continue", json!({ "threadId": tid }), DAP_REQUEST_TIMEOUT)
            .unwrap();

        for _ in 0..60 {
            if sess.snapshot().status == "terminated" {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        let final_snap = sess.snapshot();
        assert_eq!(final_snap.status, "terminated");
        assert!(
            final_snap.output.contains("node-dap-ok 42"),
            "Expected stdout in DAP output, got: {}",
            final_snap.output
        );
        sess.shutdown();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn browser_cdp_validates_loopback_urls_and_workspace_html_and_rejects_remote_or_unsafe_targets() {
        use super::browser_cdp_dap::{
            validate_browser_debug_target, validate_browser_extra_args,
        };

        let tmp = std::env::temp_dir().join(format!("ide-cdp-target-val-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(tmp.join("public")).unwrap();
        let root = tmp.canonicalize().unwrap();
        fs::write(root.join("public/index.html"), "<!doctype html><title>ok</title>").unwrap();
        fs::write(root.join("public/app.ts"), "export const x = 1;").unwrap();

        // Loopback dev-server URLs succeed
        let vite = validate_browser_debug_target(&root, &root, "http://localhost:5173/app?tab=1")
            .expect("localhost dev server should be accepted");
        assert_eq!(vite.target_url, "http://localhost:5173/app?tab=1");

        let v4 = validate_browser_debug_target(&root, &root, "http://127.0.0.1:4200/")
            .expect("127.0.0.1 dev server should be accepted");
        assert_eq!(v4.target_url, "http://127.0.0.1:4200/");

        let v6 = validate_browser_debug_target(&root, &root, "http://[::1]:3000/")
            .expect("[::1] dev server should be accepted");
        assert_eq!(v6.target_url, "http://[::1]:3000/");

        // Workspace HTML file resolves to confined `file://` URL
        let html = validate_browser_debug_target(&root, &root, "public/index.html")
            .expect("workspace HTML file should be accepted");
        assert!(html.target_url.starts_with("file://"));
        assert_eq!(html.display_label, "public/index.html");

        // Remote, credentialed, dangerous schemes, traversal, and non-HTML paths are rejected
        for rejected in [
            "https://example.com/app",
            "http://192.168.1.42:5173/",
            "http://localhost.attacker.example:5173/",
            "http://admin:secret@localhost:5173/",
            "javascript:alert(1)",
            "data:text/html,<h1>x</h1>",
            "file:///etc/passwd",
            "../outside.html",
            "/etc/hosts",
            "public/app.ts",
        ] {
            assert!(
                validate_browser_debug_target(&root, &root, rejected).is_err(),
                "Expected browser target `{rejected}` to be rejected"
            );
        }

        // Safe flags allowed; sandbox/profile override flags rejected
        assert_eq!(
            validate_browser_extra_args(&[
                "--headless=new".to_string(),
                "--window-size=1280,800".to_string()
            ])
            .unwrap(),
            vec!["--headless=new", "--window-size=1280,800"]
        );
        assert!(validate_browser_extra_args(&["--no-sandbox".to_string()]).is_err());
        assert!(validate_browser_extra_args(&["--user-data-dir=/tmp/hijack".to_string()]).is_err());
        assert!(validate_browser_extra_args(&["--disable-web-security".to_string()]).is_err());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn live_browser_cdp_dap_bridge_maps_vite_urls_hits_breakpoint_evaluates_and_cleans_temp_profile() {
        let Some((super::adapters::ResolvedDapLauncher::NodeJsInspector { node, .. }, _)) =
            super::adapters::resolve_nodejs_inspector()
        else {
            return;
        };

        let tmp = std::env::temp_dir().join(format!("ide-dap-browser-mock-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(tmp.join("src")).unwrap();
        let root = tmp.canonicalize().unwrap();
        fs::write(
            root.join("src/Counter.vue"),
            "<script setup>\nconst count = ref(21);\nfunction increment() {\n  count.value *= 2;\n}\n</script>\n",
        )
        .unwrap();

        // Create a deterministic mock Chromium executable speaking HTTP `/json/list` + RFC-6455 WebSocket CDP
        let mock_browser = root.join("mock-chromium.js");
        fs::write(
            &mock_browser,
            r#"#!/usr/bin/env node
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');

const profileArg = process.argv.find(a => a.startsWith('--user-data-dir='));
if (profileArg) {
  const dir = profileArg.slice('--user-data-dir='.length);
  fs.writeFileSync(process.env.MOCK_PROFILE_RECORD, dir, 'utf8');
}

function encodeWsText(str) {
  const payload = Buffer.from(str, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  }
  return Buffer.concat([header, payload]);
}

let port = 0;
let savedBpRegex = '';
const server = http.createServer((req, res) => {
  if (req.url && req.url.startsWith('/json/list')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify([{
      id: 'page-1',
      type: 'page',
      url: 'about:blank',
      webSocketDebuggerUrl: 'ws://127.0.0.1:' + port + '/devtools/page/1',
    }]));
    return;
  }
  res.writeHead(404);
  res.end();
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  const accept = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
  );

  let buf = Buffer.alloc(0);
  const sendJson = obj => socket.write(encodeWsText(JSON.stringify(obj)));

  socket.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const b1 = buf[1];
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + len) return;
      const mask = masked ? buf.slice(offset, offset + 4) : null;
      const data = Buffer.from(buf.slice(offset + maskLen, offset + maskLen + len));
      buf = buf.slice(offset + maskLen + len);
      if ((buf[0] & 0x0f) === 0x08) return;
      if (mask) {
        for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      }
      let msg;
      try { msg = JSON.parse(data.toString('utf8')); } catch (_) { continue; }
      const { id, method, params } = msg;
      if (method === 'Debugger.setBreakpointByUrl') {
        savedBpRegex = params.urlRegex || '';
        sendJson({ id, result: { breakpointId: 'bp-1', locations: [{ scriptId: 's1', lineNumber: params.lineNumber }] } });
      } else if (method === 'Page.navigate') {
        sendJson({ id, result: { frameId: 'f1' } });
        const devScriptUrl = 'http://localhost:5173/src/Counter.vue?t=1700000';
        const matched = savedBpRegex && new RegExp(savedBpRegex).test(devScriptUrl);
        sendJson({ method: 'Debugger.scriptParsed', params: { scriptId: 's1', url: devScriptUrl } });
        sendJson({ method: 'Runtime.consoleAPICalled', params: { type: 'log', args: [{ type: 'string', value: 'vite-hmr-ready:' + matched }] } });
        sendJson({
          method: 'Debugger.paused',
          params: {
            reason: 'other',
            callFrames: [{
              callFrameId: 'cf-1',
              functionName: 'increment',
              url: devScriptUrl,
              location: { scriptId: 's1', lineNumber: 3, columnNumber: 2 },
              scopeChain: [{ type: 'local', object: { type: 'object', objectId: 'scope-1' } }],
            }],
          },
        });
      } else if (method === 'Runtime.getProperties') {
        sendJson({
          id,
          result: {
            result: [{ name: 'count', value: { type: 'number', value: 21 } }],
          },
        });
      } else if (method === 'Debugger.evaluateOnCallFrame') {
        sendJson({
          id,
          result: { result: { type: 'number', value: 42 } },
        });
      } else if (method === 'Debugger.resume') {
        sendJson({ id, result: {} });
        sendJson({ method: 'Debugger.resumed', params: {} });
        setTimeout(() => process.exit(0), 20);
      } else {
        sendJson({ id, result: {} });
      }
    }
  });
});

server.listen(0, '127.0.0.1', () => {
  port = server.address().port;
  process.stderr.write('DevTools listening on ws://127.0.0.1:' + port + '/devtools/browser/mock-1\n');
});
"#,
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&mock_browser, fs::Permissions::from_mode(0o755)).unwrap();
        }

        let profile_record = root.join("recorded-profile.txt");
        let mut cmd = Command::new(&node);
        crate::commands::polyglot_execution::toolchains::sanitize_host_toolchain_command(&mut cmd);
        cmd.env("MOCK_PROFILE_RECORD", &profile_record)
            .args(["-e", super::browser_cdp_dap::BROWSER_CDP_DAP_SCRIPT])
            .current_dir(&root)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());
        let mut child = cmd.spawn().unwrap();
        let stdin = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();

        let sess = std::sync::Arc::new(super::DapSession {
            session_id: 999,
            workspace_id: "ws-cdp".to_string(),
            generation: 1,
            workspace_root: root.clone(),
            adapter_kind: "browser-chromium-cdp".to_string(),
            adapter_name: "mock-chromium (CDP → DAP)".to_string(),
            program_rel: "http://localhost:5173/".to_string(),
            child_pid: std::sync::atomic::AtomicU32::new(child.id()),
            child: std::sync::Mutex::new(Some(child)),
            writer: std::sync::Mutex::new(Some(Box::new(stdin))),
            next_seq: std::sync::atomic::AtomicU64::new(1),
            pending: std::sync::Mutex::new(std::collections::HashMap::new()),
            closed: std::sync::atomic::AtomicBool::new(false),
            state: std::sync::Mutex::new(super::MutableDapState {
                status: "starting",
                stopped_reason: None,
                active_thread_id: None,
                selected_frame_id: None,
                threads: Vec::new(),
                frames: Vec::new(),
                variables: Vec::new(),
                requested_breakpoints: vec![(
                    "src/Counter.vue".to_string(),
                    root.join("src/Counter.vue"),
                    4,
                    None,
                )],
                verified_breakpoints: Vec::new(),
                initialized_received: false,
                configured_sent: false,
                output: String::new(),
                output_truncated: false,
                exit_code: None,
                error: None,
                last_evaluation: None,
            }),
        });

        super::spawn_reader_loop(std::sync::Arc::clone(&sess), Box::new(stdout));
        sess.request("initialize", json!({ "adapterID": "browser-chromium-cdp" }), DAP_REQUEST_TIMEOUT)
            .unwrap();
        sess.complete_initial_configuration();
        sess.request(
            "launch",
            json!({
                "browserExecutable": mock_browser.to_string_lossy(),
                "targetUrl": "http://localhost:5173/",
                "workspaceRoot": root.to_string_lossy(),
                "cwd": root.to_string_lossy(),
                "args": ["--headless=new"],
                "stopOnEntry": false,
            }),
            DAP_REQUEST_TIMEOUT,
        )
        .unwrap();

        let mut suspended = None;
        for _ in 0..80 {
            let snap = sess.snapshot();
            if snap.status == "suspended" && !snap.frames.is_empty() && !snap.variables.is_empty() {
                suspended = Some(snap);
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        let snap = suspended.expect("Expected Browser CDP-DAP bridge to suspend on Vite dev-server Counter.vue");
        assert_eq!(snap.frames[0].name, "increment");
        assert_eq!(snap.frames[0].file.as_deref(), Some("src/Counter.vue"));
        assert_eq!(snap.frames[0].line, Some(4));
        assert!(snap.output.contains("vite-hmr-ready:true"));
        assert!(snap.variables.iter().any(|v| v["name"] == "count" && v["value"] == "21"));

        let eval_res = sess
            .request(
                "evaluate",
                json!({ "expression": "count * 2", "frameId": 1, "context": "watch" }),
                DAP_REQUEST_TIMEOUT,
            )
            .unwrap();
        assert_eq!(eval_res["result"].as_str(), Some("42"));

        let recorded_profile = fs::read_to_string(&profile_record).unwrap();
        assert!(!recorded_profile.trim().is_empty());

        let _ = sess.request("disconnect", json!({ "terminateDebuggee": true }), Duration::from_secs(2));
        for _ in 0..40 {
            if !std::path::Path::new(recorded_profile.trim()).exists() {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        assert!(
            !std::path::Path::new(recorded_profile.trim()).exists(),
            "Expected isolated 0700 temp browser profile directory to be removed on disconnect"
        );
        sess.shutdown();
        let _ = fs::remove_dir_all(&tmp);
    }
}
