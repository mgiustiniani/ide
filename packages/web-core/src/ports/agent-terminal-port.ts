import type {
  AgentTerminalAttachment,
  AgentTerminalOutputEvent,
  AgentTerminalProcessAuthority,
  AgentTerminalStartAuthority,
  AgentTerminalStatusEvent,
  AttachAgentTerminalRequest,
  DetachAgentTerminalRequest,
  ResizeAgentTerminalRequest,
} from "@ide/contracts";

export type AgentTerminalUnsubscribe = () => void;

/** A backend-owned terminal session scoped to an authorized workspace. */
export interface AgentTerminalPort<Version extends number = number> {
  attach(request: AttachAgentTerminalRequest): Promise<AgentTerminalAttachment<Version>>;
  detach(request: DetachAgentTerminalRequest): Promise<void>;
  /** Write only to the captured process and view attachment. */
  write(workspaceId: string, data: Uint8Array, processGeneration: number, attachmentGeneration: number): Promise<void>;
  resize(request: ResizeAgentTerminalRequest): Promise<void>;
  start(authority: AgentTerminalStartAuthority, cols: number, rows: number): Promise<AgentTerminalAttachment<Version>>;
  stop(authority: AgentTerminalProcessAuthority, confirmed: true): Promise<AgentTerminalAttachment<Version>>;
  snapshot(workspaceId: string): Promise<AgentTerminalAttachment<Version>>;
  subscribeOutput(listener: (event: AgentTerminalOutputEvent<Version>) => void): Promise<AgentTerminalUnsubscribe>;
  subscribeStatus(listener: (event: AgentTerminalStatusEvent<Version>) => void): Promise<AgentTerminalUnsubscribe>;
}
