import type { WorkspaceInfo } from "@ide/contracts";
import type { PiWorkspaceAgentPort } from "@ide/web-core/ports";
import { useCallback } from "react";
import { useAgentTerminal } from "../agent-terminal/useAgentTerminal";
import { usePiWorkspaceAccessories } from "./usePiWorkspaceAccessories";

export interface UsePiWorkspaceAgentControllerDependencies {
  port: PiWorkspaceAgentPort;
  workspace: WorkspaceInfo | null;
  viewKind: "docked" | "detached";
}

const views = {
  docked: { viewId: "docked:main", initialSize: { cols: 40, rows: 30 } },
  detached: { viewId: "detached:pi-agent", initialSize: { cols: 120, rows: 40 } },
};

export function usePiWorkspaceAgentController({ port, workspace, viewKind }: UsePiWorkspaceAgentControllerDependencies) {
  const accessories = usePiWorkspaceAccessories(port, workspace);
  const openDetachedWindow = useCallback((workspaceId: string) => port.openDetached(workspaceId), [port]);
  const terminal = useAgentTerminal({
    port, workspace, ...views[viewKind], onReady: accessories.refreshAccessories, openDetachedWindow,
  });
  return { ...terminal, ...accessories };
}

export type PiWorkspaceAgentController = ReturnType<typeof usePiWorkspaceAgentController>;
