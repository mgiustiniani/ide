use std::ffi::CString;
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, Seek, Write};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};

use super::refusal;

pub(super) struct Staging(PathBuf);

impl Staging {
    pub(super) fn new(parent: &Path) -> io::Result<Self> {
        let mut bytes = [0; 8];
        getrandom::fill(&mut bytes).map_err(|error| refusal(&error.to_string()))?;
        let path = parent.join(format!(
            ".paranoid-ide-stage-{:016x}",
            u64::from_ne_bytes(bytes)
        ));
        fs::DirBuilder::new().mode(0o700).create(&path)?;
        Ok(Self(path))
    }

    pub(super) fn path(&self) -> &Path {
        &self.0
    }

    pub(super) fn sync(&self) -> io::Result<()> {
        File::open(&self.0)?.sync_all()
    }

    pub(super) fn publish_directory(mut self, target: &Path) -> io::Result<()> {
        let from = CString::new(self.0.as_os_str().as_bytes())?;
        let to = CString::new(target.as_os_str().as_bytes())?;
        // Both pathnames refer to directories on the same filesystem.
        let result = unsafe {
            libc::renameat2(
                libc::AT_FDCWD,
                from.as_ptr(),
                libc::AT_FDCWD,
                to.as_ptr(),
                libc::RENAME_NOREPLACE,
            )
        };
        if result != 0 {
            return Err(io::Error::last_os_error());
        }
        self.0.clear();
        File::open(target.parent().expect("installation parent"))?.sync_all()
    }
}

impl Drop for Staging {
    fn drop(&mut self) {
        if !self.0.as_os_str().is_empty() {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}

pub(super) fn write_file(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

pub(super) fn copy_image(source: &mut File, path: &Path) -> io::Result<()> {
    source.rewind()?;
    let before = source.metadata()?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    let copied = io::copy(source, &mut file)?;
    let after = source.metadata()?;
    if copied != before.len() || !same_contents(&before, &after)? {
        return Err(refusal(
            "The source AppImage changed while it was being copied.",
        ));
    }
    file.set_permissions(fs::Permissions::from_mode(0o700))?;
    file.sync_all()
}

pub(super) fn same_contents(before: &Metadata, after: &Metadata) -> io::Result<bool> {
    Ok(before.len() == after.len()
        && before.modified()? == after.modified()?
        && before.ctime() == after.ctime()
        && before.ctime_nsec() == after.ctime_nsec())
}
