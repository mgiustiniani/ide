import { useState } from "react";
import { Button, Icon } from "@ide/ui";
import { changeMenuBarStyle, useMenuBarStyle, type MenuBarStyle } from "@ide/ui/appearance";
import type { WorkspaceInfo } from "@ide/contracts";
import { ariaShortcut, shortcutTitle, type KeymapPreference } from "../keymap/workbenchKeymap";

interface Props {
  workspace: WorkspaceInfo | null;
  loading: boolean;
  ready: boolean;
  folderSupported: boolean;
  keymap: KeymapPreference;
  gitBranch?: string | null;
  menuBarStyle?: MenuBarStyle;
  openWorkspaces?: (restoreFocus: () => void) => void;
  openFolder?: () => void;
  openNewProject?: () => void;
  onSaveAll?: () => void;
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

interface MenuEntry {
  label: string;
  shortcut?: string;
  disabled?: boolean;
  onSelect: () => void;
}

type MenuGroupId = "main" | "file" | "navigate" | "refactor" | "view" | "run" | "tools";

export function DesktopWorkbenchHeader(props: Props) {
  const { workspace, loading, keymap, history } = props;
  const storedMenuBarStyle = useMenuBarStyle();
  const effectiveMenuBarStyle = props.menuBarStyle ?? storedMenuBarStyle;
  const [openMenu, setOpenMenu] = useState<MenuGroupId | null>(null);

  const shortcut = (action: Parameters<typeof ariaShortcut>[1], title: string) => ({
    "aria-keyshortcuts": ariaShortcut(keymap, action),
    title: shortcutTitle(keymap, action, title),
  });

  const runAndClose = (action?: () => void) => {
    setOpenMenu(null);
    action?.();
  };

  const classicMenus: ReadonlyArray<{ id: Exclude<MenuGroupId, "main">; label: string; items: MenuEntry[] }> = [
    {
      id: "file",
      label: "File",
      items: [
        ...(props.openNewProject
          ? [{ label: "New Project…", onSelect: () => runAndClose(props.openNewProject) }]
          : []),
        ...(props.folderSupported && props.openFolder
          ? [{ label: "Open Folder…", onSelect: () => runAndClose(props.openFolder) }]
          : []),
        ...(props.onSaveAll
          ? [{ label: "Save All", shortcut: "Ctrl+S", onSelect: () => runAndClose(props.onSaveAll) }]
          : []),
        ...(props.openWorkspaces
          ? [{ label: "Switch Workspace…", onSelect: () => runAndClose(() => props.openWorkspaces?.(() => undefined)) }]
          : []),
        { label: "New XCOM 2 Project…", onSelect: () => runAndClose(props.openXcom) },
      ],
    },
    {
      id: "navigate",
      label: "Navigate",
      items: [
        { label: "Search Everywhere…", disabled: !props.ready, onSelect: () => runAndClose(props.openSearch) },
        { label: "Back", disabled: !history.canGoBack, onSelect: () => runAndClose(history.goBack) },
        { label: "Forward", disabled: !history.canGoForward, onSelect: () => runAndClose(history.goForward) },
        ...(props.openStructure
          ? [{ label: "File Structure", onSelect: () => runAndClose(props.openStructure) }]
          : []),
      ],
    },
    {
      id: "refactor",
      label: "Refactor",
      items: [
        {
          label: "Refactor Hub…",
          shortcut: "Ctrl+Alt+Shift+T",
          disabled: !props.openRefactoring,
          onSelect: () => runAndClose(props.openRefactoring),
        },
      ],
    },
    {
      id: "view",
      label: "View",
      items: [
        ...(props.onToggleLeftSidebar
          ? [{ label: "Toggle Left Sidebar", onSelect: () => runAndClose(props.onToggleLeftSidebar) }]
          : []),
        ...(props.onToggleBottomPanel
          ? [{ label: "Toggle Terminal / Bottom Panel", onSelect: () => runAndClose(props.onToggleBottomPanel) }]
          : []),
        {
          label:
            effectiveMenuBarStyle === "classic"
              ? "Switch to Compact Menu (New UI)"
              : "Show Classic Menu Bar",
          onSelect: () =>
            runAndClose(() =>
              changeMenuBarStyle(effectiveMenuBarStyle === "classic" ? "compact" : "classic"),
            ),
        },
      ],
    },
    {
      id: "run",
      label: "Run",
      items: [
        ...(props.openExecution
          ? [{ label: "Run / Test / Debug Panel", onSelect: () => runAndClose(props.openExecution) }]
          : []),
        ...(props.openGit
          ? [{ label: "Git Source Control", onSelect: () => runAndClose(props.openGit) }]
          : []),
      ],
    },
    {
      id: "tools",
      label: "Tools",
      items: [
        { label: "Command Palette…", onSelect: () => runAndClose(props.openCommands) },
        { label: "Settings…", onSelect: () => runAndClose(props.openSettings) },
      ],
    },
  ];

  const compactMenuItems: MenuEntry[] = [
    ...(props.openNewProject
      ? [{ label: "New Project…", onSelect: () => runAndClose(props.openNewProject) }]
      : []),
    ...(props.folderSupported && props.openFolder
      ? [{ label: "Open Folder…", onSelect: () => runAndClose(props.openFolder) }]
      : []),
    ...(props.onSaveAll
      ? [{ label: "Save All", shortcut: "Ctrl+S", onSelect: () => runAndClose(props.onSaveAll) }]
      : []),
    ...(props.openStructure
      ? [{ label: "File Structure", onSelect: () => runAndClose(props.openStructure) }]
      : []),
    {
      label: "Refactor Hub…",
      shortcut: "Ctrl+Alt+Shift+T",
      disabled: !props.openRefactoring,
      onSelect: () => runAndClose(props.openRefactoring),
    },
    { label: "Command Palette…", onSelect: () => runAndClose(props.openCommands) },
    { label: "Settings…", onSelect: () => runAndClose(props.openSettings) },
    {
      label: "Show Classic Menu Bar",
      onSelect: () => runAndClose(() => changeMenuBarStyle("classic")),
    },
  ];

  return (
    <div className="shrink-0 border-b border-[var(--border-default)] bg-[var(--surface-header)] text-[var(--text-primary)]">
      {openMenu && (
        <div
          className="fixed inset-0 z-40"
          aria-hidden="true"
          onPointerDown={() => setOpenMenu(null)}
        />
      )}

      {effectiveMenuBarStyle === "classic" && (
        <nav
          aria-label="Main menu bar"
          className="flex h-7 items-center gap-0.5 border-b border-[var(--border-default)] px-2 text-xs"
        >
          {classicMenus.map((group) => (
            <div key={group.id} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={openMenu === group.id}
                className={`rounded px-2 py-0.5 text-xs transition-colors ${
                  openMenu === group.id
                    ? "bg-[var(--highlight-bg)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--highlight-bg)] hover:text-[var(--text-primary)]"
                }`}
                onClick={() => setOpenMenu((cur) => (cur === group.id ? null : group.id))}
                onMouseEnter={() => {
                  if (openMenu && openMenu !== "main") setOpenMenu(group.id);
                }}
              >
                {group.label}
              </button>
              {openMenu === group.id && (
                <div
                  role="menu"
                  aria-label={`${group.label} menu`}
                  className="absolute left-0 top-full z-50 mt-0.5 min-w-56 rounded border border-[var(--border-default)] bg-[var(--surface-overlay)] p-1 shadow-xl"
                >
                  {group.items.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      role="menuitem"
                      disabled={item.disabled}
                      className="flex w-full items-center justify-between gap-4 rounded px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] disabled:opacity-45"
                      onClick={item.onSelect}
                    >
                      <span>{item.label}</span>
                      {item.shortcut ? (
                        <span className="text-[10px] text-[var(--text-muted)]">{item.shortcut}</span>
                      ) : null}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </nav>
      )}

      <header className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2.5 py-1">
        {/* Left zone: Compact Main Menu (New UI) + Workspace + Git branch + Navigation */}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {effectiveMenuBarStyle === "compact" && (
            <div className="relative">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Main Menu"
                aria-haspopup="menu"
                aria-expanded={openMenu === "main"}
                title="Main Menu (New UI)"
                onClick={() => setOpenMenu((cur) => (cur === "main" ? null : "main"))}
              >
                <span aria-hidden="true" className="text-sm leading-none">☰</span>
              </Button>
              {openMenu === "main" && (
                <div
                  role="menu"
                  aria-label="Main Menu"
                  className="absolute left-0 top-full z-50 mt-1 min-w-56 rounded border border-[var(--border-default)] bg-[var(--surface-overlay)] p-1 shadow-xl"
                >
                  {compactMenuItems.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      role="menuitem"
                      disabled={item.disabled}
                      className="flex w-full items-center justify-between gap-4 rounded px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] disabled:opacity-45"
                      onClick={item.onSelect}
                    >
                      <span>{item.label}</span>
                      {item.shortcut ? (
                        <span className="text-[10px] text-[var(--text-muted)]">{item.shortcut}</span>
                      ) : null}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <span
            aria-hidden="true"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[var(--button-bg)] text-xs font-bold tracking-tight text-[var(--button-text)]"
          >
            P
          </span>

          {loading ? (
            <span role="status" title={workspace?.rootPath} className="text-xs text-[var(--text-muted)]">
              Workspace: loading…
            </span>
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-w-0 max-w-56 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] font-medium [&>span]:truncate"
              title={workspace?.rootPath}
              aria-haspopup="dialog"
              disabled={!props.openWorkspaces}
              onClick={(event) => {
                const button = event.currentTarget;
                button.focus();
                props.openWorkspaces?.(() => {
                  if (button.isConnected && !button.disabled && !button.ownerDocument.querySelector("dialog[open]")) {
                    button.focus({ preventScroll: true });
                  }
                });
              }}
            >
              {workspace ? `Workspace: ${workspace.name}` : "Workspaces"}
            </Button>
          )}

          {props.gitBranch && props.openGit ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              title={`Git branch ${props.gitBranch} — Open Git Source Control`}
              onClick={props.openGit}
            >
              <span className="inline-flex max-w-32 items-center gap-1 truncate text-xs">
                <Icon type="git-branch" size={13} />
                <span className="truncate">{props.gitBranch}</span>
              </span>
            </Button>
          ) : null}

          <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-[var(--border-default)]" />

          <div className="flex items-center gap-0.5" role="group" aria-label="Navigation">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Navigate Back"
              {...shortcut("workbench.navigate-back", "Navigate Back")}
              disabled={!history.canGoBack}
              onClick={history.goBack}
            >
              <Icon type="arrow-left" size={14} />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Navigate Forward"
              {...shortcut("workbench.navigate-forward", "Navigate Forward")}
              disabled={!history.canGoForward}
              onClick={history.goForward}
            >
              <Icon type="arrow-right" size={14} />
            </Button>
          </div>

          {props.folderSupported && (
            <Button type="button" variant="ghost" size="sm" onClick={props.openFolder} disabled={!props.openFolder}>
              <span className="inline-flex items-center gap-1.5">
                <Icon type="folder-open" size={13} />
                Open Folder…
              </span>
            </Button>
          )}

          {history.historyError && (
            <span role="status" className="min-w-0 text-xs text-[var(--text-secondary)]">
              {history.historyError}
            </span>
          )}
        </div>

        {/* Right zone: Run, Refactor, Search Everywhere, Commands, Layout toggles, Settings */}
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Quick actions">
          {props.openExecution && (
            <Button type="button" variant="ghost" size="sm" title="Open Run / Test / Debug panel" onClick={props.openExecution}>
              <span className="inline-flex items-center gap-1.5">
                <Icon type="play" size={13} />
                Run
              </span>
            </Button>
          )}
          {props.openRefactoring && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              title="Open refactoring actions for the active language and RefactorKit status"
              onClick={props.openRefactoring}
            >
              <span className="inline-flex items-center gap-1.5">
                <Icon type="wrench" size={13} />
                Refactor
              </span>
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            title={props.xcomAvailable ? undefined : "Project Foundry preview is unavailable on this host"}
            onClick={props.openXcom}
          >
            New XCOM 2 Project
          </Button>

          <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-[var(--border-default)]" />

          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)]"
            disabled={!props.ready}
            onClick={props.openSearch}
            {...shortcut("workbench.search-everywhere", "Search commands, files, Java symbols, and project text")}
          >
            <span className="inline-flex items-center gap-1.5">
              <Icon type="search" size={13} />
              Search
            </span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={props.openCommands}
            {...shortcut("workbench.commands", "Search commands")}
          >
            <span className="inline-flex items-center gap-1.5">
              <Icon type="command" size={13} />
              Commands
            </span>
          </Button>

          {(props.onToggleLeftSidebar || props.onToggleBottomPanel) && (
            <>
              <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-[var(--border-default)]" />
              {props.onToggleLeftSidebar && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label="Toggle Left Sidebar"
                  title="Toggle Left Sidebar"
                  onClick={props.onToggleLeftSidebar}
                >
                  <Icon type="sidebar" size={14} />
                </Button>
              )}
              {props.onToggleBottomPanel && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label="Toggle Bottom Panel"
                  title="Toggle Terminal / Bottom Panel"
                  onClick={props.onToggleBottomPanel}
                >
                  <Icon type="terminal" size={14} />
                </Button>
              )}
            </>
          )}

          <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-[var(--border-default)]" />

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={props.openSettings}
            {...shortcut("workbench.settings", "Settings")}
          >
            <span className="inline-flex items-center gap-1.5">
              <Icon type="settings" size={13} />
              Settings
            </span>
          </Button>
        </div>
      </header>
    </div>
  );
}
