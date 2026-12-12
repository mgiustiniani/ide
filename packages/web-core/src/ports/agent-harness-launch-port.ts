/** A discovered terminal interaction; the provider owns its session and protocol. */
export interface AgentHarnessLaunchSnapshot {
  readonly workspaceId: string | null;
  readonly generation: number | null;
  readonly availability: "checking" | "unavailable" | "available";
  readonly authorized: boolean;
  readonly busy: boolean;
  readonly atCapacity: boolean;
  readonly error: string | null;
  readonly harnesses: readonly { readonly id: string; readonly label: string }[];
}

/** Supplies terminal harness launches without exposing a particular terminal controller. */
export interface AgentHarnessLaunchPort {
  /** Notify subscribers whenever the immutable snapshot changes. */
  subscribe(listener: () => void): () => void;
  /** Return the same snapshot object until discovery, authorization or lifecycle state changes. */
  getSnapshot(): AgentHarnessLaunchSnapshot;
  /** Recheck the supplied discovery and authorization before starting; publish provider errors in the snapshot. */
  start(id: string, expected: AgentHarnessLaunchSnapshot): void | Promise<void>;
}
