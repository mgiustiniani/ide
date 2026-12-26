import type { FileNode } from "@ide/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkspaceContextSnapshot } from "../workspace/useWorkspaceController";

export interface FileExplorerTreeCommands {
  toggleFolder(filePath: string, isCurrent: () => boolean): Promise<void>;
}

export interface FileExplorerEditorCommands {
  createFile(parentPath: string, name: string): Promise<string>;
}

export interface UseFileExplorerControllerDependencies {
  fileTree: FileExplorerTreeCommands;
  editor: FileExplorerEditorCommands;
  getSelectedDirectoryPath: () => string | null;
  getWorkspaceContext: () => WorkspaceContextSnapshot;
}

const EMPTY_LOADING_PATHS: ReadonlySet<string> = new Set();

/** Coordinates explorer folder expansion and empty-editor file creation. */
export function useFileExplorerController({
  fileTree,
  editor,
  getSelectedDirectoryPath,
  getWorkspaceContext,
}: UseFileExplorerControllerDependencies) {
  const { workspaceId, generation, isSwitching } = getWorkspaceContext();
  const [loadingPaths, setLoadingPaths] = useState<ReadonlySet<string>>(EMPTY_LOADING_PATHS);
  const inFlightRef = useRef<Map<string, number>>(new Map());
  const scopeKeyRef = useRef<string>(`${workspaceId ?? ""}:${generation}`);

  useEffect(() => {
    const nextScope = `${workspaceId ?? ""}:${generation}`;
    if (scopeKeyRef.current !== nextScope) {
      scopeKeyRef.current = nextScope;
      inFlightRef.current.clear();
      setLoadingPaths(EMPTY_LOADING_PATHS);
    }
  }, [workspaceId, generation]);

  const toggleFolder = useCallback(
    async (node: FileNode): Promise<void> => {
      const requestScope = `${workspaceId ?? ""}:${generation}`;
      const current = () => {
        const workspace = getWorkspaceContext();
        return !!workspaceId && !isSwitching && !workspace.isSwitching &&
          workspace.workspaceId === workspaceId && workspace.generation === generation;
      };
      if (node.type !== "folder" || !current()) return;
      const previousCount = inFlightRef.current.get(node.path) ?? 0;
      inFlightRef.current.set(node.path, previousCount + 1);
      if (previousCount === 0) {
        setLoadingPaths((prev) => {
          const next = new Set(prev);
          next.add(node.path);
          return next;
        });
      }
      try {
        await fileTree.toggleFolder(node.path, current);
      } finally {
        if (scopeKeyRef.current === requestScope) {
          const remaining = (inFlightRef.current.get(node.path) ?? 1) - 1;
          if (remaining <= 0) {
            inFlightRef.current.delete(node.path);
            setLoadingPaths((prev) => {
              if (!prev.has(node.path)) return prev;
              const next = new Set(prev);
              next.delete(node.path);
              return next.size === 0 ? EMPTY_LOADING_PATHS : next;
            });
          } else {
            inFlightRef.current.set(node.path, remaining);
          }
        }
      }
    },
    [fileTree, getWorkspaceContext, workspaceId, generation, isSwitching],
  );

  const createFile = useCallback(
    async (name: string): Promise<void> => {
      const parentPath = getSelectedDirectoryPath() ?? "";
      try {
        await editor.createFile(parentPath, name);
      } catch (error) {
        console.error("[App] Empty-editor file creation failed", {
          target: parentPath ? "<selected-directory>" : "<workspace-root>",
          errorType: error instanceof Error ? error.name : typeof error,
        });
        throw error;
      }
    },
    [editor, getSelectedDirectoryPath],
  );

  return { toggleFolder, createFile, loadingPaths };
}
