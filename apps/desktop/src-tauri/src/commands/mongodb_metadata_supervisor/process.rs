use super::{registry::Permit, Failure, MongoReadResult};
use crate::mongodb_metadata_request::WorkerRequest;
use crate::mongodb_read_result::{
    MongoReadScope, MAX_LOOKUP_OUTPUT_BYTES, MAX_SAMPLE_OUTPUT_BYTES,
};
use std::{
    io::{self, Read},
    os::{fd::AsRawFd, unix::process::CommandExt},
    path::Path,
    process::{Child, Command, Stdio},
    sync::{atomic::AtomicBool, Arc},
    thread,
    time::{Duration, Instant},
};

const OUTPUT_LIMIT: usize = 70 * 1024;
const ERROR_LIMIT: usize = 4096;
const REAP_WAIT: Duration = Duration::from_secs(1);

pub(super) fn read(
    worker: &Path,
    request: &WorkerRequest,
    timeout: Duration,
    cancel: Arc<AtomicBool>,
    permit: Permit<'_>,
) -> Result<MongoReadResult, Failure> {
    if permit.cancelled(&cancel) {
        return Err(Failure::Cancelled);
    }
    let deadline = Instant::now() + timeout;
    let mut command = Command::new(worker);
    command.env_clear().current_dir("/");
    let parent = std::process::id() as libc::pid_t;
    unsafe {
        command.pre_exec(move || {
            if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL) != 0 {
                return Err(io::Error::last_os_error());
            }
            if libc::getppid() != parent {
                return Err(io::Error::new(
                    io::ErrorKind::Interrupted,
                    "worker owner exited",
                ));
            }
            Ok(())
        });
    }
    let child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| Failure::Process)?;
    let mut worker = OwnedWorker::new(child, permit);
    let result = worker.exchange(request, deadline, &cancel);
    if !worker.retire() {
        return Err(Failure::CleanupPending);
    }
    if worker.permit.cancelled(&cancel) && result.is_ok() {
        return Err(Failure::Cancelled);
    }
    result
}

pub(super) struct OwnedWorker<'a> {
    child: Option<Child>,
    permit: Permit<'a>,
}

impl<'a> OwnedWorker<'a> {
    pub(super) fn new(child: Child, permit: Permit<'a>) -> Self {
        Self {
            child: Some(child),
            permit,
        }
    }

    fn exchange(
        &mut self,
        request: &WorkerRequest,
        deadline: Instant,
        cancel: &AtomicBool,
    ) -> Result<MongoReadResult, Failure> {
        let permit = &self.permit;
        let child = self.child.as_mut().ok_or(Failure::Process)?;
        exchange(child, request, deadline, &|| permit.cancelled(cancel))
    }

    fn retire(&mut self) -> bool {
        let Some(mut child) = self.child.take() else {
            return true;
        };
        if retire(&mut child) {
            return true;
        }
        self.permit.retain(child);
        false
    }
}

impl Drop for OwnedWorker<'_> {
    fn drop(&mut self) {
        self.retire();
    }
}

fn exchange(
    child: &mut Child,
    request: &WorkerRequest,
    deadline: Instant,
    cancelled: &impl Fn() -> bool,
) -> Result<MongoReadResult, Failure> {
    if cancelled() {
        return Err(Failure::Cancelled);
    }
    let input = child.stdin.take().ok_or(Failure::Process)?;
    serde_json::to_writer(input, request).map_err(|_| Failure::Process)?;
    let mut stdout = child.stdout.take().ok_or(Failure::Process)?;
    let mut stderr = child.stderr.take().ok_or(Failure::Process)?;
    nonblocking(&stdout)?;
    nonblocking(&stderr)?;
    let mut output = Vec::new();
    let mut errors = Vec::new();
    let output_limit = match request.scope() {
        MongoReadScope::Sample | MongoReadScope::Indexes => MAX_SAMPLE_OUTPUT_BYTES,
        MongoReadScope::Document(_) => MAX_LOOKUP_OUTPUT_BYTES,
        MongoReadScope::Names => OUTPUT_LIMIT,
    };
    loop {
        if cancelled() {
            return Err(Failure::Cancelled);
        }
        if Instant::now() >= deadline {
            return Err(Failure::Timeout);
        }
        drain(&mut stdout, &mut output, output_limit)?;
        drain(&mut stderr, &mut errors, ERROR_LIMIT)?;
        if let Some(status) = child.try_wait().map_err(|_| Failure::Process)? {
            if !status.success() {
                return Err(Failure::Process);
            }
            let out_done = drain(&mut stdout, &mut output, output_limit)?;
            let err_done = drain(&mut stderr, &mut errors, ERROR_LIMIT)?;
            if !out_done || !err_done {
                return Err(Failure::Output);
            }
            if cancelled() {
                return Err(Failure::Cancelled);
            }
            return serde_json::from_slice::<MongoReadResult>(&output)
                .map_err(|_| Failure::Output)?
                .validate(request.scope())
                .map_err(|_| Failure::Output);
        }
        thread::sleep(Duration::from_millis(5));
    }
}

fn nonblocking(stream: &impl AsRawFd) -> Result<(), Failure> {
    let fd = stream.as_raw_fd();
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if flags < 0 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
        Err(Failure::Process)
    } else {
        Ok(())
    }
}

fn drain(stream: &mut impl Read, bytes: &mut Vec<u8>, limit: usize) -> Result<bool, Failure> {
    let mut buffer = [0; 4096];
    loop {
        match stream.read(&mut buffer) {
            Ok(0) => return Ok(true),
            Ok(count) if count <= limit.saturating_sub(bytes.len()) => {
                bytes.extend_from_slice(&buffer[..count])
            }
            Ok(_) => return Err(Failure::Output),
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => return Ok(false),
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(_) => return Err(Failure::Process),
        }
    }
}

fn retire(child: &mut Child) -> bool {
    match child.try_wait() {
        Ok(Some(_)) => return true,
        Err(_) => return false,
        Ok(None) => {}
    }
    let _ = child.kill();
    let deadline = Instant::now() + REAP_WAIT;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return true,
            Err(_) => return false,
            Ok(None) => {}
        }
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(Duration::from_millis(5));
    }
}
