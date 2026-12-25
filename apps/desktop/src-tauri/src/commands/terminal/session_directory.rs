use std::{
    ffi::OsStr,
    fs::{self, DirBuilder, File, OpenOptions},
    io::{self, ErrorKind},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

/// Private launch files retained by the PTY session that owns them.
pub(super) struct PrivateSessionDirectory(PathBuf);

impl PrivateSessionDirectory {
    pub(super) fn create(workspace: &Path) -> Result<Self, String> {
        let parent = std::env::temp_dir()
            .canonicalize()
            .map_err(|_| "The temporary directory is unavailable.")?;
        if parent.starts_with(workspace) {
            return Err("The private terminal profile must be outside the workspace.".into());
        }
        let mut nonce = [0; 16];
        getrandom::fill(&mut nonce)
            .map_err(|_| "Cannot create a private terminal profile identity.")?;
        let directory = parent.join(format!(
            "ide-terminal-profile-{:032x}",
            u128::from_le_bytes(nonce)
        ));
        DirBuilder::new()
            .mode(0o700)
            .create(&directory)
            .map_err(|_| "Cannot create the private terminal profile.")?;
        Ok(Self(directory))
    }

    pub(super) fn path(&self) -> &Path {
        &self.0
    }

    pub(super) fn create_file(&self, name: &str) -> io::Result<File> {
        if Path::new(name).file_name() != Some(OsStr::new(name)) {
            return Err(io::Error::new(
                ErrorKind::InvalidInput,
                "Expected a profile file name.",
            ));
        }
        OpenOptions::new()
            .mode(0o600)
            .create_new(true)
            .write(true)
            .open(self.0.join(name))
    }
}

impl Drop for PrivateSessionDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
