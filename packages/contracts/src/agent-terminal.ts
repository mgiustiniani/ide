export type AgentTerminalProcessState = "starting" | "running" | "exited" | "stopped" | "failed";

/** The selected terminal runtime could not be found or admitted. */
export class AgentTerminalUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AgentTerminalUnavailableError";
  }
}

/** The process and view association presented when a lifecycle action was requested. */
export interface AgentTerminalProcessAuthority {
  workspaceId: string;
  processGeneration: number;
  attachmentGeneration: number;
}

export interface AgentTerminalStartAuthority extends AgentTerminalProcessAuthority {
  processState: Extract<AgentTerminalProcessState, "exited" | "stopped" | "failed">;
}

export interface AgentTerminalSessionSnapshot {
  workspaceId: string;
  workspaceName: string;
  rootPath: string;
  sessionId: string;
  processState: AgentTerminalProcessState;
  processGeneration: number;
  processId?: number;
  exitCode?: number;
  startedAt?: string;
  lastActivityAt: string;
  attachedViewCount: number;
  lastError?: string;
}

export interface AgentTerminalSessionSummary {
  workspaceId: string;
  workspaceName: string;
  sessionId: string;
  processState: AgentTerminalProcessState;
  processGeneration: number;
  lastActivityAt: string;
  attachedViewCount: number;
}

export interface AgentTerminalActivity {
  sequence: number;
  eventType: string;
  timestamp: string;
  detail: string;
  viewId?: string;
}

export interface AgentTerminalAttachment<Version extends number = number> {
  protocolVersion: Version;
  /** Native identity of this view's current attachment to the session. */
  attachmentGeneration: number;
  session: AgentTerminalSessionSnapshot;
  /** Bounded raw PTY transcript encoded for the JSON bridge. */
  transcriptBase64: string;
  transcriptSequence: number;
  transcriptTruncated: boolean;
  activities: AgentTerminalActivity[];
  /** Rootless retained-session summaries; caller-authorized details remain on `session`. */
  sessions: AgentTerminalSessionSummary[];
}

export interface AgentTerminalOutputEvent<Version extends number = number> {
  protocolVersion: Version;
  workspaceId: string;
  processGeneration: number;
  sequence: number;
  /** One raw PTY output chunk encoded for the JSON/event bridge. */
  dataBase64: string;
}

export interface AgentTerminalStatusEvent<Version extends number = number> {
  protocolVersion: Version;
  session: AgentTerminalSessionSnapshot;
}

export interface AgentTerminalDetachedBinding<Version extends number = number> {
  protocolVersion: Version;
  workspaceId: string;
  workspaceName: string;
}

export interface AttachAgentTerminalRequest {
  workspaceId: string;
  workspaceName: string;
  viewId: string;
  cols: number;
  rows: number;
}

export interface DetachAgentTerminalRequest {
  workspaceId: string;
  viewId: string;
  attachmentGeneration: number;
}

export interface ResizeAgentTerminalRequest extends AgentTerminalProcessAuthority {
  cols: number;
  rows: number;
}

export interface AgentTerminalFeedEvent {
  readonly kind: "reset" | "data";
  readonly workspaceId: string;
  readonly processGeneration: number;
  readonly sequence: number;
  readonly data: Uint8Array;
}

export interface AgentTerminalFeedSource {
  subscribe(listener: (event: AgentTerminalFeedEvent) => void): () => void;
}
