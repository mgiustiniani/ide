use std::ffi::CString;
use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind};
use std::os::fd::AsRawFd;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(1);
const CHANGED: &str = "The destination parent changed. Choose it again.";
const EXISTS: &str = "The destination folder already exists. Choose a new name.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(in super::super) struct DirectoryIdentity(u64, u64);

fn open_directory(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(path)
}

fn identity(file: &File) -> io::Result<DirectoryIdentity> {
    let metadata = file.metadata()?;
    Ok(DirectoryIdentity(metadata.dev(), metadata.ino()))
}

pub(in super::super) fn directory_identity(path: &Path) -> Result<DirectoryIdentity, String> {
    open_directory(path)
        .and_then(|directory| identity(&directory))
        .map_err(|_| CHANGED.into())
}

fn fd_path(directory: &File) -> PathBuf {
    PathBuf::from(format!("/proc/self/fd/{}", directory.as_raw_fd()))
}

pub(super) struct CloneStage {
    parent: File,
    stage: File,
    stage_name: String,
}

impl CloneStage {
    pub(super) fn create(
        parent: &Path,
        expected: DirectoryIdentity,
        name: &str,
    ) -> Result<Self, String> {
        let parent = open_directory(parent).map_err(|_| CHANGED)?;
        if identity(&parent).map_err(|_| CHANGED)? != expected {
            return Err(CHANGED.into());
        }
        require_absent(&fd_path(&parent).join(name))?;
        let stage_name = create_private_directory(&parent)?;
        let stage = open_directory(&fd_path(&parent).join(&stage_name))
            .map_err(|_| "Cannot open the private clone directory.")?;
        Ok(Self {
            parent,
            stage,
            stage_name,
        })
    }

    pub(super) fn directory(&self) -> PathBuf {
        fd_path(&self.stage)
    }

    pub(super) fn publish(
        &self,
        parent_path: &Path,
        expected: DirectoryIdentity,
        name: &str,
    ) -> Result<DirectoryIdentity, String> {
        if directory_identity(parent_path)? != expected {
            return Err(CHANGED.into());
        }
        let checkout = self.directory().join("checkout");
        let directory = directory_identity(&checkout)?;
        open_directory(&checkout.join(".git"))
            .map_err(|_| "Git did not produce a working repository.")?;
        rename_noreplace(&self.stage, &self.parent, name).map_err(|error| {
            if error.kind() == ErrorKind::AlreadyExists {
                EXISTS
            } else {
                "Cannot publish the cloned repository."
            }
        })?;
        Ok(directory)
    }
}

impl Drop for CloneStage {
    fn drop(&mut self) {
        let checkout = self.directory().join("checkout");
        if let Err(error) = fs::remove_dir_all(checkout) {
            if error.kind() != ErrorKind::NotFound {
                eprintln!(
                    "Git clone private checkout cleanup failed: {}",
                    error.kind()
                );
            }
        }
        let stage_path = fd_path(&self.parent).join(&self.stage_name);
        if identity(&self.stage)
            .is_ok_and(|expected| directory_identity(&stage_path).ok() == Some(expected))
        {
            if let Err(error) = fs::remove_dir(stage_path) {
                eprintln!(
                    "Git clone private directory cleanup failed: {}",
                    error.kind()
                );
            }
        }
    }
}

fn require_absent(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(_) => Err(EXISTS.into()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(_) => Err("Cannot inspect the destination folder.".into()),
    }
}

fn create_private_directory(parent: &File) -> Result<String, String> {
    for _ in 0..32 {
        let id = NEXT_DIRECTORY.fetch_add(1, Ordering::Relaxed);
        let name = format!(".ide-clone-{}-{id}", std::process::id());
        let native = CString::new(name.as_str()).expect("generated directory name");
        if unsafe { libc::mkdirat(parent.as_raw_fd(), native.as_ptr(), 0o700) } == 0 {
            return Ok(name);
        }
        if io::Error::last_os_error().kind() != ErrorKind::AlreadyExists {
            break;
        }
    }
    Err("Cannot create a private directory in the selected destination.".into())
}

fn rename_noreplace(stage: &File, parent: &File, name: &str) -> io::Result<()> {
    let source = c"checkout";
    let destination = CString::new(name).map_err(io::Error::other)?;
    let result = unsafe {
        libc::syscall(
            libc::SYS_renameat2,
            stage.as_raw_fd(),
            source.as_ptr(),
            parent.as_raw_fd(),
            destination.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}
