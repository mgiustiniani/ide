import { Button, Icon } from "@ide/ui";
import type { WorkspaceInfo } from "@ide/contracts";
import { ariaShortcut, shortcutTitle, type KeymapPreference } from "../keymap/workbenchKeymap";

interface Props {
  workspace: WorkspaceInfo | null;
  loading: boolean;
  ready: boolean;
  folderSupported: boolean;
  keymap: KeymapPreference;
  openWorkspaces?: (restoreFocus: () => void) => void;
  openFolder?: () => void;
  xcomAvailable: boolean;
  openXcom(): void;
  openSettings(): void;
  openSearch(): void;
  openCommands(): void;
  openRefactoring?: () => void;
  openGit?: () => void;
  openStructure?: () => void;
  openExecution?: () => void;
  onToggleLeftSidebar?: () => void;
  onToggleBottomPanel?: () => void;
  history: {
    canGoBack: boolean;
    canGoForward: boolean;
    historyError: string | null;
    goBack(): void;
    goForward(): void;
  };
}

export function DesktopWorkbenchHeader(props: Props) {
  const { workspace, loading, keymap, history } = props;
  const shortcut = (action: Parameters<typeof ariaShortcut>[1], title: string) => ({
    "aria-keyshortcuts": ariaShortcut(keymap, action), title: shortcutTitle(keymap, action, title),
  });
  return (
    <header className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-x-3 border-b border-[var(--border-default)] bg-[var(--surface-header)] px-3 py-1 text-[var(--text-primary)]">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span
          aria-hidden="true"
          className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[var(--button-bg)] text-xs font-bold tracking-tight text-[var(--button-text)]"
        >
          P
        </span>
        <span className="mr-1 text-xs font-semibold tracking-tight text-[var(--text-secondary)]">IDE</span>
        {loading ? <span role="status" title={workspace?.rootPath}
          className="text-xs text-[var(--text-muted)]">Workspace: loading…</span> : (
          <Button type="button" variant="secondary" size="sm"
            className="min-w-0 max-w-64 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] font-medium [&>span]:truncate"
            title={workspace?.rootPath} aria-haspopup="dialog" disabled={!props.openWorkspaces}
            onClick={event => {
              const button = event.currentTarget;
              button.focus();
              props.openWorkspaces?.(() => {
                if (button.isConnected && !button.disabled && !button.ownerDocument.querySelector("dialog[open]"))
                  button.focus({ preventScroll: true });
              });
            }}>
            {workspace ? `Workspace: ${workspace.name}` : "Workspaces"}
          </Button>
        )}
        <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-[var(--border-default)]" />
        <div className="flex items-center gap-0.5" role="group" aria-label="Navigation">
          <Button type="button" variant="ghost" size="sm" aria-label="Navigate Back"
            {...shortcut("workbench.navigate-back", "Navigate Back")} disabled={!history.canGoBack}
            onClick={history.goBack}><Icon type="arrow-left" size={14} /></Button>
          <Button type="button" variant="ghost" size="sm" aria-label="Navigate Forward"
            {...shortcut("workbench.navigate-forward", "Navigate Forward")} disabled={!history.canGoForward}
            onClick={history.goForward}><Icon type="arrow-right" size={14} /></Button>
        </div>
        <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-[var(--border-default)]" />
        <div className="flex items-center gap-1" role="group" aria-label="Project actions">
          {props.folderSupported && <Button type="button" variant="ghost" size="sm"
            onClick={props.openFolder} disabled={!props.openFolder}>
            <span className="inline-flex items-center gap-1.5"><Icon type="folder-open" size={13} />Open Folder…</span>
          </Button>}
          {props.openRefactoring && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              title="Open refactoring actions for the active language and RefactorKit status"
              onClick={props.openRefactoring}
            >
              <span className="inline-flex items-center gap-1.5"><Icon type="wrench" size={13} />Refactor</span>
            </Button>
          )}
          {props.openGit && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              title="Open Git Source Control"
              onClick={props.openGit}
            >
              <span className="inline-flex items-center gap-1.5"><Icon type="git-branch" size={13} />Git</span>
            </Button>
          )}
          {props.openStructure && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              title="Open Document Structure"
              onClick={props.openStructure}
            >
              <span className="inline-flex items-center gap-1.5"><Icon type="layers" size={13} />Structure</span>
            </Button>
          )}
          {props.openExecution && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              title="Open Run / Test / Debug panel"
              onClick={props.openExecution}
            >
              <span className="inline-flex items-center gap-1.5"><Icon type="play" size={13} />Run</span>
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            title={
              props.xcomAvailable
                ? undefined
                : "Project Foundry preview is unavailable on this host"
            }
            onClick={props.openXcom}
          >
            New XCOM 2 Project
          </Button>
        </div>
        {history.historyError && <span role="status" className="min-w-0 text-xs text-[var(--text-secondary)]">
          {history.historyError}
        </span>}
      </div>
      <div className="flex items-center gap-1" role="group" aria-label="Quick actions">
        <Button type="button" variant="ghost" size="sm" disabled={!props.ready} onClick={props.openSearch}
          {...shortcut("workbench.search-everywhere", "Search commands, files, Java symbols, and project text")}>
          <span className="inline-flex items-center gap-1.5"><Icon type="search" size={13} />Search</span>
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={props.openCommands}
          {...shortcut("workbench.commands", "Search commands")}>
          <span className="inline-flex items-center gap-1.5"><Icon type="command" size={13} />Commands</span>
        </Button>
        {(props.onToggleLeftSidebar || props.onToggleBottomPanel) && (
          <>
            <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-[var(--border-default)]" />
            {props.onToggleLeftSidebar && (
              <Button type="button" variant="ghost" size="sm" aria-label="Toggle Left Sidebar"
                title="Toggle Left Sidebar" onClick={props.onToggleLeftSidebar}>
                <Icon type="sidebar" size={14} />
              </Button>
            )}
            {props.onToggleBottomPanel && (
              <Button type="button" variant="ghost" size="sm" aria-label="Toggle Bottom Panel"
                title="Toggle Terminal / Bottom Panel" onClick={props.onToggleBottomPanel}>
                <Icon type="terminal" size={14} />
              </Button>
            )}
          </>
        )}
        <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-[var(--border-default)]" />
        <Button type="button" variant="ghost" size="sm" onClick={props.openSettings}
          {...shortcut("workbench.settings", "Settings")}>
          <span className="inline-flex items-center gap-1.5"><Icon type="settings" size={13} />Settings</span>
        </Button>
      </div>
    </header>
  );
}
