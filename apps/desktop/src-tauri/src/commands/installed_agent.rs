use std::ffi::OsStr;
use std::fs::{self, Metadata};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

/// Resolves an installed agent outside the workspace using absolute PATH entries.
pub(super) fn candidates<'a>(
    binary: &'a str,
    workspace: &Path,
    search_path: &'a OsStr,
) -> impl Iterator<Item = (PathBuf, Metadata)> + 'a {
    let workspace = workspace.canonicalize().ok();
    std::env::split_paths(search_path).filter_map(move |directory| {
        let workspace = workspace.as_ref()?;
        if !directory.is_absolute() {
            return None;
        }
        let directory = directory.canonicalize().ok()?;
        if directory.starts_with(workspace) {
            return None;
        }
        let path = directory.join(binary).canonicalize().ok()?;
        let metadata = fs::metadata(&path).ok()?;
        (!path.starts_with(workspace)
            && metadata.is_file()
            && metadata.permissions().mode() & 0o111 != 0)
            .then_some((path, metadata))
    })
}
