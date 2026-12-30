import type {
  PolyglotExecutionCapabilities,
  PolyglotExecutionContext,
  PolyglotExecutionRequest,
  PolyglotExecutionSnapshot,
} from "@ide/contracts";
import type { PolyglotExecutionPort } from "@ide/web-core/ports";
import { invokeTauri } from "./errors";

function ensureRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid polyglot execution response.");
  }
  return value as Record<string, unknown>;
}

function ensureCorrelated<T extends PolyglotExecutionContext>(
  value: unknown,
  context: PolyglotExecutionContext,
): T {
  const record = ensureRecord(value);
  if (
    record.workspaceId !== context.workspaceId ||
    record.generation !== context.generation
  ) {
    throw new Error("Stale polyglot execution response for an inactive workspace generation.");
  }
  return value as T;
}

export class TauriPolyglotExecutionAdapter implements PolyglotExecutionPort {
  async getCapabilities(
    context: PolyglotExecutionContext,
  ): Promise<PolyglotExecutionCapabilities> {
    const raw = await invokeTauri<unknown>("get_polyglot_execution_capabilities", {
      context,
    });
    return ensureCorrelated<PolyglotExecutionCapabilities>(raw, context);
  }

  async start(request: PolyglotExecutionRequest): Promise<PolyglotExecutionSnapshot> {
    const raw = await invokeTauri<unknown>("start_polyglot_execution", {
      request,
    });
    return ensureCorrelated<PolyglotExecutionSnapshot>(raw, request);
  }

  async getSnapshot(
    context: PolyglotExecutionContext,
  ): Promise<PolyglotExecutionSnapshot | null> {
    const raw = await invokeTauri<unknown>("get_polyglot_execution_snapshot", {
      context,
    });
    if (raw === null || raw === undefined) return null;
    return ensureCorrelated<PolyglotExecutionSnapshot>(raw, context);
  }

  async stop(
    context: PolyglotExecutionContext,
    sessionId: number,
  ): Promise<PolyglotExecutionSnapshot | null> {
    const raw = await invokeTauri<unknown>("stop_polyglot_execution", {
      context,
      sessionId,
    });
    if (raw === null || raw === undefined) return null;
    return ensureCorrelated<PolyglotExecutionSnapshot>(raw, context);
  }
}
