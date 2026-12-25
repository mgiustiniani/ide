import { useState } from "react";
import type { GitWorkspaceController } from "./useGitWorkspaceController";

/** Linked Git worktree inspection with guarded create, open, and remove actions. */
export function GitWorktreesPanel({ git }: { git: GitWorkspaceController }) {
  const unavailable = !git.supportsWorktrees || !git.trusted || !git.available || Boolean(git.busy);
  const canMutate =
    git.supportsWorktreeMutations &&
    git.trusted &&
    git.available &&
    !git.busy &&
    Boolean(git.worktrees || git.snapshot);
  const worktrees = git.worktrees?.worktrees ?? [];
  const [branch, setBranch] = useState("");
  const [relativePath, setRelativePath] = useState("");
  const [createBranch, setCreateBranch] = useState(true);
  const [confirmRemovePath, setConfirmRemovePath] = useState<string | null>(null);

  const handleCreate = async () => {
    if (!branch.trim() || !relativePath.trim()) return;
    const ok = await git.addWorktree(relativePath, branch, createBranch);
    if (ok) {
      setBranch("");
      setRelativePath("");
    }
  };

  return (
    <details>
      <summary className="font-semibold">Worktrees</summary>
      <p className="text-xs text-[var(--text-secondary)]">
        Inspect, create, remove, or open linked Git worktrees for this repository. Removing a
        worktree never uses force and refuses uncommitted or untracked files.
      </p>
      {!git.supportsWorktrees && (
        <p role="status">This host does not provide Git worktree listing.</p>
      )}
      <button
        type="button"
        disabled={unavailable}
        onClick={() => {
          setConfirmRemovePath(null);
          void git.loadWorktrees();
        }}
      >
        List worktrees
      </button>
      {git.supportsWorktreeMutations && (
        <fieldset className="mt-2 space-y-2 rounded border border-[var(--border-default)] p-2">
          <legend className="px-1 text-xs font-semibold">Create worktree</legend>
          <label className="block text-xs">
            Branch
            <input
              type="text"
              aria-label="Worktree branch name"
              placeholder="feat/my-worktree"
              value={branch}
              onChange={(event) => setBranch(event.target.value)}
              disabled={!canMutate}
              className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-background)] p-1"
            />
          </label>
          <label className="block text-xs">
            Relative path
            <input
              type="text"
              aria-label="Worktree relative path"
              placeholder=".worktrees/my-worktree"
              value={relativePath}
              onChange={(event) => setRelativePath(event.target.value)}
              disabled={!canMutate}
              className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-background)] p-1"
            />
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={createBranch}
              onChange={(event) => setCreateBranch(event.target.checked)}
              disabled={!canMutate}
            />
            Create new branch from HEAD
          </label>
          <button
            type="button"
            disabled={!canMutate || !branch.trim() || !relativePath.trim()}
            onClick={() => {
              void handleCreate();
            }}
          >
            Create worktree
          </button>
        </fieldset>
      )}
      {git.worktrees && (
        <section aria-label="Git worktrees" className="mt-2 space-y-2">
          {!worktrees.length && <p role="status">No worktrees reported.</p>}
          <ul className="max-h-60 space-y-2 overflow-auto">
            {worktrees.map((item) => {
              const badges = [
                item.isCurrent ? "current" : null,
                item.bare ? "bare" : null,
                item.detached ? "detached" : null,
                item.locked ? "locked" : null,
                item.prunable ? "prunable" : null,
              ].filter((badge): badge is string => badge !== null);
              const registeredId = git.registeredWorkspaceIdForWorktree(item.path);
              const removable =
                canMutate && !item.isCurrent && !item.bare && !item.locked;
              const confirming = confirmRemovePath === item.path;
              return (
                <li
                  key={item.path}
                  className="space-y-1 rounded border border-[var(--border-default)] p-2 text-xs"
                >
                  <p className="break-all font-semibold">{item.path}</p>
                  <p className="text-[var(--text-secondary)]">
                    {item.branch ??
                      (item.detached ? "Detached HEAD" : item.bare ? "Bare" : "No branch")}
                    {item.head ? ` · ${item.head.slice(0, 12)}` : ""}
                    {badges.length ? ` · ${badges.join(", ")}` : ""}
                  </p>
                  {!item.isCurrent && !item.bare && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {registeredId && git.canOpenWorktree ? (
                        <button
                          type="button"
                          disabled={Boolean(git.busy)}
                          onClick={() => {
                            void git.openWorktree(item.path);
                          }}
                        >
                          Open workspace
                        </button>
                      ) : (
                        <span className="text-[var(--text-secondary)]">
                          Use Open Folder… to register this worktree.
                        </span>
                      )}
                      {git.supportsWorktreeMutations &&
                        (confirming ? (
                          <>
                            <button
                              type="button"
                              disabled={!removable}
                              onClick={() => {
                                setConfirmRemovePath(null);
                                void git.removeWorktree(item.path);
                              }}
                            >
                              Confirm remove
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRemovePath(null)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={!removable}
                            onClick={() => setConfirmRemovePath(item.path)}
                          >
                            Remove worktree
                          </button>
                        ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </details>
  );
}
