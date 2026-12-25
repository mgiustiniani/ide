import type { GitWorkspaceController } from "./useGitWorkspaceController";

/** Read-only list of Git worktrees attached to the active repository. */
export function GitWorktreesPanel({ git }: { git: GitWorkspaceController }) {
  const unavailable = !git.supportsWorktrees || !git.trusted || !git.available || Boolean(git.busy);
  const worktrees = git.worktrees?.worktrees ?? [];
  return (
    <details>
      <summary className="font-semibold">Worktrees</summary>
      <p className="text-xs text-[var(--text-secondary)]">
        Inspect linked Git worktrees for this repository. Opening another worktree uses the
        standard guarded workspace switcher.
      </p>
      {!git.supportsWorktrees && (
        <p role="status">This host does not provide Git worktree listing.</p>
      )}
      <button
        type="button"
        disabled={unavailable}
        onClick={() => {
          void git.loadWorktrees();
        }}
      >
        List worktrees
      </button>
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
              return (
                <li
                  key={item.path}
                  className="rounded border border-[var(--border-default)] p-2 text-xs"
                >
                  <p className="break-all font-semibold">{item.path}</p>
                  <p className="text-[var(--text-secondary)]">
                    {item.branch ?? (item.detached ? "Detached HEAD" : item.bare ? "Bare" : "No branch")}
                    {item.head ? ` · ${item.head.slice(0, 12)}` : ""}
                    {badges.length ? ` · ${badges.join(", ")}` : ""}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </details>
  );
}
