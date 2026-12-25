export type AgentHarnessSessionAction = "stop" | "close";
export type AgentHarnessSessionActivity = "working" | "idle" | "exited" | "stopped" | "failed";

/** A retained session owned by a harness provider. */
export interface AgentHarnessSession {
  readonly id: string;
  readonly label: string;
  readonly state: "running" | "exited" | "stopped" | "failed";
  /** Derived from observed PTY byte-cursor advances while running. */
  readonly activity?: AgentHarnessSessionActivity;
  /** Epoch milliseconds of the latest observed PTY output advance, if any. */
  readonly lastOutputAt?: number | null;
  /** True when a background session exited or failed before being reopened. */
  readonly unseenExit?: boolean;
  readonly action: AgentHarnessSessionAction | null;
  readonly busy: boolean;
  readonly error: string | null;
}

export interface AgentHarnessSessionsSnapshot {
  readonly workspaceId: string | null;
  readonly generation: number | null;
  readonly sessions: readonly AgentHarnessSession[];
}

/** Selection and lifecycle operations on the provider's retained sessions. */
export interface AgentHarnessSessionsPort {
  subscribe(listener: () => void): () => void;
  getSnapshot(): AgentHarnessSessionsSnapshot;
  select(id: string, expected: AgentHarnessSessionsSnapshot): boolean;
  /** Applies an advertised action only to the captured session. Publish failures on that session. */
  perform(id: string, action: AgentHarnessSessionAction, expected: AgentHarnessSessionsSnapshot): Promise<void>;
}
