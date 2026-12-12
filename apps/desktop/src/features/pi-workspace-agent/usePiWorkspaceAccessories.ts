import type { PiWorkspaceAgentAccessories, WorkspaceInfo } from "@ide/contracts";
import type { PiWorkspaceAgentPort } from "@ide/web-core/ports";
import { useCallback, useEffect, useRef, useState } from "react";
import { terminalFailureMessage } from "../agent-terminal/useAgentTerminal";

export function usePiWorkspaceAccessories(port: PiWorkspaceAgentPort, workspace: WorkspaceInfo | null) {
  const scope = useRef(workspace);
  scope.current = workspace;
  const request = useRef(0);
  const [accessories, setAccessories] = useState<PiWorkspaceAgentAccessories | null>(null);
  const [isAccessoryLoading, setIsAccessoryLoading] = useState(false);
  const [accessoryError, setAccessoryError] = useState<string | null>(null);

  useEffect(() => {
    request.current += 1;
    setAccessories(null);
    setAccessoryError(null);
    setIsAccessoryLoading(false);
    return () => { request.current += 1; };
  }, [port, workspace]);

  const refreshAccessories = useCallback(async () => {
    if (!workspace || scope.current !== workspace) return;
    const id = ++request.current;
    const isCurrent = () => request.current === id && scope.current === workspace;
    setIsAccessoryLoading(true);
    setAccessoryError(null);
    try {
      const result = await port.accessories(workspace.id);
      if (isCurrent() && result.workspaceId === workspace.id) setAccessories(result);
    } catch (error) {
      if (isCurrent()) setAccessoryError(terminalFailureMessage(error));
    } finally {
      if (isCurrent()) setIsAccessoryLoading(false);
    }
  }, [port, workspace]);

  return {
    accessories: accessories?.workspaceId === workspace?.id ? accessories : null,
    isAccessoryLoading,
    accessoryError,
    refreshAccessories,
  };
}
