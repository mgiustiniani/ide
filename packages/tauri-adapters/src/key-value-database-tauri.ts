import { isKeyValueInspection, isKeyValueScanPattern, type KeyValueInspection, type KeyValueScanPage, type KeyValueSessionScope, type OpenKeyValueDatabase } from "@ide/contracts";
import type { KeyValueDatabasePort } from "@ide/web-core/ports";
import { invokeTauri } from "./errors";

const MAX_REPLY_BYTES = 256 * 1024;
const MAX_KEY_BYTES = 8 * 1024;

function validScope(scope: KeyValueSessionScope): boolean {
  return typeof scope.workspaceId === "string" && scope.workspaceId.length > 0 && scope.workspaceId.length <= 256 &&
    !/[\u0000-\u001f\u007f]/u.test(scope.workspaceId) && Number.isSafeInteger(scope.generation) && scope.generation > 0 &&
    typeof scope.requestId === "string" && scope.requestId.length > 0 && scope.requestId.length <= 256 &&
    !/[\u0000-\u001f\u007f]/u.test(scope.requestId) && /^[a-f0-9]{32}$/u.test(scope.sessionId);
}

function sessionRequest({ workspaceId, generation, requestId, sessionId }: KeyValueSessionScope): KeyValueSessionScope {
  return { workspaceId, generation, requestId, sessionId };
}

function correlated(value: unknown, scope: KeyValueSessionScope): Record<string, unknown> {
  if (!value || typeof value !== "object") throw new Error("Invalid key browser response.");
  const result = value as Record<string, unknown>;
  if (result.workspaceId !== scope.workspaceId || result.generation !== scope.generation ||
      result.sessionId !== scope.sessionId || result.requestId !== scope.requestId)
    throw new Error("The key browser response is stale.");
  return result;
}

function keyBytes(value: unknown): number {
  if (typeof value !== "string" || value.length > Math.ceil(MAX_KEY_BYTES / 3) * 4 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value))
    throw new Error("Invalid key browser response.");
  const decoded = atob(value);
  if (decoded.length > MAX_KEY_BYTES || btoa(decoded) !== value) throw new Error("Invalid key browser response.");
  return decoded.length;
}

/** Local standalone Valkey/Redis adapter. It exposes no database mutation command. */
export class TauriKeyValueDatabaseAdapter implements KeyValueDatabasePort {
  async open(request: OpenKeyValueDatabase): Promise<KeyValueSessionScope> {
    if (!validScope(request) || !request.trusted || !Number.isInteger(request.port) || request.port < 1 || request.port > 65535)
      throw new Error("Confirm the local connection and enter a valid port.");
    try {
      const response = await invokeTauri<unknown>("open_local_key_value_database", { request });
      correlated(response, request);
      const { workspaceId, generation, requestId, sessionId } = request;
      return { workspaceId, generation, requestId, sessionId };
    } catch (error) {
      try { await this.close(sessionRequest(request)); }
      catch { throw new Error("The key browser could not be closed. Restart the IDE to retry cleanup."); }
      throw error;
    }
  }

  async scan(session: KeyValueSessionScope, restart: boolean, pattern = "*"): Promise<KeyValueScanPage> {
    if (!validScope(session) || typeof restart !== "boolean" || !isKeyValueScanPattern(pattern)) throw new Error("Invalid key scan request.");
    const response = correlated(await invokeTauri<unknown>("scan_local_key_value_database", {
      request: { session: sessionRequest(session), restart, ...(pattern === "*" ? {} : { pattern }) },
    }), session);
    if (!Array.isArray(response.keysBase64) || response.keysBase64.length > 256 || typeof response.done !== "boolean" ||
        (response.pattern === undefined ? pattern !== "*" : response.pattern !== pattern))
      throw new Error("Invalid key browser response.");
    let total = 0;
    for (const key of response.keysBase64) total += keyBytes(key);
    if (total > MAX_REPLY_BYTES) throw new Error("Invalid key browser response.");
    return { ...sessionRequest(session), keysBase64: [...response.keysBase64] as string[], done: response.done,
      ...(response.pattern === undefined ? {} : { pattern }) };
  }

  async inspect(session: KeyValueSessionScope, keyBase64: string): Promise<KeyValueInspection> {
    if (!validScope(session)) throw new Error("Invalid key inspection request.");
    keyBytes(keyBase64);
    const response = await invokeTauri<unknown>("inspect_local_key_value_database", {
      request: { session: sessionRequest(session), keyBase64 },
    });
    if (!isKeyValueInspection(response, session, keyBase64)) throw new Error("Invalid key inspection response.");
    return { ...sessionRequest(session), keyBase64, keyType: response.keyType,
      expiry: { ...response.expiry }, valueBase64: response.valueBase64, valueStatus: response.valueStatus,
      ...(response.collectionSample ? { collectionSample: response.collectionSample } : {}) };
  }

  async close(session: KeyValueSessionScope): Promise<void> {
    if (!validScope(session)) throw new Error("Invalid key browser session.");
    await invokeTauri("close_local_key_value_database", { request: sessionRequest(session) });
  }
}
