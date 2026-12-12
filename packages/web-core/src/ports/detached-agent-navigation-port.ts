export interface DetachedAgentRange {
  workspaceId: string;
  path: string;
  startLine: number;
  endLine: number;
}

export type DetachedAgentNavigationResult = "opened" | "blocked" | "unavailable";
export interface DetachedAgentNavigationRequest extends DetachedAgentRange {
  remainingMs: number;
}

/** Coordinates a user-requested range with the workspace-owning window. */
export interface DetachedAgentNavigationPort {
  request(range: DetachedAgentRange): Promise<DetachedAgentNavigationResult>;
  subscribe(listener: (requestId: string) => void): Promise<() => void>;
  claim(requestId: string): Promise<DetachedAgentNavigationRequest>;
  validate(requestId: string): Promise<void>;
  complete(requestId: string, result: DetachedAgentNavigationResult): Promise<void>;
}
