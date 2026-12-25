//! Linux PTY ownership is an OS session plus a captured process start time and TTY.
//! Commands can leave that OS session deliberately; this is lifecycle management, not confinement.
use self::output::{PtyOutput, BUFFER_SIZE};
use super::super::workspace_registry::{
    active_workspace_generation, current_workspace_binding_is_current,
};
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::{
    collections::HashMap,
    fs,
    os::fd::{AsRawFd, FromRawFd, OwnedFd},
    os::unix::fs::PermissionsExt,
    path::{Component, Path},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
#[path = "linux_output.rs"]
mod output;

const INPUT_LIMIT: usize = 4096;
const MAX_SESSIONS: usize = 8;
const MAX_LAUNCH_IDS: usize = 65_536;
static NEXT_ID: AtomicU64 = AtomicU64::new(1);
fn validate_launch_uuid(value: &str) -> Result<(), String> {
    let id = uuid::Uuid::parse_str(value).map_err(|_| "Invalid terminal launch identity.")?;
    if id.to_string() != value
        || id.get_version_num() != 4
        || id.get_variant() != uuid::Variant::RFC4122
    {
        return Err("Invalid terminal launch identity.".into());
    }
    Ok(())
}
fn launch_session_id(launch_id: Option<&str>) -> Result<String, String> {
    match launch_id {
        None => Ok(format!(
            "terminal-{}-{}",
            std::process::id(),
            NEXT_ID.fetch_add(1, Ordering::Relaxed)
        )),
        Some(value) => {
            validate_launch_uuid(value)?;
            Ok(format!("terminal-launch-{value}"))
        }
    }
}
#[derive(Clone, Default)]
pub(super) struct Sessions(Arc<Mutex<Registry>>);
#[derive(Default)]
struct Registry {
    sessions: HashMap<String, Arc<Session>>,
    used_launch_ids: HashMap<String, Option<String>>,
    owner: Option<(CurrentWorkspaceBinding, Context)>,
    harnesses: harness::HarnessCatalog,
}
impl Registry {
    fn require_owner(
        &self,
        binding: &CurrentWorkspaceBinding,
        context: &Context,
    ) -> Result<(), String> {
        if self.owner.as_ref().is_some_and(|(root, owner)| root == binding && owner == context) {
            return Ok(());
        }
        Err("The terminal renderer authority is stale. Refresh the terminal provider.".into())
    }

    fn launch_executable(
        &self,
        binding: &CurrentWorkspaceBinding,
        request: &StartRequest,
    ) -> Result<String, String> {
        match (
            request.harness,
            request.shell.as_deref(),
            request.harness_discovery_id.as_deref(),
        ) {
            (Some(kind), None, Some(id)) => self.harnesses.resolve(
                kind,
                id,
                &binding.canonical_root,
                &std::env::var_os("PATH").unwrap_or_default(),
            ),
            (Some(_), Some(_), _) => Err("Choose a shell or an agent harness.".into()),
            (Some(_), None, None) => Err("Refresh agents before starting an agent harness.".into()),
            (None, _, Some(_)) => Err("A shell launch cannot select an agent executable.".into()),
            (None, Some(path), None) => shell_path(path),
            (None, None, None) => default_shell(),
        }
    }
}
fn reserve_session_id(
    registry: &mut Registry,
    id: &str,
    tracked: bool,
    recovery_id: Option<&str>,
) -> Result<(), String> {
    if registry.sessions.contains_key(id) || registry.used_launch_ids.contains_key(id) {
        return Err("This terminal launch identity is already in use.".into());
    }
    if tracked {
        if registry.used_launch_ids.len() >= MAX_LAUNCH_IDS {
            return Err("Reopen the workspace to renew terminal launch authority.".into());
        }
        registry.used_launch_ids.insert(id.into(), recovery_id.map(str::to_owned));
    }
    Ok(())
}
struct Session {
    binding: CurrentWorkspaceBinding,
    context: Mutex<Context>,
    id: String,
    shell: String,
    harness: Option<super::TerminalHarness>,
    _configuration_directory: Option<session_directory::PrivateSessionDirectory>,
    cwd: String,
    owner: ProcessIdentity,
    runtime: Mutex<RuntimeState>,
    stopping: Mutex<()>,
    cancelled: AtomicBool,
}
struct RuntimeState {
    master: Option<Box<dyn MasterPty + Send>>,
    child: Box<dyn Child + Send + Sync>,
    output: PtyOutput,
    cols: u16,
    rows: u16,
    state: String,
    exit_observed: bool,
    exit_code: Option<u32>,
    error: Option<String>,
}
#[derive(Clone, Debug, PartialEq, Eq)]
struct ProcessIdentity {
    pid: i32,
    start: u64,
    session: i32,
    tty: i64,
    state: char,
}
fn process_identity(pid: i32) -> Option<ProcessIdentity> {
    let stat = fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    let tail = stat.rsplit_once(')')?.1;
    let fields: Vec<_> = tail.split_whitespace().collect();
    Some(ProcessIdentity {
        pid,
        state: fields.first()?.chars().next()?,
        session: fields.get(3)?.parse().ok()?,
        tty: fields.get(4)?.parse().ok()?,
        start: fields.get(19)?.parse().ok()?,
    })
}
fn same_owner(owner: &ProcessIdentity, member: &ProcessIdentity) -> bool {
    member.session == owner.pid && (member.tty == owner.tty || member.tty == 0) && owner.tty != 0
}
fn members(owner: &ProcessIdentity) -> Vec<ProcessIdentity> {
    if process_identity(owner.pid).is_some_and(|current| current.start != owner.start) {
        return Vec::new();
    }
    let Ok(entries) = fs::read_dir("/proc") else {
        return Vec::new();
    };
    entries
        .filter_map(Result::ok)
        .filter_map(|entry| entry.file_name().to_str()?.parse::<i32>().ok())
        .filter_map(process_identity)
        .filter(|member| same_owner(owner, member) && member.state != 'Z')
        .collect()
}
fn process_handle(pid: i32) -> Result<OwnedFd, String> {
    let fd = unsafe { libc::syscall(libc::SYS_pidfd_open, pid, 0) };
    if fd < 0 {
        return Err("Linux process handles are unavailable for terminal cleanup.".into());
    }
    Ok(unsafe { OwnedFd::from_raw_fd(fd as i32) })
}
pub(super) fn process_handles_available() -> bool {
    process_handle(std::process::id() as i32).is_ok()
}
fn signal(owner: &ProcessIdentity, member: &ProcessIdentity, sig: i32) -> Result<(), String> {
    // Pin the target before rechecking identity. pidfd_send_signal cannot hit a
    // replacement process if the original exits between the check and signal.
    let handle = match process_handle(member.pid) {
        Ok(handle) => handle,
        Err(_) if process_identity(member.pid).is_none() => return Ok(()),
        Err(error) => return Err(error),
    };
    if process_identity(member.pid)
        .is_some_and(|now| now.start == member.start && same_owner(owner, &now))
    {
        let result = unsafe {
            libc::syscall(
                libc::SYS_pidfd_send_signal,
                handle.as_raw_fd(),
                sig,
                std::ptr::null::<libc::siginfo_t>(),
                0,
            )
        };
        if result < 0 && std::io::Error::last_os_error().raw_os_error() != Some(libc::ESRCH) {
            return Err("Cannot signal a process in the owned terminal session.".into());
        }
    }
    Ok(())
}
fn wait_for_processes(
    owner: &ProcessIdentity,
    duration: Duration,
    include: impl Fn(&ProcessIdentity) -> bool,
    drain_output: &mut impl FnMut(),
) {
    let deadline = Instant::now() + duration;
    while Instant::now() < deadline {
        drain_output();
        if !members(owner).iter().any(&include) {
            return;
        }
        thread::sleep(Duration::from_millis(10));
    }
}

fn cleanup(owner: &ProcessIdentity, mut drain_output: impl FnMut()) -> Result<(), String> {
    // Let the interactive shell reap foreground/background children before stopping the shell.
    for member in members(owner).into_iter().filter(|p| p.pid != owner.pid) {
        signal(owner, &member, libc::SIGTERM)?;
        signal(owner, &member, libc::SIGCONT)?;
    }
    wait_for_processes(
        owner,
        Duration::from_millis(200),
        |p| p.pid != owner.pid,
        &mut drain_output,
    );
    for member in members(owner) {
        signal(owner, &member, libc::SIGTERM)?;
        signal(owner, &member, libc::SIGCONT)?;
    }
    wait_for_processes(
        owner,
        Duration::from_millis(500),
        |_| true,
        &mut drain_output,
    );
    for member in members(owner) {
        signal(owner, &member, libc::SIGKILL)?;
    }
    wait_for_processes(
        owner,
        Duration::from_millis(500),
        |_| true,
        &mut drain_output,
    );
    if members(owner).is_empty() {
        Ok(())
    } else {
        Err("Some processes in the terminal OS session could not be stopped.".into())
    }
}
fn shell_path(path: &str) -> Result<String, String> {
    if path.len() > 4096 || !Path::new(path).is_absolute() {
        return Err("Choose an absolute executable shell path.".into());
    }
    let canonical = Path::new(path)
        .canonicalize()
        .map_err(|_| "The selected shell is unavailable.")?;
    let metadata = canonical
        .metadata()
        .map_err(|_| "The selected shell is unavailable.")?;
    if !metadata.is_file() || metadata.permissions().mode() & 0o111 == 0 {
        return Err("The selected shell is not executable.".into());
    }
    canonical
        .to_str()
        .map(str::to_owned)
        .ok_or_else(|| "The selected shell path is not UTF-8.".into())
}
pub(super) fn default_shell() -> Result<String, String> {
    std::env::var("SHELL")
        .ok()
        .into_iter()
        .chain(["/bin/bash".into(), "/bin/sh".into()])
        .find_map(|path| shell_path(&path).ok())
        .ok_or_else(|| "No executable shell is available.".into())
}
fn size(cols: u16, rows: u16) -> Result<PtySize, String> {
    if !(2..=1000).contains(&cols) || !(1..=1000).contains(&rows) {
        return Err("Terminal dimensions are outside the supported range.".into());
    }
    Ok(PtySize {
        cols,
        rows,
        pixel_width: 0,
        pixel_height: 0,
    })
}
impl Session {
    fn current_context(&self) -> Result<Context, String> {
        self.context
            .lock()
            .map(|ctx| ctx.clone())
            .map_err(|_| "Terminal session context is unavailable.".into())
    }
    fn rebind_context(&self, next: Context) -> Result<(), String> {
        let mut ctx = self
            .context
            .lock()
            .map_err(|_| "Terminal session context is unavailable.")?;
        *ctx = next;
        Ok(())
    }
    fn snapshot(&self, cursor: u64) -> Result<Snapshot, String> {
        let context = self.current_context()?;
        let state = self
            .runtime
            .lock()
            .map_err(|_| "Terminal state is unavailable.")?;
        let output = state.output.chunk_at(cursor)?;
        Ok(Snapshot {
            workspace_id: context.workspace_id,
            generation: context.generation,
            client_id: context.client_id,
            session_id: self.id.clone(),
            state: state.state.clone(),
            pid: self.owner.pid as u32,
            shell: self.shell.clone(),
            harness: self.harness,
            cwd: self.cwd.clone(),
            cols: state.cols,
            rows: state.rows,
            data_base64: output.data_base64,
            first_cursor: output.first_cursor,
            next_cursor: output.next_cursor,
            end_cursor: output.end_cursor,
            reset: output.reset,
            exit_code: state.exit_code,
            error: state.error.clone(),
        })
    }
    fn stop(&self) -> Result<(), String> {
        let _stop = self
            .stopping
            .lock()
            .map_err(|_| "Terminal stop state is unavailable.")?;
        let was_running = {
            let runtime = self
                .runtime
                .lock()
                .map_err(|_| "Terminal state is unavailable.")?;
            self.cancelled.store(true, Ordering::Release);
            runtime.state == "running"
        };
        // After cancellation, Stop owns the PTY reader. Keep draining while a
        // signalled process can still write, so exit handlers can finish.
        let mut bytes = [0; BUFFER_SIZE];
        let mut output_failed = false;
        let result = cleanup(&self.owner, || {
            if let Ok(mut runtime) = self.runtime.lock() {
                output_failed |= runtime.output.drain(&mut bytes).is_err();
            }
        });
        let mut runtime = self
            .runtime
            .lock()
            .map_err(|_| "Terminal state is unavailable.")?;
        let reap_deadline = Instant::now() + Duration::from_millis(500);
        loop {
            match runtime.child.try_wait() {
                Ok(Some(status)) => {
                    runtime.exit_code = Some(status.exit_code());
                    break;
                }
                Ok(None) if Instant::now() < reap_deadline => {
                    output_failed |= runtime.output.drain(&mut bytes).is_err();
                    thread::sleep(Duration::from_millis(5));
                }
                Ok(None) => {
                    runtime.error =
                        Some("The shell has not exited; process cleanup is incomplete.".into());
                    runtime.state = "failed".into();
                    break;
                }
                Err(_) => {
                    runtime.error = Some("The shell exit status is unavailable.".into());
                    runtime.state = "failed".into();
                    break;
                }
            }
        }
        if (runtime.output.close(&mut bytes).is_err() || output_failed) && runtime.error.is_none() {
            runtime.error = Some("Cannot read the terminal's final output.".into());
            runtime.state = "failed".into();
        }
        runtime.master.take();
        if (was_running || runtime.state == "running") && runtime.error.is_none() {
            runtime.state = if result.is_err() {
                "failed"
            } else if runtime.exit_observed {
                "exited"
            } else {
                "stopped"
            }
            .into();
        }
        if let Err(error) = &result {
            runtime.error = Some(error.clone());
            runtime.state = "failed".into();
        }
        result?;
        if runtime.state == "failed" {
            return Err(runtime
                .error
                .clone()
                .unwrap_or_else(|| "Terminal cleanup failed.".into()));
        }
        Ok(())
    }
}
impl Sessions {
    pub(super) fn resolve_harness(
        &self,
        binding: &CurrentWorkspaceBinding,
        context: &Context,
        kind: TerminalHarness,
        discovery_id: &str,
    ) -> Result<String, String> {
        let registry = self.0.lock().map_err(|_| "Terminal sessions are unavailable.")?;
        registry.require_owner(binding, context)?;
        registry.harnesses.resolve(
            kind, discovery_id, &binding.canonical_root,
            &std::env::var_os("PATH").unwrap_or_default(),
        )
    }

    pub(super) fn require_owner(
        &self,
        binding: &CurrentWorkspaceBinding,
        context: &Context,
    ) -> Result<(), String> {
        let registry = self.0.lock().map_err(|_| "Terminal sessions are unavailable.")?;
        registry.require_owner(binding, context)
    }

    pub(super) fn discover_harnesses(
        &self,
        binding: &CurrentWorkspaceBinding,
        context: &Context,
    ) -> Result<Vec<HarnessCapability>, String> {
        let mut registry = self.0.lock().map_err(|_| "Terminal sessions are unavailable.")?;
        registry.require_owner(binding, context)?;
        registry.harnesses.refresh(
            &binding.canonical_root,
            &std::env::var_os("PATH").unwrap_or_default(),
        )
    }

    pub(super) fn claim(
        &self,
        binding: CurrentWorkspaceBinding,
        context: &Context,
    ) -> Result<(), String> {
        let mut registry = self
            .0
            .lock()
            .map_err(|_| "Terminal sessions are unavailable.")?;
        if registry
            .owner
            .as_ref()
            .is_some_and(|(root, owner)| *root == binding && owner == context)
        {
            return Ok(());
        }
        for session in registry.sessions.values() {
            session.stop()?;
        }
        registry.sessions.clear();
        registry.used_launch_ids.clear();
        registry.harnesses.clear();
        registry.owner = Some((binding, context.clone()));
        Ok(())
    }

    pub(super) fn reattach(
        &self,
        binding: CurrentWorkspaceBinding,
        context: &Context,
    ) -> Result<Vec<Snapshot>, String> {
        let mut registry = self
            .0
            .lock()
            .map_err(|_| "Terminal sessions are unavailable.")?;
        let same_workspace = registry
            .owner
            .as_ref()
            .is_some_and(|(root, _)| *root == binding);
        if !same_workspace {
            for session in registry.sessions.values() {
                session.stop()?;
            }
            registry.sessions.clear();
            registry.used_launch_ids.clear();
            registry.harnesses.clear();
            registry.owner = Some((binding, context.clone()));
            return Ok(Vec::new());
        }
        let already_owner = registry
            .owner
            .as_ref()
            .is_some_and(|(root, owner)| *root == binding && owner == context);
        registry.owner = Some((binding.clone(), context.clone()));
        let mut ids: Vec<String> = registry.sessions.keys().cloned().collect();
        ids.sort();
        let mut snapshots = Vec::with_capacity(ids.len());
        for id in ids {
            let Some(session) = registry.sessions.get(&id) else {
                continue;
            };
            if session.binding != binding {
                continue;
            }
            if !already_owner {
                session.rebind_context(context.clone())?;
            }
            let mut snap = session.snapshot(0)?;
            snap.reset = true;
            snapshots.push(snap);
        }
        Ok(snapshots)
    }

    pub(super) fn start(
        &self,
        binding: CurrentWorkspaceBinding,
        request: StartRequest,
    ) -> Result<Snapshot, String> {
        if !request.trusted {
            return Err("Trust this workspace before starting a terminal process.".into());
        }
        if request.context.generation == 0
            || request.context.generation > 9_007_199_254_740_991
            || request.context.workspace_id != binding.workspace_id
        {
            return Err("Terminal workspace authority is invalid.".into());
        }
        if !process_handles_available() {
            return Err("This Linux host cannot safely signal owned terminal processes.".into());
        }
        let dimensions = size(request.cols, request.rows)?;
        if request.cwd.len() > 4096
            || Path::new(&request.cwd)
                .components()
                .any(|c| !matches!(c, Component::Normal(_) | Component::CurDir))
        {
            return Err("Choose a directory inside the workspace.".into());
        }
        let cwd = binding
            .canonical_root
            .join(&request.cwd)
            .canonicalize()
            .map_err(|_| "The terminal directory is unavailable.")?;
        if !cwd.starts_with(&binding.canonical_root) || !cwd.is_dir() {
            return Err("Choose a directory inside the workspace.".into());
        }
        let cwd_text = cwd
            .to_str()
            .ok_or("The terminal directory is not UTF-8.")?
            .to_owned();
        let mut sessions = self
            .0
            .lock()
            .map_err(|_| "Terminal sessions are unavailable.")?;
        sessions.require_owner(&binding, &request.context)?;
        if sessions.sessions.len() >= MAX_SESSIONS {
            return Err(
                "Close a terminal before opening another; at most eight sessions are retained."
                    .into(),
            );
        }
        if let Some(recovery_id) = request.recovery_id.as_deref() {
            validate_launch_uuid(recovery_id)?;
            if request.launch_id.as_deref().is_none_or(|id| id == recovery_id) {
                return Err("Invalid terminal launch recovery identity.".into());
            }
        }
        let id = launch_session_id(request.launch_id.as_deref())?;
        let shell = sessions.launch_executable(&binding, &request)?;
        reserve_session_id(
            &mut sessions,
            &id,
            request.launch_id.is_some(),
            request.recovery_id.as_deref(),
        )?;
        let mut command = CommandBuilder::new(&shell);
        let configuration_directory = match request.harness {
            Some(harness) => harness.configure(
                &mut command,
                request.local_model.as_ref(),
                &binding.canonical_root,
            )?,
            None if request.local_model.is_none() => {
                command.arg("-i");
                None
            }
            None => return Err("Select an agent harness before configuring a local model.".into()),
        };
        let pair = native_pty_system()
            .openpty(dimensions)
            .map_err(|_| "Cannot open a native PTY.")?;
        command.cwd(&cwd);
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        let mut child = pair
            .slave
            .spawn_command(command)
            .map_err(|_| "Cannot start the selected terminal program.")?;
        drop(pair.slave);
        let setup = (|| {
            let pid = child
                .process_id()
                .ok_or("The terminal process identity is unavailable.")? as i32;
            let deadline = Instant::now() + Duration::from_millis(300);
            let owner = loop {
                if let Some(owner) =
                    process_identity(pid).filter(|p| p.session == pid && p.tty != 0)
                {
                    break owner;
                }
                if Instant::now() >= deadline {
                    return Err("The terminal program did not create an owned OS session.");
                }
                thread::sleep(Duration::from_millis(5));
            };
            let reader = super::super::pty_io::nonblocking_reader(&*pair.master)
                .map_err(|_| "Cannot configure the nonblocking terminal transport.")?;
            Ok((owner, reader))
        })();
        let (owner, reader) = match setup {
            Ok(values) => values,
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error.into());
            }
        };
        let session = Arc::new(Session {
            binding,
            context: Mutex::new(request.context),
            id: id.clone(),
            shell,
            harness: request.harness,
            _configuration_directory: configuration_directory,
            cwd: cwd_text,
            owner,
            runtime: Mutex::new(RuntimeState {
                master: Some(pair.master),
                child,
                output: PtyOutput::new(reader),
                cols: request.cols,
                rows: request.rows,
                state: "running".into(),
                exit_observed: false,
                exit_code: None,
                error: None,
            }),
            stopping: Mutex::new(()),
            cancelled: AtomicBool::new(false),
        });
        sessions.sessions.insert(id, session.clone());
        let background = session.clone();
        thread::spawn(move || monitor(background));
        session.snapshot(0)
    }
    pub(super) fn cancel_launch(
        &self,
        binding: &CurrentWorkspaceBinding,
        request: &CancelLaunchRequest,
    ) -> Result<(), String> {
        let id = launch_session_id(Some(&request.launch_id))?;
        validate_launch_uuid(&request.recovery_id)?;
        if request.launch_id == request.recovery_id {
            return Err("Invalid terminal launch recovery identity.".into());
        }
        let mut registry = self.0.lock().map_err(|_| "Terminal sessions are unavailable.")?;
        if !registry.owner.as_ref().is_some_and(|(root, owner)| root == binding && owner == &request.context) {
            return Err("The terminal renderer authority is stale. Refresh the terminal provider.".into());
        }
        match registry.used_launch_ids.get(&id) {
            Some(Some(recovery)) if recovery == &request.recovery_id => {}
            Some(_) => return Err("Terminal launch recovery is unavailable.".into()),
            None => reserve_session_id(&mut registry, &id, true, Some(&request.recovery_id))?,
        }
        if let Some(session) = registry.sessions.get(&id) {
            if session.binding != *binding || session.current_context()? != request.context {
                return Err("Terminal launch recovery is unavailable.".into());
            }
            session.stop()?;
            registry.sessions.remove(&id);
        }
        Ok(())
    }
    fn get(
        &self,
        binding: &CurrentWorkspaceBinding,
        request: &SessionRequest,
    ) -> Result<Arc<Session>, String> {
        let sessions = self
            .0
            .lock()
            .map_err(|_| "Terminal sessions are unavailable.")?;
        let session = sessions
            .sessions
            .get(&request.session_id)
            .ok_or("This terminal session is unavailable.")?;
        let session_context = session.current_context()?;
        if session.binding != *binding
            || session_context.workspace_id != request.context.workspace_id
            || session_context != request.context
        {
            return Err("The terminal request belongs to a stale workspace session.".into());
        }
        Ok(session.clone())
    }
    #[cfg(test)]
    fn read(
        &self,
        binding: &CurrentWorkspaceBinding,
        request: &SessionRequest,
    ) -> Result<Snapshot, String> {
        self.get(binding, request)?.snapshot(request.cursor)
    }
    pub(super) fn read_authorized(
        &self,
        request: &SessionRequest,
        mut authorize: impl FnMut() -> Result<CurrentWorkspaceBinding, String>,
    ) -> Result<Snapshot, String> {
        let (binding, generation, session) = with_root_activation(|| {
            let binding = authorize()?;
            let generation = active_workspace_generation();
            let session = self.get(&binding, request)?;
            Ok((binding, generation, session))
        })?;
        let snapshot = session.snapshot(request.cursor);
        with_root_activation(|| {
            if authorize()? != binding
                || active_workspace_generation() != generation
                || !Arc::ptr_eq(&self.get(&binding, request)?, &session)
            {
                return Err("The terminal request belongs to a stale workspace session.".into());
            }
            Ok(())
        })?;
        snapshot
    }
    pub(super) fn write(
        &self,
        binding: &CurrentWorkspaceBinding,
        request: &WriteRequest,
    ) -> Result<WriteResult, String> {
        if request.data_base64.len() > INPUT_LIMIT.div_ceil(3) * 4 {
            return Err("Terminal input exceeds the 4096-byte transport limit.".into());
        }
        let bytes = STANDARD
            .decode(&request.data_base64)
            .map_err(|_| "Terminal input is not valid Base64.")?;
        if bytes.is_empty() || bytes.len() > INPUT_LIMIT {
            return Err("Terminal input must contain between one and 4096 bytes.".into());
        }
        let session = self.get(binding, &request.session)?;
        let runtime = session
            .runtime
            .lock()
            .map_err(|_| "Terminal state is unavailable.")?;
        if session.cancelled.load(Ordering::Acquire) || runtime.state != "running" {
            return Err("This terminal is no longer running.".into());
        }
        let fd = runtime
            .master
            .as_ref()
            .and_then(|m| m.as_raw_fd())
            .ok_or("The terminal input is unavailable.")?;
        let accepted = unsafe { libc::write(fd, bytes.as_ptr().cast(), bytes.len()) };
        let accepted_bytes = if accepted < 0 {
            let error = std::io::Error::last_os_error();
            if matches!(
                error.kind(),
                std::io::ErrorKind::WouldBlock | std::io::ErrorKind::Interrupted
            ) {
                0
            } else {
                return Err("Cannot write to the terminal process.".into());
            }
        } else {
            accepted as usize
        };
        let session_context = session.current_context()?;
        Ok(WriteResult {
            workspace_id: session_context.workspace_id,
            generation: session_context.generation,
            client_id: session_context.client_id,
            session_id: session.id.clone(),
            accepted_bytes,
        })
    }
    pub(super) fn resize(
        &self,
        binding: &CurrentWorkspaceBinding,
        request: &ResizeRequest,
    ) -> Result<Snapshot, String> {
        let dimensions = size(request.cols, request.rows)?;
        let session = self.get(binding, &request.session)?;
        {
            let mut runtime = session
                .runtime
                .lock()
                .map_err(|_| "Terminal state is unavailable.")?;
            if session.cancelled.load(Ordering::Acquire) || runtime.state != "running" {
                return Err("This terminal is no longer running.".into());
            }
            runtime
                .master
                .as_ref()
                .ok_or("The terminal is unavailable.")?
                .resize(dimensions)
                .map_err(|_| "Cannot resize the native PTY.")?;
            runtime.cols = request.cols;
            runtime.rows = request.rows;
        }
        session.snapshot(request.session.cursor)
    }
    pub(super) fn stop(
        &self,
        binding: &CurrentWorkspaceBinding,
        request: &SessionRequest,
    ) -> Result<Snapshot, String> {
        let session = self.get(binding, request)?;
        session.stop()?;
        session.snapshot(request.cursor)
    }
    pub(super) fn close(
        &self,
        binding: &CurrentWorkspaceBinding,
        request: &SessionRequest,
    ) -> Result<(), String> {
        let session = self.get(binding, request)?;
        session.stop()?;
        self.0
            .lock()
            .map_err(|_| "Terminal sessions are unavailable.")?
            .sessions
            .remove(&request.session_id);
        Ok(())
    }
    pub(super) fn shutdown_all(&self) {
        let sessions = match self.0.lock() {
            Ok(mut sessions) => {
                sessions.owner = None;
                sessions.used_launch_ids.clear();
                sessions.harnesses.clear();
                std::mem::take(&mut sessions.sessions)
            }
            Err(_) => return,
        };
        for session in sessions.into_values() {
            let _ = session.stop();
        }
    }
}
fn monitor(session: Arc<Session>) {
    let mut bytes = [0_u8; BUFFER_SIZE];
    let mut last_authority_check = Instant::now();
    loop {
        if session.cancelled.load(Ordering::Acquire) {
            break;
        }
        if last_authority_check.elapsed() > Duration::from_millis(250) {
            if !current_workspace_binding_is_current(&session.binding) {
                let _ = session.stop();
                break;
            }
            last_authority_check = Instant::now();
        }
        let mut runtime = match session.runtime.lock() {
            Ok(state) => state,
            Err(_) => break,
        };
        if session.cancelled.load(Ordering::Acquire) {
            break;
        }
        let count = match runtime.output.read(&mut bytes) {
            Ok(count) => count,
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => 0,
            Err(_) => {
                runtime.error = Some("Cannot read native terminal output.".into());
                runtime.state = "failed".into();
                drop(runtime);
                let _ = session.stop();
                break;
            }
        };
        match runtime.child.try_wait() {
            Ok(Some(_)) => {
                // Readers finish at the final cursor when they see an exited
                // session. Publish that state only after the drain in Stop.
                runtime.exit_observed = true;
                drop(runtime);
                let _ = session.stop();
                break;
            }
            Ok(None) => {}
            Err(_) => {
                runtime.error = Some("The shell exit status is unavailable.".into());
                runtime.state = "failed".into();
                drop(runtime);
                let _ = session.stop();
                break;
            }
        }
        drop(runtime);
        if count == 0 {
            thread::sleep(Duration::from_millis(15));
        }
    }
}

#[cfg(test)]
#[path = "linux_read_tests.rs"]
mod read_tests;

#[cfg(test)]
mod tests {
    use super::output::READ_LIMIT;
    use super::*;
    pub(super) struct Fixture {
        pub(super) root: std::path::PathBuf,
        pub(super) registry: std::path::PathBuf,
        pub(super) binding: CurrentWorkspaceBinding,
        pub(super) sessions: Sessions,
        /// These tests advance the process-wide workspace generation, so they hold the shared
        /// test environment lock for their whole duration.
        _environment: crate::test_environment::EnvironmentGuard<'static>,
    }
    impl Fixture {
        pub(super) fn new() -> Self {
            let root = std::env::temp_dir().join(format!(
                "ide-pty-{}-{}",
                std::process::id(),
                NEXT_ID.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(root.join("nested")).unwrap();
            let registry = root.join("registry.json");
            fs::write(&registry, serde_json::to_vec(&serde_json::json!({"version":1,"currentWorkspaceId":"pty","workspaces":[{"id":"pty","name":"PTY","rootPath":root}]})).unwrap()).unwrap();
            let binding = current_workspace_binding_at(&root, &registry).unwrap();
            let sessions = Sessions::default();
            sessions
                .claim(
                    binding.clone(),
                    &Context {
                        workspace_id: "pty".into(),
                        generation: 1,
                        client_id: "test-client".into(),
                    },
                )
                .unwrap();
            Self {
                root,
                registry,
                binding,
                sessions,
                _environment: crate::test_environment::environment_lock(),
            }
        }
        pub(super) fn request(&self, id: &str) -> SessionRequest {
            SessionRequest {
                context: Context {
                    workspace_id: "pty".into(),
                    generation: 1,
                    client_id: "test-client".into(),
                },
                session_id: id.into(),
                cursor: 0,
            }
        }
        pub(super) fn start(&self) -> Snapshot {
            self.sessions
                .start(
                    self.binding.clone(),
                    StartRequest {
                        context: Context {
                            workspace_id: "pty".into(),
                            generation: 1,
                            client_id: "test-client".into(),
                        },
                        trusted: true,
                        cwd: ".".into(),
                        shell: Some("/bin/bash".into()),
                        harness: None,
                        harness_discovery_id: None,
                        local_model: None,
                        launch_id: None,
                        recovery_id: None,
                        cols: 91,
                        rows: 27,
                    },
                )
                .unwrap()
        }
        fn input(&self, id: &str, text: &str) {
            let mut bytes = text.as_bytes();
            let deadline = Instant::now() + Duration::from_secs(5);
            while !bytes.is_empty() {
                assert!(Instant::now() < deadline, "terminal input deadline");
                let n = self
                    .sessions
                    .write(
                        &self.binding,
                        &WriteRequest {
                            session: self.request(id),
                            data_base64: STANDARD.encode(&bytes[..bytes.len().min(INPUT_LIMIT)]),
                        },
                    )
                    .unwrap()
                    .accepted_bytes;
                bytes = &bytes[n..];
                if n == 0 {
                    thread::sleep(Duration::from_millis(10));
                }
            }
        }
        fn wait_text(&self, id: &str, expected: &str) -> String {
            let deadline = Instant::now() + Duration::from_secs(15);
            let mut cursor = 0;
            let mut output = Vec::new();
            loop {
                let mut request = self.request(id);
                request.cursor = cursor;
                let snapshot = self.sessions.read(&self.binding, &request).unwrap();
                cursor = snapshot.next_cursor;
                output.extend(STANDARD.decode(snapshot.data_base64).unwrap());
                let text = String::from_utf8_lossy(&output).into_owned();
                if text.contains(expected) {
                    return text;
                }
                assert!(Instant::now() < deadline, "missing {expected:?}: {text}");
                thread::sleep(Duration::from_millis(15));
            }
        }
        fn pid(&self, name: &str) -> i32 {
            let deadline = Instant::now() + Duration::from_secs(5);
            loop {
                if let Ok(text) = fs::read_to_string(self.root.join(name)) {
                    if let Ok(pid) = text.trim().parse() {
                        return pid;
                    }
                }
                assert!(Instant::now() < deadline, "missing PID {name}");
                thread::sleep(Duration::from_millis(10));
            }
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            self.sessions.shutdown_all();
            let _ = fs::remove_dir_all(&self.root);
        }
    }
    fn gone(pid: i32) {
        let deadline = Instant::now() + Duration::from_secs(3);
        while process_identity(pid).is_some() {
            assert!(
                Instant::now() < deadline,
                "owned process {pid} survived: {:?}",
                process_identity(pid)
            );
            thread::sleep(Duration::from_millis(10));
        }
    }
    #[test]
    fn explicit_stop_retains_a_term_handler_output_larger_than_the_pty_buffer() {
        let fixture = Fixture::new();
        let running = fixture.start();
        fixture.input(
            &running.session_id,
            concat!(
                "stty -echo; trap 'read -r -t 0.1 unused || :; ",
                "printf \"BEGIN_%s\\n\" FINAL; printf \"%98304s\" \"\"; ",
                "printf \"\\nEND_%s\\n\" FINAL; exit 37' TERM; ",
                "printf 'STOP_%s\\n' READY; while :; do read -r unused || break; done\n",
            ),
        );
        fixture.wait_text(&running.session_id, "STOP_READY");

        let mut request = fixture.request(&running.session_id);
        let mut output = fixture.sessions.stop(&fixture.binding, &request).unwrap();
        assert_eq!(output.state, "stopped");
        assert_eq!(output.exit_code, Some(37), "the TERM handler did not finish");
        let end = output.end_cursor;
        let mut retained = Vec::new();
        loop {
            retained.extend(STANDARD.decode(&output.data_base64).unwrap());
            if output.next_cursor == end {
                break;
            }
            assert!(output.next_cursor > request.cursor && output.next_cursor < end);
            request.cursor = output.next_cursor;
            output = fixture.sessions.read(&fixture.binding, &request).unwrap();
            assert_eq!(output.end_cursor, end);
        }
        let text = String::from_utf8_lossy(&retained);
        let (_, final_output) = text.split_once("BEGIN_FINAL\r\n").unwrap();
        let (payload, tail) = final_output.split_once("\r\n").unwrap();
        assert_eq!(payload.len(), 98_304);
        assert!(payload.bytes().all(|byte| byte == b' '));
        assert_eq!(tail, "END_FINAL\r\n");
        gone(running.pid as i32);
    }

    #[test]
    fn natural_exit_publishes_the_final_cursor_after_draining_owned_jobs() {
        let fixture = Fixture::new();
        let running = fixture.start();
        fs::write(
            fixture.root.join("exit-worker.sh"),
            concat!(
                "trap 'sleep 0.12; printf \"CHILD_%s\\n\" COMPLETE; exit 0' TERM\n",
                "printf '%s\\n' \"$$\" > exit-worker.pid\n",
                "printf 'CHILD_%s\\n' READY\n",
                "while :; do sleep 0.04; done\n",
            ),
        )
        .unwrap();
        fixture.input(
            &running.session_id,
            "stty -echo; /bin/bash ./exit-worker.sh & disown -h\n",
        );
        fixture.wait_text(&running.session_id, "CHILD_READY");
        let worker = fixture.pid("exit-worker.pid");
        fixture.input(&running.session_id, "exit 7\n");

        let request = fixture.request(&running.session_id);
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            let result = fixture.sessions.read(&fixture.binding, &request).unwrap();
            if result.state == "exited" {
                assert_eq!(result.exit_code, Some(7));
                let bytes = STANDARD.decode(result.data_base64).unwrap();
                assert!(String::from_utf8_lossy(&bytes).contains("CHILD_COMPLETE"));
                assert_eq!(result.next_cursor, result.end_cursor);
                break;
            }
            assert!(Instant::now() < deadline, "terminal did not report exit");
            thread::sleep(Duration::from_millis(5));
        }
        gone(running.pid as i32);
        gone(worker);
    }

    #[test]
    fn refuses_untrusted_shell_outside_paths_and_invalid_dimensions_before_spawning() {
        let fixture = Fixture::new();
        for (trusted, cwd, cols) in [
            (false, ".", 80),
            (true, "../", 80),
            (true, "/tmp", 80),
            (true, ".", 0),
        ] {
            assert!(fixture
                .sessions
                .start(
                    fixture.binding.clone(),
                    StartRequest {
                        context: Context {
                            workspace_id: "pty".into(),
                            generation: 1,
                            client_id: "test-client".into()
                        },
                        trusted,
                        cwd: cwd.into(),
                        shell: Some("/bin/bash".into()),
                        harness: None,
                        harness_discovery_id: None,
                        local_model: None,
                        launch_id: None,
                        recovery_id: None,
                        cols,
                        rows: 24
                    }
                )
                .is_err());
        }
        assert!(fixture.sessions.0.lock().unwrap().sessions.is_empty());
    }
    #[test]
    fn process_ownership_requires_the_original_session_and_original_or_revoked_terminal() {
        let owner = ProcessIdentity {
            pid: 42,
            start: 91,
            session: 42,
            tty: 1234,
            state: 'S',
        };
        let mut member = owner.clone();
        member.pid = 43;
        assert!(same_owner(&owner, &member));
        member.session = 99;
        assert!(!same_owner(&owner, &member));
        member.session = 42;
        member.tty = 5678;
        assert!(!same_owner(&owner, &member));
        member.tty = 0;
        assert!(same_owner(&owner, &member));
    }
    #[test]
    fn native_requests_have_closed_nested_contexts() {
        let valid = serde_json::json!({"context":{"workspaceId":"pty","generation":1,"clientId":"test-client"},"trusted":true,"cwd":".","shell":null,"cols":80,"rows":24});
        assert!(serde_json::from_value::<StartRequest>(valid.clone()).is_ok());
        let mut identified = valid.clone();
        identified["launchId"] = "00000000-0000-4000-8000-000000000001".into();
        identified["recoveryId"] = "00000000-0000-4000-8000-000000000002".into();
        assert!(serde_json::from_value::<StartRequest>(identified).is_ok());
        let cancel = serde_json::json!({"context":{"workspaceId":"pty","generation":1,"clientId":"test-client"},"launchId":"00000000-0000-4000-8000-000000000001","recoveryId":"00000000-0000-4000-8000-000000000002"});
        assert!(serde_json::from_value::<CancelLaunchRequest>(cancel.clone()).is_ok());
        let mut bad_cancel = cancel;
        bad_cancel["extra"] = true.into();
        assert!(serde_json::from_value::<CancelLaunchRequest>(bad_cancel).is_err());
        let mut invalid = valid;
        invalid["context"]["unexpected"] = true.into();
        assert!(serde_json::from_value::<StartRequest>(invalid).is_err());
    }
    #[test]
    fn launch_identity_requires_a_canonical_random_uuid() {
        let id = "00000000-0000-4000-8000-000000000001";
        assert_eq!(launch_session_id(Some(id)).unwrap(), format!("terminal-launch-{id}"));
        for invalid in [
            "../escape",
            "00000000-0000-1000-8000-000000000001",
            "00000000000040008000000000000001",
        ] {
            assert!(launch_session_id(Some(invalid)).is_err());
        }
        assert!(launch_session_id(None).unwrap().starts_with("terminal-"));
    }
    #[test]
    fn launch_reservations_are_bounded_and_cannot_be_reused() {
        let mut registry = Registry::default();
        reserve_session_id(&mut registry, "first", true, None).unwrap();
        assert!(reserve_session_id(&mut registry, "first", true, None).is_err());
        registry.used_launch_ids.extend((1..MAX_LAUNCH_IDS).map(|id| (id.to_string(), None)));
        assert_eq!(registry.used_launch_ids.len(), MAX_LAUNCH_IDS);
        assert!(reserve_session_id(&mut registry, "next", true, None).is_err());
        assert!(reserve_session_id(&mut registry, "legacy", false, None).is_ok());
    }
    #[test]
    fn cancellation_before_launch_reserves_only_the_authorized_identity() {
        let fixture = Fixture::new();
        let launch_id = "00000000-0000-4000-8000-000000000001";
        let recovery_id = "00000000-0000-4000-8000-000000000002";
        let request = CancelLaunchRequest {
            context: fixture.request("").context,
            launch_id: launch_id.into(),
            recovery_id: recovery_id.into(),
        };
        fixture.sessions.cancel_launch(&fixture.binding, &request).unwrap();
        fixture.sessions.cancel_launch(&fixture.binding, &request).unwrap();
        let wrong = CancelLaunchRequest {
            context: fixture.request("").context,
            launch_id: launch_id.into(),
            recovery_id: "00000000-0000-4000-8000-000000000003".into(),
        };
        assert!(fixture.sessions.cancel_launch(&fixture.binding, &wrong).is_err());
        let stale = CancelLaunchRequest {
            context: Context { generation: 2, ..fixture.request("").context },
            launch_id: launch_id.into(),
            recovery_id: recovery_id.into(),
        };
        assert!(fixture.sessions.cancel_launch(&fixture.binding, &stale).is_err());
        let mut registry = fixture.sessions.0.lock().unwrap();
        let id = launch_session_id(Some(launch_id)).unwrap();
        assert!(reserve_session_id(&mut registry, &id, true, Some(recovery_id)).is_err());
        let legacy = "00000000-0000-4000-8000-000000000004";
        let legacy_id = launch_session_id(Some(legacy)).unwrap();
        reserve_session_id(&mut registry, &legacy_id, true, None).unwrap();
        drop(registry);
        let legacy_request = CancelLaunchRequest {
            context: fixture.request("").context,
            launch_id: legacy.into(),
            recovery_id: recovery_id.into(),
        };
        assert!(fixture.sessions.cancel_launch(&fixture.binding, &legacy_request).is_err());
    }
    #[test]
    #[ignore = "Runs real Linux PTYs to check cancellation ownership and cleanup"]
    fn real_pty_cancel_launch_stops_only_its_matching_process() {
        let fixture = Fixture::new();
        let first = "00000000-0000-4000-8000-000000000011";
        let second = "00000000-0000-4000-8000-000000000012";
        let first_recovery = "00000000-0000-4000-8000-000000000013";
        let second_recovery = "00000000-0000-4000-8000-000000000014";
        let delayed = "00000000-0000-4000-8000-000000000015";
        let delayed_recovery = "00000000-0000-4000-8000-000000000016";
        let start = |id: &str, recovery: &str| StartRequest {
            context: fixture.request("").context,
            trusted: true,
            cwd: ".".into(),
            shell: Some("/bin/bash".into()),
            harness: None,
            harness_discovery_id: None,
            local_model: None,
            launch_id: Some(id.into()),
            recovery_id: Some(recovery.into()),
            cols: 80,
            rows: 24,
        };
        let preempt = CancelLaunchRequest {
            context: fixture.request("").context,
            launch_id: delayed.into(),
            recovery_id: delayed_recovery.into(),
        };
        fixture.sessions.cancel_launch(&fixture.binding, &preempt).unwrap();
        assert!(fixture.sessions.start(fixture.binding.clone(), start(delayed, delayed_recovery)).is_err());
        let one = fixture.sessions.start(fixture.binding.clone(), start(first, first_recovery)).unwrap();
        let two = fixture.sessions.start(fixture.binding.clone(), start(second, second_recovery)).unwrap();
        let cancel = |recovery: &str| CancelLaunchRequest {
            context: fixture.request("").context,
            launch_id: first.into(),
            recovery_id: recovery.into(),
        };
        assert!(fixture.sessions.cancel_launch(&fixture.binding, &cancel(second_recovery)).is_err());
        fixture.input(&one.session_id, "printf 'FIRST_%s\\n' ALIVE\r");
        fixture.wait_text(&one.session_id, "FIRST_ALIVE");
        fixture.sessions.cancel_launch(&fixture.binding, &cancel(first_recovery)).unwrap();
        fixture.sessions.cancel_launch(&fixture.binding, &cancel(first_recovery)).unwrap();
        gone(one.pid as i32);
        fixture.input(&two.session_id, "printf 'SECOND_%s\\n' ALIVE\r");
        fixture.wait_text(&two.session_id, "SECOND_ALIVE");
        assert!(fixture.sessions.start(fixture.binding.clone(), start(first, first_recovery)).is_err());
        fixture.sessions.close(&fixture.binding, &fixture.request(&two.session_id)).unwrap();
        gone(two.pid as i32);
    }
    #[test]
    #[ignore = "Runs a real Linux PTY to check launch identity and collision protection"]
    fn real_pty_rejects_duplicate_launch_identity_without_stopping_the_existing_session() {
        let fixture = Fixture::new();
        let token = "00000000-0000-4000-8000-000000000001";
        let request = || StartRequest {
            context: fixture.request("").context,
            trusted: true,
            cwd: ".".into(),
            shell: Some("/bin/bash".into()),
            harness: None,
            harness_discovery_id: None,
            local_model: None,
            launch_id: Some(token.into()),
            recovery_id: None,
            cols: 80,
            rows: 24,
        };
        let first = fixture.sessions.start(fixture.binding.clone(), request()).unwrap();
        assert_eq!(first.session_id, format!("terminal-launch-{token}"));
        assert!(fixture.sessions.start(fixture.binding.clone(), request()).is_err());
        fixture.input(&first.session_id, "printf 'IDENTITY_%s\\n' ALIVE\r");
        fixture.wait_text(&first.session_id, "IDENTITY_ALIVE");
        fixture.sessions.close(&fixture.binding, &fixture.request(&first.session_id)).unwrap();
        gone(first.pid as i32);
        fixture.sessions.claim(fixture.binding.clone(), &fixture.request("").context).unwrap();
        assert!(fixture.sessions.start(fixture.binding.clone(), request()).is_err());
    }
    #[test]
    fn requires_a_discovery_for_an_agent_and_refuses_it_for_an_ordinary_shell() {
        let fixture = Fixture::new();
        let registry = Registry::default();
        let mut request = StartRequest {
            context: fixture.request("").context,
            trusted: true,
            cwd: ".".into(),
            shell: None,
            harness: Some(TerminalHarness::Codex),
            harness_discovery_id: None,
            local_model: None,
            launch_id: None,
            recovery_id: None,
            cols: 80,
            rows: 24,
        };
        assert_eq!(
            registry.launch_executable(&fixture.binding, &request).unwrap_err(),
            "Refresh agents before starting an agent harness."
        );
        request.harness = None;
        request.shell = Some("/bin/bash".into());
        request.harness_discovery_id = Some("1".into());
        assert!(registry.launch_executable(&fixture.binding, &request).is_err());
        request.harness_discovery_id = None;
        assert!(registry.launch_executable(&fixture.binding, &request).is_ok());
    }

    #[test]
    #[ignore = "requires an installed Codex CLI, a fresh home and offline Linux PTY"]
    fn real_codex_terminal_launch_displays_the_sign_in_screen_and_stops() {
        let fixture = Fixture::new();
        let context = fixture.request("").context;
        let codex = fixture.sessions.discover_harnesses(&fixture.binding, &context).unwrap()
            .into_iter().find(|item| item.id == TerminalHarness::Codex).unwrap();
        let start = fixture.sessions.start(fixture.binding.clone(), StartRequest {
            context,
            trusted: true,
            cwd: ".".into(),
            shell: None,
            harness: Some(TerminalHarness::Codex),
            harness_discovery_id: Some(codex.discovery_id),
            local_model: None,
            launch_id: None,
            recovery_id: None,
            cols: 80,
            rows: 24,
        }).unwrap();
        fixture.wait_text(&start.session_id, "Sign in with ChatGPT");
        fixture.sessions.stop(&fixture.binding, &fixture.request(&start.session_id)).unwrap();
        gone(start.pid as i32);
    }

    #[test]
    #[ignore = "Runs a real Linux PTY, shell, JDK, and owned process signals"]
    fn real_pty_preserves_shell_state_java_resize_ctrl_c_and_owned_job_cleanup() {
        let fixture = Fixture::new();
        fs::write(fixture.root.join("Main.java"), "class Main { public static void main(String[] args) { System.out.println(\"JAVA_PTY_こんにちは😀\"); } }\n").unwrap();
        let first = fixture.start();
        let id = &first.session_id;
        fixture.input(id, "stty -echo; printf 'READY_%s\\n' PTY\r");
        fixture.wait_text(id, "READY_PTY");
        fixture.input(id, "test -t 0 && test -t 1 && printf 'IS_%s\\n' TTY; stty size; cd nested; export PTY_STATE=kept; pwd; javac ../Main.java && java -cp .. Main; printf 'STATE_%s\\n' \"$PTY_STATE\"\r");
        let text = fixture.wait_text(id, "STATE_kept");
        assert!(text.contains("IS_TTY"));
        assert!(text.contains("27 91"));
        assert!(text.contains("JAVA_PTY_こんにちは😀"));
        assert!(text.contains(fixture.root.join("nested").to_str().unwrap()));
        let resized = fixture
            .sessions
            .resize(
                &fixture.binding,
                &ResizeRequest {
                    session: fixture.request(id),
                    cols: 103,
                    rows: 31,
                },
            )
            .unwrap();
        assert_eq!((resized.cols, resized.rows), (103, 31));
        fixture.input(id, "stty size; printf 'RESIZED_%s\\n' OK\r");
        assert!(fixture.wait_text(id, "RESIZED_OK").contains("31 103"));
        fixture.input(id, "sh -c 'echo $$ > ../fg.pid; exec sleep 30'\r");
        let foreground = fixture.pid("fg.pid");
        fixture.input(id, "\u{3}");
        fixture.input(id, "printf 'AFTER_%s\\n' CTRL\r");
        fixture.wait_text(id, "AFTER_CTRL");
        gone(foreground);
        fixture.input(
            id,
            "sleep 60 & echo $! > ../bg.pid; printf 'BG_%s\\n' READY\r",
        );
        fixture.wait_text(id, "BG_READY");
        let background = fixture.pid("bg.pid");
        let mut stale = fixture.request(id);
        stale.context.generation = 2;
        assert!(fixture
            .sessions
            .write(
                &fixture.binding,
                &WriteRequest {
                    session: stale,
                    data_base64: STANDARD.encode(b"x")
                }
            )
            .is_err());
        let stopped = fixture
            .sessions
            .stop(&fixture.binding, &fixture.request(id))
            .unwrap();
        assert_eq!(stopped.state, "stopped");
        gone(first.pid as i32);
        gone(background);
        assert!(fixture
            .sessions
            .write(
                &fixture.binding,
                &WriteRequest {
                    session: fixture.request(id),
                    data_base64: STANDARD.encode(b"x")
                }
            )
            .is_err());
        let second = fixture.start();
        fixture.input(
            &second.session_id,
            "stty -echo; sleep 60 & echo $! > exit-bg.pid; exit 7\r",
        );
        let orphan = fixture.pid("exit-bg.pid");
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let result = fixture
                .sessions
                .read(&fixture.binding, &fixture.request(&second.session_id))
                .unwrap();
            if result.state == "exited" {
                assert_eq!(result.exit_code, Some(7));
                break;
            }
            assert!(Instant::now() < deadline);
            thread::sleep(Duration::from_millis(10));
        }
        gone(second.pid as i32);
        gone(orphan);
    }
    #[test]
    #[ignore = "Runs a real Linux PTY and exercises nonblocking queue saturation and root revocation"]
    fn real_pty_bounds_output_keeps_stop_available_under_input_backpressure_and_revokes_changed_root(
    ) {
        let fixture = Fixture::new();
        let first = fixture.start();
        let id = &first.session_id;
        fixture.input(
            id,
            "stty -echo; head -c 1200000 /dev/zero | tr '\\0' x; printf 'OUTPUT_%s\\n' DONE\r",
        );
        fixture.wait_text(id, "OUTPUT_DONE");
        let result = fixture
            .sessions
            .read(&fixture.binding, &fixture.request(id))
            .unwrap();
        assert!(result.reset);
        assert!(result.first_cursor > 0);
        assert!(STANDARD.decode(result.data_base64).unwrap().len() <= READ_LIMIT);
        let owner = process_identity(first.pid as i32).unwrap();
        signal(&owner, &owner, libc::SIGSTOP).unwrap();
        let start = Instant::now();
        let mut blocked = false;
        for _ in 0..512 {
            if fixture
                .sessions
                .write(
                    &fixture.binding,
                    &WriteRequest {
                        session: fixture.request(id),
                        data_base64: STANDARD.encode(vec![b'a'; INPUT_LIMIT]),
                    },
                )
                .unwrap()
                .accepted_bytes
                == 0
            {
                blocked = true;
                break;
            }
        }
        assert!(
            blocked,
            "PTY input should reach backpressure while the shell is stopped"
        );
        assert!(start.elapsed() < Duration::from_secs(2));
        let start = Instant::now();
        fixture
            .sessions
            .stop(&fixture.binding, &fixture.request(id))
            .unwrap();
        assert!(start.elapsed() < Duration::from_secs(3));
        gone(first.pid as i32);
        let second = fixture.start();
        fixture.input(
            &second.session_id,
            "stty -echo; sleep 60 & echo $! > revoke-bg.pid; printf 'REVOKE_%s\\n' READY\r",
        );
        fixture.wait_text(&second.session_id, "REVOKE_READY");
        let background = fixture.pid("revoke-bg.pid");
        fs::write(
            &fixture.registry,
            serde_json::to_vec(
                &serde_json::json!({"version":1,"currentWorkspaceId":null,"workspaces":[]}),
            )
            .unwrap(),
        )
        .unwrap();
        gone(second.pid as i32);
        gone(background);
    }

    #[test]
    fn reattach_preserves_same_workspace_and_retires_old_client() {
        let fixture = Fixture::new();
        let started = fixture.start();
        fixture.input(&started.session_id, "printf 'REATTACH_%s\\n' OK\r");
        fixture.wait_text(&started.session_id, "REATTACH_OK");

        let reloaded = Context {
            workspace_id: fixture.binding.workspace_id.clone(),
            generation: 1,
            client_id: "reloaded-client".into(),
        };
        let restored = fixture
            .sessions
            .reattach(fixture.binding.clone(), &reloaded)
            .unwrap();
        assert_eq!(restored.len(), 1);
        assert_eq!(restored[0].session_id, started.session_id);
        assert_eq!(restored[0].client_id, "reloaded-client");
        assert!(restored[0].reset);
        let text = String::from_utf8_lossy(&STANDARD.decode(&restored[0].data_base64).unwrap())
            .into_owned();
        assert!(text.contains("REATTACH_OK"), "unexpected replay: {text:?}");

        // Old client authority is immediately retired.
        assert!(
            fixture
                .sessions
                .read(&fixture.binding, &fixture.request(&started.session_id))
                .is_err()
        );

        // New client can read the live session.
        let next = fixture
            .sessions
            .read(
                &fixture.binding,
                &SessionRequest {
                    context: reloaded.clone(),
                    session_id: started.session_id.clone(),
                    cursor: restored[0].next_cursor,
                },
            )
            .unwrap();
        assert_eq!(next.state, "running");

        // Reattaching from a different workspace stops and clears old sessions.
        let other_dir = fixture.root.join("other-ws");
        fs::create_dir_all(&other_dir).unwrap();
        let other_reg = other_dir.join("registry.json");
        fs::write(
            &other_reg,
            serde_json::to_vec(&serde_json::json!({
                "version": 1,
                "currentWorkspaceId": "other-ws",
                "workspaces": [{ "id": "other-ws", "name": "Other", "rootPath": other_dir }]
            }))
            .unwrap(),
        )
        .unwrap();
        let other = current_workspace_binding_at(&other_dir, &other_reg).unwrap();
        let other_ctx = Context {
            workspace_id: "other-ws".into(),
            generation: 1,
            client_id: "other-client".into(),
        };
        let empty = fixture.sessions.reattach(other, &other_ctx).unwrap();
        assert!(empty.is_empty());
        gone(started.pid as i32);
    }
}
