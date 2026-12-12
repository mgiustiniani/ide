//! Bounded handoff from the pinned Pi window to the main workspace editor.
use super::{
    DetachedReviewAuthority, PiWorkspaceAgentState, RendererIdentity, AUTHORIZATION_ERROR,
    DETACHED_WINDOW_LABEL, MAIN_WINDOW_LABEL,
};
use crate::workspace::resolve_existing_path_in_root;
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Component, Path};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, Runtime, State, Webview};

const EVENT: &str = "detached-pi-navigation-request";
const TIMEOUT: Duration = Duration::from_secs(30);
const MAX_PENDING: usize = 4;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetachedPiNavigation {
    workspace_id: String,
    path: String,
    start_line: u32,
    end_line: u32,
    remaining_ms: u64,
}

struct Pending {
    authority: DetachedReviewAuthority,
    target: DetachedPiNavigation,
    claimed: bool,
    deadline: Instant,
    result: mpsc::Sender<&'static str>,
}

#[derive(Default, Clone)]
pub struct DetachedPiNavigationState {
    pending: Arc<Mutex<BTreeMap<u64, Pending>>>,
    next_id: Arc<AtomicU64>,
    closed: Arc<AtomicBool>,
}

impl DetachedPiNavigationState {
    fn retire_stale(&self, pi: &PiWorkspaceAgentState) {
        let mut pending = self.pending.lock().unwrap_or_else(|p| p.into_inner());
        pending.retain(|_, item| {
            if pi
                .require_detached_review_authority(&item.authority)
                .is_ok()
            {
                true
            } else {
                let _ = item.result.send("unavailable");
                false
            }
        });
    }

    pub(crate) fn shutdown(&self) {
        let mut guard = self.pending.lock().unwrap_or_else(|p| p.into_inner());
        self.closed.store(true, Ordering::SeqCst);
        let pending = std::mem::take(&mut *guard);
        drop(guard);
        for item in pending.into_values() {
            let _ = item.result.send("unavailable");
        }
    }

    fn enqueue(
        &self,
        pi: &PiWorkspaceAgentState,
        authority: DetachedReviewAuthority,
        path: String,
        start_line: u32,
        end_line: u32,
    ) -> Result<(u64, mpsc::Receiver<&'static str>), String> {
        if start_line == 0
            || end_line < start_line
            || path.is_empty()
            || path.contains('\\')
            || path.contains('\0')
            || path
                .split('/')
                .any(|part| part.is_empty() || part == "." || part == "..")
            || !Path::new(&path)
                .components()
                .all(|part| matches!(part, Component::Normal(_)))
        {
            return Err("The source range is unavailable.".into());
        }
        pi.review_detached_changes(&authority, |root| {
            if !resolve_existing_path_in_root(root, &path)?.is_file() {
                return Err("The source range is unavailable.".into());
            }
            Ok(serde_json::Value::Null)
        })?;
        let mut pending = self.pending.lock().unwrap_or_else(|p| p.into_inner());
        if self.closed.load(Ordering::SeqCst) {
            return Err("The main editor is unavailable.".into());
        }
        pending.retain(|_, item| item.deadline > Instant::now());
        if pending.len() >= MAX_PENDING {
            return Err("Too many editor requests are pending.".into());
        }
        let id = self
            .next_id
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |id| id.checked_add(1))
            .map_err(|_| "Editor request identifiers are exhausted.".to_string())?;
        let (sender, receiver) = mpsc::channel();
        pending.insert(
            id,
            Pending {
                target: DetachedPiNavigation {
                    workspace_id: authority.workspace_id.clone(),
                    path,
                    start_line,
                    end_line,
                    remaining_ms: 0,
                },
                authority,
                claimed: false,
                deadline: Instant::now() + TIMEOUT,
                result: sender,
            },
        );
        Ok((id, receiver))
    }

    fn claim(
        &self,
        pi: &PiWorkspaceAgentState,
        renderer: RendererIdentity,
        id: u64,
    ) -> Result<DetachedPiNavigation, String> {
        if renderer != RendererIdentity::DockedMain {
            return Err(AUTHORIZATION_ERROR.into());
        }
        let mut pending = self.pending.lock().unwrap_or_else(|p| p.into_inner());
        let item = pending
            .get_mut(&id)
            .ok_or_else(|| "Editor request is unavailable.".to_string())?;
        if item.claimed || item.deadline <= Instant::now() {
            return Err("Editor request is unavailable.".into());
        }
        if let Err(error) = pi.require_detached_review_authority(&item.authority) {
            if let Some(item) = pending.remove(&id) {
                let _ = item.result.send("unavailable");
            }
            return Err(error);
        }
        item.claimed = true;
        let mut target = item.target.clone();
        target.remaining_ms = item
            .deadline
            .saturating_duration_since(Instant::now())
            .as_millis() as u64;
        Ok(target)
    }

    fn validate(
        &self,
        pi: &PiWorkspaceAgentState,
        renderer: RendererIdentity,
        id: u64,
    ) -> Result<(), String> {
        if renderer != RendererIdentity::DockedMain {
            return Err(AUTHORIZATION_ERROR.into());
        }
        let pending = self.pending.lock().unwrap_or_else(|p| p.into_inner());
        let item = pending
            .get(&id)
            .ok_or_else(|| "Editor request is unavailable.".to_string())?;
        if !item.claimed || item.deadline <= Instant::now() {
            return Err("Editor request is unavailable.".into());
        }
        pi.require_detached_review_authority(&item.authority)?;
        let current = pi.main_binding_for_workspace(&item.target.workspace_id)?;
        if current.canonical_root != item.authority.session.root {
            return Err(AUTHORIZATION_ERROR.into());
        }
        Ok(())
    }

    fn complete(
        &self,
        pi: &PiWorkspaceAgentState,
        renderer: RendererIdentity,
        id: u64,
        status: &str,
    ) -> Result<(), String> {
        if renderer != RendererIdentity::DockedMain {
            return Err(AUTHORIZATION_ERROR.into());
        }
        if !matches!(status, "opened" | "blocked" | "unavailable") {
            return Err("Invalid editor result.".into());
        }
        if status == "opened" {
            if let Err(error) = self.validate(pi, renderer, id) {
                self.fail(id);
                return Err(error);
            }
        }
        let mut pending = self.pending.lock().unwrap_or_else(|p| p.into_inner());
        let item = pending
            .get(&id)
            .ok_or_else(|| "Editor request is unavailable.".to_string())?;
        if !item.claimed || item.deadline <= Instant::now() {
            return Err("Editor request is unavailable.".into());
        }
        if let Err(error) = pi.require_detached_review_authority(&item.authority) {
            if let Some(item) = pending.remove(&id) {
                let _ = item.result.send("unavailable");
            }
            return Err(error);
        }
        let item = pending.remove(&id).expect("pending request was checked");
        item.result
            .send(match status {
                "opened" => "opened",
                "blocked" => "blocked",
                _ => "unavailable",
            })
            .map_err(|_| "Editor request expired.".into())
    }

    fn remove(&self, id: u64) {
        self.pending
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(&id);
    }

    fn fail(&self, id: u64) {
        if let Some(item) = self
            .pending
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(&id)
        {
            let _ = item.result.send("unavailable");
        }
    }
}

pub(crate) fn retire_detached_renderer<R: Runtime>(app: &AppHandle<R>) {
    let pi = app.state::<PiWorkspaceAgentState>();
    pi.retire_detached_renderer(&super::EventEmitter::from_app(app.clone()));
    app.state::<DetachedPiNavigationState>().retire_stale(&pi);
}

fn parse_request_id(id: &str) -> Result<u64, String> {
    id.parse().map_err(|_| "Invalid editor request.".into())
}

fn require_detached_window<R: Runtime>(
    app: &AppHandle<R>,
    requests: &DetachedPiNavigationState,
    id: u64,
) -> Result<(), String> {
    if app.get_webview_window(DETACHED_WINDOW_LABEL).is_none() {
        requests.fail(id);
        return Err("The detached window is no longer available.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn request_detached_pi_navigation<R: Runtime>(
    workspace_id: String,
    path: String,
    start_line: u32,
    end_line: u32,
    pi: State<'_, PiWorkspaceAgentState>,
    requests: State<'_, DetachedPiNavigationState>,
    webview: Webview<R>,
    app: AppHandle<R>,
) -> Result<String, String> {
    let renderer = RendererIdentity::from_window_label(webview.label())?;
    let authority = pi.detached_review_authority(renderer, &workspace_id)?;
    let pi = pi.inner().clone();
    let requests = requests.inner().clone();
    super::super::blocking::run(move || {
        let (id, result) = requests.enqueue(&pi, authority.clone(), path, start_line, end_line)?;
        if app
            .emit_to(MAIN_WINDOW_LABEL, EVENT, id.to_string())
            .is_err()
        {
            requests.remove(id);
            return Err("The main editor is unavailable.".into());
        }
        let outcome = result
            .recv_timeout(TIMEOUT)
            .map_err(|_| "The editor did not respond.".to_string());
        requests.remove(id);
        pi.require_detached_review_authority(&authority)?;
        outcome.map(str::to_string)
    })
    .await
}

#[tauri::command]
pub fn claim_detached_pi_navigation<R: Runtime>(
    request_id: String,
    pi: State<'_, PiWorkspaceAgentState>,
    requests: State<'_, DetachedPiNavigationState>,
    webview: Webview<R>,
    app: AppHandle<R>,
) -> Result<DetachedPiNavigation, String> {
    let renderer = RendererIdentity::from_window_label(webview.label())?;
    if renderer != RendererIdentity::DockedMain {
        return Err(AUTHORIZATION_ERROR.into());
    }
    let id = parse_request_id(&request_id)?;
    require_detached_window(&app, &requests, id)?;
    requests.claim(&pi, renderer, id)
}

#[tauri::command]
pub fn validate_detached_pi_navigation<R: Runtime>(
    request_id: String,
    pi: State<'_, PiWorkspaceAgentState>,
    requests: State<'_, DetachedPiNavigationState>,
    webview: Webview<R>,
    app: AppHandle<R>,
) -> Result<(), String> {
    let renderer = RendererIdentity::from_window_label(webview.label())?;
    if renderer != RendererIdentity::DockedMain {
        return Err(AUTHORIZATION_ERROR.into());
    }
    let id = parse_request_id(&request_id)?;
    require_detached_window(&app, &requests, id)?;
    requests.validate(&pi, renderer, id)
}

#[tauri::command]
pub fn complete_detached_pi_navigation<R: Runtime>(
    request_id: String,
    status: String,
    pi: State<'_, PiWorkspaceAgentState>,
    requests: State<'_, DetachedPiNavigationState>,
    webview: Webview<R>,
    app: AppHandle<R>,
) -> Result<(), String> {
    let renderer = RendererIdentity::from_window_label(webview.label())?;
    if renderer != RendererIdentity::DockedMain {
        return Err(AUTHORIZATION_ERROR.into());
    }
    let id = parse_request_id(&request_id)?;
    require_detached_window(&app, &requests, id)?;
    if status == "opened" {
        if renderer != RendererIdentity::DockedMain {
            return Err(AUTHORIZATION_ERROR.into());
        }
        if let Err(error) = requests.validate(&pi, renderer, id) {
            requests.fail(id);
            return Err(error);
        }
        if webview
            .window()
            .show()
            .and_then(|_| webview.window().set_focus())
            .is_err()
        {
            return requests.complete(&pi, renderer, id, "unavailable");
        }
    }
    requests.complete(&pi, renderer, id, &status)
}

#[cfg(test)]
#[path = "detached_navigation_tests.rs"]
mod tests;
