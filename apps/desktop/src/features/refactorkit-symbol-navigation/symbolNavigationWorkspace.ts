import type { EditorPoint, WorkspaceInfo } from "@ide/contracts";

export interface SemanticNavigationWorkspaceContext {
  generation: number;
  workspaceId: string | null;
  isSwitching: boolean;
  isMetadataLoading: boolean;
}

export interface SymbolNavigationWorkspace {
  workspaceInfo: WorkspaceInfo | null;
  workspaceGeneration: number;
  getWorkspaceContext(): SemanticNavigationWorkspaceContext;
  navigateToPoint(filePath: string, point: EditorPoint, isCurrent: () => boolean): Promise<boolean>;
}

export function isNavigationWorkspaceCurrent(
  context: SemanticNavigationWorkspaceContext,
  workspaceId: string,
  generation: number,
): boolean {
  return !context.isSwitching && !context.isMetadataLoading &&
    context.workspaceId === workspaceId && context.generation === generation;
}
