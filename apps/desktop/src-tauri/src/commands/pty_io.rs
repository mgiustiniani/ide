use portable_pty::MasterPty;
use std::io::{self, Read};
use std::os::fd::{AsRawFd, BorrowedFd, OwnedFd};

/// The master and its duplicates share the nonblocking file status flag.
pub(super) fn nonblocking_reader(master: &dyn MasterPty) -> io::Result<OwnedFd> {
    let fd = master
        .as_raw_fd()
        .ok_or_else(|| io::Error::other("The native PTY descriptor is unavailable"))?;
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if flags < 0 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
        return Err(io::Error::last_os_error());
    }
    // The master owns the descriptor for the duration of this borrow.
    unsafe { BorrowedFd::borrow_raw(fd) }.try_clone_to_owned()
}

/// For sessions that dedicate a background thread to reading PTY output.
pub(super) struct PollingReader(pub(super) OwnedFd);

impl Read for PollingReader {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        loop {
            let mut fd = libc::pollfd {
                fd: self.0.as_raw_fd(),
                events: libc::POLLIN,
                revents: 0,
            };
            if unsafe { libc::poll(&mut fd, 1, -1) } < 0 {
                return Err(io::Error::last_os_error());
            }
            let count = unsafe { libc::read(fd.fd, buffer.as_mut_ptr().cast(), buffer.len()) };
            if count >= 0 {
                return Ok(count as usize);
            }
            let error = io::Error::last_os_error();
            if error.kind() != io::ErrorKind::WouldBlock {
                return Err(error);
            }
        }
    }
}
