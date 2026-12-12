use super::*;

pub(super) struct NotificationOwner<'a> {
    writer: &'a Arc<Mutex<ChildStdin>>,
    child: &'a Arc<Mutex<Child>>,
    runtime: &'a Arc<Mutex<RuntimeInfo>>,
    pending: &'a PendingSemanticRequests,
    events: &'a Arc<Mutex<EventQueue>>,
    generation: u64,
    preview_settings_pending: bool,
}

impl<'a> NotificationOwner<'a> {
    pub(super) fn new(session: &'a Session, events: &'a Arc<Mutex<EventQueue>>) -> Self {
        Self {
            writer: &session.writer,
            child: &session.child,
            runtime: &session.runtime,
            pending: &session.pending_semantic,
            events,
            generation: session.generation,
            preview_settings_pending: !session.gradle_preview_original_settings.is_empty(),
        }
    }

    pub(super) fn send(&self, message: Value, timeout: Duration) -> Result<(), String> {
        if let Err(error) = write_message_timeout(self.writer, message, timeout) {
            // The writer may still deliver a timed-out frame. Retire its session before
            // another request can rely on the document state.
            let detail = if self.preview_settings_pending {
                "Java document synchronization failed. Temporary project settings may require recovery before restarting the Java language service."
            } else {
                "Java document synchronization failed. Restart the Java language service."
            };
            if let Ok(mut runtime) = self.runtime.lock() {
                runtime.lifecycle = "failed".to_string();
                runtime.detail = Some(detail.to_string());
            }
            if let Ok(mut pending) = self.pending.lock() {
                for (_, request) in pending.drain() {
                    let _ = request.response_tx.try_send(json!({"__cancelled":true}));
                }
            }
            push_event(
                self.events,
                self.generation,
                "status",
                json!({"lifecycle":"failed","detail":detail}),
            );
            kill_child(self.child);
            return Err(error);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
