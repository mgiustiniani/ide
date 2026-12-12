//! Files created by the project wizard must not follow inserted directory links.
use std::fs::File;
use std::io;
use std::path::Path;

#[cfg(unix)]
mod unix {
    use super::*;
    use std::ffi::{CString, OsStr};
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::MetadataExt;
    use std::path::Component;

    fn name(value: &OsStr) -> io::Result<CString> {
        CString::new(value.as_bytes()).map_err(|_| io::ErrorKind::InvalidInput.into())
    }

    fn open_directory(parent: &File, component: &OsStr) -> io::Result<File> {
        let component = name(component)?;
        // The parent descriptor and NUL-terminated name remain valid for openat.
        let fd = unsafe {
            libc::openat(
                parent.as_raw_fd(),
                component.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            )
        };
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        // A successful openat returns a new descriptor owned by this File.
        Ok(unsafe { File::from_raw_fd(fd) })
    }

    fn mkdir(parent: &File, component: &OsStr) -> io::Result<()> {
        let component = name(component)?;
        // The parent descriptor and NUL-terminated name remain valid for mkdirat.
        let result = unsafe { libc::mkdirat(parent.as_raw_fd(), component.as_ptr(), 0o777) };
        if result < 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    fn directories(path: &Path) -> io::Result<File> {
        if !path.is_absolute() {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let mut current = File::open("/")?;
        for component in path.components() {
            let component = match component {
                Component::RootDir => continue,
                Component::Normal(value) => value,
                _ => return Err(io::ErrorKind::InvalidInput.into()),
            };
            current = open_directory(&current, component)?;
        }
        Ok(current)
    }

    fn parent(path: &Path) -> io::Result<(File, &OsStr)> {
        let directory = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
        let leaf = path.file_name().ok_or(io::ErrorKind::InvalidInput)?;
        Ok((directories(directory)?, leaf))
    }

    pub(in super::super) struct DirectoryIdentity(File);

    impl DirectoryIdentity {
        pub(in super::super) fn verify(&self, path: &Path) -> io::Result<()> {
            let reserved = self.0.metadata()?;
            let current = directories(path)?.metadata()?;
            if reserved.dev() != current.dev() || reserved.ino() != current.ino() {
                return Err(io::Error::other("the reserved project directory changed"));
            }
            Ok(())
        }
    }

    pub(in super::super) fn remember_directory(path: &Path) -> io::Result<DirectoryIdentity> {
        Ok(DirectoryIdentity(directories(path)?))
    }

    pub(in super::super) fn create_directories(root: &Path, path: &Path) -> io::Result<()> {
        let relative = path
            .strip_prefix(root)
            .map_err(|_| io::ErrorKind::InvalidInput)?;
        let mut current = directories(root)?;
        for component in relative.components() {
            let Component::Normal(component) = component else {
                return Err(io::ErrorKind::InvalidInput.into());
            };
            match mkdir(&current, component) {
                Ok(()) => (),
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => (),
                Err(error) => return Err(error),
            }
            current = open_directory(&current, component)?;
        }
        Ok(())
    }

    pub(in super::super) fn create_directory(path: &Path) -> io::Result<()> {
        let (directory, leaf) = parent(path)?;
        mkdir(&directory, leaf)
    }

    pub(in super::super) fn create_file(path: &Path) -> io::Result<File> {
        let (directory, leaf) = parent(path)?;
        let leaf = name(leaf)?;
        // The parent descriptor and NUL-terminated name remain valid for openat.
        let fd = unsafe {
            libc::openat(
                directory.as_raw_fd(),
                leaf.as_ptr(),
                libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                0o666,
            )
        };
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        // A successful openat returns a new descriptor owned by this File.
        Ok(unsafe { File::from_raw_fd(fd) })
    }
}

#[cfg(unix)]
pub(super) use unix::{create_directories, create_directory, create_file};

#[cfg(unix)]
pub(super) use unix::remember_directory;

#[cfg(not(unix))]
mod portable {
    use super::*;
    use std::fs;

    fn check_directories(path: &Path) -> io::Result<()> {
        for ancestor in path.ancestors() {
            match fs::symlink_metadata(ancestor) {
                Ok(metadata) if metadata.file_type().is_symlink() => {
                    return Err(io::ErrorKind::InvalidInput.into())
                }
                Ok(_) => (),
                Err(error) if error.kind() == io::ErrorKind::NotFound => (),
                Err(error) => return Err(error),
            }
        }
        Ok(())
    }

    pub(in super::super) fn create_directories(root: &Path, path: &Path) -> io::Result<()> {
        path.strip_prefix(root)
            .map_err(|_| io::ErrorKind::InvalidInput)?;
        if !root.is_dir() {
            return Err(io::ErrorKind::NotFound.into());
        }
        check_directories(path)?;
        fs::create_dir_all(path)
    }

    pub(in super::super) fn create_directory(path: &Path) -> io::Result<()> {
        check_directories(path.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
        fs::create_dir(path)
    }

    pub(in super::super) fn create_file(path: &Path) -> io::Result<File> {
        check_directories(path.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
    }
}

#[cfg(not(unix))]
pub(super) use portable::{create_directories, create_directory, create_file};
