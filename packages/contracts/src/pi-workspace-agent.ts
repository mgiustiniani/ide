import type {
  AgentTerminalProcessState,
  AgentTerminalSessionSnapshot,
  AgentTerminalSessionSummary,
  AgentTerminalActivity,
  AgentTerminalAttachment,
  AgentTerminalOutputEvent,
  AgentTerminalStatusEvent,
  AgentTerminalDetachedBinding,
} from "./agent-terminal";

// ---------------------------------------------------------------------------
// @ide/contracts – Workspace-bound native Pi Agent transport
// ---------------------------------------------------------------------------
// These closed JSON shapes describe PTY transport and read-only accessory data.
// They intentionally contain no Pi chat message, tool call, model, or history shape.

export const PI_WORKSPACE_AGENT_PROTOCOL_VERSION = 4 as const;
export const PI_WORKSPACE_AGENT_TRANSCRIPT_CAP_BYTES = 1_048_576 as const;

export type PiWorkspaceAgentProcessState = AgentTerminalProcessState;
export type PiWorkspaceAgentSessionSnapshot = AgentTerminalSessionSnapshot;
export type PiWorkspaceAgentSessionSummary = AgentTerminalSessionSummary;
export type PiWorkspaceAgentActivity = AgentTerminalActivity;
export type PiWorkspaceAgentAttachment = AgentTerminalAttachment<typeof PI_WORKSPACE_AGENT_PROTOCOL_VERSION>;
export type PiWorkspaceAgentOutputEvent = AgentTerminalOutputEvent<typeof PI_WORKSPACE_AGENT_PROTOCOL_VERSION>;
export type PiWorkspaceAgentStatusEvent = AgentTerminalStatusEvent<typeof PI_WORKSPACE_AGENT_PROTOCOL_VERSION>;
export type PiWorkspaceAgentDetachedBinding = AgentTerminalDetachedBinding<typeof PI_WORKSPACE_AGENT_PROTOCOL_VERSION>;

export type PiWorkspaceAgentResourceKind = "package" | "command";
export type PiWorkspaceAgentResourceScope = "user" | "project" | "effective";

export interface PiWorkspaceAgentResource {
  kind: PiWorkspaceAgentResourceKind;
  name: string;
  scope: PiWorkspaceAgentResourceScope;
  source?: string;
  path?: string;
  description?: string;
}

export interface PiWorkspaceAgentChange {
  path: string;
  status: string;
}

export interface PiWorkspaceAgentAccessories {
  protocolVersion: typeof PI_WORKSPACE_AGENT_PROTOCOL_VERSION;
  workspaceId: string;
  changes: PiWorkspaceAgentChange[];
  resources: PiWorkspaceAgentResource[];
  warnings: string[];
}

export type {
  AttachAgentTerminalRequest as AttachPiWorkspaceAgentRequest,
  DetachAgentTerminalRequest as DetachPiWorkspaceAgentRequest,
  ResizeAgentTerminalRequest as ResizePiWorkspaceAgentRequest,
} from "./agent-terminal";
