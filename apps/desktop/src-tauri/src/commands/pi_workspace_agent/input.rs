//! Admission and delivery of input for one Pi process and renderer attachment.
use super::{
    PiProcessState, PiWorkspaceAgentState, RendererIdentity, SessionRuntime, WorkspaceSession,
    AUTHORIZATION_ERROR,
};
use std::io;
use std::sync::{Arc, Mutex, MutexGuard, TryLockError};
use std::time::{Duration, Instant};

pub(super) const MAX_BYTES: usize = 64 * 1024;
const WRITE_CHUNK_BYTES: usize = 4096;
const WRITE_WAIT: Duration = Duration::from_secs(1);
const RETRY_DELAY: Duration = Duration::from_millis(10);

/// One submitted write per current attachment, with requests serialized per process.
#[derive(Default)]
pub(super) struct InputLane {
    pending: [Mutex<Option<InputOwner>>; 2],
    writing: Mutex<()>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct InputOwner {
    attachment_generation: u64,
    workspace_activation: Option<u64>,
}

struct Permit {
    lane: Arc<InputLane>,
    view: usize,
    owner: InputOwner,
}

impl Drop for Permit {
    fn drop(&mut self) {
        let mut pending = self.lane.pending[self.view]
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if *pending == Some(self.owner) {
            *pending = None;
        }
    }
}

pub(super) struct PendingInput {
    session: Arc<WorkspaceSession>,
    renderer: RendererIdentity,
    process_generation: u64,
    permit: Permit,
    deadline: Instant,
}

pub(super) fn admit(
    state: &PiWorkspaceAgentState,
    renderer: RendererIdentity,
    workspace_id: &str,
    process_generation: u64,
    attachment_generation: u64,
) -> Result<PendingInput, String> {
    let workspace_activation = match renderer {
        RendererIdentity::DockedMain => Some(
            state
                .main_binding_for_workspace(workspace_id)?
                .activation_generation,
        ),
        RendererIdentity::DetachedPiAgent => None,
    };
    let session = state.authorize_session(renderer, workspace_id, true)?;
    let runtime = session
        .runtime
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    state.require_process_authority(
        &session,
        &runtime,
        renderer,
        process_generation,
        attachment_generation,
    )?;
    if !state.workspace_activation_is_current(workspace_activation) {
        return Err(AUTHORIZATION_ERROR.into());
    }
    let view = usize::from(matches!(renderer, RendererIdentity::DetachedPiAgent));
    let lane = runtime.input_lane.clone();
    let owner = InputOwner {
        attachment_generation,
        workspace_activation,
    };
    {
        let mut pending = lane.pending[view]
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if *pending == Some(owner) {
            return Err("A Pi terminal input request from this view is already pending.".into());
        }
        *pending = Some(owner);
    }
    drop(runtime);
    Ok(PendingInput {
        session,
        renderer,
        process_generation,
        permit: Permit { lane, view, owner },
        deadline: Instant::now() + WRITE_WAIT,
    })
}

impl PendingInput {
    fn checked_runtime(
        &self,
        state: &PiWorkspaceAgentState,
    ) -> Result<MutexGuard<'_, SessionRuntime>, String> {
        let runtime = self
            .session
            .runtime
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        state.require_process_authority(
            &self.session,
            &runtime,
            self.renderer,
            self.process_generation,
            self.permit.owner.attachment_generation,
        )?;
        if !state.workspace_activation_is_current(self.permit.owner.workspace_activation) {
            return Err(AUTHORIZATION_ERROR.into());
        }
        if Instant::now() >= self.deadline {
            return Err("Pi terminal input timed out waiting for the process to read.".into());
        }
        Ok(runtime)
    }

    fn lock_writer(&self, state: &PiWorkspaceAgentState) -> Result<MutexGuard<'_, ()>, String> {
        loop {
            match self.permit.lane.writing.try_lock() {
                Ok(guard) => return Ok(guard),
                Err(TryLockError::Poisoned(error)) => return Ok(error.into_inner()),
                Err(TryLockError::WouldBlock) => {
                    drop(self.checked_runtime(state)?);
                    std::thread::sleep(RETRY_DELAY);
                }
            }
        }
    }

    fn try_write(&self, state: &PiWorkspaceAgentState, data: &[u8]) -> Result<usize, String> {
        let mut runtime = self.checked_runtime(state)?;
        if runtime.process_state != PiProcessState::Running {
            return Err(format!(
                "Pi is not running for workspace '{}'",
                self.session.workspace_id
            ));
        }
        let writer = runtime
            .writer
            .as_mut()
            .ok_or("Pi pseudoterminal writer is unavailable")?;
        match writer.write(data) {
            Ok(written) => Ok(written),
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
                ) =>
            {
                Ok(0)
            }
            Err(error) => Err(format!("Cannot write Pi pseudoterminal input: {error}")),
        }
    }

    pub(super) fn deliver(self, state: &PiWorkspaceAgentState, data: &[u8]) -> Result<(), String> {
        let _writing = self.lock_writer(state)?;
        let mut accepted = 0;
        while accepted < data.len() {
            let end = (accepted + WRITE_CHUNK_BYTES).min(data.len());
            match self.try_write(state, &data[accepted..end]) {
                Ok(0) => std::thread::sleep(RETRY_DELAY),
                Ok(written) => accepted += written,
                Err(error) if accepted > 0 => {
                    return Err(format!(
                        "{error} The PTY accepted {accepted} of {} bytes.",
                        data.len()
                    ));
                }
                Err(error) => return Err(error),
            }
        }
        Ok(())
    }
}
