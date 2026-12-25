import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { WorkspaceInfo } from "@ide/contracts";
import type { CommandPaletteCommand } from "@ide/ui";
import type { WorkspaceClonePort } from "@ide/web-core/ports";
import type { WorkspaceController, WorkspaceContextSnapshot } from "./useWorkspaceController";

type View = "workspaces" | "recent" | "new-project" | "clone";
type Selection = Pick<WorkspaceContextSnapshot, "generation" | "workspaceId"> & {
  view: View;
  restoreFocus?: () => void;
};

function recentWorkspaces(workspaces: readonly WorkspaceInfo[], activeId: string | null) {
  return workspaces
    .map(workspace => ({ workspace, opened: Date.parse(workspace.lastOpenedAt ?? "") }))
    .filter(({ workspace, opened }) => workspace.id !== activeId && Number.isFinite(opened))
    .sort((left, right) => right.opened - left.opened)
    .map(({ workspace }) => workspace);
}

export function useWorkspaceEntryController(
  workspace: WorkspaceController,
  clone: WorkspaceClonePort | undefined,
  revealWorkspaceError: () => void,
) {
  const [selection, select] = useState<Selection>();
  const [folderReturn, setFolderReturn] = useState<Selection>();
  const [supportedClone, setSupportedClone] = useState<WorkspaceClonePort>();
  useEffect(() => {
    let active = true;
    void clone?.available().then(available => {
      if (active) setSupportedClone(available ? clone : undefined);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [clone]);

  const activeId = workspace.workspaceInfo?.id ?? workspace.workspaceRegistry?.currentWorkspaceId ?? null;
  const recent = useMemo(() => recentWorkspaces(workspace.workspaceRegistry?.workspaces ?? [], activeId),
    [workspace.workspaceRegistry, activeId]);
  const ready = !workspace.isLoading && !workspace.switchingWorkspaceId && !workspace.isChoosingFolder;
  const dialog = selection && selection.workspaceId === workspace.currentWorkspaceId &&
    selection.generation === workspace.generation ? selection : undefined;
  useLayoutEffect(() => {
    if (!folderReturn || !ready) return;
    setFolderReturn(undefined);
    if (!dialog && folderReturn.workspaceId === workspace.currentWorkspaceId &&
        folderReturn.generation === workspace.generation) folderReturn.restoreFocus?.();
  }, [folderReturn, ready, dialog, workspace.currentWorkspaceId, workspace.generation]);

  function currentScope() {
    const scope = workspace.getContext();
    return ready && scope.workspaceId === workspace.currentWorkspaceId &&
      scope.generation === workspace.generation && !scope.isSwitching && !scope.isMetadataLoading ? scope : undefined;
  }

  function present(view: View, restoreFocus?: () => void) {
    const scope = currentScope();
    if (scope) select({
      view, workspaceId: scope.workspaceId, generation: scope.generation,
      ...(restoreFocus && { restoreFocus }),
    });
  }

  const close = () => select(current => current === selection ? undefined : current);
  const chooseFolder = ready ? workspace.openFolder : undefined;
  const openFolder = chooseFolder && (async () => {
    if (!currentScope()) return;
    close();
    try {
      await chooseFolder();
    } finally {
      if (dialog?.restoreFocus) setFolderReturn(dialog);
    }
  });
  const openFolderFromWorkbench = openFolder && (() => { void openFolder().catch(revealWorkspaceError); });
  const newProject = ready && workspace.workspaceInfo ? () => present("new-project") : undefined;
  const openRecent = ready && workspace.workspaceInfo && recent.length ? () => present("recent") : undefined;
  const cloneRepository = ready && clone && supportedClone === clone ? () => present("clone") : undefined;
  const openWorkspaces = ready && (openFolder || newProject || cloneRepository || openRecent)
    ? (restoreFocus: () => void) => present("workspaces", restoreFocus) : undefined;

  async function switchRecent(id: string) {
    if (!currentScope() || !recent.some(workspace => workspace.id === id))
      throw new Error("The workspace list changed. Reopen Workspaces and try again.");
    await workspace.switchWorkspace(id);
  }

  const commands: CommandPaletteCommand[] = [];
  if (openRecent) commands.push({ id: "workspace.open-recent", label: "Open Recent Workspace", category: "Workbench", run: openRecent });
  if (openFolder) commands.push({ id: "workspace.open-folder", label: "Open Folder…", category: "Workbench", run: openFolder });
  if (newProject) commands.push({ id: "workspace.new-project", label: "New Project…", category: "Workbench", run: newProject });
  if (cloneRepository) commands.push({ id: "workspace.clone-repository", label: "Clone Repository…", category: "Workbench", run: cloneRepository });

  return {
    activeId, recent, dialog, close, commands, openWorkspaces, openRecent,
    actions: { openFolder: openFolderFromWorkbench, newProject, cloneRepository },
    switchRecent,
    openRecentFromWelcome: (id: string) => { void switchRecent(id).catch(revealWorkspaceError); },
  };
}
