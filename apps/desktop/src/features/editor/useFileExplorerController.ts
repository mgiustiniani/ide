import type { FileNode } from "@ide/contracts";
import { useCallback } from "react";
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

/** Coordinates explorer folder expansion and empty-editor file creation. */
export function useFileExplorerController({
  fileTree,
  editor,
  getSelectedDirectoryPath,
  getWorkspaceContext,
}: UseFileExplorerControllerDependencies) {
  const { workspaceId, generation, isSwitching } = getWorkspaceContext();
  const toggleFolder = useCallback(
    async (node: FileNode): Promise<void> => {
      const current = () => {
        const workspace = getWorkspaceContext();
        return !!workspaceId && !isSwitching && !workspace.isSwitching &&
          workspace.workspaceId === workspaceId && workspace.generation === generation;
      };
      if (node.type === "folder" && current()) await fileTree.toggleFolder(node.path, current);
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

  return { toggleFolder, createFile };
}
