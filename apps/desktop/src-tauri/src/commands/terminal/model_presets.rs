//! Workspace-bound preferences for repeatable local-model launches.
use super::{local_models::LocalModelProfile, TerminalHarness};
use serde::Deserialize;
use tauri::Runtime;

#[cfg(target_os = "linux")]
mod storage;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PresetScope {
    workspace_id: String,
    authority_revision: u64,
    harness_id: TerminalHarness,
}

#[cfg(target_os = "linux")]
fn authorized_path<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    scope: &PresetScope,
) -> Result<std::path::PathBuf, String> {
    use super::super::workspace_registry::{
        current_workspace_binding_at, workspace_authority_revision,
    };
    use crate::{app_config, workspace::workspace_root};

    if window.label() != "main"
        || scope.authority_revision == 0
        || scope.authority_revision != workspace_authority_revision()
        || scope.harness_id.configuration().is_none()
    {
        return Err("The local model profile scope is no longer available.".into());
    }
    let binding =
        current_workspace_binding_at(&workspace_root()?, &app_config::workspace_registry_path()?)?;
    if binding.workspace_id != scope.workspace_id {
        return Err("The local model profile belongs to a different workspace.".into());
    }
    let key = serde_json::to_vec(&(&scope.workspace_id, scope.harness_id))
        .map_err(|_| "Cannot identify the local model profile scope.")?;
    let id = uuid::Uuid::new_v5(&uuid::Uuid::NAMESPACE_URL, &key);
    Ok(app_config::ide_home_dir()?
        .join("local-model-profiles")
        .join(format!("{id}.json")))
}

#[tauri::command]
pub async fn read_local_model_presets<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    scope: PresetScope,
) -> Result<Option<String>, String> {
    #[cfg(target_os = "linux")]
    return super::super::blocking::run(move || {
        super::with_root_activation(|| storage::read(&authorized_path(&window, &scope)?))
    })
    .await;
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (window, scope);
        Err("Saved local model profiles are unavailable on this platform.".into())
    }
}

#[tauri::command]
pub async fn write_local_model_presets<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    scope: PresetScope,
    expected: Option<String>,
    content: String,
) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    return super::super::blocking::run(move || {
        super::with_root_activation(|| {
            storage::write(
                &authorized_path(&window, &scope)?,
                expected.as_deref(),
                &content,
            )
        })
    })
    .await;
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (window, scope, expected, content);
        Err("Saved local model profiles are unavailable on this platform.".into())
    }
}
