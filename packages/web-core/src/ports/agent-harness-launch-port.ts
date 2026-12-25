import type { AgentConversationHistory, AgentFollowUp, AgentTurnResult, LocalModelProfile, WorkspaceTerminalHarness } from "@ide/contracts";

/** A discovered terminal interaction; the provider owns its session and protocol. */
export interface AgentHarnessLaunchSnapshot {
  readonly workspaceId: string | null;
  readonly generation: number | null;
  readonly availability: "checking" | "unavailable" | "available";
  readonly unavailableReason?: string | null;
  readonly authorized: boolean;
  readonly busy: boolean;
  readonly refreshing?: boolean;
  readonly atCapacity: boolean;
  readonly error: string | null;
  readonly harnesses: readonly Readonly<WorkspaceTerminalHarness>[];
}

/** Supplies terminal harness launches without exposing a particular terminal controller. */
export interface AgentHarnessLaunchPort {
  /** Notify subscribers whenever the immutable snapshot changes. */
  subscribe(listener: () => void): () => void;
  /** Return the same snapshot object until discovery, authorization or lifecycle state changes. */
  getSnapshot(): AgentHarnessLaunchSnapshot;
  /** Confirm a launch only after adopting the new session. Publish provider errors in the snapshot. */
  start(id: string, expected: AgentHarnessLaunchSnapshot, profile?: LocalModelProfile): boolean | Promise<boolean>;
  /** Update discovery for the supplied workspace while retaining existing sessions. */
  refresh?(expected: AgentHarnessLaunchSnapshot): void | Promise<void>;
  discoverModels?(id: string, port: number, expected: AgentHarnessLaunchSnapshot): Promise<readonly string[]>;
  readConversationHistory?(id: string, authorityRevision: number, expected: AgentHarnessLaunchSnapshot,
    conversationId?: string): Promise<AgentConversationHistory>;
  sendConversationTurn?(id: string, authorityRevision: number, expected: AgentHarnessLaunchSnapshot,
    followUp: AgentFollowUp): Promise<AgentTurnResult>;
}
