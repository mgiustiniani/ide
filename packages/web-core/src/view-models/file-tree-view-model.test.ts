import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FileNode } from "@ide/contracts";
import type { FileTreePort } from "../ports/file-tree-port";
import { createFileTreeStore } from "../state/file-tree-store";
import { FileTreeViewModel } from "./file-tree-view-model";

function file(path: string): FileNode {
  return {
    id: path,
    name: path.split("/").pop() ?? path,
    path,
    type: "file",
  };
}

function folder(path: string, children?: FileNode[]): FileNode {
  return {
    id: path,
    name: path.split("/").pop() ?? path,
    path,
    type: "folder",
    ...(children ? { children } : {}),
  };
}

function createPort(): FileTreePort {
  return {
    getRoot: vi.fn(async () => []),
    getChildren: vi.fn(async () => []),
    createFile: vi.fn(async () => []),
    createFolder: vi.fn(async () => []),
    delete: vi.fn(async () => []),
    rename: vi.fn(async () => []),
    onFileSelect: vi.fn(() => () => undefined),
  };
}

describe("FileTreeViewModel guarded refresh", () => {
  it("keeps a newer descendant result when an older ancestor finishes later", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src", [folder("src/main")]), folder("docs", [file("docs/Guide.md")])]);
    const reads = new Map<string, (nodes: FileNode[]) => void>();
    vi.mocked(port.getChildren).mockImplementation(path => new Promise(resolve => reads.set(path, resolve)));
    const parent = viewModel.refreshDirectory("src");
    const child = viewModel.refreshDirectory("src/main");
    reads.get("src/main")!([file("src/main/New.java")]);
    await child;
    reads.get("src")!([folder("src/main", [file("src/main/Old.java")]), file("src/Other.java")]);
    await parent;
    expect(store.getState().rootNodes[0].children).toEqual([
      folder("src/main", [file("src/main/New.java")]), file("src/Other.java"),
    ]);
    expect(store.getState().rootNodes[1]).toEqual(folder("docs", [file("docs/Guide.md")]));
  });

  it("discards an older descendant result after a newer ancestor succeeds", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src", [folder("src/main")])]);
    const reads = new Map<string, (nodes: FileNode[]) => void>();
    vi.mocked(port.getChildren).mockImplementation(path => new Promise(resolve => reads.set(path, resolve)));
    const child = viewModel.refreshDirectory("src/main");
    const parent = viewModel.refreshDirectory("src");
    reads.get("src")!([folder("src/main", [file("src/main/New.java")])]);
    await parent;
    reads.get("src/main")!([file("src/main/Old.java")]);
    await child;
    expect(store.getState().rootNodes[0].children?.[0].children).toEqual([file("src/main/New.java")]);
  });

  it("keeps a newer descendant read when the older ancestor completes first", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src", [folder("src/main")])]);
    const reads = new Map<string, (nodes: FileNode[]) => void>();
    vi.mocked(port.getChildren).mockImplementation(path => new Promise(resolve => reads.set(path, resolve)));
    const parent = viewModel.refreshDirectory("src");
    const child = viewModel.refreshDirectory("src/main");
    reads.get("src")!([folder("src/main", [file("src/main/Old.java")])]);
    await parent;
    reads.get("src/main")!([file("src/main/New.java")]);
    await child;
    expect(store.getState().rootNodes[0].children?.[0].children).toEqual([file("src/main/New.java")]);
  });

  it("lets a newer ancestor replace an older descendant that completes first", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src", [folder("src/main")])]);
    const reads = new Map<string, (nodes: FileNode[]) => void>();
    vi.mocked(port.getChildren).mockImplementation(path => new Promise(resolve => reads.set(path, resolve)));
    const child = viewModel.refreshDirectory("src/main");
    const parent = viewModel.refreshDirectory("src");
    reads.get("src/main")!([file("src/main/Old.java")]);
    await child;
    reads.get("src")!([folder("src/main", [file("src/main/New.java")])]);
    await parent;
    expect(store.getState().rootNodes[0].children?.[0].children).toEqual([file("src/main/New.java")]);
  });

  it("keeps an older descendant read when the newer ancestor fails", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src", [folder("src/main")])]);
    let child!: (nodes: FileNode[]) => void;
    vi.mocked(port.getChildren).mockImplementation(path => path === "src/main"
      ? new Promise(resolve => { child = resolve; }) : Promise.reject(new Error("unavailable")));
    const olderChild = viewModel.refreshDirectory("src/main");
    await expect(viewModel.refreshDirectory("src")).rejects.toThrow("unavailable");
    child([file("src/main/Current.java")]);
    await olderChild;
    expect(store.getState().rootNodes[0].children?.[0].children).toEqual([file("src/main/Current.java")]);
  });

  it("keeps an older ancestor result when the newer descendant fails", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src", [folder("src/main")])]);
    let parent!: (nodes: FileNode[]) => void;
    vi.mocked(port.getChildren).mockImplementation(path => path === "src"
      ? new Promise(resolve => { parent = resolve; }) : Promise.reject(new Error("unavailable")));
    const olderParent = viewModel.refreshDirectory("src");
    await expect(viewModel.refreshDirectory("src/main")).rejects.toThrow("unavailable");
    parent([folder("src/main", [file("src/main/Current.java")])]);
    await olderParent;
    expect(store.getState().rootNodes[0].children?.[0].children).toEqual([file("src/main/Current.java")]);
  });

  it("does not collapse a descendant when its old read fails after a newer ancestor", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src", [folder("src/main")])]);
    let reject!: (error: Error) => void;
    vi.mocked(port.getChildren).mockImplementation(path => path === "src/main"
      ? new Promise((_resolve, fail) => { reject = fail; })
      : Promise.resolve([folder("src/main", [file("src/main/New.java")])]));
    const olderChild = viewModel.toggleFolder("src/main");
    await viewModel.refreshDirectory("src");
    reject(new Error("old read failed"));
    await olderChild;
    expect(store.getState().expandedPaths.has("src/main")).toBe(true);
    expect(store.getState().rootNodes[0].children?.[0].children).toEqual([file("src/main/New.java")]);
  });

  it("retires every older descendant when a newer ancestor succeeds", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    const paths = ["src/a", "src/b", "src/c"];
    store.getState().setRootNodes([folder("src", paths.map(path => folder(path)))]);
    const reads = new Map<string, (nodes: FileNode[]) => void>();
    vi.mocked(port.getChildren).mockImplementation(path => path === "src"
      ? Promise.resolve(paths.map(child => folder(child, [file(`${child}/New.java`)])))
      : new Promise(resolve => reads.set(path, resolve)));
    const pending = paths.map(path => viewModel.refreshDirectory(path));
    await viewModel.refreshDirectory("src");
    for (const path of paths) reads.get(path)!([file(`${path}/Old.java`)]);
    await Promise.all(pending);
    expect(store.getState().rootNodes[0].children).toEqual(
      paths.map(path => folder(path, [file(`${path}/New.java`)])),
    );
  });

  it("keeps a descendant started after the ancestor while retiring older siblings", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    const paths = ["src/a", "src/b", "src/c"];
    store.getState().setRootNodes([folder("src", paths.map(path => folder(path)))]);
    const reads = new Map<string, (nodes: FileNode[]) => void>();
    vi.mocked(port.getChildren).mockImplementation(path => new Promise(resolve => reads.set(path, resolve)));
    const old = [viewModel.refreshDirectory("src/a"), viewModel.refreshDirectory("src/b")];
    const parent = viewModel.refreshDirectory("src");
    const newer = viewModel.refreshDirectory("src/c");
    reads.get("src")!(paths.map(path => folder(path, [file(`${path}/Parent.java`)])));
    await parent;
    reads.get("src/a")!([file("src/a/Old.java")]);
    reads.get("src/b")!([file("src/b/Old.java")]);
    reads.get("src/c")!([file("src/c/New.java")]);
    await Promise.all([...old, newer]);
    expect(store.getState().rootNodes[0].children?.map(node => node.children)).toEqual([
      [file("src/a/Parent.java")], [file("src/b/Parent.java")], [file("src/c/New.java")],
    ]);
  });

  it("does not resurrect a descendant omitted by its ancestor listing", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src", [folder("src/main")])]);
    let parent!: (nodes: FileNode[]) => void;
    vi.mocked(port.getChildren).mockImplementation(path => path === "src"
      ? new Promise(resolve => { parent = resolve; }) : Promise.resolve([file("src/main/New.java")]));
    const olderParent = viewModel.refreshDirectory("src");
    await viewModel.refreshDirectory("src/main");
    parent([file("src/Other.java")]);
    await olderParent;
    expect(store.getState().rootNodes[0].children).toEqual([file("src/Other.java")]);
  });

  it("does not treat a sibling with a common path prefix as a descendant", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src"), folder("src2", [folder("src2/main")])]);
    let child!: (nodes: FileNode[]) => void;
    vi.mocked(port.getChildren).mockImplementation(path => path === "src2/main"
      ? new Promise(resolve => { child = resolve; }) : Promise.resolve([file("src/New.java")]));
    const other = viewModel.refreshDirectory("src2/main");
    await viewModel.refreshDirectory("src");
    child([file("src2/main/Current.java")]);
    await other;
    expect(store.getState().rootNodes[0].children).toEqual([file("src/New.java")]);
    expect(store.getState().rootNodes[1].children?.[0].children).toEqual([file("src2/main/Current.java")]);
  });

  it("retains newer nested results through multiple overlapping ancestors", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src", [folder("src/main", [folder("src/main/java")])])]);
    const reads = new Map<string, (nodes: FileNode[]) => void>();
    vi.mocked(port.getChildren).mockImplementation(path => new Promise(resolve => reads.set(path, resolve)));
    const top = viewModel.refreshDirectory("src");
    const middle = viewModel.refreshDirectory("src/main");
    const leaf = viewModel.refreshDirectory("src/main/java");
    reads.get("src/main/java")!([file("src/main/java/New.java")]);
    await leaf;
    reads.get("src/main")!([folder("src/main/java", [file("src/main/java/Middle.java")])]);
    await middle;
    reads.get("src")!([folder("src/main", [folder("src/main/java", [file("src/main/java/Old.java")])])]);
    await top;
    expect(store.getState().rootNodes[0].children?.[0].children?.[0].children).toEqual([file("src/main/java/New.java")]);
  });
  it("keeps a newer folder listing when an older root refresh completes later", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src"), folder("docs")]);
    let root!: (nodes: FileNode[]) => void;
    vi.mocked(port.getRoot).mockImplementation(() => new Promise(resolve => { root = resolve; }));
    vi.mocked(port.getChildren).mockResolvedValue([file("src/New.java")]);
    const olderRoot = viewModel.loadRoot();
    await viewModel.toggleFolder("src");
    root([folder("src", [file("src/Old.java")]), folder("docs", [file("docs/New.md")])]);
    await olderRoot;
    expect(store.getState().rootNodes[0].children).toEqual([file("src/New.java")]);
    expect(store.getState().rootNodes[1].children).toEqual([file("docs/New.md")]);
    expect(store.getState().expandedPaths.has("src")).toBe(true);
  });

  it("does not apply an older folder listing after a newer root refresh", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src")]);
    let folderRead!: (nodes: FileNode[]) => void;
    vi.mocked(port.getChildren).mockImplementation(() => new Promise(resolve => { folderRead = resolve; }));
    vi.mocked(port.getRoot).mockResolvedValue([folder("src", [file("src/New.java")])]);
    const olderFolder = viewModel.toggleFolder("src");
    await viewModel.loadRoot();
    folderRead([file("src/Old.java")]);
    await olderFolder;
    expect(store.getState().rootNodes[0].children).toEqual([file("src/New.java")]);
    expect(store.getState().expandedPaths.has("src")).toBe(true);
  });

  it("applies a newer folder listing even if the older root finishes first", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src")]);
    let root!: (nodes: FileNode[]) => void;
    let child!: (nodes: FileNode[]) => void;
    vi.mocked(port.getRoot).mockImplementation(() => new Promise(resolve => { root = resolve; }));
    vi.mocked(port.getChildren).mockImplementation(() => new Promise(resolve => { child = resolve; }));
    const olderRoot = viewModel.loadRoot();
    const newerFolder = viewModel.toggleFolder("src");
    root([folder("src", [file("src/Old.java")])]);
    await olderRoot;
    child([file("src/New.java")]);
    await newerFolder;
    expect(store.getState().rootNodes[0].children).toEqual([file("src/New.java")]);
  });

  it("allows an older folder read to finish if the newer root refresh fails", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src")]);
    let child!: (nodes: FileNode[]) => void;
    vi.mocked(port.getChildren).mockImplementation(() => new Promise(resolve => { child = resolve; }));
    vi.mocked(port.getRoot).mockRejectedValue(new Error("unavailable"));
    const olderFolder = viewModel.toggleFolder("src");
    await expect(viewModel.loadRoot()).rejects.toThrow("unavailable");
    child([file("src/Current.java")]);
    await olderFolder;
    expect(store.getState().rootNodes[0].children).toEqual([file("src/Current.java")]);
    expect(store.getState().expandedPaths.has("src")).toBe(true);
  });

  it("discards a folder read when a later root supersedes the root it began under", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src")]);
    let firstRoot!: (nodes: FileNode[]) => void;
    let child!: (nodes: FileNode[]) => void;
    vi.mocked(port.getRoot).mockImplementationOnce(() => new Promise(resolve => { firstRoot = resolve; }))
      .mockResolvedValueOnce([folder("src", [file("src/New.java")])]);
    vi.mocked(port.getChildren).mockImplementation(() => new Promise(resolve => { child = resolve; }));
    const olderRoot = viewModel.loadRoot();
    const folderRead = viewModel.toggleFolder("src");
    await viewModel.loadRoot();
    child([file("src/Old.java")]);
    firstRoot([folder("src", [file("src/Older.java")])]);
    await Promise.all([olderRoot, folderRead]);
    expect(store.getState().rootNodes[0].children).toEqual([file("src/New.java")]);
    expect(store.getState().expandedPaths.has("src")).toBe(true);
  });

  it("rebases a newer directory refresh without resurrecting a removed root folder", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src", [folder("src/main")]), folder("removed")]);
    let root!: (nodes: FileNode[]) => void;
    vi.mocked(port.getRoot).mockImplementation(() => new Promise(resolve => { root = resolve; }));
    vi.mocked(port.getChildren).mockImplementation(async path => path === "src/main"
      ? [file("src/main/New.java")] : [file("removed/Old.java")]);
    const olderRoot = viewModel.loadRoot();
    await viewModel.refreshDirectory("src/main");
    await viewModel.refreshDirectory("removed");
    root([folder("src", [folder("src/main", [file("src/main/Old.java")])])]);
    await olderRoot;
    expect(store.getState().rootNodes).toEqual([
      folder("src", [folder("src/main", [file("src/main/New.java")])]),
    ]);
  });

  it("does not apply an older directory refresh after a newer root result", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src")]);
    let child!: (nodes: FileNode[]) => void;
    vi.mocked(port.getChildren).mockImplementation(() => new Promise(resolve => { child = resolve; }));
    vi.mocked(port.getRoot).mockResolvedValue([folder("src", [file("src/New.java")])]);
    const olderFolder = viewModel.refreshDirectory("src");
    await viewModel.loadRoot();
    child([file("src/Old.java")]);
    await olderFolder;
    expect(store.getState().rootNodes[0].children).toEqual([file("src/New.java")]);
  });

  it("discards an older directory error after a newer root succeeds", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src")]);
    let reject!: (error: Error) => void;
    vi.mocked(port.getChildren).mockImplementation(() => new Promise((_resolve, fail) => { reject = fail; }));
    vi.mocked(port.getRoot).mockResolvedValue([folder("src", [file("src/New.java")])]);
    const olderFolder = viewModel.refreshDirectory("src");
    await viewModel.loadRoot();
    reject(new Error("old read failed"));
    await expect(olderFolder).resolves.toBeUndefined();
    expect(store.getState().rootNodes[0].children).toEqual([file("src/New.java")]);
  });

  it.each(["parent", "child"] as const)(
    "rebases overlapping folder updates by request order when %s is newer",
    async (newer) => {
      const store = createFileTreeStore();
      const port = createPort();
      const viewModel = new FileTreeViewModel(store.getState, port);
      store.getState().setRootNodes([folder("src", [folder("src/main")])]);
      let root!: (nodes: FileNode[]) => void;
      const reads = new Map<string, (nodes: FileNode[]) => void>();
      vi.mocked(port.getRoot).mockImplementation(() => new Promise(resolve => { root = resolve; }));
      vi.mocked(port.getChildren).mockImplementation(path => new Promise(resolve => { reads.set(path, resolve); }));
      const olderRoot = viewModel.loadRoot();
      const firstPath = newer === "parent" ? "src/main" : "src";
      const secondPath = newer === "parent" ? "src" : "src/main";
      const first = viewModel.refreshDirectory(firstPath);
      const second = viewModel.refreshDirectory(secondPath);
      reads.get(secondPath)!(secondPath === "src" ? [folder("src/main", [file("src/main/Parent.java")])] : [file("src/main/Child.java")]);
      await second;
      reads.get(firstPath)!(firstPath === "src" ? [folder("src/main", [file("src/main/Parent.java")])] : [file("src/main/Child.java")]);
      await first;
      root([folder("src", [folder("src/main", [file("src/main/Root.java")])])]);
      await olderRoot;
      const name = newer === "parent" ? "Parent.java" : "Child.java";
      expect(store.getState().rootNodes[0].children?.[0].children).toEqual([file(`src/main/${name}`)]);
    },
  );

  it("keeps a newer directory refresh over an earlier expansion result", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src")]);
    const reads: Array<(nodes: FileNode[]) => void> = [];
    vi.mocked(port.getChildren).mockImplementation(() => new Promise(resolve => reads.push(resolve)));
    const expansion = viewModel.toggleFolder("src");
    const refresh = viewModel.refreshDirectory("src");
    reads[1]([file("src/New.java")]);
    await refresh;
    reads[0]([file("src/Old.java")]);
    await expansion;
    expect(store.getState().rootNodes[0].children).toEqual([file("src/New.java")]);
    expect(store.getState().expandedPaths.has("src")).toBe(true);
  });

  it("keeps a newer expansion over an earlier directory refresh", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src")]);
    const reads: Array<(nodes: FileNode[]) => void> = [];
    vi.mocked(port.getChildren).mockImplementation(() => new Promise(resolve => reads.push(resolve)));
    const refresh = viewModel.refreshDirectory("src");
    const expansion = viewModel.toggleFolder("src");
    reads[1]([file("src/New.java")]);
    await expansion;
    reads[0]([file("src/Old.java")]);
    await refresh;
    expect(store.getState().rootNodes[0].children).toEqual([file("src/New.java")]);
    expect(store.getState().expandedPaths.has("src")).toBe(true);
  });
  it("keeps the newest root tree when concurrent listings finish out of order", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    const reads: Array<(nodes: FileNode[]) => void> = [];
    vi.mocked(port.getRoot).mockImplementation(() => new Promise(resolve => reads.push(resolve)));
    const first = viewModel.loadRoot();
    const latest = viewModel.loadRoot();
    reads[1]([file("New.java")]);
    await latest;
    reads[0]([file("Old.java")]);
    await first;
    expect(store.getState().rootNodes).toEqual([file("New.java")]);
    expect(store.getState().isLoading).toBe(false);
  });

  it("does not revive an older root after the latest listing fails", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([file("Current.java")]);
    let resolve!: (nodes: FileNode[]) => void;
    vi.mocked(port.getRoot).mockImplementationOnce(() => new Promise(ok => { resolve = ok; }))
      .mockRejectedValueOnce(new Error("unavailable"));
    const old = viewModel.loadRoot();
    await expect(viewModel.loadRoot()).rejects.toThrow("unavailable");
    resolve([file("Old.java")]);
    await old;
    expect(store.getState().rootNodes).toEqual([file("Current.java")]);
    expect(store.getState().isLoading).toBe(false);
  });

  it("discards an older root error after a newer root succeeds", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    let reject!: (error: Error) => void;
    vi.mocked(port.getRoot).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }))
      .mockResolvedValueOnce([file("Current.java")]);
    const old = viewModel.loadRoot();
    await viewModel.loadRoot();
    reject(new Error("old read failed"));
    await expect(old).resolves.toBeUndefined();
    expect(store.getState().rootNodes).toEqual([file("Current.java")]);
    expect(store.getState().isLoading).toBe(false);
  });

  it("does not start a root read after a synchronous workspace change", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    let current = true;
    const unsubscribe = store.subscribe(() => { current = false; });
    await viewModel.loadRoot(() => current);
    unsubscribe();
    expect(port.getRoot).not.toHaveBeenCalled();
  });
  it.each(["success", "failure"] as const)(
    "does not apply a late folder expansion %s to another workspace",
    async (outcome) => {
      const store = createFileTreeStore();
      const port = createPort();
      const viewModel = new FileTreeViewModel(store.getState, port);
      store.getState().setRootNodes([folder("src")]);
      let resolve!: (nodes: FileNode[]) => void;
      let reject!: (error: Error) => void;
      vi.mocked(port.getChildren).mockImplementation(() => new Promise((ok, fail) => {
        resolve = ok;
        reject = fail;
      }));
      let current = true;
      const pending = viewModel.toggleFolder("src", () => current);
      current = false;
      store.getState().setRootNodes([folder("src", [file("src/New.java")])]);
      if (outcome === "success") resolve([file("src/Old.java")]);
      else reject(new Error("old workspace unavailable"));
      await pending;
      expect(store.getState().rootNodes[0].children).toEqual([file("src/New.java")]);
      expect(store.getState().expandedPaths.has("src")).toBe(true);
    },
  );

  it("keeps the newest folder expansion when an earlier read finishes later", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src")]);
    const reads: Array<(nodes: FileNode[]) => void> = [];
    vi.mocked(port.getChildren).mockImplementation(() => new Promise((resolve) => reads.push(resolve)));
    const first = viewModel.toggleFolder("src");
    await viewModel.toggleFolder("src");
    const latest = viewModel.toggleFolder("src");
    reads[1]([file("src/New.java")]);
    await latest;
    reads[0]([file("src/Old.java")]);
    await first;
    expect(store.getState().rootNodes[0].children).toEqual([file("src/New.java")]);
    expect(store.getState().expandedPaths.has("src")).toBe(true);
  });

  it("does not start a folder read if a synchronous subscriber changes workspace", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src")]);
    let current = true;
    const unsubscribe = store.subscribe(() => { current = false; });
    await viewModel.toggleFolder("src", () => current);
    unsubscribe();
    expect(port.getChildren).not.toHaveBeenCalled();
  });

  it("does not start a read for an expansion synchronously superseded by collapse", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src")]);
    let collapsed = false;
    const unsubscribe = store.subscribe(() => {
      if (!collapsed && viewModel.isExpanded("src")) {
        collapsed = true;
        void viewModel.toggleFolder("src");
      }
    });
    await viewModel.toggleFolder("src");
    unsubscribe();
    expect(viewModel.isExpanded("src")).toBe(false);
    expect(port.getChildren).not.toHaveBeenCalled();
  });

  it("keeps independent folder expansions separate and ignores an older failure", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src"), folder("test")]);
    const reads: Array<{ resolve: (nodes: FileNode[]) => void; reject: (error: Error) => void }> = [];
    vi.mocked(port.getChildren).mockImplementation(() => new Promise((resolve, reject) => reads.push({ resolve, reject })));
    const old = viewModel.toggleFolder("src");
    await viewModel.toggleFolder("src");
    const current = viewModel.toggleFolder("src");
    const other = viewModel.toggleFolder("test");
    reads[2].resolve([file("test/Other.java")]);
    reads[1].resolve([file("src/Current.java")]);
    await Promise.all([current, other]);
    reads[0].reject(new Error("old read failed"));
    await old;
    expect(store.getState().rootNodes[0].children).toEqual([file("src/Current.java")]);
    expect(store.getState().rootNodes[1].children).toEqual([file("test/Other.java")]);
    expect(store.getState().expandedPaths).toEqual(new Set(["src", "test"]));
  });

  it("reveals a generated source root beyond a lazy output folder without changing the selected file", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("app", [folder("app/target")])]);
    store.getState().setSelectedFilePath("app/src/Main.java");
    const root = "app/target/generated-sources/annotations";
    vi.mocked(port.getChildren)
      .mockResolvedValueOnce([folder("app/target/generated-sources", [folder(root)])])
      .mockResolvedValueOnce([folder(`${root}/generated`, [file(`${root}/generated/Greeting.java`)])]);
    expect((await viewModel.revealFolder(root, () => true))?.path).toBe(root);
    expect(vi.mocked(port.getChildren).mock.calls).toEqual([["app/target"], [root]]);
    expect(store.getState().expandedPaths).toEqual(
      new Set(["app", "app/target", "app/target/generated-sources", root]),
    );
    expect(store.getState().selectedFilePath).toBe("app/src/Main.java");
  });

  it("refuses invalid paths and discards a directory listing from an earlier workspace", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("target")]);
    for (const path of ["../target", "/target", "C:/target", "target//generated"]) {
      expect(await viewModel.revealFolder(path, () => true)).toBeNull();
    }
    expect(port.getRoot).not.toHaveBeenCalled();
    expect(port.getChildren).not.toHaveBeenCalled();
    let finish!: (nodes: FileNode[]) => void;
    vi.mocked(port.getChildren).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    let current = true;
    const pending = viewModel.revealFolder("target/generated", () => current);
    current = false;
    finish([folder("target/generated")]);
    expect(await pending).toBeNull();
    expect(store.getState().expandedPaths.size).toBe(0);
    expect(store.getState().rootNodes).toEqual([folder("target")]);
  });

  it.each(["root", "directory"] as const)(
    "retains visible children of an expanded branch after a bounded %s refresh",
    async (scope) => {
      const store = createFileTreeStore();
      const port = createPort();
      const viewModel = new FileTreeViewModel(store.getState, port);
      store
        .getState()
        .setRootNodes([
          folder("maven", [
            folder("maven/app", [folder("maven/app/java", [file("maven/app/java/Runner.java")])]),
            folder("maven/library", [file("maven/library/Base.java")]),
          ]),
        ]);
      for (const path of ["maven", "maven/app", "maven/app/java"])
        store.getState().toggleExpand(path);
      const bounded = [
        folder("maven/app", [folder("maven/app/java", [])]),
        folder("maven/library", [file("maven/library/Base.java")]),
      ];
      vi.mocked(port.getRoot).mockResolvedValue([folder("maven", bounded)]);
      vi.mocked(port.getChildren).mockImplementation(async (path) =>
        path === "maven" ? bounded : [file("maven/app/java/Runner.java")],
      );
      if (scope === "root") await viewModel.loadRoot();
      else await viewModel.refreshDirectory("maven");
      expect(store.getState().rootNodes[0].children?.[0].children?.[0].children).toEqual([
        file("maven/app/java/Runner.java"),
      ]);
      expect(port.getChildren).toHaveBeenCalledWith("maven/app/java");
      expect(store.getState().expandedPaths).toEqual(
        new Set(["maven", "maven/app", "maven/app/java"]),
      );
    },
  );

  it("does not publish expanded-folder children read after the workspace changes", async () => {
    const store = createFileTreeStore();
    const port = createPort();
    const viewModel = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([folder("src", [file("src/Old.java")])]);
    store.getState().toggleExpand("src");
    vi.mocked(port.getRoot).mockResolvedValue([folder("src", [])]);
    let resolve!: (nodes: FileNode[]) => void;
    vi.mocked(port.getChildren).mockImplementation(
      () =>
        new Promise<FileNode[]>((complete) => {
          resolve = complete;
        }),
    );
    let current = true;
    const pending = viewModel.loadRoot(() => current);
    await vi.waitFor(() => expect(port.getChildren).toHaveBeenCalledWith("src"));
    current = false;
    store.getState().setRootNodes([file("New.java")]);
    resolve([file("src/Old.java")]);
    await pending;
    expect(store.getState().rootNodes).toEqual([file("New.java")]);
  });
  it.each(["root", "directory"] as const)(
    "does not publish a late %s refresh into another workspace",
    async (scope) => {
      const store = createFileTreeStore();
      const port = createPort();
      const viewModel = new FileTreeViewModel(store.getState, port);
      let resolve!: (nodes: FileNode[]) => void;
      const pending = new Promise<FileNode[]>((complete) => {
        resolve = complete;
      });
      if (scope === "root") vi.mocked(port.getRoot).mockReturnValueOnce(pending);
      else vi.mocked(port.getChildren).mockReturnValueOnce(pending);
      let current = true;
      const refreshing =
        scope === "root"
          ? viewModel.loadRoot(() => current)
          : viewModel.refreshDirectory("src", () => current);
      current = false;
      const newNodes = [folder("src", [file("src/New.java")])];
      store.getState().setRootNodes(newNodes);
      store.getState().setLoading(true);
      resolve([file("src/Old.java")]);
      await refreshing;
      expect(store.getState().rootNodes).toEqual(newNodes);
      expect(store.getState().isLoading).toBe(true);
    },
  );
});

describe("FileTreeViewModel createFile", () => {
  let store: ReturnType<typeof createFileTreeStore>;
  let port: FileTreePort;
  let viewModel: FileTreeViewModel;

  beforeEach(() => {
    store = createFileTreeStore();
    port = createPort();
    viewModel = new FileTreeViewModel(store.getState, port);
  });

  it("returns the exact root file path after updating the store", async () => {
    const updatedRoot = [folder("src"), file("README.md")];
    vi.mocked(port.createFile).mockResolvedValue(updatedRoot);

    const createdPath = await viewModel.createFile("", "README.md");

    expect(port.createFile).toHaveBeenCalledOnce();
    expect(port.createFile).toHaveBeenCalledWith("README.md");
    expect(store.getState().rootNodes).toEqual(updatedRoot);
    expect(createdPath).toBe("README.md");
  });

  it("creates package directories below an existing anchor and refreshes that anchor", async () => {
    store.getState().setRootNodes([folder("src", [])]);
    const children = [folder("src/example", [folder("src/example/orders", [file("src/example/orders/Created.java")])])];
    vi.mocked(port.createFile).mockResolvedValue(children);
    await expect(viewModel.createFile("src", "Created.java", () => true, "example/orders")).resolves.toBe("src/example/orders/Created.java");
    expect(port.createFile).toHaveBeenCalledWith("src/example/orders/Created.java", "src");
    expect(store.getState().rootNodes[0].children).toEqual(children);
    for (const invalid of ["../other", "/absolute", "example//orders", "example/./orders", "example\\orders", "C:other", "example\0orders"]) {
      await expect(viewModel.createFile("src", "Created.java", () => true, invalid)).rejects.toThrow("relative directory");
    }
    expect(port.createFile).toHaveBeenCalledOnce();
  });

  it("returns the exact selected-directory file path after updating the store", async () => {
    store.getState().setRootNodes([folder("src", [])]);
    const updatedChildren = [file("src/index.ts")];
    vi.mocked(port.createFile).mockResolvedValue(updatedChildren);

    const createdPath = await viewModel.createFile("src", "index.ts");

    expect(port.createFile).toHaveBeenCalledOnce();
    expect(port.createFile).toHaveBeenCalledWith("src/index.ts");
    expect(store.getState().rootNodes[0].children).toEqual(updatedChildren);
    expect(createdPath).toBe("src/index.ts");
  });

  it("rejects without returning a path or mutating the store when creation fails", async () => {
    store.getState().setRootNodes([folder("src", [file("src/existing.ts")])]);
    const rootNodesBefore = store.getState().rootNodes;
    vi.mocked(port.createFile).mockRejectedValue(new Error("create failed"));

    await expect(viewModel.createFile("src", "new.ts")).rejects.toThrow("create failed");

    expect(port.createFile).toHaveBeenCalledWith("src/new.ts");
    expect(store.getState().rootNodes).toBe(rootNodesBefore);
  });

  it("does not publish created file rows after workspace authority changes", async () => {
    store.getState().setRootNodes([folder("src", [file("src/Existing.java")])]);
    const rootNodesBefore = store.getState().rootNodes;
    let current = true;
    let resolve!: (nodes: FileNode[]) => void;
    vi.mocked(port.createFile).mockReturnValueOnce(
      new Promise<FileNode[]>((done) => {
        resolve = done;
      }),
    );

    const creating = viewModel.createFile("src", "Created.java", () => current);
    current = false;
    resolve([file("src/Existing.java"), file("src/Created.java")]);
    await expect(creating).resolves.toBe("src/Created.java");

    expect(store.getState().rootNodes).toBe(rootNodesBefore);
  });
});

describe("FileTreeViewModel createFolder", () => {
  let store: ReturnType<typeof createFileTreeStore>;
  let port: FileTreePort;
  let viewModel: FileTreeViewModel;

  beforeEach(() => {
    store = createFileTreeStore();
    port = createPort();
    viewModel = new FileTreeViewModel(store.getState, port);
  });

  it("creates a folder beneath the selected package and replaces only its children", async () => {
    store.getState().setRootNodes([folder("src", [folder("src/main", [])])]);
    const updatedChildren = [folder("src/main/java", [])];
    vi.mocked(port.createFolder).mockResolvedValue(updatedChildren);

    await viewModel.createFolder("src/main", "java");

    expect(port.createFolder).toHaveBeenCalledOnce();
    expect(port.createFolder).toHaveBeenCalledWith("src/main/java");
    expect(store.getState().rootNodes[0].children?.[0].children).toEqual(updatedChildren);
  });

  it("does not publish a created folder after workspace authority changes", async () => {
    store.getState().setRootNodes([folder("src", [folder("src/main", [])])]);
    const rootNodesBefore = store.getState().rootNodes;
    let current = true;
    let resolve!: (nodes: FileNode[]) => void;
    vi.mocked(port.createFolder).mockReturnValueOnce(
      new Promise<FileNode[]>((done) => {
        resolve = done;
      }),
    );

    const creating = viewModel.createFolder("src", "test", () => current);
    current = false;
    resolve([folder("src", [folder("src/main", []), folder("src/test", [])])]);
    await creating;

    expect(store.getState().rootNodes).toBe(rootNodesBefore);
  });

  it("leaves the store unchanged when folder creation fails", async () => {
    store.getState().setRootNodes([folder("src", [folder("src/main", [])])]);
    const rootNodesBefore = store.getState().rootNodes;
    vi.mocked(port.createFolder).mockRejectedValue(new Error("create failed"));

    await expect(viewModel.createFolder("src", "test")).rejects.toThrow("create failed");

    expect(store.getState().rootNodes).toBe(rootNodesBefore);
  });
});

describe("FileTreeViewModel refresh", () => {
  let store: ReturnType<typeof createFileTreeStore>;
  let port: FileTreePort;
  let viewModel: FileTreeViewModel;

  beforeEach(() => {
    store = createFileTreeStore();
    port = createPort();
    viewModel = new FileTreeViewModel(store.getState, port);
  });

  it("refreshes only the requested directory while preserving expansion and selection", async () => {
    store
      .getState()
      .setRootNodes([folder("src", [folder("src/main", [file("src/main/Old.java")])])]);
    store.getState().toggleExpand("src");
    store.getState().toggleExpand("src/main");
    store.getState().setSelectedFilePath("src/main/Old.java");
    store.getState().setLoading(false);
    vi.mocked(port.getChildren).mockResolvedValue([file("src/main/Renamed.java")]);

    await viewModel.refreshDirectory("src/main");

    expect(port.getChildren).toHaveBeenCalledOnce();
    expect(port.getChildren).toHaveBeenCalledWith("src/main");
    expect(port.getRoot).not.toHaveBeenCalled();
    expect(store.getState().rootNodes[0].children?.[0].children).toEqual([
      file("src/main/Renamed.java"),
    ]);
    expect(store.getState().expandedPaths).toEqual(new Set(["src", "src/main"]));
    expect(store.getState().selectedFilePath).toBe("src/main/Old.java");
    expect(store.getState().isLoading).toBe(false);
  });

  it("uses loadRoot explicitly for a root refresh", async () => {
    store.getState().setRootNodes([folder("src")]);
    store.getState().toggleExpand("src");
    store.getState().setSelectedFilePath("src/Main.java");
    vi.mocked(port.getRoot).mockResolvedValue([
      folder("src", [file("src/Main.java")]),
      file("README.md"),
    ]);

    await viewModel.loadRoot();

    expect(port.getRoot).toHaveBeenCalledOnce();
    expect(port.getChildren).not.toHaveBeenCalled();
    expect(store.getState().rootNodes).toHaveLength(2);
    expect(store.getState().expandedPaths).toEqual(new Set(["src"]));
    expect(store.getState().selectedFilePath).toBe("src/Main.java");
    expect(store.getState().isLoading).toBe(false);
  });

  it("preserves the existing tree and loading state when branch refresh fails", async () => {
    store.getState().setRootNodes([folder("src", [file("src/Main.java")])]);
    store.getState().toggleExpand("src");
    store.getState().setSelectedFilePath("src/Main.java");
    const stateBefore = store.getState();
    vi.mocked(port.getChildren).mockRejectedValue(new Error("read failed"));

    await expect(viewModel.refreshDirectory("src")).rejects.toThrow("read failed");

    const stateAfter = store.getState();
    expect(stateAfter.rootNodes).toBe(stateBefore.rootNodes);
    expect(stateAfter.expandedPaths).toBe(stateBefore.expandedPaths);
    expect(stateAfter.selectedFilePath).toBe(stateBefore.selectedFilePath);
    expect(stateAfter.isLoading).toBe(stateBefore.isLoading);
  });

  it("does not replace an unrelated branch", async () => {
    const unrelatedBranch = folder("test", [
      folder("test/unit", [file("test/unit/MainTest.java")]),
    ]);
    store.getState().setRootNodes([folder("src", [file("src/Main.java")]), unrelatedBranch]);
    const unrelatedBefore = store.getState().rootNodes[1];
    vi.mocked(port.getChildren).mockResolvedValue([file("src/Renamed.java")]);

    await viewModel.refreshDirectory("src");

    expect(store.getState().rootNodes[1]).toBe(unrelatedBefore);
    expect(store.getState().rootNodes[1].children).toBe(unrelatedBefore.children);
  });
});
