import type {
  WorkspaceTerminalCapabilities,
  WorkspaceTerminalContext,
  WorkspaceTerminalSession,
  WorkspaceTerminalSnapshot,
  WorkspaceTerminalStart,
  WorkspaceTerminalWriteResult,
  AgentConversationHistory,
  AgentFollowUp,
  AgentTurnResult,
} from "@ide/contracts";
export interface WorkspaceTerminalPort {
  /** Refresh can inspect only the already attached terminal service. */
  capabilities(context: WorkspaceTerminalContext, mode?: "refresh"): Promise<WorkspaceTerminalCapabilities>;
  /** Reattaches live sessions owned by the same workspace after a renderer reload. */
  reattach?(context: WorkspaceTerminalContext): Promise<WorkspaceTerminalSnapshot[]>;
  models?(context: WorkspaceTerminalContext, port: number): Promise<readonly string[]>;
  conversationHistory?(context: WorkspaceTerminalContext, authorityRevision: number, harness: string,
    discoveryId: string, conversationId?: string): Promise<AgentConversationHistory>;
  sendConversationTurn?(context: WorkspaceTerminalContext, authorityRevision: number, harness: string,
    discoveryId: string, followUp: AgentFollowUp): Promise<AgentTurnResult>;
  /**
   * Resolve with the newly owned session for this exact context and a session ID distinct
   * from its existing sessions. Validate the response and clean up an uncertain or rejected
   * launch before rejecting. The caller owns a returned session and rejects late responses.
   * Cancel a pending launch when supported; cancellation can be cooperative.
   */
  start(request: WorkspaceTerminalStart, signal?: AbortSignal): Promise<WorkspaceTerminalSnapshot>;
  read(request: WorkspaceTerminalSession): Promise<WorkspaceTerminalSnapshot>;
  write(
    request: WorkspaceTerminalSession & { dataBase64: string },
  ): Promise<WorkspaceTerminalWriteResult>;
  resize(
    request: WorkspaceTerminalSession & { cols: number; rows: number },
  ): Promise<WorkspaceTerminalSnapshot>;
  stop(request: WorkspaceTerminalSession): Promise<WorkspaceTerminalSnapshot>;
  close(request: WorkspaceTerminalSession): Promise<void>;
}
