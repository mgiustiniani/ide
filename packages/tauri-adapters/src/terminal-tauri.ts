import type {
  AgentFollowUp,
  WorkspaceTerminalCapabilities,
  WorkspaceTerminalContext,
  WorkspaceTerminalSession,
  WorkspaceTerminalSnapshot,
  WorkspaceTerminalStart,
  WorkspaceTerminalWriteResult,
} from "@ide/contracts";
import type { WorkspaceTerminalPort } from "@ide/web-core/ports";
import { invokeTauri } from "./errors";
import { conversationId, readConversationHistory } from "./agent-conversation-history";
import { sendConversationTurn } from "./agent-conversation-turn";
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid terminal response.");
  return value as Record<string, unknown>;
}
function correlated(value: unknown, request: WorkspaceTerminalContext & { sessionId?: string }) {
  const data = object(value);
  if (
    data.workspaceId !== request.workspaceId ||
    data.generation !== request.generation ||
    data.clientId !== request.clientId ||
    (request.sessionId !== undefined && data.sessionId !== request.sessionId)
  )
    throw new Error("Stale terminal response.");
  return data;
}
function integer(value: unknown, min: number, max: number): value is number {
  return Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= max;
}
function nullableText(value: unknown, max: number) {
  return value === null || (typeof value === "string" && value.length <= max);
}
function harnessId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(value);
}
function discoveryId(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,19}$/.test(value);
}
function validHarnesses(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > 16) return false;
  const ids = new Set<string>();
  const discoveries = new Set<string>();
  for (const item of value) {
    if (!item || !harnessId(item.id) || ids.has(item.id) ||
        !discoveryId(item.discoveryId) || discoveries.has(item.discoveryId) ||
        typeof item.label !== "string" || !item.label.trim() || item.label.length > 64 ||
        (item.configuration !== undefined && item.configuration !== "local-model") ||
        (item.conversationHistory !== undefined && item.conversationHistory !== true) ||
        (item.conversationFollowUp !== undefined && (item.conversationFollowUp !== true || item.conversationHistory !== true)) ||
        (item.conversationStart !== undefined && (item.conversationStart !== true || item.conversationHistory !== true)) ||
        /[\u0000-\u001f\u007f]/.test(item.label)) return false;
    ids.add(item.id);
    discoveries.add(item.discoveryId);
  }
  return true;
}
function snapshot(
  value: unknown,
  request: WorkspaceTerminalContext & { sessionId?: string },
): WorkspaceTerminalSnapshot {
  const data = correlated(value, request);
  if (
    typeof data.sessionId !== "string" ||
    !data.sessionId ||
    data.sessionId.length > 128 ||
    !["running", "exited", "stopped", "failed"].includes(String(data.state)) ||
    !integer(data.pid, 1, 2_147_483_647) ||
    typeof data.shell !== "string" ||
    !data.shell ||
    data.shell.length > 4096 ||
    (data.harness !== undefined && !harnessId(data.harness)) ||
    typeof data.cwd !== "string" ||
    !data.cwd ||
    data.cwd.length > 4096 ||
    !integer(data.cols, 2, 1000) ||
    !integer(data.rows, 1, 1000) ||
    typeof data.dataBase64 !== "string" ||
    data.dataBase64.length > 87_384 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data.dataBase64) ||
    !integer(data.firstCursor, 0, Number.MAX_SAFE_INTEGER) ||
    !integer(data.nextCursor, Number(data.firstCursor), Number.MAX_SAFE_INTEGER) ||
    !integer(data.endCursor, Number(data.nextCursor), Number.MAX_SAFE_INTEGER) ||
    typeof data.reset !== "boolean" ||
    !(data.exitCode === null || integer(data.exitCode, 0, 4_294_967_295)) ||
    !nullableText(data.error, 4096)
  )
    throw new Error("Invalid terminal snapshot.");
  const length = atob(data.dataBase64).length;
  if (data.nextCursor - data.firstCursor !== length || length > 65_536)
    throw new Error("Invalid terminal output range.");
  return { ...data, cursor: data.nextCursor } as unknown as WorkspaceTerminalSnapshot;
}
function nativeSession(request: WorkspaceTerminalSession) {
  return {
    context: {
      workspaceId: request.workspaceId,
      generation: request.generation,
      clientId: request.clientId,
    },
    sessionId: request.sessionId,
    cursor: request.cursor,
  };
}
function sessionKey(session: WorkspaceTerminalSession): string {
  return JSON.stringify([session.workspaceId, session.generation, session.clientId, session.sessionId]);
}
function launchCancelled(): Error {
  const error = new Error("Terminal launch canceled.");
  error.name = "AbortError";
  return error;
}
export class TauriTerminalAdapter implements WorkspaceTerminalPort {
  private readonly sessions = new Set<string>();
  async capabilities(request: WorkspaceTerminalContext, mode?: "refresh"): Promise<WorkspaceTerminalCapabilities> {
    const data = correlated(
      await invokeTauri("get_workspace_terminal_capabilities", mode === "refresh" ? { request, refresh: true } : { request }),
      request,
    );
    if (
      typeof data.available !== "boolean" ||
      !nullableText(data.defaultShell, 4096) ||
      !nullableText(data.reason, 4096) ||
      (data.harnesses !== undefined && !validHarnesses(data.harnesses)) ||
      (data.available && !data.defaultShell && !(Array.isArray(data.harnesses) && data.harnesses.length > 0))
    )
      throw new Error("Invalid terminal capabilities.");
    return data as unknown as WorkspaceTerminalCapabilities;
  }
  async reattach(context: WorkspaceTerminalContext): Promise<WorkspaceTerminalSnapshot[]> {
    const raw = await invokeTauri<unknown>("reattach_workspace_terminals", { request: context });
    if (!Array.isArray(raw) || raw.length > 8)
      throw new Error("Invalid reattached terminal session list.");
    const seen = new Set<string>();
    const snapshots = raw.map((item) => {
      const snap = snapshot(item, context);
      if (seen.has(snap.sessionId)) throw new Error("Duplicate reattached terminal session.");
      seen.add(snap.sessionId);
      this.sessions.add(sessionKey(snap));
      return snap;
    });
    return snapshots;
  }
  async models(context: WorkspaceTerminalContext, port: number): Promise<readonly string[]> {
    if (!integer(port, 1, 65_535)) throw new Error("Enter a valid local server port.");
    const result = correlated(await invokeTauri("get_workspace_terminal_models", { request: { context, port } }), context);
    const models: unknown = result.models;
    if (result.port !== port || !Array.isArray(models) || models.length > 128 ||
        models.some((id) => typeof id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,255}$/.test(id)) ||
        new Set(models).size !== models.length)
      throw new Error("Invalid local model catalog.");
    return models as string[];
  }
  async conversationHistory(context: WorkspaceTerminalContext, authorityRevision: number, harness: string,
    executable: string, selectedId?: string) {
    if (!integer(authorityRevision, 1, Number.MAX_SAFE_INTEGER) || !harnessId(harness) || !discoveryId(executable) ||
        (selectedId !== undefined && !conversationId(selectedId))) throw new Error("Invalid agent history selection.");
    const request = { context, authorityRevision, harness, discoveryId: executable, trusted: true, conversationId: selectedId };
    const result = correlated(await invokeTauri("read_agent_conversation_history", { request }), context);
    if (result.authorityRevision !== authorityRevision || result.discoveryId !== executable)
      throw new Error("Stale agent history response.");
    return readConversationHistory(result.history, selectedId);
  }
  async sendConversationTurn(context: WorkspaceTerminalContext, authorityRevision: number, harness: string,
    executable: string, followUp: AgentFollowUp) {
    if (!integer(authorityRevision, 1, Number.MAX_SAFE_INTEGER) || !harnessId(harness) || !discoveryId(executable))
      throw new Error("Invalid agent conversation selection.");
    return sendConversationTurn(context, authorityRevision, harness, executable, followUp);
  }
  async start(request: WorkspaceTerminalStart, signal?: AbortSignal) {
    if (signal?.aborted) throw launchCancelled();
    if (request.harness === undefined ? request.harnessDiscoveryId !== undefined : !discoveryId(request.harnessDiscoveryId))
      throw new Error("Refresh agents before starting the selected terminal program.");
    const { workspaceId, generation, clientId, ...settings } = request;
    const launchId = crypto.randomUUID();
    const recoveryId = crypto.randomUUID();
    if (launchId === recoveryId) throw new Error("Terminal launch recovery is unavailable.");
    const session = { workspaceId, generation, clientId, sessionId: `terminal-launch-${launchId}`, cursor: 0 };
    if (this.sessions.has(sessionKey(session)))
      throw new Error("The terminal launch identity is already in use.");
    let rejectCancellation!: (error: Error) => void;
    const cancellation = new Promise<never>((_resolve, reject) => { rejectCancellation = reject; });
    const onAbort = () => rejectCancellation(launchCancelled());
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const response = await Promise.race([invokeTauri("start_workspace_terminal", {
        request: {
          context: { workspaceId, generation, clientId },
          ...settings,
          shell: settings.shell ?? null,
          launchId,
          recoveryId,
        },
      }), cancellation]);
      if (signal?.aborted) throw launchCancelled();
      const started = snapshot(response, session);
      if (!started.reset && started.firstCursor !== 0)
        throw new Error("Terminal output arrived out of order.");
      if (started.harness !== request.harness) throw new Error("Unexpected terminal program.");
      if (this.sessions.has(sessionKey(started))) throw new Error("Duplicate terminal session.");
      this.sessions.add(sessionKey(started));
      return started;
    } catch (error) {
      try {
        await invokeTauri("cancel_workspace_terminal_launch", {
          request: { context: { workspaceId, generation, clientId }, launchId, recoveryId },
        });
      } catch {
        throw new Error("The terminal launch could not be canceled. Restart the IDE to retry cleanup.");
      }
      throw error;
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  }
  async read(request: WorkspaceTerminalSession) {
    return snapshot(
      await invokeTauri("read_workspace_terminal", { request: nativeSession(request) }),
      request,
    );
  }
  async write(
    request: WorkspaceTerminalSession & { dataBase64: string },
  ): Promise<WorkspaceTerminalWriteResult> {
    const data = correlated(
      await invokeTauri("write_workspace_terminal", {
        request: { session: nativeSession(request), dataBase64: request.dataBase64 },
      }),
      request,
    );
    const count = atob(request.dataBase64).length;
    if (!integer(data.acceptedBytes, 0, count))
      throw new Error("Invalid terminal input acknowledgement.");
    return data as unknown as WorkspaceTerminalWriteResult;
  }
  async resize(request: WorkspaceTerminalSession & { cols: number; rows: number }) {
    return snapshot(
      await invokeTauri("resize_workspace_terminal", {
        request: { session: nativeSession(request), cols: request.cols, rows: request.rows },
      }),
      request,
    );
  }
  async stop(request: WorkspaceTerminalSession) {
    return snapshot(
      await invokeTauri("stop_workspace_terminal", { request: nativeSession(request) }),
      request,
    );
  }
  async close(request: WorkspaceTerminalSession) {
    await invokeTauri("close_workspace_terminal", { request: nativeSession(request) });
    this.sessions.delete(sessionKey(request));
  }
}
