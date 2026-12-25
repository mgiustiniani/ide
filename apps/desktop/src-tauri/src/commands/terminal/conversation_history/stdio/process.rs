//! Owns the stdio process group and retains it until cleanup is confirmed.
use super::{Client, LIMIT, PROCESS};
use std::{
    io::{self, BufReader},
    os::{fd::AsRawFd, unix::process::CommandExt},
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

const CLEANUP: &str = "The conversation service has not exited. Try again after it stops.";
const EXCHANGE_TIMEOUT: Duration = Duration::from_secs(8);

pub(in crate::commands::terminal::conversation_history) fn exchange<T>(
    pending: &mut Option<Child>,
    command: Command,
    cancelled: impl Fn() -> bool,
    operation: impl FnOnce(&mut Client<'_>) -> Result<T, String>,
) -> Result<T, String> {
    let mut process = Service { pending };
    if !process.finish(false) {
        return Err(CLEANUP.into());
    }
    if cancelled() {
        return Err(super::super::STALE.into());
    }
    let deadline = Instant::now() + EXCHANGE_TIMEOUT;
    let result = process
        .start(command, deadline, &cancelled)
        .and_then(|mut client| operation(&mut client));
    if !process.finish(result.is_ok() && !cancelled()) {
        return Err(CLEANUP.into());
    }
    result
}

struct Service<'a> {
    pending: &'a mut Option<Child>,
}

impl Service<'_> {
    fn start<'a>(
        &mut self,
        mut command: Command,
        deadline: Instant,
        cancelled: &'a dyn Fn() -> bool,
    ) -> Result<Client<'a>, String> {
        command
            .current_dir("/")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .process_group(0);
        let parent = std::process::id() as libc::pid_t;
        unsafe {
            command.pre_exec(move || bind_to_parent(parent));
        }
        let child = self.pending.insert(command.spawn().map_err(|_| PROCESS)?);
        let input = child.stdin.take().ok_or(PROCESS)?;
        let output = child.stdout.take().ok_or(PROCESS)?;
        nonblocking(&input)?;
        nonblocking(&output)?;
        Ok(Client {
            input,
            output: BufReader::new(output),
            deadline,
            cancelled,
            remaining: LIMIT,
            next_id: 0,
            buffered: Vec::new(),
        })
    }

    fn finish(&mut self, graceful: bool) -> bool {
        let Some(child) = self.pending.as_mut() else {
            return true;
        };
        if !(graceful && wait(child, Duration::from_millis(250))) {
            // The unreaped direct child pins the process group ID.
            unsafe {
                libc::kill(-(child.id() as libc::pid_t), libc::SIGKILL);
            }
            if !wait(child, Duration::from_millis(500)) {
                return false;
            }
        }
        *self.pending = None;
        true
    }
}

impl Drop for Service<'_> {
    fn drop(&mut self) {
        self.finish(false);
    }
}

fn bind_to_parent(parent: libc::pid_t) -> io::Result<()> {
    if unsafe { libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL) } != 0 {
        return Err(io::Error::last_os_error());
    }
    if unsafe { libc::getppid() } != parent {
        return Err(io::ErrorKind::Interrupted.into());
    }
    Ok(())
}

fn nonblocking(stream: &impl AsRawFd) -> Result<(), String> {
    let fd = stream.as_raw_fd();
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if flags < 0 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
        return Err(PROCESS.into());
    }
    Ok(())
}

fn wait(child: &mut Child, budget: Duration) -> bool {
    let deadline = Instant::now() + budget;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return true,
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(5)),
            _ => return false,
        }
    }
}
