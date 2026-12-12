use std::env;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

use super::{HarnessCapability, TerminalHarness};

const HARNESSES: [TerminalHarness; 1] = [TerminalHarness::Codex];

impl TerminalHarness {
    fn executable(self) -> &'static str {
        match self {
            Self::Codex => "codex",
        }
    }

    pub(super) fn arguments(self) -> &'static [&'static str] {
        match self {
            Self::Codex => &["--no-daemon"],
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Codex => "Codex",
        }
    }
}

fn executable_at(directory: &Path, binary: &str, workspace: &Path) -> Option<PathBuf> {
    if !directory.is_absolute() {
        return None;
    }
    let directory = directory.canonicalize().ok()?;
    if directory.starts_with(workspace) {
        return None;
    }
    let path = directory.join(binary).canonicalize().ok()?;
    let metadata = path.metadata().ok()?;
    (metadata.is_file()
        && metadata.permissions().mode() & 0o111 != 0
        && !path.starts_with(workspace))
    .then_some(path)
}

pub(super) fn resolve(id: TerminalHarness, workspace: &Path) -> Result<String, String> {
    env::var_os("PATH")
        .and_then(|path| {
            env::split_paths(&path).find_map(|dir| executable_at(&dir, id.executable(), workspace))
        })
        .and_then(|path| path.to_str().map(str::to_owned))
        .ok_or_else(|| format!("{} was not found on the IDE's PATH.", id.label()))
}

pub(super) fn available(workspace: &Path) -> Vec<HarnessCapability> {
    HARNESSES
        .into_iter()
        .filter(|id| resolve(*id, workspace).is_ok())
        .map(|id| HarnessCapability {
            id,
            label: id.label(),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn refuses_workspace_executables_and_workspace_targets_of_aliases() {
        let root = env::temp_dir().join(format!("ide-harness-test-{}", std::process::id()));
        let workspace = root.join("workspace");
        let installed = root.join("installed");
        fs::create_dir_all(&workspace).unwrap();
        fs::create_dir_all(&installed).unwrap();
        let executable = workspace.join("codex");
        fs::write(&executable, b"fixture").unwrap();
        fs::set_permissions(&executable, fs::Permissions::from_mode(0o700)).unwrap();
        let alias = installed.join("codex");
        std::os::unix::fs::symlink(&executable, &alias).unwrap();
        let rejected = [
            executable_at(&workspace, "codex", &workspace),
            executable_at(&installed, "codex", &workspace),
            executable_at(Path::new("."), "codex", &workspace),
        ];
        fs::remove_file(&alias).unwrap();
        fs::rename(&executable, &alias).unwrap();
        let accepted = executable_at(&installed, "codex", &workspace);
        fs::remove_dir_all(&root).unwrap();
        assert_eq!(rejected, [None, None, None]);
        assert_eq!(accepted, Some(alias));
    }
}
