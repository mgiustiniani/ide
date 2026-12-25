import type { FileNode } from "@ide/contracts";

interface RootRead {
  active: boolean;
  newerFolders: Map<string, FolderUpdate>;
}

interface FolderUpdate {
  order: bigint;
  children: FileNode[];
}

interface FolderRead {
  path: string;
  order: bigint;
  ancestors: string[];
  invalidated: boolean;
  newerFolders: Map<string, FolderUpdate>;
  rootAtStart: RootRead | null;
  publishedAtStart: RootRead | null;
}

/** Orders overlapping tree reads without delaying independent folders. */
export class FileTreeReadOrder {
  private root: RootRead | null = null;
  private publishedRoot: RootRead | null = null;
  private readonly folders = new Map<string, FolderRead>();
  private readonly descendants = new Map<string, Set<FolderRead>>();
  private nextFolderOrder = 0n;

  beginRoot(): RootRead {
    if (this.root) this.endRoot(this.root);
    this.root = { active: true, newerFolders: new Map() };
    return this.root;
  }

  isRootCurrent(root: RootRead): boolean {
    return this.root === root && root.active;
  }

  publishRoot(root: RootRead, nodes: FileNode[]): FileNode[] {
    const rebased = rebaseFolders(nodes, root.newerFolders);
    root.newerFolders.clear();
    this.publishedRoot = root;
    return rebased;
  }

  endRoot(root: RootRead): void {
    root.active = false;
    root.newerFolders.clear();
  }

  beginFolder(path: string): FolderRead {
    const previous = this.folders.get(path);
    if (previous) this.invalidate(previous);
    const read = {
      path,
      order: ++this.nextFolderOrder,
      ancestors: ancestorPaths(path),
      invalidated: false,
      newerFolders: new Map(),
      rootAtStart: this.root?.active ? this.root : null,
      publishedAtStart: this.publishedRoot,
    };
    this.folders.set(path, read);
    for (const ancestor of read.ancestors) {
      let descendants = this.descendants.get(ancestor);
      if (!descendants) {
        descendants = new Set();
        this.descendants.set(ancestor, descendants);
      }
      descendants.add(read);
    }
    return read;
  }

  isFolderCurrent(read: FolderRead): boolean {
    return !read.invalidated && this.folders.get(read.path) === read &&
      (this.publishedRoot === read.publishedAtStart || this.publishedRoot === read.rootAtStart);
  }

  publishFolder(read: FolderRead, children: FileNode[]): FileNode[] {
    const rebased = rebaseFolders(children, read.newerFolders);
    for (const path of read.ancestors) {
      const ancestor = this.folders.get(path);
      if (ancestor && ancestor.order < read.order && this.isFolderCurrent(ancestor))
        ancestor.newerFolders.set(read.path, { order: read.order, children: rebased });
    }
    for (const descendant of this.descendants.get(read.path) ?? [])
      if (descendant.order < read.order) this.invalidate(descendant);
    if (read.rootAtStart && this.isRootCurrent(read.rootAtStart)) {
      read.rootAtStart.newerFolders.set(read.path, { order: read.order, children: rebased });
    }
    return rebased;
  }

  endFolder(read: FolderRead): void {
    this.invalidate(read);
  }

  private invalidate(read: FolderRead): void {
    read.invalidated = true;
    read.newerFolders.clear();
    if (this.folders.get(read.path) === read) this.folders.delete(read.path);
    for (const path of read.ancestors) {
      const descendants = this.descendants.get(path);
      descendants?.delete(read);
      if (descendants?.size === 0) this.descendants.delete(path);
    }
  }
}

function ancestorPaths(path: string): string[] {
  const ancestors: string[] = [];
  for (let index = path.lastIndexOf("/"); index > 0; index = path.lastIndexOf("/", index - 1))
    ancestors.push(path.slice(0, index));
  return ancestors;
}

function rebaseFolders(nodes: FileNode[], updates: Map<string, FolderUpdate>, parentOrder = 0n): FileNode[] {
  if (!updates.size) return nodes;
  return nodes.map(node => {
    if (node.type !== "folder") return node;
    const update = updates.get(node.path);
    const latest = update && update.order > parentOrder ? update : undefined;
    const children = latest?.children ?? node.children;
    return children ? { ...node, children: rebaseFolders(children, updates, latest?.order ?? parentOrder) } : node;
  });
}
