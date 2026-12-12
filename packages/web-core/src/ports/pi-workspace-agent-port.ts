import type {
  PI_WORKSPACE_AGENT_PROTOCOL_VERSION,
  PiWorkspaceAgentAccessories,
  PiWorkspaceAgentDetachedBinding,
} from "@ide/contracts";
import type { AgentTerminalPort } from "./agent-terminal-port";

export type { AgentTerminalUnsubscribe as PiWorkspaceAgentUnsubscribe } from "./agent-terminal-port";

/** Pi accessory reads and detached-window authority augment the terminal capability. */
export interface PiWorkspaceAgentPort extends AgentTerminalPort<typeof PI_WORKSPACE_AGENT_PROTOCOL_VERSION> {
  accessories(workspaceId: string): Promise<PiWorkspaceAgentAccessories>;
  openDetached(workspaceId: string): Promise<PiWorkspaceAgentDetachedBinding>;
  getDetachedBinding(): Promise<PiWorkspaceAgentDetachedBinding>;
}
