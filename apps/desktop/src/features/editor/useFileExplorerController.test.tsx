import type { FileNode } from "@ide/contracts";
import { createFileTreeStore } from "@ide/web-core/state/file-tree-store";
import { FileTreeViewModel } from "@ide/web-core/view-models/file-tree-view-model";
import type { FileTreePort } from "@ide/web-core/ports/file-tree-port";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFileExplorerController } from "./useFileExplorerController";

const folder: FileNode = {
  id: "src",
  name: "src",
  path: "src",
  type: "folder",
};
const file: FileNode = {
  id: "src/main.ts",
  name: "main.ts",
  path: "src/main.ts",
  type: "file",
};

function createHarness(selectedDirectoryPath: string | null = null) {
  let selectedPath = selectedDirectoryPath;
  let context = { workspaceId: "workspace-a" as string | null, generation: 1, isSwitching: false, isMetadataLoading: false };
  const fileTree = {
    toggleFolder: vi.fn(async (_path: string, _isCurrent: () => boolean) => undefined),
  };
  const editor = {
    createFile: vi.fn(async (parentPath: string, name: string) =>
      parentPath ? `${parentPath}/${name}` : name,
    ),
  };
  const getSelectedDirectoryPath = vi.fn(() => selectedPath);
  const getWorkspaceContext = () => ({ ...context });
  const hook = renderHook(() =>
    useFileExplorerController({ fileTree, editor, getSelectedDirectoryPath, getWorkspaceContext }),
  );

  return {
    hook,
    fileTree,
    editor,
    getSelectedDirectoryPath,
    setSelectedPath(path: string | null) {
      selectedPath = path;
    },
    setContext(next: typeof context) { context = next; },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useFileExplorerController", () => {
  it("toggles folders by path and ignores file nodes", async () => {
    const harness = createHarness();

    await act(() => harness.hook.result.current.toggleFolder(folder));
    await act(() => harness.hook.result.current.toggleFolder(file));

    expect(harness.fileTree.toggleFolder).toHaveBeenCalledOnce();
    expect(harness.fileTree.toggleFolder).toHaveBeenCalledWith("src", expect.any(Function));
    expect(harness.fileTree.toggleFolder.mock.calls[0][1]()).toBe(true);
  });

  it("retires an old folder action and its pending read across workspace reactivation", async () => {
    const harness = createHarness();
    const oldAction = harness.hook.result.current.toggleFolder;
    await act(() => oldAction(folder));
    const oldReadIsCurrent = harness.fileTree.toggleFolder.mock.calls[0][1];
    harness.setContext({ workspaceId: "workspace-b", generation: 2, isSwitching: false, isMetadataLoading: false });
    expect(oldReadIsCurrent()).toBe(false);
    await act(() => oldAction(folder));
    harness.setContext({ workspaceId: "workspace-a", generation: 3, isSwitching: false, isMetadataLoading: false });
    expect(oldReadIsCurrent()).toBe(false);
    await act(() => oldAction(folder));
    expect(harness.fileTree.toggleFolder).toHaveBeenCalledTimes(1);
    harness.hook.rerender();
    await act(() => harness.hook.result.current.toggleFolder(folder));
    expect(harness.fileTree.toggleFolder).toHaveBeenCalledTimes(2);
    expect(harness.fileTree.toggleFolder.mock.calls[1][1]()).toBe(true);
  });

  it.each(["success", "failure"] as const)(
    "preserves the current tree when an earlier workspace folder read ends in %s",
    async (outcome) => {
      const store = createFileTreeStore();
      store.getState().setRootNodes([folder]);
      let resolve!: (nodes: FileNode[]) => void;
      let reject!: (error: Error) => void;
      const port: FileTreePort = {
        getRoot: async () => [],
        getChildren: () => new Promise((ok, fail) => { resolve = ok; reject = fail; }),
        createFile: async () => [], createFolder: async () => [],
        delete: async () => [], rename: async () => [], onFileSelect: () => () => undefined,
      };
      const fileTree = new FileTreeViewModel(store.getState, port);
      let context = { workspaceId: "workspace-a", generation: 1, isSwitching: false, isMetadataLoading: false };
      const hook = renderHook(() => useFileExplorerController({
        fileTree, editor: { createFile: async () => "" }, getSelectedDirectoryPath: () => "",
        getWorkspaceContext: () => ({ ...context }),
      }));
      let pending!: Promise<void>;
      act(() => { pending = hook.result.current.toggleFolder(folder); });
      context = { ...context, workspaceId: "workspace-b", generation: 2 };
      context = { ...context, workspaceId: "workspace-a", generation: 3 };
      const currentFile = { ...file, id: "src/current.ts", name: "current.ts", path: "src/current.ts" };
      store.getState().setRootNodes([{ ...folder, children: [currentFile] }]);
      await act(async () => {
        if (outcome === "success") resolve([file]);
        else reject(new Error("old workspace unavailable"));
        await pending;
      });
      expect(store.getState().rootNodes[0].children).toEqual([currentFile]);
      expect(store.getState().expandedPaths.has("src")).toBe(true);
    },
  );

  it("propagates folder toggle errors to the caller", async () => {
    const harness = createHarness();
    const failure = new Error("folder unavailable");
    harness.fileTree.toggleFolder.mockRejectedValueOnce(failure);

    await expect(harness.hook.result.current.toggleFolder(folder)).rejects.toBe(failure);
    expect(harness.hook.result.current.loadingPaths.has("src")).toBe(false);
  });

  it("tracks in-flight folder loads in loadingPaths until settled", async () => {
    let finish!: (value?: undefined) => void;
    const harness = createHarness();
    harness.fileTree.toggleFolder.mockImplementationOnce(
      () => new Promise<undefined>((resolve) => { finish = resolve; }),
    );

    let pending!: Promise<void>;
    act(() => {
      pending = harness.hook.result.current.toggleFolder(folder);
    });
    expect(harness.hook.result.current.loadingPaths.has("src")).toBe(true);

    await act(async () => {
      finish();
      await pending;
    });
    expect(harness.hook.result.current.loadingPaths.has("src")).toBe(false);
  });

  it("creates files in the selected directory and re-reads the target for each request", async () => {
    const harness = createHarness("src/features");

    await act(() => harness.hook.result.current.createFile("one.ts"));
    expect(harness.editor.createFile).toHaveBeenNthCalledWith(1, "src/features", "one.ts");

    harness.setSelectedPath("tests");
    await act(() => harness.hook.result.current.createFile("two.test.ts"));
    expect(harness.editor.createFile).toHaveBeenNthCalledWith(2, "tests", "two.test.ts");
    expect(harness.getSelectedDirectoryPath).toHaveBeenCalledTimes(2);
  });

  it("uses the workspace root when no directory is selected", async () => {
    const harness = createHarness(null);

    await act(() => harness.hook.result.current.createFile("root.ts"));

    expect(harness.editor.createFile).toHaveBeenCalledWith("", "root.ts");
  });

  it("rethrows creation errors and logs only a sanitized target category and error type", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const harness = createHarness("private/project/secrets");
    const failure = new Error("cannot create Password.java: secret source");
    harness.editor.createFile.mockRejectedValueOnce(failure);

    await expect(harness.hook.result.current.createFile("Password.java")).rejects.toBe(failure);

    expect(consoleError).toHaveBeenCalledWith("[App] Empty-editor file creation failed", {
      target: "<selected-directory>",
      errorType: "Error",
    });
    const logged = JSON.stringify(consoleError.mock.calls);
    expect(logged).not.toContain("private/project");
    expect(logged).not.toContain("Password.java");
    expect(logged).not.toContain("secret source");
  });
});
