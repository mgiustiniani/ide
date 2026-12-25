import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useWorkspaceEntryController } from "./useWorkspaceEntryController";
import type { WorkspaceContextSnapshot, WorkspaceController } from "./useWorkspaceController";

function fixture() {
  const active = { id: "active", name: "Active", rootPath: "/active" };
  const recent = { id: "recent", name: "Recent", rootPath: "/recent", lastOpenedAt: "2026-01-03T00:00:00Z" };
  const scope: WorkspaceContextSnapshot = { workspaceId: active.id, generation: 1, isSwitching: false, isMetadataLoading: false };
  const workspace: WorkspaceController = {
    workspaceInfo: active, workspaceRegistry: { version: 1, currentWorkspaceId: active.id, workspaces: [active, recent] },
    isLoading: false, switchingWorkspaceId: null, isChoosingFolder: false, error: null,
    currentWorkspaceId: active.id, generation: 1, refresh: vi.fn(), refreshWorkspace: vi.fn(),
    switchWorkspace: vi.fn().mockResolvedValue(undefined), openFolder: vi.fn().mockResolvedValue(undefined),
    getGeneration: () => scope.generation, getContext: () => scope,
  };
  return { workspace, scope };
}

it("retires the chooser and refuses dispatch from its stale workspace generation", async () => {
  const { workspace, scope } = fixture();
  const { result, rerender } = renderHook(({ selected }) => useWorkspaceEntryController(selected, undefined, vi.fn()),
    { initialProps: { selected: workspace } });
  act(() => result.current.openWorkspaces?.(vi.fn()));
  expect(result.current.dialog?.view).toBe("workspaces");
  const chooseRecent = result.current.switchRecent;
  const openNew = result.current.actions.newProject;
  scope.generation += 1;
  await expect(chooseRecent("recent")).rejects.toThrow("The workspace list changed.");
  act(() => openNew?.());
  expect(workspace.switchWorkspace).not.toHaveBeenCalled();
  rerender({ selected: { ...workspace, generation: scope.generation } });
  expect(result.current.dialog).toBeUndefined();
  act(() => result.current.actions.newProject?.());
  expect(result.current.dialog).toEqual({ view: "new-project", workspaceId: "active", generation: 2 });
});

it("keeps the next project workflow open when the old chooser is dismissed", () => {
  const { workspace } = fixture();
  const { result } = renderHook(() => useWorkspaceEntryController(workspace, undefined, vi.fn()));
  act(() => result.current.openWorkspaces?.(vi.fn()));
  const oldClose = result.current.close;
  act(() => result.current.actions.newProject?.());
  act(() => oldClose());
  expect(result.current.dialog?.view).toBe("new-project");
  expect(result.current.actions.cloneRepository).toBeUndefined();
});

it.each([false, true])("restores toolbar focus after the folder chooser only on the originating activation (switched: %s)", async switched => {
  const { workspace, scope } = fixture();
  const restore = vi.fn();
  const { result, rerender } = renderHook(({ selected }) => useWorkspaceEntryController(selected, undefined, vi.fn()),
    { initialProps: { selected: workspace } });
  let finish: (() => void) | undefined;
  vi.mocked(workspace.openFolder!).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  act(() => result.current.openWorkspaces?.(restore));
  act(() => result.current.actions.openFolder?.());
  expect(result.current.dialog).toBeUndefined();
  expect(restore).not.toHaveBeenCalled();
  rerender({ selected: { ...workspace, isChoosingFolder: true } });
  if (switched) scope.generation += 1;
  await act(async () => { finish?.(); });
  expect(restore).not.toHaveBeenCalled();
  rerender({ selected: { ...workspace, generation: scope.generation } });
  expect(restore).toHaveBeenCalledTimes(switched ? 0 : 1);
});
