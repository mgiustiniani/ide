//! Native IPC for the optional, read-only MongoDB provider.
use super::{
    lifecycle::MongoMetadataLifecycle,
    tickets::{MetadataOperation, MetadataRequest, MetadataRequestBroker, MetadataRequestStatus},
    MongoDocumentId, MongoReadResult,
};
use crate::{app_config::workspace_registry_path, commands::blocking, workspace::workspace_root};
use serde::Deserialize;
use tauri::{Manager, Runtime, Webview};

const UNAVAILABLE: &str = "Local MongoDB browsing is unavailable.";
const REFUSED: &str = "The local MongoDB request could not be completed.";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PrepareRequest {
    workspace_id: String,
    generation: u64,
    authority_revision: u64,
    document_id: String,
    request_id: String,
    port: u16,
    database: Option<String>,
    collection: Option<String>,
    lookup: Option<MongoDocumentId>,
    operation: Option<MetadataOperation>,
    trusted: bool,
}

fn is_local_main<R: Runtime>(webview: &Webview<R>) -> bool {
    webview.label() == "main"
        && webview.url().is_ok_and(|url| {
            url.scheme() == "tauri" && url.host_str() == Some("localhost") && url.port().is_none()
        })
}

async fn with_broker<R: Runtime, T: Send + 'static>(
    webview: Webview<R>,
    operation: impl FnOnce(&MetadataRequestBroker, &Webview<R>) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    blocking::run(move || {
        if !is_local_main(&webview) {
            return Err(UNAVAILABLE.into());
        }
        let lifecycle = webview.state::<MongoMetadataLifecycle>();
        operation(lifecycle.broker().ok_or(UNAVAILABLE)?, &webview)
    })
    .await
}

#[tauri::command]
pub async fn local_mongodb_metadata_available<R: Runtime>(
    webview: Webview<R>,
) -> Result<bool, String> {
    blocking::run(move || {
        Ok(is_local_main(&webview) && webview.state::<MongoMetadataLifecycle>().worker_available())
    })
    .await
}

#[tauri::command]
pub async fn prepare_local_mongodb_metadata<R: Runtime>(
    webview: Webview<R>,
    request: PrepareRequest,
) -> Result<String, String> {
    with_broker(webview, move |broker, webview| {
        if !webview.state::<MongoMetadataLifecycle>().worker_available() {
            return Err(UNAVAILABLE.into());
        }
        let root = workspace_root()?;
        let registry = workspace_registry_path()?;
        let metadata = MetadataRequest {
            workspace_id: &request.workspace_id,
            generation: request.generation,
            request_id: &request.request_id,
            port: request.port,
            database: request.database.as_deref(),
            collection: request.collection.as_deref(),
            lookup: request.lookup.as_ref(),
            operation: request.operation,
            trusted: request.trusted,
            root: &root,
            registry: &registry,
        };
        broker
            .prepare_for_document(
                metadata,
                &request.document_id,
                request.authority_revision,
                webview,
            )
            .map_err(|_| REFUSED.into())
    })
    .await
}

#[tauri::command]
pub async fn list_local_mongodb_metadata<R: Runtime>(
    webview: Webview<R>,
    handle: String,
    document_id: String,
) -> Result<MongoReadResult, String> {
    with_broker(webview, move |broker, webview| {
        broker
            .execute_for_document(&handle, &document_id, webview)
            .map_err(|_| REFUSED.into())
    })
    .await
}

#[tauri::command]
pub async fn cancel_local_mongodb_metadata<R: Runtime>(
    webview: Webview<R>,
    handle: String,
) -> Result<bool, String> {
    with_broker(webview, move |broker, _| {
        broker.cancel(&handle).map_err(|_| REFUSED.into())
    })
    .await
}

#[tauri::command]
pub async fn retry_local_mongodb_metadata_cleanup<R: Runtime>(
    webview: Webview<R>,
    handle: String,
) -> Result<MetadataRequestStatus, String> {
    with_broker(webview, move |broker, _| {
        broker.retry_cleanup(&handle).map_err(|_| REFUSED.into())
    })
    .await
}
