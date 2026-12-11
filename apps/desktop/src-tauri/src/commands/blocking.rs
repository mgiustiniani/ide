//! Run filesystem/process work without occupying Tauri's UI or async executor threads.

pub(super) async fn run<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    run_with_error(work).await
}

pub(super) async fn run_with_error<T: Send + 'static, E: From<String> + Send + 'static>(
    work: impl FnOnce() -> Result<T, E> + Send + 'static,
) -> Result<T, E> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| E::from("The native task ended before producing a result.".to_owned()))?
}
