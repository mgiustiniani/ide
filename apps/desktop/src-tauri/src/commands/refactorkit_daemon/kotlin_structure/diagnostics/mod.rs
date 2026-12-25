//! Kotlin compiler diagnostic reads and editor projection.

use super::{
    read, read_standalone_script, DraftCancellation, DraftKind, JavaProjectContextState,
    KotlinEditorReadError, Request, ScriptQuery,
};
use serde_json::Value;

mod draft;
mod markers;
mod saved;
pub(super) use draft::{draft_diagnostics, DRAFT_DIAGNOSTIC_LIMIT};
pub(super) use saved::read_diagnostics;

#[tauri::command]
pub async fn read_refactorkit_kotlin_diagnostics<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    on_registered: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" {
        return Err("Kotlin diagnostics require the main workspace window.".into());
    }
    let cancellation = if request.path.ends_with(".kts") {
        DraftCancellation::register_channel(
            &request,
            &DraftKind::Diagnostics,
            &window,
            on_registered,
        )?
    } else {
        None
    };
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move || {
        if request.path.ends_with(".kts") {
            return read_standalone_script(
                request,
                ScriptQuery::Diagnostics,
                None,
                cancellation
                    .as_ref()
                    .map(|registration| registration.0.as_ref()),
            );
        }
        read(request, Some(shared), read_diagnostics)
    })
    .await
}
