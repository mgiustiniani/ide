import { listen } from "@tauri-apps/api/event";
import type {
  DetachedAgentNavigationPort,
  DetachedAgentNavigationRequest,
  DetachedAgentNavigationResult,
  DetachedAgentRange,
} from "@ide/web-core/ports";
import { invokeTauri } from "./errors";

const EVENT = "detached-pi-navigation-request";
const result = (value: unknown): value is DetachedAgentNavigationResult =>
  value === "opened" || value === "blocked" || value === "unavailable";

export class TauriDetachedAgentNavigationAdapter implements DetachedAgentNavigationPort {
  async request(range: DetachedAgentRange): Promise<DetachedAgentNavigationResult> {
    const response = await invokeTauri<unknown>("request_detached_pi_navigation", { ...range });
    if (!result(response)) throw new Error("The editor returned an invalid navigation result.");
    return response;
  }

  subscribe(listener: (requestId: string) => void): Promise<() => void> {
    return listen<unknown>(EVENT, (event) => {
      if (typeof event.payload === "string" && /^\d{1,20}$/u.test(event.payload))
        listener(event.payload);
    });
  }

  async claim(requestId: string): Promise<DetachedAgentNavigationRequest> {
    const value = await invokeTauri<unknown>("claim_detached_pi_navigation", { requestId });
    if (!value || typeof value !== "object") throw new Error("Invalid navigation request.");
    const item = value as Record<string, unknown>;
    if (
      typeof item.workspaceId !== "string" ||
      !item.workspaceId ||
      typeof item.path !== "string" ||
      !item.path ||
      !Number.isSafeInteger(item.startLine) ||
      !Number.isSafeInteger(item.endLine) ||
      Number(item.startLine) < 1 ||
      Number(item.endLine) < Number(item.startLine) ||
      !Number.isSafeInteger(item.remainingMs) ||
      Number(item.remainingMs) < 1 ||
      Number(item.remainingMs) > 30_000
    )
      throw new Error("Invalid navigation request.");
    return {
      workspaceId: item.workspaceId,
      path: item.path,
      startLine: Number(item.startLine),
      endLine: Number(item.endLine),
      remainingMs: Number(item.remainingMs),
    };
  }

  validate(requestId: string): Promise<void> {
    return invokeTauri("validate_detached_pi_navigation", { requestId });
  }

  complete(requestId: string, status: DetachedAgentNavigationResult): Promise<void> {
    return invokeTauri("complete_detached_pi_navigation", { requestId, status });
  }
}
