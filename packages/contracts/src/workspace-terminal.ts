/** Maximum number of sessions retained by one workspace terminal controller. */
export const WORKSPACE_TERMINAL_SESSION_LIMIT = 8;
export const TERMINAL_INPUT_QUEUE_BYTES = 64 * 1024;

export const KNOWN_AGENT_HARNESS_IDS = [
  "pi",
  "pi-local-model",
  "codex",
  "antigravity",
  "synapse-lie",
] as const;

export type KnownAgentHarnessId = (typeof KNOWN_AGENT_HARNESS_IDS)[number];

export interface AgentHarnessDescriptor {
  readonly id: KnownAgentHarnessId;
  readonly label: string;
  readonly kind: "cli-pty" | "inference-service";
  readonly status: "implemented" | "planned";
  readonly serviceType?: string;
}

/**
 * Authoritative metadata for planned and implemented agent harnesses (ADR 0046).
 * Runtime availability still comes strictly from capability discovery.
 */
export const KNOWN_AGENT_HARNESSES: readonly AgentHarnessDescriptor[] = [
  { id: "pi", label: "Pi", kind: "cli-pty", status: "implemented" },
  {
    id: "pi-local-model",
    label: "Pi with a local model",
    kind: "cli-pty",
    status: "implemented",
  },
  { id: "codex", label: "Codex", kind: "cli-pty", status: "implemented" },
  {
    id: "antigravity",
    label: "Antigravity",
    kind: "cli-pty",
    status: "implemented",
  },
  {
    id: "synapse-lie",
    label: "Synapse-LIE",
    kind: "inference-service",
    status: "planned",
    serviceType: "_synapse-lie._tcp",
  },
];

export function describeAgentHarness(
  id: string,
): AgentHarnessDescriptor | undefined {
  return KNOWN_AGENT_HARNESSES.find((entry) => entry.id === id);
}

/** Interactive terminal transport uses bytes; the shell owns prompts and line editing. */
export interface WorkspaceTerminalContext {
  workspaceId: string;
  generation: number;
  clientId: string;
}
export interface WorkspaceTerminalHarness {
  id: string;
  label: string;
  discoveryId?: string;
  configuration?: "local-model";
  conversationHistory?: true;
  conversationFollowUp?: true;
  conversationStart?: true;
}
export interface LocalModelProfile {
  port: number;
  modelId: string;
  contextWindow: number;
  maxTokens: number;
}
export interface LocalModelPresetScope {
  workspaceId: string;
  authorityRevision: number;
  harnessId: string;
}
export interface WorkspaceTerminalCapabilities extends WorkspaceTerminalContext {
  available: boolean;
  defaultShell: string | null;
  harnesses?: WorkspaceTerminalHarness[];
  reason: string | null;
}
export interface WorkspaceTerminalStart extends WorkspaceTerminalContext {
  trusted: boolean;
  cwd: string;
  shell?: string;
  harness?: string;
  harnessDiscoveryId?: string;
  localModel?: LocalModelProfile;
  cols: number;
  rows: number;
}
export interface WorkspaceTerminalSession extends WorkspaceTerminalContext {
  sessionId: string;
  cursor: number;
}
export interface WorkspaceTerminalSnapshot extends WorkspaceTerminalSession {
  state: "running" | "exited" | "stopped" | "failed";
  pid: number;
  shell: string;
  harness?: string;
  cwd: string;
  cols: number;
  rows: number;
  dataBase64: string;
  firstCursor: number;
  nextCursor: number;
  endCursor: number;
  reset: boolean;
  exitCode: number | null;
  error: string | null;
}
export interface WorkspaceTerminalWriteResult extends WorkspaceTerminalContext {
  sessionId: string;
  acceptedBytes: number;
}
export interface RawTerminalFeedEvent {
  kind: "reset" | "data";
  data: Uint8Array;
}
export interface RawTerminalFeed {
  subscribe(listener: (event: RawTerminalFeedEvent) => void): () => void;
}
