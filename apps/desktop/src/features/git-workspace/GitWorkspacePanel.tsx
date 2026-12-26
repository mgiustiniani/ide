import { useState } from "react";
import { UnifiedDiffView } from "@ide/ui";
import { GitRebasePanel } from "./GitRebasePanel";
import { GitBranchDeletePanel } from "./GitBranchDeletePanel";
import { GitMergePanel } from "./GitMergePanel";
import { GitHistoryPanel } from "./GitHistoryPanel";
import { GitBlamePanel } from "./GitBlamePanel";
import { GitWorktreesPanel } from "./GitWorktreesPanel";
import type { GitWorkspaceController } from "./useGitWorkspaceController";

type GitTabId = "changes" | "branches" | "history" | "worktrees";

const TAB_DEFS: Array<{ id: GitTabId; label: string }> = [
  { id: "changes", label: "Changes" },
  { id: "branches", label: "Branches" },
  { id: "history", label: "History" },
  { id: "worktrees", label: "Worktrees" },
];

export function GitWorkspacePanel({ controller: git }: { controller: GitWorkspaceController }) {
  const [activeTab, setActiveTab] = useState<GitTabId>("changes");
  const [newBranch, setNewBranch] = useState("");
  const [targetBranch, setTargetBranch] = useState("");
  const [renameSource, setRenameSource] = useState("");
  const [renameTarget, setRenameTarget] = useState("");

  const hasActiveMerge = Boolean(git.snapshot?.mergeHeads?.length);
  const hasActiveRebase = Boolean(git.snapshot?.rebase);
  const changedCount = git.snapshot?.files.length ?? 0;

  return (
    <section
      aria-label="Git source control"
      aria-busy={Boolean(git.busy)}
      className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-3 text-sm text-[var(--text-primary)] [&_input]:rounded-md [&_input]:border [&_input]:border-[var(--input-border)] [&_input]:bg-[var(--input-bg)] [&_input]:px-2 [&_input]:py-1 [&_input]:text-[var(--text-primary)] [&_select]:rounded-md [&_select]:border [&_select]:border-[var(--input-border)] [&_select]:bg-[var(--input-bg)] [&_select]:px-2 [&_select]:py-1 [&_select]:text-[var(--text-primary)] [&_textarea]:rounded-md [&_textarea]:border [&_textarea]:border-[var(--input-border)] [&_textarea]:bg-[var(--input-bg)] [&_textarea]:px-2 [&_textarea]:py-1 [&_textarea]:text-[var(--text-primary)] [&_button]:rounded-md [&_button]:border [&_button]:border-[var(--border-default)] [&_button]:bg-[var(--surface-panel)] [&_button]:px-2.5 [&_button]:py-1 [&_button]:text-xs [&_button]:font-medium [&_button]:text-[var(--text-primary)] [&_button:hover:not(:disabled)]:bg-[var(--highlight-bg)] [&_button:disabled]:cursor-not-allowed [&_button:disabled]:opacity-50"
    >
      <div className="space-y-2 rounded-lg border border-[var(--border-default)] bg-[var(--surface-panel)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Git Source Control</h2>
          <button
            type="button"
            disabled={!git.trusted || !git.available || Boolean(git.busy)}
            onClick={() => {
              void git.refresh();
            }}
          >
            Refresh Git
          </button>
        </div>
        <label className="flex items-start gap-2 text-xs">
          <input
            type="checkbox"
            checked={git.trusted}
            disabled={!git.available || git.isWriting}
            onChange={(event) => git.setTrusted(event.target.checked)}
          />
          I trust this repository to execute Git hooks and filters.
        </label>
        <p className="text-xs text-[var(--text-secondary)]">
          Git uses saved files and its index. These actions never save editor buffers. Hooks and
          filters can execute repository-configured programs.
        </p>
        {git.snapshot ? (
          <p className="break-all rounded border border-[var(--border-default)] bg-[var(--surface-editor)] px-2 py-1.5 text-xs">
            <span className="font-medium">
              {git.snapshot.branch ?? (git.snapshot.head ? "Detached HEAD" : "No initial commit")}
            </span>
            <span className="text-[var(--text-muted)]"> · {git.snapshot.repositoryRoot}</span>
          </p>
        ) : null}
      </div>

      {!git.available ? (
        <p role="status">Open a workspace and wait for activation before using Git.</p>
      ) : null}
      {git.busy ? <p role="status">{git.busy}</p> : null}
      {git.error ? <p role="alert" className="text-[var(--danger-text)]">{git.error}</p> : null}
      {git.status ? <p role="status">{git.status}</p> : null}

      <div
        role="tablist"
        aria-label="Git views"
        className="flex flex-wrap gap-1 rounded-lg border border-[var(--border-default)] bg-[var(--surface-header)] p-1"
      >
        {TAB_DEFS.map((tab) => {
          const active = activeTab === tab.id;
          const badge =
            tab.id === "changes" && git.snapshot ? changedCount : null;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={[
                "!border-transparent px-2.5 py-1 text-xs font-medium transition-colors",
                active
                  ? "!bg-[var(--highlight-bg)] !text-[var(--text-primary)] !border-[var(--border-active)]"
                  : "!bg-transparent !text-[var(--text-secondary)] hover:!text-[var(--text-primary)]",
              ].join(" ")}
            >
              {tab.label}
              {badge !== null ? (
                <span className="ml-1.5 rounded-full bg-[var(--surface-editor)] px-1.5 py-0.5 text-[10px]">
                  {badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" hidden={activeTab !== "history"} className="space-y-3">
        <GitBlamePanel key={git.workspaceKey} git={git} />
        {git.snapshot ? (
          <>
            <GitHistoryPanel key={`history:${git.workspaceKey}`} git={git} />
            <div className="space-y-2 rounded-lg border border-[var(--border-default)] bg-[var(--surface-panel)] p-3">
              <h3 className="font-semibold">Recent commits in this workspace</h3>
              <ol aria-label="Recent Git commits" className="space-y-2">
                {git.snapshot.commits.map((commit) => (
                  <li
                    key={commit.id}
                    className="rounded border border-[var(--border-default)] bg-[var(--surface-editor)] p-2"
                  >
                    <p className="break-words">{commit.subject}</p>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {commit.id.slice(0, 12)} · {commit.author} · {commit.date}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </>
        ) : (
          <p className="text-xs text-[var(--text-secondary)]">
            Trust and refresh the repository to view commit history.
          </p>
        )}
      </div>

      {git.snapshot ? (
        <>
          <div role="tabpanel" hidden={activeTab !== "changes"} className="space-y-3">
            {hasActiveMerge && (
              <div className="rounded-lg border border-[var(--warning-text)]/40 bg-[var(--warning-bg)] p-2">
                <GitMergePanel key={`merge-active:${git.snapshot.revision}`} git={git} />
              </div>
            )}
            {hasActiveRebase && (
              <div className="rounded-lg border border-[var(--warning-text)]/40 bg-[var(--warning-bg)] p-2">
                <GitRebasePanel key={`rebase-active:${git.snapshot.revision}`} git={git} />
              </div>
            )}

            <div className="space-y-2 rounded-lg border border-[var(--border-default)] bg-[var(--surface-panel)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">Changes</h3>
                <button
                  type="button"
                  disabled={
                    Boolean(git.busy) ||
                    (!git.snapshot.files.some((file) => file.staged) &&
                      !hasActiveMerge &&
                      !hasActiveRebase)
                  }
                  onClick={() => {
                    void git.review(null, true);
                  }}
                >
                  Review all staged changes
                </button>
              </div>
              {git.snapshot.files.length === 0 ? (
                <p role="status" className="text-xs text-[var(--text-secondary)]">
                  No changed files in this workspace.
                </p>
              ) : null}
              <ul aria-label="Git changed files" className="space-y-2">
                {git.snapshot.files.map((file) => (
                  <li
                    key={file.path}
                    className="space-y-1.5 rounded-md border border-[var(--border-default)] bg-[var(--surface-editor)] p-2.5"
                  >
                    <p className="whitespace-pre-wrap break-all font-medium">
                      {file.path}
                      {file.originalPath ? ` (from ${file.originalPath})` : ""}
                    </p>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {file.staged ? "Staged" : "Not staged"}
                      {file.unstaged ? " · Unstaged changes" : ""}
                      {git.isDirty(file.path) ? " · Unsaved editor changes" : ""}
                      {file.conflict ? " · Conflict" : ""}
                      {file.directory ? " · Directory or submodule" : ""}
                    </p>
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      {file.unstaged ? (
                        <button
                          type="button"
                          disabled={Boolean(git.busy) || file.directory}
                          aria-label={`Review saved changes in ${file.path}`}
                          onClick={() => {
                            void git.review(file.path, false);
                          }}
                        >
                          Review saved changes
                        </button>
                      ) : null}
                      {file.staged ? (
                        <>
                          <button
                            type="button"
                            disabled={Boolean(git.busy) || file.directory}
                            aria-label={`Review staged changes in ${file.path}`}
                            onClick={() => {
                              void git.review(file.path, true);
                            }}
                          >
                            Review staged changes
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(git.busy) || !git.mutationsAvailable || file.directory}
                            aria-label={`Unstage ${file.path}`}
                            onClick={() => {
                              void git.unstage(file.path);
                            }}
                          >
                            Unstage
                          </button>
                        </>
                      ) : null}
                      {!file.directory &&
                      file.worktree !== "D" &&
                      !(file.index === "D" && !file.unstaged) ? (
                        <button
                          type="button"
                          disabled={git.isWriting}
                          aria-label={`Open Git file ${file.path}`}
                          onClick={() => {
                            void git.openFile(file.path);
                          }}
                        >
                          Open file
                        </button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            {git.selection ? (
              <div className="space-y-2 rounded-lg border border-[var(--border-default)] bg-[var(--surface-panel)] p-3">
                <h3 className="font-semibold">{git.selection.path ?? "All staged changes"}</h3>
                <UnifiedDiffView
                  label="Git changes review"
                  text={git.selection.text}
                  plain={git.snapshot.files.some(
                    (file) => file.path === git.selection?.path && file.index === "?",
                  )}
                  className="max-h-80 rounded border border-[var(--border-default)] p-2 text-xs"
                />
                {!git.selection.staged && git.selection.path ? (
                  <button
                    type="button"
                    disabled={
                      Boolean(git.busy) || !git.mutationsAvailable || git.isDirty(git.selection.path)
                    }
                    onClick={() => {
                      void git.stage();
                    }}
                  >
                    Stage reviewed saved file
                  </button>
                ) : null}
                {!git.selection.staged && git.selection.path && git.isDirty(git.selection.path) ? (
                  <p role="status" className="text-xs text-[var(--warning-text)]">
                    Save or discard this file's editor changes before staging it.
                  </p>
                ) : null}
              </div>
            ) : null}

            <fieldset
              disabled={git.isWriting}
              className="space-y-2 rounded-lg border border-[var(--border-default)] bg-[var(--surface-panel)] p-3"
            >
              <legend className="px-1 font-semibold">Commit staged changes</legend>
              <label className="flex flex-col gap-1 text-xs">
                Author name
                <input
                  aria-label="Git author name"
                  value={git.authorName}
                  maxLength={256}
                  onChange={(event) => git.setAuthorName(event.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                Author email
                <input
                  aria-label="Git author email"
                  value={git.authorEmail}
                  maxLength={320}
                  onChange={(event) => git.setAuthorEmail(event.target.value)}
                />
              </label>
              <p className="text-xs text-[var(--text-secondary)]">
                Identity applies to this commit; repository configuration is retained.
              </p>
              <label className="flex flex-col gap-1 text-xs">
                Commit message
                <textarea
                  aria-label="Git commit message"
                  value={git.message}
                  maxLength={16000}
                  rows={4}
                  onChange={(event) => git.setMessage(event.target.value)}
                />
              </label>
              {git.snapshot.commitUnavailableReason ? (
                <p role="status" className="text-xs text-[var(--text-secondary)]">
                  {git.snapshot.commitUnavailableReason}
                </p>
              ) : null}
              <p className="text-xs text-[var(--text-secondary)]">
                Review all staged changes to enable Commit. Editor buffers are never saved. Trusted
                Git hooks can change files or staging.
              </p>
              <button
                type="button"
                disabled={!git.canCommit}
                onClick={() => {
                  void git.commit();
                }}
              >
                Commit staged changes
              </button>
            </fieldset>
          </div>

          <div role="tabpanel" hidden={activeTab !== "branches"} className="space-y-3">
            <fieldset
              disabled={
                Boolean(git.busy) ||
                !git.mutationsAvailable ||
                !git.snapshot.head ||
                hasActiveRebase
              }
              className="space-y-2 rounded-lg border border-[var(--border-default)] bg-[var(--surface-panel)] p-3"
            >
              <legend className="px-1 font-semibold">Local branches</legend>
              <label className="flex flex-col gap-1 text-xs">
                New branch from current HEAD
                <input
                  aria-label="New Git branch name"
                  value={newBranch}
                  maxLength={1024}
                  onChange={(event) => setNewBranch(event.target.value)}
                />
              </label>
              <button
                type="button"
                disabled={!newBranch.trim()}
                onClick={() => {
                  void git.branchAction("createBranch", newBranch);
                }}
              >
                Create local branch
              </button>
              <label className="flex flex-col gap-1 text-xs">
                Switch to local branch
                <select
                  aria-label="Target Git branch"
                  value={
                    git.snapshot.localBranches.some((branch) => branch.name === targetBranch)
                      ? targetBranch
                      : ""
                  }
                  onChange={(event) => setTargetBranch(event.target.value)}
                >
                  <option value="">Choose a local branch</option>
                  {git.snapshot.localBranches.map((branch) => (
                    <option key={branch.name} value={branch.name}>
                      {branch.name}
                      {branch.name === git.snapshot!.branch ? " (current)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={
                  !targetBranch ||
                  targetBranch === git.snapshot.branch ||
                  Boolean(git.snapshot.commitUnavailableReason) ||
                  hasActiveMerge ||
                  Boolean(git.branchSwitchUnavailableReason)
                }
                onClick={() => {
                  void git.branchAction("switchBranch", targetBranch);
                }}
              >
                Switch local branch
              </button>
              <label className="flex flex-col gap-1 text-xs">
                Local branch to rename
                <select
                  aria-label="Git branch to rename"
                  value={
                    git.snapshot.localBranches.some((branch) => branch.name === renameSource)
                      ? renameSource
                      : ""
                  }
                  onChange={(event) => setRenameSource(event.target.value)}
                >
                  <option value="">Choose a local branch</option>
                  {git.snapshot.localBranches.map((branch) => (
                    <option key={branch.name} value={branch.name}>
                      {branch.name}
                      {branch.name === git.snapshot!.branch ? " (current)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                Replacement branch name
                <input
                  aria-label="Replacement Git branch name"
                  value={renameTarget}
                  maxLength={1024}
                  onChange={(event) => setRenameTarget(event.target.value)}
                />
              </label>
              <button
                type="button"
                disabled={
                  !git.snapshot.localBranches.some((branch) => branch.name === renameSource) ||
                  !renameTarget.trim() ||
                  git.snapshot.localBranches.some((branch) => branch.name === renameTarget)
                }
                onClick={() => {
                  void git.renameBranch(renameSource, renameTarget);
                }}
              >
                Rename local branch
              </button>
              <p className="text-xs text-[var(--text-secondary)]">
                Renaming keeps saved files and editor drafts. Existing names and branches checked
                out in another worktree are refused. Remote branch names are unchanged.
              </p>
              <p className="text-xs text-[var(--text-secondary)]">
                Creation keeps the current branch. Switching requires saved editor buffers; Git
                checks saved changes before replacing files.
              </p>
              {git.branchSwitchUnavailableReason ? (
                <p role="status" className="text-xs">
                  {git.branchSwitchUnavailableReason}
                </p>
              ) : null}
            </fieldset>
            <GitBranchDeletePanel
              key={`delete:${git.workspaceKey}:${git.snapshot.revision}`}
              git={git}
            />
            {!hasActiveMerge && !hasActiveRebase && (
              <GitMergePanel key={`merge:${git.snapshot.revision}`} git={git} />
            )}
            {!hasActiveRebase && (
              <GitRebasePanel key={`rebase:${git.snapshot.revision}`} git={git} />
            )}
          </div>

          <div role="tabpanel" hidden={activeTab !== "worktrees"} className="space-y-3">
            <GitWorktreesPanel key={`worktrees:${git.workspaceKey}`} git={git} />
          </div>
        </>
      ) : (
        <>
          <div role="tabpanel" hidden={activeTab !== "branches"}>
            <p className="text-xs text-[var(--text-secondary)]">
              Trust and refresh the repository to manage branches, merges, and rebases.
            </p>
          </div>
          <div role="tabpanel" hidden={activeTab !== "worktrees"}>
            <p className="text-xs text-[var(--text-secondary)]">
              Trust and refresh the repository to inspect or manage linked worktrees.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
