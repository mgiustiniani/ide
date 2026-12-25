import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TauriFileTreeAdapter } from "./file-tree-tauri";
import { EditorOpenCoordinator } from "@ide/web-core/editor-open-coordinator";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);

describe("TauriFileTreeAdapter", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("keeps the newest workspace authority when root listings finish out of order", async () => {
    const adapter = new TauriFileTreeAdapter();
    let first!: (value: unknown) => void;
    let second!: (value: unknown) => void;
    invokeMock.mockImplementationOnce(() => new Promise(resolve => { first = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { second = resolve; }))
      .mockResolvedValueOnce({ workspaceGeneration: 2, files: [], truncated: false, partial: false });
    const oldListing = adapter.getRoot();
    const newListing = adapter.getRoot();
    second({ name: "b", path: "/workspace/b", type: "directory", workspaceGeneration: 2, children: [] });
    await newListing;
    first({ name: "a", path: "/workspace/a", type: "directory", workspaceGeneration: 1, children: [] });
    await oldListing;
    await adapter.searchFiles("main");
    expect(invokeMock).toHaveBeenLastCalledWith("search_workspace_files", {
      query: "main", expectedWorkspaceRoot: "/workspace/b", expectedWorkspaceGeneration: 2,
    });
  });

  it("does not restore older authority after the latest root listing fails", async () => {
    const adapter = new TauriFileTreeAdapter();
    let first!: (value: unknown) => void;
    invokeMock.mockImplementationOnce(() => new Promise(resolve => { first = resolve; }))
      .mockRejectedValueOnce(new Error("new workspace unavailable"));
    const oldListing = adapter.getRoot();
    await expect(adapter.getRoot()).rejects.toThrow();
    first({ name: "a", path: "/workspace/a", type: "directory", workspaceGeneration: 1, children: [] });
    await oldListing;
    await expect(adapter.searchFiles("main")).rejects.toThrow(/must load its workspace/i);
    expect(invokeMock).toHaveBeenCalledTimes(2);
  });

  it("preserves literal POSIX backslashes instead of redirecting a file to a sibling path", async () => {
    const adapter = new TauriFileTreeAdapter();
    invokeMock.mockResolvedValueOnce({
      name: "project", path: "/workspace/project", type: "directory", workspaceGeneration: 1,
      children: [
        { name: "folder", path: "/workspace/project/folder", type: "directory", children: [] },
        { name: "folder\\item.uc", path: "/workspace/project/folder\\item.uc", type: "file" },
      ],
    }).mockResolvedValueOnce({
      name: "folder", path: "/workspace/project/folder", type: "directory",
      children: [{ name: "item.uc", path: "/workspace/project/folder/item.uc", type: "file" }],
    });
    const nodes = await adapter.getRoot();
    const sibling = (await adapter.getChildren("folder"))[0];
    expect(nodes[1].name).toBe("folder\\item.uc");
    expect(nodes[1].path).toBe("folder\\item.uc");
    expect(sibling.path).toBe("folder/item.uc");
    expect(nodes[1].path).not.toBe(sibling.path);

    const state: { activeFilePath: string | null; contents: Record<string, string> } = {
      activeFilePath: "draft.java", contents: { "draft.java": "unsaved draft" },
    };
    const editor = {
      openFile: vi.fn(async (path: string) => { state.activeFilePath = path; state.contents[path] = "sibling"; }),
      cancelPendingOpen: vi.fn(),
    };
    const coordinator = new EditorOpenCoordinator(editor, () => state);
    await coordinator.open(nodes[1].path);
    expect(coordinator.state.status).toBe("error");
    expect(editor.openFile).not.toHaveBeenCalled();
    expect(state).toEqual({ activeFilePath: "draft.java", contents: { "draft.java": "unsaved draft" } });
    await coordinator.open(sibling.path);
    expect(coordinator.state.status).toBe("ready");
    expect(editor.openFile).toHaveBeenCalledExactlyOnceWith("folder/item.uc");
  });

  it("gives distinct sibling names distinct React identities", async () => {
    const adapter = new TauriFileTreeAdapter();
    invokeMock.mockResolvedValueOnce({
      name: "project", path: "/workspace/project", type: "directory",
      children: [
        { name: "a.b", path: "/workspace/project/a.b", type: "file" },
        { name: "a-b", path: "/workspace/project/a-b", type: "file" },
      ],
    });
    const nodes = await adapter.getRoot();
    expect(nodes[0].id).not.toBe(nodes[1].id);
  });

  it("preserves POSIX backslashes in workspace and directory names", async () => {
    const adapter = new TauriFileTreeAdapter();
    invokeMock.mockResolvedValueOnce({
      name: "pro\\ject", path: "/workspace/pro\\ject", type: "directory",
      children: [{ name: "part\\src", path: "/workspace/pro\\ject/part\\src", type: "directory", children: [] }],
    }).mockResolvedValueOnce({
      name: "part\\src", path: "/workspace/pro\\ject/part\\src", type: "directory",
      children: [{ name: "Main.java", path: "/workspace/pro\\ject/part\\src/Main.java", type: "file" }],
    });
    expect((await adapter.getRoot())[0].path).toBe("part\\src");
    expect((await adapter.getChildren("part\\src"))[0].path).toBe("part\\src/Main.java");
    expect(invokeMock).toHaveBeenLastCalledWith("list_directory", { path: "part\\src" });
  });

  it("does not reinterpret a backslash when the workspace root is unavailable", async () => {
    const adapter = new TauriFileTreeAdapter();
    invokeMock.mockResolvedValueOnce({
      name: "project", type: "directory",
      children: [{ name: "folder\\item.uc", path: "folder\\item.uc", type: "file" }],
    });
    expect((await adapter.getRoot())[0].path).toBe("folder\\item.uc");
    invokeMock.mockResolvedValueOnce({
      name: "project", path: "project", type: "directory",
      children: [{ name: "folder\\item.uc", path: "folder\\item.uc", type: "file" }],
    });
    expect((await adapter.getRoot())[0].path).toBe("folder\\item.uc");
  });

  it("continues to normalize Windows workspace separators", async () => {
    const adapter = new TauriFileTreeAdapter();
    invokeMock.mockResolvedValueOnce({
      name: "project", path: "C:\\workspace\\project", type: "directory",
      children: [{ name: "Main.java", path: "C:\\workspace\\project\\src\\Main.java", type: "file" }],
    });
    expect((await adapter.getRoot())[0].path).toBe("src/Main.java");
  });

  it("keeps Windows network workspace paths usable", async () => {
    const adapter = new TauriFileTreeAdapter();
    invokeMock.mockResolvedValueOnce({
      name: "project", path: "\\\\server\\share\\project", type: "directory",
      children: [{ name: "Main.java", path: "\\\\server\\share\\project\\src\\Main.java", type: "file" }],
    });
    expect((await adapter.getRoot())[0].path).toBe("src/Main.java");
  });

  it("derives relative node paths from absolute entry.path values", async () => {
    const adapter = new TauriFileTreeAdapter();

    invokeMock
      .mockResolvedValueOnce({
        name: "project",
        path: "/workspace/project",
        type: "directory",
        children: [
          {
            name: "invented-root-name",
            path: "/workspace/project/src",
            type: "directory",
            children: [],
          },
          {
            name: "wrong-root-file.ts",
            path: "/workspace/project/package.json",
            type: "file",
          },
        ],
      })
      .mockResolvedValueOnce({
        name: "invented-root-name",
        path: "/workspace/project/src",
        type: "directory",
        children: [
          {
            name: "invented-child-name.ts",
            path: "/workspace/project/src/actual-child.ts",
            type: "file",
          },
        ],
      });

    const root = await adapter.getRoot();

    expect(invokeMock).toHaveBeenNthCalledWith(1, "list_directory", {
      path: ".",
    });
    expect(root[0]).toMatchObject({
      name: "invented-root-name",
      path: "src",
      type: "folder",
    });
    expect(root[1]).toMatchObject({
      name: "wrong-root-file.ts",
      path: "package.json",
      type: "file",
    });
    expect(root[0].path).not.toBe("invented-root-name");
    expect(root[1].path).not.toBe("wrong-root-file.ts");

    const children = await adapter.getChildren(root[0].path);

    expect(invokeMock).toHaveBeenNthCalledWith(2, "list_directory", {
      path: "src",
    });
    expect(children[0]).toMatchObject({
      name: "invented-child-name.ts",
      path: "src/actual-child.ts",
      type: "file",
    });
    expect(children[0].path).not.toBe("src/invented-child-name.ts");
  });

  it("binds file search to the active workspace generation and validates relative results", async () => {
    const adapter = new TauriFileTreeAdapter();
    invokeMock
      .mockResolvedValueOnce({
        name: "project",
        path: "/workspace/project",
        type: "directory",
        workspaceGeneration: 12,
        children: [],
      })
      .mockResolvedValueOnce({
        workspaceGeneration: 12,
        files: [{ name: "Main.java", path: "src/main/java/example/Main.java" }],
        truncated: false,
        partial: false,
      });
    await adapter.getRoot();

    await expect(adapter.searchFiles("main")).resolves.toEqual({
      files: [{ name: "Main.java", path: "src/main/java/example/Main.java" }],
      truncated: false,
      partial: false,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "search_workspace_files", {
      query: "main",
      expectedWorkspaceRoot: "/workspace/project",
      expectedWorkspaceGeneration: 12,
    });
  });

  it("refuses stale search responses and paths that escape the workspace", async () => {
    const adapter = new TauriFileTreeAdapter();
    invokeMock
      .mockResolvedValueOnce({
        name: "project",
        path: "/workspace/project",
        type: "directory",
        workspaceGeneration: 4,
        children: [],
      })
      .mockResolvedValueOnce({
        workspaceGeneration: 5,
        files: [{ name: "Secret.java", path: "src/Secret.java" }],
        truncated: false,
        partial: false,
      })
      .mockResolvedValueOnce({
        workspaceGeneration: 4,
        files: [{ name: "Secret.java", path: "../outside/Secret.java" }],
        truncated: false,
        partial: false,
      });
    await adapter.getRoot();

    await expect(adapter.searchFiles("secret")).rejects.toThrow(/stale workspace file search/i);
    await expect(adapter.searchFiles("secret")).rejects.toThrow(/invalid workspace file search/i);
  });

  it("binds nested creation to workspace authority and reloads the existing source root", async () => {
    const adapter = new TauriFileTreeAdapter();
    invokeMock.mockResolvedValueOnce({ name: "project", path: "/workspace/project", type: "directory", children: [], workspaceGeneration: 7 })
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ name: "src", path: "/workspace/project/src", type: "directory", children: [] });
    await adapter.getRoot();
    await adapter.createFile("src/example/orders/Created.java", "src");
    expect(invokeMock).toHaveBeenCalledWith("create_file", {
      path: "src/example/orders/Created.java", createParentDirectoriesUnder: "src",
      expectedWorkspaceRoot: "/workspace/project", expectedWorkspaceGeneration: 7,
    });
    expect(invokeMock).toHaveBeenLastCalledWith("list_directory", { path: "src" });
  });

  it.each(["create_file", "create_directory", "delete_path", "rename_path"] as const)(
    "binds %s to the root returned by the authorized tree load",
    async (command) => {
      const adapter = new TauriFileTreeAdapter();
      const workspaceRoot = "/workspace/project";
      const workspaceGeneration = 7;
      invokeMock
        .mockResolvedValueOnce({
          name: "project",
          path: workspaceRoot,
          type: "directory",
          children: [],
          workspaceGeneration,
        })
        .mockResolvedValueOnce({ success: true })
        .mockResolvedValueOnce({
          name: "src",
          path: `${workspaceRoot}/src`,
          type: "directory",
          children: [],
        });

      await adapter.getRoot();
      if (command === "create_file") await adapter.createFile("src/New.java");
      else if (command === "create_directory") await adapter.createFolder("src/new-package");
      else if (command === "delete_path") await adapter.delete("src/Old.java");
      else await adapter.rename("src/Old.java", "New.java");

      const expectedPayload =
        command === "rename_path"
          ? {
              path: "src/Old.java",
              newName: "New.java",
              expectedWorkspaceRoot: workspaceRoot,
              expectedWorkspaceGeneration: workspaceGeneration,
            }
          : {
              path:
                command === "create_file"
                  ? "src/New.java"
                  : command === "create_directory"
                    ? "src/new-package"
                    : "src/Old.java",
              expectedWorkspaceRoot: workspaceRoot,
              expectedWorkspaceGeneration: workspaceGeneration,
            };
      expect(invokeMock).toHaveBeenNthCalledWith(2, command, expectedPayload);
      expect(invokeMock).toHaveBeenNthCalledWith(3, "list_directory", { path: "src" });
    },
  );

  it("refuses file mutations before an authorized workspace root has been loaded", async () => {
    const adapter = new TauriFileTreeAdapter();

    await expect(adapter.createFolder("src/new-package")).rejects.toThrow(
      "The file tree must load its workspace before changing files.",
    );
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("refuses mutations when the root listing lacks a native generation", async () => {
    const adapter = new TauriFileTreeAdapter();
    invokeMock.mockResolvedValueOnce({
      name: "project",
      path: "/workspace/project",
      type: "directory",
      children: [],
    });
    await adapter.getRoot();

    await expect(adapter.createFolder("src/new-package")).rejects.toThrow(
      "The file tree must load its workspace before changing files.",
    );
    expect(invokeMock).toHaveBeenCalledOnce();
  });
});
