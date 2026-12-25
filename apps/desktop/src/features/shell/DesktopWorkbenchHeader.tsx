import { Button } from "@ide/ui";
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
  openJavaRefactoring?: () => void;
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
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        <span className="mr-1 text-sm font-semibold">IDE</span>
        {props.folderSupported && <Button type="button" variant="ghost" size="sm"
          onClick={props.openFolder} disabled={!props.openFolder}>Open Folder…</Button>}
        <Button type="button" variant="ghost" size="sm" onClick={props.openXcom}
          title={props.xcomAvailable ? undefined : "Project Foundry is unavailable in this desktop composition"}>
          New XCOM 2 Project
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={props.openSettings}
          {...shortcut("workbench.settings", "Settings")}>Settings</Button>
        <Button type="button" variant="ghost" size="sm" aria-label="Navigate Back"
          {...shortcut("workbench.navigate-back", "Navigate Back")} disabled={!history.canGoBack}
          onClick={history.goBack}>←</Button>
        <Button type="button" variant="ghost" size="sm" aria-label="Navigate Forward"
          {...shortcut("workbench.navigate-forward", "Navigate Forward")} disabled={!history.canGoForward}
          onClick={history.goForward}>→</Button>
        <Button type="button" variant="ghost" size="sm" disabled={!props.ready} onClick={props.openSearch}
          {...shortcut("workbench.search-everywhere", "Search commands, files, Java symbols, and project text")}>
          Search
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={props.openCommands}
          {...shortcut("workbench.commands", "Search commands")}>Commands</Button>
        <Button type="button" variant="ghost" size="sm" disabled={!props.openJavaRefactoring}
          onClick={props.openJavaRefactoring}>Java Refactor</Button>
        {history.historyError && <span role="status" className="min-w-0 text-xs text-[var(--text-secondary)]">
          {history.historyError}
        </span>}
      </div>
      {loading ? <span role="status" title={workspace?.rootPath}
        className="text-xs text-[var(--text-muted)]">Workspace: loading…</span> : (
        <Button type="button" variant="secondary" size="sm" className="min-w-0 max-w-72 [&>span]:truncate"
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
    </header>
  );
}
