// ---------------------------------------------------------------------------
// @ide/ui – FileTree
// Main file‑tree component: renders recursive folder/file list from
// FileNode[] props, handles expand/collapse, file selection callback.
// ---------------------------------------------------------------------------

import type { FileNode } from "@ide/contracts";
import type { FormEvent } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createJavaTypeDraft, type JavaTypeKind } from "./javaTypeSource";
import { createKotlinFileDraft, kotlinFileKindLabels, kotlinPackageForDirectory, type KotlinFileKind } from "./kotlinFileSource";
import { FileTreeFolder } from "./FileTreeFolder";
import { FileTreeItem } from "./FileTreeItem";

export interface FileTreeProps {
  /** Root‑level nodes to display. */
  nodes: FileNode[];
  /** Currently expanded folder paths. */
  expandedPaths: Set<string>;
  /** Folder paths currently loading children asynchronously. */
  loadingPaths?: ReadonlySet<string>;
  /** Currently selected file path. */
  selectedFilePath: string | null;
  /** Called when the user selects a file node. */
  onSelect: (node: FileNode) => void;
  /** Called when a folder is toggled open/closed. */
  onToggle: (node: FileNode) => void;
  /** Controlled path of the selected directory. */
  selectedDirectoryPath?: string | null;
  /** Controlled path of the directory that owns keyboard focus. */
  focusedDirectoryPath?: string | null;
  /** One-shot directory navigation after its ancestors have been expanded. */
  revealDirectoryPath?: string | null;
  onDirectoryRevealed?(path: string): void;
  /** Called in addition to onToggle when a directory row is selected. */
  onSelectDirectory?: (node: FileNode) => void;
  /** Called when a directory row receives focus. */
  onFocusDirectory?: (node: FileNode) => void;
  /** Requests the host workflow for a selected directory; the UI never reads the clipboard. */
  onPasteJavaClass?: (directoryNode: FileNode) => void;
  /** Creates and opens a new file beneath the selected directory. */
  onCreateFile?: (directoryNode: FileNode, name: string) => void | Promise<void>;
  /** Creates a new directory beneath the selected directory. */
  onCreateFolder?: (directoryNode: FileNode, name: string) => void | Promise<void>;
  /** Opens Java type, compact source or module descriptor content as an unsaved draft. */
  onCreateJavaType?: (
    directoryNode: FileNode,
    draft: ReturnType<typeof createJavaTypeDraft>,
    sourceRoot?: string,
  ) => void | Promise<void>;
  /** Creates a Kotlin file in the selected directory and opens its draft. */
  onCreateKotlinFile?: (directoryNode: FileNode, draft: ReturnType<typeof createKotlinFileDraft>) => void | Promise<void>;
  kotlinSourceRootForDirectory?: (directoryPath: string) => string | null;
  /** Opens the Refactor Hub for the selected file node. */
  onRefactorFile?: (fileNode: FileNode) => void;
  /** Absolute root path of the active workspace (enables Copy Full Path). */
  workspaceRootPath?: string | null;
  /** Renames a file or folder within its parent directory. */
  onRenameNode?: (node: FileNode, newName: string) => void | Promise<void>;
  /** Deletes a file or folder after explicit user confirmation. */
  onDeleteNode?: (node: FileNode) => void | Promise<void>;
  /** Provider-backed source context for the selected directory, or null when ambiguous. */
  javaTypeProjectContextForDirectory?: (directoryPath: string) => JavaTypeProjectContext | null;
}

export interface JavaTypeProjectContext {
  effectiveSourceLevel: number;
  packageName: string | null;
  isSourceRoot: boolean;
  /** Unique provider-declared ordinary source root, relative to the workspace. */
  sourceRoot?: string;
  /** Present when provider facts identify a generated source directory. */
  isGeneratedSource?: boolean;
  /** One provider-qualified named module, null if not declared, or absent if unknown. */
  moduleName?: string | null;
}

interface DirectoryMenuState {
  node: FileNode;
  x: number;
  y: number;
  returnFocus: HTMLElement;
}

interface CreateEntryDialogState {
  kind: "file" | "folder" | "java-type" | "kotlin-file";
  node: FileNode;
  returnFocus: HTMLElement;
}

interface NodeActionDialogState {
  node: FileNode;
  returnFocus: HTMLElement;
}

function findNode(nodes: FileNode[], path: string): FileNode | null {
  for (const node of nodes) {
    if (node.path === path) return node;
    const nested = node.children ? findNode(node.children, path) : null;
    if (nested) return nested;
  }
  return null;
}

function joinWorkspaceFullPath(workspaceRootPath: string, relativePath: string): string {
  const usesBackslash = workspaceRootPath.includes("\\") && !workspaceRootPath.includes("/");
  const sep = usesBackslash ? "\\" : "/";
  const trimmedRoot = workspaceRootPath.replace(/[\\/]+$/, "");
  const normalizedRel = usesBackslash ? relativePath.replaceAll("/", "\\") : relativePath;
  return `${trimmedRoot}${sep}${normalizedRel}`;
}

function findDirectory(nodes: FileNode[], path: string): FileNode | null {
  for (const node of nodes) {
    if (node.type === "folder" && node.path === path) return node;
    const nested = node.children ? findDirectory(node.children, path) : null;
    if (nested) return nested;
  }
  return null;
}

function parentFolderPathOf(filePath: string): string | null {
  const slash = filePath.lastIndexOf("/");
  return slash > 0 ? filePath.slice(0, slash) : null;
}

function isEditablePasteTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

export function FileTree({
  nodes,
  expandedPaths,
  loadingPaths,
  selectedFilePath,
  onSelect,
  onToggle,
  selectedDirectoryPath = null,
  focusedDirectoryPath = null,
  revealDirectoryPath = null,
  onDirectoryRevealed,
  onSelectDirectory,
  onFocusDirectory,
  onPasteJavaClass,
  onCreateFile,
  onCreateFolder,
  onCreateJavaType,
  onCreateKotlinFile,
  kotlinSourceRootForDirectory,
  onRefactorFile,
  workspaceRootPath = null,
  onRenameNode,
  onDeleteNode,
  javaTypeProjectContextForDirectory,
}: FileTreeProps): JSX.Element {
  const [menu, setMenu] = useState<DirectoryMenuState | null>(null);
  const [fileMenu, setFileMenu] = useState<DirectoryMenuState | null>(null);
  const [createEntryDialog, setCreateEntryDialog] = useState<CreateEntryDialogState | null>(null);
  const [renameDialog, setRenameDialog] = useState<NodeActionDialogState | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renamingNode, setRenamingNode] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState<NodeActionDialogState | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletingNode, setDeletingNode] = useState(false);
  const [createEntryName, setCreateEntryName] = useState("");
  const [createJavaPackage, setCreateJavaPackage] = useState("");
  const [createJavaTypeKind, setCreateJavaTypeKind] = useState<JavaTypeKind>("class");
  const [createKotlinPackage, setCreateKotlinPackage] = useState("");
  const [createKotlinKind, setCreateKotlinKind] = useState<KotlinFileKind>("class");
  const [createEntryError, setCreateEntryError] = useState<string | null>(null);
  const [creatingEntry, setCreatingEntry] = useState(false);
  const compactSource = createJavaTypeKind === "compact-source";
  const creatingKotlinFile = createEntryDialog?.kind === "kotlin-file";
  const hasDirectoryActions = Boolean(
    onPasteJavaClass ||
      onCreateFile ||
      onCreateFolder ||
      onCreateJavaType ||
      onCreateKotlinFile ||
      onRenameNode ||
      onDeleteNode ||
      workspaceRootPath,
  );
  const entryNameLabel = createEntryDialog?.kind === "java-type"
    ? createJavaTypeKind === "module" ? "Module name" : compactSource ? "Source name" : "Type name"
    : createEntryDialog?.kind === "folder" ? "Folder name" : "File name";
  const menuItemRef = useRef<HTMLButtonElement>(null);
  const createEntryInputRef = useRef<HTMLInputElement>(null);
  const restoreCreateDialogFocusRef = useRef<HTMLElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const deleteConfirmButtonRef = useRef<HTMLButtonElement>(null);
  const restoreActionFocusRef = useRef<HTMLElement | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!revealDirectoryPath) return;
    const row = treeRef.current?.querySelector<HTMLElement>(
      `[role="treeitem"][data-path="${CSS.escape(revealDirectoryPath)}"]`,
    );
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
    onDirectoryRevealed?.(revealDirectoryPath);
  }, [revealDirectoryPath, onDirectoryRevealed]);
  const selectedDirectory = useMemo(
    () => (selectedDirectoryPath ? findDirectory(nodes, selectedDirectoryPath) : null),
    [nodes, selectedDirectoryPath],
  );
  const selectedJavaTypeProjectContext =
    createEntryDialog?.kind === "java-type"
      ? (javaTypeProjectContextForDirectory?.(createEntryDialog.node.path) ?? null)
      : null;
  const javaSourceDestination = createEntryDialog?.kind === "java-type"
    ? [
        selectedJavaTypeProjectContext?.sourceRoot ?? createEntryDialog.node.path,
        selectedJavaTypeProjectContext?.sourceRoot !== undefined && !compactSource && createJavaTypeKind !== "module"
          ? createJavaPackage.trim().replaceAll(".", "/") : "",
        createJavaTypeKind === "module" ? "module-info.java"
          : `${createEntryName.trim() || (compactSource ? "SourceName" : "TypeName")}.java`,
      ].filter((part) => part !== "").join("/")
    : null;
  const menuJavaTypeProjectContext = menu
    ? (javaTypeProjectContextForDirectory?.(menu.node.path) ?? null)
    : null;

  useEffect(() => {
    if (menu) menuItemRef.current?.focus();
  }, [menu]);

  useEffect(() => {
    if (createEntryDialog) createEntryInputRef.current?.focus();
    else {
      restoreCreateDialogFocusRef.current?.focus();
      restoreCreateDialogFocusRef.current = null;
    }
  }, [createEntryDialog]);

  const dismissCreateEntryDialog = () => {
    restoreCreateDialogFocusRef.current = createEntryDialog?.returnFocus ?? null;
    setCreateEntryDialog(null);
  };

  useEffect(() => {
    if (renameDialog) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    } else if (!deleteDialog && restoreActionFocusRef.current) {
      restoreActionFocusRef.current.focus();
      restoreActionFocusRef.current = null;
    }
  }, [renameDialog, deleteDialog]);

  useEffect(() => {
    if (deleteDialog) {
      deleteConfirmButtonRef.current?.focus();
    }
  }, [deleteDialog]);

  const openRenameDialog = (node: FileNode, returnFocus: HTMLElement) => {
    setRenameValue(node.name);
    setRenameError(null);
    setRenameDialog({ node, returnFocus });
  };

  const dismissRenameDialog = () => {
    restoreActionFocusRef.current = renameDialog?.returnFocus ?? null;
    setRenameDialog(null);
    setRenameError(null);
  };

  const submitRename = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!renameDialog || renamingNode || !onRenameNode) return;
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === "." || trimmed === ".." || /[\\/\0]/u.test(trimmed)) {
      setRenameError("Enter a single valid name without directory separators.");
      return;
    }
    if (trimmed === renameDialog.node.name) {
      dismissRenameDialog();
      return;
    }
    setRenamingNode(true);
    setRenameError(null);
    try {
      await onRenameNode(renameDialog.node, trimmed);
      restoreActionFocusRef.current = renameDialog.returnFocus;
      setRenameDialog(null);
    } catch (error) {
      setRenameError(
        error instanceof Error ? error.message.replace(/^\[tauri:[^\]]+\]\s*/, "") : "Could not rename item.",
      );
    } finally {
      setRenamingNode(false);
    }
  };

  const openDeleteDialog = (node: FileNode, returnFocus: HTMLElement) => {
    setDeleteError(null);
    setDeleteDialog({ node, returnFocus });
  };

  const dismissDeleteDialog = () => {
    restoreActionFocusRef.current = deleteDialog?.returnFocus ?? null;
    setDeleteDialog(null);
    setDeleteError(null);
  };

  const confirmDelete = async () => {
    if (!deleteDialog || deletingNode || !onDeleteNode) return;
    setDeletingNode(true);
    setDeleteError(null);
    try {
      await onDeleteNode(deleteDialog.node);
      restoreActionFocusRef.current = deleteDialog.returnFocus;
      setDeleteDialog(null);
    } catch (error) {
      setDeleteError(
        error instanceof Error ? error.message.replace(/^\[tauri:[^\]]+\]\s*/, "") : "Could not delete item.",
      );
    } finally {
      setDeletingNode(false);
    }
  };

  const submitCreateEntry = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!createEntryDialog || creatingEntry) return;
    if (
      (createEntryDialog.kind === "file" && !onCreateFile) ||
      (createEntryDialog.kind === "folder" && !onCreateFolder) ||
      (createEntryDialog.kind === "java-type" && !onCreateJavaType) ||
      (creatingKotlinFile && !onCreateKotlinFile)
    )
      return;
    const name = createEntryName.trim();
    if (!name || name === "." || name === ".." || /[\\/]/u.test(name)) {
      setCreateEntryError("Enter one name without a directory path.");
      return;
    }
    setCreatingEntry(true);
    setCreateEntryError(null);
    try {
      if (createEntryDialog.kind === "java-type") {
        const projectContext =
          javaTypeProjectContextForDirectory?.(createEntryDialog.node.path) ?? null;
        const draft = createJavaTypeDraft(
          name,
          createJavaTypeKind === "compact-source" ? "" : createJavaPackage,
          createJavaTypeKind,
          projectContext?.effectiveSourceLevel,
          projectContext?.moduleName,
        );
        if (draft.kind === "module") {
          if (projectContext?.isSourceRoot !== true) {
            setCreateEntryError(
              "Create a Java module descriptor directly in one declared ordinary source root.",
            );
            return;
          }
          if (projectContext.effectiveSourceLevel < 9) {
            setCreateEntryError(
              `The selected source set uses Java ${projectContext.effectiveSourceLevel}; module descriptors require Java 9 or later.`,
            );
            return;
          }
        }
        if (
          draft.kind === "record" &&
          projectContext !== null &&
          projectContext.effectiveSourceLevel < 16
        ) {
          setCreateEntryError(
            `The selected source set uses Java ${projectContext.effectiveSourceLevel}; records require Java 16 or later.`,
          );
          return;
        }
        if (projectContext?.sourceRoot !== undefined) {
          await onCreateJavaType?.(createEntryDialog.node, draft, projectContext.sourceRoot);
        } else {
          await onCreateJavaType?.(createEntryDialog.node, draft);
        }
      } else if (creatingKotlinFile) {
        await onCreateKotlinFile?.(createEntryDialog.node, createKotlinFileDraft(name, createKotlinPackage, createKotlinKind));
      } else if (createEntryDialog.kind === "file") {
        await onCreateFile?.(createEntryDialog.node, name);
      } else {
        await onCreateFolder?.(createEntryDialog.node, name);
      }
      restoreCreateDialogFocusRef.current = createEntryDialog.returnFocus;
      setCreateEntryDialog(null);
    } catch (error) {
      setCreateEntryError(
        error instanceof Error ? error.message : `Could not create the ${createEntryDialog.kind}.`,
      );
    } finally {
      setCreatingEntry(false);
    }
  };

  if (nodes.length === 0) {
    return (
      <div className="flex items-center justify-center p-4 text-xs text-[var(--text-muted)]">
        No files yet
      </div>
    );
  }

  return (
    <div
      ref={treeRef}
      className="relative select-none overflow-y-auto h-full"
      role="tree"
      aria-label="File Explorer"
      onKeyDown={(event) => {
        if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "v" &&
          selectedDirectory &&
          onPasteJavaClass &&
          !isEditablePasteTarget(event.target)
        ) {
          event.preventDefault();
          onPasteJavaClass(selectedDirectory);
          return;
        }
        if (
          (event.key === "F2" || event.key === "Delete") &&
          !isEditablePasteTarget(event.target) &&
          !createEntryDialog &&
          !renameDialog &&
          !deleteDialog
        ) {
          const targetRow =
            event.target instanceof HTMLElement
              ? event.target.closest<HTMLElement>('[role="treeitem"][data-path]')
              : null;
          const targetPath =
            targetRow?.dataset.path ?? selectedFilePath ?? selectedDirectoryPath ?? null;
          const targetNode = targetPath ? findNode(nodes, targetPath) : null;
          const returnFocus = targetRow ?? (treeRef.current as HTMLElement);
          if (targetNode && event.key === "F2" && onRenameNode) {
            event.preventDefault();
            openRenameDialog(targetNode, returnFocus);
          } else if (targetNode && event.key === "Delete" && onDeleteNode) {
            event.preventDefault();
            openDeleteDialog(targetNode, returnFocus);
          }
        }
      }}
      onPointerDownCapture={(event) => {
        if (
          menu &&
          !(event.target instanceof Node && event.target.parentElement?.closest('[role="menu"]'))
        ) {
          setMenu(null);
        }
      }}
    >
      {nodes.map((node) =>
        node.type === "folder" ? (
          <FileTreeFolder
            key={node.id}
            node={node}
            depth={0}
            isOpen={expandedPaths.has(node.path)}
            expandedPaths={expandedPaths}
            loadingPaths={loadingPaths}
            selectedFilePath={selectedFilePath}
            onToggle={onToggle}
            onSelect={onSelect}
            selectedDirectoryPath={selectedDirectoryPath}
            focusedDirectoryPath={focusedDirectoryPath}
            onSelectDirectory={onSelectDirectory}
            onFocusDirectory={onFocusDirectory}
            onOpenDirectoryMenu={
              hasDirectoryActions
                ? (directoryNode, row, point) => {
                    setFileMenu(null);
                    setMenu({
                      node: directoryNode,
                      x: point?.x ?? row.getBoundingClientRect().left + 20,
                      y: point?.y ?? row.getBoundingClientRect().bottom,
                      returnFocus: row,
                    });
                  }
                : undefined
            }
            onOpenFileMenu={(fileNode, row, point) => {
              setMenu(null);
              setFileMenu({
                node: fileNode,
                x: point?.x ?? row.getBoundingClientRect().left + 20,
                y: point?.y ?? row.getBoundingClientRect().bottom,
                returnFocus: row,
              });
            }}
          />
        ) : (
          <FileTreeItem
            key={node.id}
            node={node}
            depth={0}
            isActive={selectedFilePath === node.path}
            onSelect={onSelect}
            onOpenFileMenu={(fileNode, row, point) => {
              setMenu(null);
              setFileMenu({
                node: fileNode,
                x: point?.x ?? row.getBoundingClientRect().left + 20,
                y: point?.y ?? row.getBoundingClientRect().bottom,
                returnFocus: row,
              });
            }}
          />
        ),
      )}
      {fileMenu && (
        <>
          <div
            className="fixed inset-0 z-40"
            aria-hidden="true"
            onPointerDown={() => setFileMenu(null)}
          />
          <div
            role="menu"
            aria-label={`Actions for ${fileMenu.node.name}`}
            className="fixed z-50 min-w-52 rounded border border-[var(--border-default)] bg-[var(--surface-overlay)] p-1 shadow-xl"
            style={{ left: fileMenu.x, top: fileMenu.y }}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setFileMenu(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                const returnFocus = fileMenu.returnFocus;
                setFileMenu(null);
                returnFocus.focus();
              }
            }}
          >
            <button
              type="button"
              role="menuitem"
              className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
              onClick={() => {
                const target = fileMenu.node;
                setFileMenu(null);
                onSelect(target);
              }}
            >
              Open
            </button>
            {(() => {
              const parentPath = parentFolderPathOf(fileMenu.node.path);
              const parentDir = parentPath ? findDirectory(nodes, parentPath) : null;
              if (!parentDir) return null;
              return (
                <>
                  {onCreateFile && (
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
                      onClick={() => {
                        setCreateEntryName("");
                        setCreateEntryError(null);
                        setCreateEntryDialog({
                          kind: "file",
                          node: parentDir,
                          returnFocus: fileMenu.returnFocus,
                        });
                        setFileMenu(null);
                      }}
                    >
                      New File in Same Folder…
                    </button>
                  )}
                  {onCreateFolder && (
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
                      onClick={() => {
                        setCreateEntryName("");
                        setCreateEntryError(null);
                        setCreateEntryDialog({
                          kind: "folder",
                          node: parentDir,
                          returnFocus: fileMenu.returnFocus,
                        });
                        setFileMenu(null);
                      }}
                    >
                      New Folder in Same Folder…
                    </button>
                  )}
                </>
              );
            })()}
            {onRefactorFile && (
              <button
                type="button"
                role="menuitem"
                className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
                onClick={() => {
                  const target = fileMenu.node;
                  setFileMenu(null);
                  onRefactorFile(target);
                }}
              >
                Refactor…
              </button>
            )}
            {onRenameNode && (
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
                onClick={() => {
                  const { node, returnFocus } = fileMenu;
                  setFileMenu(null);
                  openRenameDialog(node, returnFocus);
                }}
              >
                <span>Rename…</span>
                <span className="text-[10px] text-[var(--text-muted)]">F2</span>
              </button>
            )}
            {onDeleteNode && (
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs text-[var(--accent-red)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
                onClick={() => {
                  const { node, returnFocus } = fileMenu;
                  setFileMenu(null);
                  openDeleteDialog(node, returnFocus);
                }}
              >
                <span>Delete…</span>
                <span className="text-[10px] text-[var(--text-muted)]">Del</span>
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
              onClick={() => {
                const path = fileMenu.node.path;
                setFileMenu(null);
                void navigator.clipboard?.writeText(path);
              }}
            >
              Copy Relative Path
            </button>
            {workspaceRootPath && (
              <button
                type="button"
                role="menuitem"
                className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
                onClick={() => {
                  const full = joinWorkspaceFullPath(workspaceRootPath, fileMenu.node.path);
                  setFileMenu(null);
                  void navigator.clipboard?.writeText(full);
                }}
              >
                Copy Full Path
              </button>
            )}
          </div>
        </>
      )}
      {menu && hasDirectoryActions && (
        <>
          <div
            className="fixed inset-0 z-40"
            aria-hidden="true"
            onPointerDown={() => setMenu(null)}
          />
          <div
            role="menu"
            aria-label={`Actions for ${menu.node.name}`}
            className="fixed z-50 min-w-56 rounded border border-[var(--border-default)] bg-[var(--surface-overlay)] p-1 shadow-xl"
            style={{ left: menu.x, top: menu.y }}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setMenu(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                const returnFocus = menu.returnFocus;
                setMenu(null);
                returnFocus.focus();
              }
            }}
          >
            {onCreateFile && (
              <button
                ref={menuItemRef}
                type="button"
                role="menuitem"
                className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
                onClick={() => {
                  setCreateEntryName("");
                  setCreateEntryError(null);
                  setCreateEntryDialog({
                    kind: "file",
                    node: menu.node,
                    returnFocus: menu.returnFocus,
                  });
                  setMenu(null);
                }}
              >
                New File…
              </button>
            )}
            {onCreateKotlinFile && (
              <button
                ref={onCreateFile ? undefined : menuItemRef}
                type="button"
                role="menuitem"
                className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
                onClick={() => {
                  setCreateEntryName("");
                  setCreateKotlinPackage(kotlinPackageForDirectory(
                    menu.node.path, kotlinSourceRootForDirectory?.(menu.node.path) ?? null,
                  ));
                  setCreateKotlinKind("class");
                  setCreateEntryError(null);
                  setCreateEntryDialog({ kind: "kotlin-file", node: menu.node, returnFocus: menu.returnFocus });
                  setMenu(null);
                }}
              >
                New Kotlin File…
              </button>
            )}
            {onCreateJavaType && (
              <>
                <button
                  ref={onCreateFile || onCreateKotlinFile || onCreateFolder ? undefined : menuItemRef}
                  type="button"
                  role="menuitem"
                  className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
                  onClick={() => {
                    setCreateEntryName("");
                    setCreateJavaPackage(
                      javaTypeProjectContextForDirectory?.(menu.node.path)?.packageName ?? "",
                    );
                    setCreateJavaTypeKind("class");
                    setCreateEntryError(null);
                    setCreateEntryDialog({
                      kind: "java-type",
                      node: menu.node,
                      returnFocus: menu.returnFocus,
                    });
                    setMenu(null);
                  }}
                >
                  New Java Type…
                </button>
                {menuJavaTypeProjectContext?.isSourceRoot && (
                  <button
                    type="button"
                    role="menuitem"
                    className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)] disabled:opacity-50"
                    disabled={menuJavaTypeProjectContext.effectiveSourceLevel < 9}
                    title={
                      menuJavaTypeProjectContext.effectiveSourceLevel < 9
                        ? "Module descriptors require Java 9 or later."
                        : undefined
                    }
                    onClick={() => {
                      setCreateEntryName("");
                      setCreateJavaPackage("");
                      setCreateJavaTypeKind("module");
                      setCreateEntryError(null);
                      setCreateEntryDialog({
                        kind: "java-type",
                        node: menu.node,
                        returnFocus: menu.returnFocus,
                      });
                      setMenu(null);
                    }}
                  >
                    New Java Module Descriptor…
                  </button>
                )}
              </>
            )}
            {onCreateFolder && (
              <button
                ref={onCreateFile || onCreateKotlinFile ? undefined : menuItemRef}
                type="button"
                role="menuitem"
                className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
                onClick={() => {
                  setCreateEntryName("");
                  setCreateEntryError(null);
                  setCreateEntryDialog({
                    kind: "folder",
                    node: menu.node,
                    returnFocus: menu.returnFocus,
                  });
                  setMenu(null);
                }}
              >
                New Folder…
              </button>
            )}
            {onPasteJavaClass && (
              <button
                ref={onCreateFile || onCreateFolder ? undefined : menuItemRef}
                type="button"
                role="menuitem"
                className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
                onClick={() => {
                  onPasteJavaClass(menu.node);
                  setMenu(null);
                }}
              >
                Paste Java Class from Clipboard
              </button>
            )}
            {onRenameNode && (
              <button
                ref={onCreateFile || onCreateKotlinFile || onCreateFolder || onPasteJavaClass ? undefined : menuItemRef}
                type="button"
                role="menuitem"
                className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
                onClick={() => {
                  const { node, returnFocus } = menu;
                  setMenu(null);
                  openRenameDialog(node, returnFocus);
                }}
              >
                <span>Rename…</span>
                <span className="text-[10px] text-[var(--text-muted)]">F2</span>
              </button>
            )}
            {onDeleteNode && (
              <button
                ref={onCreateFile || onCreateKotlinFile || onCreateFolder || onPasteJavaClass || onRenameNode ? undefined : menuItemRef}
                type="button"
                role="menuitem"
                className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs text-[var(--accent-red)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
                onClick={() => {
                  const { node, returnFocus } = menu;
                  setMenu(null);
                  openDeleteDialog(node, returnFocus);
                }}
              >
                <span>Delete…</span>
                <span className="text-[10px] text-[var(--text-muted)]">Del</span>
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
              onClick={() => {
                const path = menu.node.path;
                setMenu(null);
                void navigator.clipboard?.writeText(path);
              }}
            >
              Copy Relative Path
            </button>
            {workspaceRootPath && (
              <button
                type="button"
                role="menuitem"
                className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] focus:bg-[var(--highlight-bg)]"
                onClick={() => {
                  const full = joinWorkspaceFullPath(workspaceRootPath, menu.node.path);
                  setMenu(null);
                  void navigator.clipboard?.writeText(full);
                }}
              >
                Copy Full Path
              </button>
            )}
          </div>
        </>
      )}
      {renameDialog && onRenameNode && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4">
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="file-tree-rename-title"
            className="w-full max-w-md rounded-lg border border-[var(--border-default)] bg-[var(--surface-overlay)] p-5 shadow-2xl"
            onSubmit={(event) => void submitRename(event)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !renamingNode) {
                event.preventDefault();
                dismissRenameDialog();
              }
            }}
          >
            <h2
              id="file-tree-rename-title"
              className="mb-2 text-base font-semibold text-[var(--text-primary)]"
            >
              Rename {renameDialog.node.type === "folder" ? "folder" : "file"}
            </h2>
            <p className="mb-3 break-all text-xs text-[var(--text-muted)]">
              Current path: {renameDialog.node.path}
            </p>
            <label
              htmlFor="file-tree-rename-input"
              className="mb-1 block text-sm text-[var(--text-primary)]"
            >
              New name
            </label>
            <input
              ref={renameInputRef}
              id="file-tree-rename-input"
              aria-label="New name"
              aria-invalid={Boolean(renameError)}
              aria-describedby={renameError ? "file-tree-rename-error" : undefined}
              className="w-full rounded border border-[var(--border-default)] bg-[var(--surface-background)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
              value={renameValue}
              onChange={(event) => setRenameValue(event.target.value)}
              disabled={renamingNode}
            />
            {renameError && (
              <p
                id="file-tree-rename-error"
                role="alert"
                className="mt-2 text-xs text-[var(--accent-red)]"
              >
                {renameError}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="rounded border border-[var(--border-default)] px-3 py-1.5 text-sm text-[var(--text-primary)]"
                disabled={renamingNode}
                onClick={dismissRenameDialog}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded bg-[var(--accent-blue)] px-3 py-1.5 text-sm text-white disabled:opacity-50"
                disabled={renamingNode || !renameValue.trim()}
              >
                {renamingNode ? "Renaming…" : "Rename"}
              </button>
            </div>
          </form>
        </div>
      )}
      {deleteDialog && onDeleteNode && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="file-tree-delete-title"
            className="w-full max-w-md rounded-lg border border-[var(--border-default)] bg-[var(--surface-overlay)] p-5 shadow-2xl"
            onKeyDown={(event) => {
              if (event.key === "Escape" && !deletingNode) {
                event.preventDefault();
                dismissDeleteDialog();
              }
            }}
          >
            <h2
              id="file-tree-delete-title"
              className="mb-2 text-base font-semibold text-[var(--text-primary)]"
            >
              Delete {deleteDialog.node.type === "folder" ? "folder" : "file"}?
            </h2>
            <p className="mb-2 break-all text-sm text-[var(--text-primary)]">
              Are you sure you want to permanently delete{" "}
              <span className="font-mono font-semibold">{deleteDialog.node.path}</span>
              {deleteDialog.node.type === "folder" ? " and all of its contents" : ""}?
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              This removes the entry directly from disk.
            </p>
            {deleteError && (
              <p role="alert" className="mt-2 text-xs text-[var(--accent-red)]">
                {deleteError}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="rounded border border-[var(--border-default)] px-3 py-1.5 text-sm text-[var(--text-primary)]"
                disabled={deletingNode}
                onClick={dismissDeleteDialog}
              >
                Cancel
              </button>
              <button
                ref={deleteConfirmButtonRef}
                type="button"
                className="rounded bg-[var(--accent-red)] px-3 py-1.5 text-sm text-white disabled:opacity-50"
                disabled={deletingNode}
                onClick={() => void confirmDelete()}
              >
                {deletingNode ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
      {createEntryDialog &&
        ((createEntryDialog.kind === "file" && onCreateFile) ||
          (createEntryDialog.kind === "folder" && onCreateFolder) ||
          (createEntryDialog.kind === "java-type" && onCreateJavaType) ||
          (creatingKotlinFile && onCreateKotlinFile)) && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4">
            <form
              role="dialog"
              aria-modal="true"
              aria-labelledby="file-tree-create-title"
              className="w-full max-w-md rounded-lg border border-[var(--border-default)] bg-[var(--surface-overlay)] p-5 shadow-2xl"
              onSubmit={(event) => void submitCreateEntry(event)}
              onKeyDown={(event) => {
                if (event.key === "Tab") {
                  const focusable = Array.from(
                    event.currentTarget.querySelectorAll<HTMLElement>(
                      "input:not([disabled]), select:not([disabled]), button:not([disabled])",
                    ),
                  );
                  const first = focusable[0];
                  const last = focusable[focusable.length - 1];
                  if (!first || !last) return;
                  if (!event.currentTarget.contains(document.activeElement)) {
                    event.preventDefault();
                    (event.shiftKey ? last : first).focus();
                  } else if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault();
                    last.focus();
                  } else if (!event.shiftKey && document.activeElement === last) {
                    event.preventDefault();
                    first.focus();
                  }
                  return;
                }
                if (event.key === "Escape" && !creatingEntry) {
                  event.preventDefault();
                  dismissCreateEntryDialog();
                }
              }}
            >
              <h2
                id="file-tree-create-title"
                className="mb-4 text-base font-semibold text-[var(--text-primary)]"
              >
                {createEntryDialog.kind === "java-type"
                  ? createJavaTypeKind === "module"
                    ? "Create Java module descriptor"
                    : compactSource
                      ? "Create compact Java source"
                      : "Create Java type"
                  : creatingKotlinFile ? "Create Kotlin file" : "Create " + createEntryDialog.kind}
              </h2>
              <p className="mb-3 text-xs text-[var(--text-muted)]">
                In {createEntryDialog.node.path}
              </p>
              <label
                htmlFor="file-tree-create-name"
                className="mb-1 block text-sm text-[var(--text-primary)]"
              >
                {entryNameLabel}
              </label>
              <input
                ref={createEntryInputRef}
                id="file-tree-create-name"
                aria-label={entryNameLabel}
                aria-invalid={Boolean(createEntryError)}
                aria-describedby={createEntryError ? "file-tree-create-error" : undefined}
                className="w-full rounded border border-[var(--border-default)] bg-[var(--surface-background)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
                value={createEntryName}
                onChange={(event) => setCreateEntryName(event.target.value)}
                disabled={creatingEntry}
              />
              {creatingKotlinFile && (
                <>
                  <label htmlFor="file-tree-create-kotlin-kind" className="mb-1 mt-3 block text-sm text-[var(--text-primary)]">
                    Template
                  </label>
                  <select
                    id="file-tree-create-kotlin-kind"
                    className="w-full rounded border border-[var(--border-default)] bg-[var(--surface-background)] px-3 py-2 text-sm text-[var(--text-primary)]"
                    value={createKotlinKind}
                    onChange={(event) => setCreateKotlinKind(event.target.value as KotlinFileKind)}
                    disabled={creatingEntry}
                  >
                    {Object.entries(kotlinFileKindLabels).map(([kind, label]) => (
                      <option key={kind} value={kind}>{label}</option>
                    ))}
                  </select>
                  <label htmlFor="file-tree-create-kotlin-package" className="mb-1 mt-3 block text-sm text-[var(--text-primary)]">
                    Package name (optional)
                  </label>
                  <input
                    id="file-tree-create-kotlin-package"
                    className="w-full rounded border border-[var(--border-default)] bg-[var(--surface-background)] px-3 py-2 text-sm text-[var(--text-primary)]"
                    value={createKotlinPackage}
                    onChange={(event) => setCreateKotlinPackage(event.target.value)}
                    disabled={creatingEntry}
                    spellCheck={false}
                  />
                </>
              )}
              {createEntryDialog.kind === "java-type" && createJavaTypeKind === "module" && (
                <>
                  <p className="mt-2 text-xs text-[var(--text-muted)]">
                    The module descriptor is created at this source root as module-info.java. Add
                    the requires and exports directives used by this module.
                  </p>
                  <p role="status" className="mt-1 text-xs text-[var(--text-muted)]">
                    {selectedJavaTypeProjectContext
                      ? `Project source level: Java ${selectedJavaTypeProjectContext.effectiveSourceLevel}. Module descriptors require Java 9 or later.`
                      : "The current project context no longer identifies this as a Java source root."}
                  </p>
                </>
              )}
              {createEntryDialog.kind === "java-type" && createJavaTypeKind !== "module" && (
                <>
                  <label
                    htmlFor="file-tree-create-java-kind"
                    className="mb-1 mt-3 block text-sm text-[var(--text-primary)]"
                  >
                    Java type
                  </label>
                  <select
                    id="file-tree-create-java-kind"
                    aria-label="Java type"
                    className="w-full rounded border border-[var(--border-default)] bg-[var(--surface-background)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
                    value={createJavaTypeKind}
                    onChange={(event) => setCreateJavaTypeKind(event.target.value as JavaTypeKind)}
                    disabled={creatingEntry}
                  >
                    <option value="class">Class</option>
                    <option value="interface">Interface</option>
                    <option value="enum">Enum</option>
                    <option value="record">Record (Java 16+)</option>
                    <option value="annotation">Annotation</option>
                    <option value="compact-source">Compact source (Java 25+)</option>
                  </select>
                  {compactSource ? (
                    <p className="mt-2 text-xs text-[var(--text-muted)]">
                      Creates a compact .java source with an instance main method in the unnamed
                      package. Java 25 or later is required. Named modules need an ordinary type
                      with a package name. Source name is the file name without .java. In Java Run,
                      select a synchronized main source set and Java 25 launcher rules for
                      provider-supported discovery and editor actions, or enter the main class.
                    </p>
                  ) : (
                    <>
                      <label
                        htmlFor="file-tree-create-java-package"
                        className="mb-1 mt-3 block text-sm text-[var(--text-primary)]"
                      >
                        {selectedJavaTypeProjectContext?.moduleName ? "Package name (required for this named module)" : "Package name (optional)"}
                      </label>
                      <input
                        id="file-tree-create-java-package"
                        aria-label="Package name"
                        aria-invalid={Boolean(createEntryError)}
                        aria-describedby={createEntryError ? "file-tree-create-error" : undefined}
                        className="w-full rounded border border-[var(--border-default)] bg-[var(--surface-background)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
                        value={createJavaPackage}
                        onChange={(event) => setCreateJavaPackage(event.target.value)}
                        disabled={creatingEntry}
                      />
                      <p className="mt-2 text-xs text-[var(--text-muted)]">
                        {selectedJavaTypeProjectContext?.sourceRoot !== undefined
                          ? "The type is created beneath the declared source root in directories matching its package. Missing package directories are created."
                          : "No unique ordinary source root is available. The type is created in the selected folder; check that its package matches the project layout."}
                        {" "}Record syntax requires Java 16 or later.
                      </p>
                    </>
                  )}
                  {(selectedJavaTypeProjectContext !== null ||
                    createJavaTypeKind === "record" ||
                    compactSource) && (
                    <p role="status" className="mt-1 text-xs text-[var(--text-muted)]">
                      {selectedJavaTypeProjectContext === null
                        ? compactSource
                          ? "The current project context does not identify one source-set release for this folder, so compact-source compatibility cannot be checked. Java 25 or later is required."
                          : "The current project context does not identify one source-set release for this folder, so record compatibility cannot be checked."
                        : `Project source level: Java ${selectedJavaTypeProjectContext.effectiveSourceLevel}.${selectedJavaTypeProjectContext.moduleName
                          ? ` Named module: ${selectedJavaTypeProjectContext.moduleName}.`
                          : selectedJavaTypeProjectContext.moduleName === null ? " No named module is declared." : " Module information is unavailable."}`}
                    </p>
                  )}
                </>
              )}
              {createEntryDialog.kind === "java-type" && selectedJavaTypeProjectContext?.isGeneratedSource === true && (
                <p className="mt-2 text-xs text-[var(--text-muted)]" aria-label="Generated Java sources">
                  This is a generated source folder. Builds or code generation can replace its
                  contents. Use an ordinary source folder for hand-written types.
                </p>
              )}
              {javaSourceDestination !== null && (
                <p className="mt-2 break-all text-xs text-[var(--text-muted)]" aria-label="Java source destination">
                  Destination: {javaSourceDestination}
                </p>
              )}
              {createEntryError && (
                <p
                  id="file-tree-create-error"
                  role="alert"
                  className="mt-2 text-xs text-[var(--accent-red)]"
                >
                  {createEntryError}
                </p>
              )}
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  className="rounded border border-[var(--border-default)] px-3 py-1.5 text-sm text-[var(--text-primary)]"
                  disabled={creatingEntry}
                  onClick={dismissCreateEntryDialog}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded bg-[var(--accent-blue)] px-3 py-1.5 text-sm text-white disabled:opacity-50"
                  disabled={creatingEntry || !createEntryName.trim()}
                >
                  {creatingEntry
                    ? "Creating…"
                    : createEntryDialog.kind === "java-type"
                      ? createJavaTypeKind === "module"
                        ? "Create module descriptor"
                        : compactSource
                          ? "Create compact source"
                          : "Create Java type"
                      : "Create"}
                </button>
              </div>
            </form>
          </div>
        )}
    </div>
  );
}
