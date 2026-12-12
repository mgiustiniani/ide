use std::{
    os::fd::{AsRawFd, FromRawFd, OwnedFd},
    process::Child,
};

pub(super) struct ChildProbe(OwnedFd);

impl ChildProbe {
    pub(super) fn new(child: &mut Child) -> Self {
        let fd = unsafe { libc::syscall(libc::SYS_pidfd_open, child.id(), 0) as i32 };
        if fd < 0 {
            let error = std::io::Error::last_os_error();
            let _ = child.kill();
            let _ = child.wait();
            panic!("pidfd is required for safe test cleanup: {error}");
        }
        Self(unsafe { OwnedFd::from_raw_fd(fd) })
    }

    pub(super) fn reaped(&self) -> bool {
        let mut info = unsafe { std::mem::zeroed() };
        let result = unsafe {
            libc::waitid(
                libc::P_PIDFD,
                self.0.as_raw_fd() as _,
                &mut info,
                libc::WEXITED | libc::WNOHANG | libc::WNOWAIT,
            )
        };
        if result == 0 {
            return false;
        }
        let error = std::io::Error::last_os_error();
        assert_eq!(error.raw_os_error(), Some(libc::ECHILD));
        true
    }
}

impl Drop for ChildProbe {
    fn drop(&mut self) {
        let fd = self.0.as_raw_fd();
        unsafe {
            libc::syscall(
                libc::SYS_pidfd_send_signal,
                fd,
                libc::SIGKILL,
                std::ptr::null::<libc::siginfo_t>(),
                0,
            );
            let mut info = std::mem::zeroed();
            libc::waitid(libc::P_PIDFD, fd as _, &mut info, libc::WEXITED);
        }
    }
}
