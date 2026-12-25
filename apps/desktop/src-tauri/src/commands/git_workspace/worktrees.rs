//! Local Git worktree enumeration and explicit add/remove mutations.
use super::*;

const MAX_WORKTREES: usize = 256;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub path: String,
    pub head: Option<String>,
    pub branch: Option<String>,
    pub bare: bool,
    pub detached: bool,
    pub locked: bool,
    pub prunable: bool,
    pub is_current: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreesSnapshot {
    pub activation: u64,
    pub repository_root: String,
    pub worktrees: Vec<Worktree>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddWorktreeRequest {
    pub workspace_path: String,
    pub trusted: bool,
    pub activation: u64,
    pub path: String,
    pub branch: String,
    pub create_branch: bool,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveWorktreeRequest {
    pub workspace_path: String,
    pub trusted: bool,
    pub activation: u64,
    pub worktree_path: String,
}

fn canonical_text(path: &Path) -> String {
    path.canonicalize()
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .into_owned()
}

fn validate_worktree_relative_path(raw: &str) -> Result<&str, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 4096 {
        return Err("Provide a relative worktree directory path inside this workspace.".into());
    }
    if trimmed.contains(['\0', '\\']) || Path::new(trimmed).is_absolute() {
        return Err("Worktree path must be a relative path inside this workspace.".into());
    }
    let segments: Vec<&str> = trimmed.split('/').collect();
    if segments
        .iter()
        .any(|segment| segment.is_empty() || *segment == "." || *segment == "..")
    {
        return Err("Worktree path must not contain empty, '.', or '..' segments.".into());
    }
    if segments[0] == ".git" {
        return Err("Worktree path cannot be placed inside .git.".into());
    }
    Ok(trimmed)
}

fn validate_branch_name(root: &Path, raw: &str, deadline: Instant) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 255
        || trimmed.starts_with('-')
        || trimmed.contains(['\0', '\n', '\r'])
    {
        return Err("Provide a valid local Git branch name.".into());
    }
    let (status, _) = git_outcome(root, &["check-ref-format", "--branch", trimmed], deadline)?;
    if !status.success() {
        return Err("Branch name is not valid according to Git.".into());
    }
    Ok(trimmed.to_owned())
}

pub(crate) fn parse_worktrees(raw: &str, current_root: &Path) -> Result<Vec<Worktree>, String> {
    let current = canonical_text(current_root);
    let mut worktrees = Vec::new();
    let mut current_entry: Option<Worktree> = None;

    let flush = |entry: Option<Worktree>, list: &mut Vec<Worktree>| -> Result<(), String> {
        if let Some(item) = entry {
            if list.len() >= MAX_WORKTREES {
                return Err("Git returned more worktrees than the supported limit.".into());
            }
            list.push(item);
        }
        Ok(())
    };

    for field in raw.split('\0') {
        if field.is_empty() {
            flush(current_entry.take(), &mut worktrees)?;
            continue;
        }
        if let Some(path) = field.strip_prefix("worktree ") {
            flush(current_entry.take(), &mut worktrees)?;
            if path.is_empty() || path.len() > 32_768 {
                return Err("Git worktree output contains an invalid path.".into());
            }
            let is_current = canonical_text(Path::new(path)) == current;
            current_entry = Some(Worktree {
                path: path.into(),
                head: None,
                branch: None,
                bare: false,
                detached: false,
                locked: false,
                prunable: false,
                is_current,
            });
            continue;
        }
        let entry = current_entry
            .as_mut()
            .ok_or_else(|| "Git worktree output is malformed.".to_owned())?;
        if let Some(head) = field.strip_prefix("HEAD ") {
            if !oid(head) {
                return Err("Git worktree output contains an invalid commit identity.".into());
            }
            entry.head = Some(head.into());
        } else if let Some(branch) = field.strip_prefix("branch ") {
            let short = branch.strip_prefix("refs/heads/").unwrap_or(branch);
            if short.is_empty() || short.len() > 4096 {
                return Err("Git worktree output contains an invalid branch name.".into());
            }
            entry.branch = Some(short.into());
        } else if field == "bare" {
            entry.bare = true;
        } else if field == "detached" {
            entry.detached = true;
        } else if field == "locked" || field.starts_with("locked ") {
            entry.locked = true;
        } else if field == "prunable" || field.starts_with("prunable ") {
            entry.prunable = true;
        }
    }
    flush(current_entry.take(), &mut worktrees)?;
    Ok(worktrees)
}

fn read_in_root(
    root: &Path,
    activation: u64,
    deadline: Instant,
) -> Result<WorktreesSnapshot, String> {
    let raw = git(root, &["worktree", "list", "--porcelain", "-z"], deadline)?;
    let worktrees = parse_worktrees(&raw, root)?;
    Ok(WorktreesSnapshot {
        activation,
        repository_root: canonical_text(root),
        worktrees,
    })
}

fn add_worktree_in_root(
    root: &Path,
    activation: u64,
    rel_path: &str,
    branch: &str,
    create_branch: bool,
    deadline: Instant,
) -> Result<WorktreesSnapshot, String> {
    let validated_rel = validate_worktree_relative_path(rel_path)?;
    let validated_branch = validate_branch_name(root, branch, deadline)?;
    let parent = Path::new(validated_rel)
        .parent()
        .unwrap_or_else(|| Path::new(""));
    if !parent.as_os_str().is_empty() {
        resolve_new_path_in_root(root, parent)?;
    }
    let target = root.join(validated_rel);
    if target.exists() {
        return Err("The target worktree directory already exists.".into());
    }
    if let Some(parent_dir) = target.parent() {
        if !parent_dir.exists() {
            fs::create_dir_all(parent_dir)
                .map_err(|_| "Could not create the parent directory for this worktree.".to_owned())?;
        }
    }
    let args: Vec<&str> = if create_branch {
        vec!["worktree", "add", "-b", &validated_branch, validated_rel]
    } else {
        vec!["worktree", "add", validated_rel, &validated_branch]
    };
    let (status, _) = git_outcome(root, &args, deadline)?;
    if !status.success() {
        return Err(
            "Git could not create this worktree. Check whether the branch already exists or is already checked out in another worktree."
                .into(),
        );
    }
    read_in_root(root, activation, deadline)
}

fn remove_worktree_in_root(
    root: &Path,
    activation: u64,
    worktree_path: &str,
    deadline: Instant,
) -> Result<WorktreesSnapshot, String> {
    if worktree_path.is_empty() || worktree_path.len() > 32_768 || worktree_path.contains('\0') {
        return Err("Provide a valid linked worktree path to remove.".into());
    }
    let snapshot = read_in_root(root, activation, deadline)?;
    let requested = canonical_text(Path::new(worktree_path));
    let matched = snapshot
        .worktrees
        .iter()
        .find(|item| canonical_text(Path::new(&item.path)) == requested)
        .ok_or_else(|| "Selected worktree is not linked to this repository. Refresh worktrees first.".to_owned())?;
    if matched.is_current {
        return Err("Cannot remove the currently active workspace worktree.".into());
    }
    if matched.bare {
        return Err("Cannot remove a bare worktree.".into());
    }
    if matched.locked {
        return Err("Cannot remove a locked worktree. Unlock it explicitly with Git first.".into());
    }
    let (status, _) = git_outcome(root, &["worktree", "remove", "--", &matched.path], deadline)?;
    if !status.success() {
        return Err(
            "Git refused to remove this worktree. Ensure it has no uncommitted or untracked files before retrying."
                .into(),
        );
    }
    read_in_root(root, activation, deadline)
}

#[tauri::command]
pub async fn git_workspace_worktrees(request: Request) -> Result<WorktreesSnapshot, String> {
    trusted(request.trusted)?;
    let activation = active_workspace_generation();
    super::super::blocking::run(move || {
        let root = with_root_activation(|| current_root(&request.workspace_path, activation))?;
        let result = read_in_root(&root, activation, Instant::now() + READ_TIMEOUT);
        with_root_activation(|| current_root(&request.workspace_path, activation))?;
        result
    })
    .await
}

#[tauri::command]
pub async fn git_workspace_add_worktree(
    request: AddWorktreeRequest,
) -> Result<WorktreesSnapshot, String> {
    trusted(request.trusted)?;
    super::super::blocking::run(move || {
        let _guard = MutationGuard::acquire()?;
        let root =
            with_root_activation(|| current_root(&request.workspace_path, request.activation))?;
        let result = add_worktree_in_root(
            &root,
            request.activation,
            &request.path,
            &request.branch,
            request.create_branch,
            Instant::now() + WRITE_TIMEOUT,
        );
        with_root_activation(|| current_root(&request.workspace_path, request.activation))?;
        result
    })
    .await
}

#[tauri::command]
pub async fn git_workspace_remove_worktree(
    request: RemoveWorktreeRequest,
) -> Result<WorktreesSnapshot, String> {
    trusted(request.trusted)?;
    super::super::blocking::run(move || {
        let _guard = MutationGuard::acquire()?;
        let root =
            with_root_activation(|| current_root(&request.workspace_path, request.activation))?;
        let result = remove_worktree_in_root(
            &root,
            request.activation,
            &request.worktree_path,
            Instant::now() + WRITE_TIMEOUT,
        );
        with_root_activation(|| current_root(&request.workspace_path, request.activation))?;
        result
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempRepo(PathBuf);
    impl TempRepo {
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for TempRepo {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn init_repo() -> TempRepo {
        static NEXT_WORKTREE_TEST_ID: AtomicU64 = AtomicU64::new(0);
        let root = std::env::temp_dir().join(format!(
            "ide-worktree-test-{}-{}",
            std::process::id(),
            NEXT_WORKTREE_TEST_ID.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&root).unwrap();
        let dir = TempRepo(root.canonicalize().unwrap());
        let deadline = Instant::now() + WRITE_TIMEOUT;
        git(dir.path(), &["init", "-b", "main"], deadline).unwrap();
        git(dir.path(), &["config", "user.name", "Test User"], deadline).unwrap();
        git(dir.path(), &["config", "user.email", "test@example.com"], deadline).unwrap();
        fs::write(dir.path().join("README.md"), "hello\n").unwrap();
        git(dir.path(), &["add", "README.md"], deadline).unwrap();
        git(dir.path(), &["commit", "-m", "initial"], deadline).unwrap();
        dir
    }

    #[test]
    fn parses_normal_detached_locked_prunable_and_spaced_paths() {
        let oid1 = "1111111111111111111111111111111111111111";
        let oid2 = "2222222222222222222222222222222222222222";
        let raw = format!(
            "worktree /repo/main worktree\0HEAD {oid1}\0branch refs/heads/develop\0\0\
             worktree /repo/.worktrees/feature-x\0HEAD {oid2}\0detached\0locked waiting\0prunable gitdir file points to non-existent location\0\0"
        );
        let parsed = parse_worktrees(&raw, Path::new("/repo/main worktree")).unwrap();
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].branch.as_deref(), Some("develop"));
        assert!(parsed[0].is_current);
        assert!(!parsed[0].detached);
        assert_eq!(parsed[1].branch, None);
        assert!(parsed[1].detached);
        assert!(parsed[1].locked);
        assert!(parsed[1].prunable);
        assert!(!parsed[1].is_current);
    }

    #[test]
    fn parses_bare_worktree_entry() {
        let raw = "worktree /repo/bare.git\0bare\0\0";
        let parsed = parse_worktrees(raw, Path::new("/other")).unwrap();
        assert_eq!(parsed.len(), 1);
        assert!(parsed[0].bare);
        assert_eq!(parsed[0].head, None);
        assert!(!parsed[0].is_current);
    }

    #[test]
    fn rejects_malformed_output_and_invalid_head() {
        assert!(parse_worktrees("HEAD 1234\0\0", Path::new("/repo")).is_err());
        assert!(parse_worktrees("worktree /repo\0HEAD not-a-sha\0\0", Path::new("/repo")).is_err());
    }

    #[test]
    fn rejects_invalid_worktree_paths() {
        assert!(validate_worktree_relative_path("").is_err());
        assert!(validate_worktree_relative_path("/tmp/outside").is_err());
        assert!(validate_worktree_relative_path("../escape").is_err());
        assert!(validate_worktree_relative_path(".worktrees/../escape").is_err());
        assert!(validate_worktree_relative_path(".git/nested").is_err());
        assert_eq!(
            validate_worktree_relative_path(".worktrees/feature-1").unwrap(),
            ".worktrees/feature-1"
        );
    }

    #[test]
    fn adds_lists_refuses_dirty_and_removes_clean_worktree() {
        let repo = init_repo();
        let deadline = Instant::now() + WRITE_TIMEOUT;

        let added = add_worktree_in_root(
            repo.path(),
            1,
            ".worktrees/feat-a",
            "feat/a",
            true,
            deadline,
        )
        .unwrap();
        assert_eq!(added.worktrees.len(), 2);
        let feat = added
            .worktrees
            .iter()
            .find(|item| item.branch.as_deref() == Some("feat/a"))
            .unwrap();
        assert!(!feat.is_current);

        // Cannot remove current workspace worktree.
        let current_path = added
            .worktrees
            .iter()
            .find(|item| item.is_current)
            .unwrap()
            .path
            .clone();
        assert!(remove_worktree_in_root(repo.path(), 1, &current_path, deadline).is_err());

        // Cannot remove dirty worktree without force.
        fs::write(Path::new(&feat.path).join("dirty.txt"), "unsaved\n").unwrap();
        assert!(remove_worktree_in_root(repo.path(), 1, &feat.path, deadline).is_err());

        // Clean worktree removes cleanly.
        fs::remove_file(Path::new(&feat.path).join("dirty.txt")).unwrap();
        let remaining = remove_worktree_in_root(repo.path(), 1, &feat.path, deadline).unwrap();
        assert_eq!(remaining.worktrees.len(), 1);
    }
}
