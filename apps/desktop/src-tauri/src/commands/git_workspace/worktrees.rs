//! Read-only Git worktree enumeration using NUL-delimited porcelain output.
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

fn canonical_text(path: &Path) -> String {
    path.canonicalize()
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .into_owned()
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

#[cfg(test)]
mod tests {
    use super::*;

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
}
