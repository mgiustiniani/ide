import type {
  JavaProjectContextAuthority, JavaSavedSymbol, JavaSavedSymbolRequest, JavaSavedSymbolResponse,
} from "@ide/contracts";
import type { JavaSavedSymbolsPort } from "@ide/web-core/ports";
import { isNormalizedWorkspaceRelativePath } from "@ide/web-core/editor-open-coordinator";
import { invokeTauri } from "./errors";
import { comparePoint, hash, integer, object, range, text } from "./java-entry-point-shapes";

const invalid = "RefactorKit returned invalid or uncorrelated saved Java symbols.";

function normalizedSymbol(value: unknown, projectPath: string): JavaSavedSymbol {
  const item = object(value);
  const location = object(item.location);
  const path = text(location.path, 4096);
  const selection = range(location.range);
  if (!isNormalizedWorkspaceRelativePath(path) || path.includes(":") || !path.endsWith(".java") ||
    (projectPath && !path.startsWith(`${projectPath}/`)) || comparePoint(selection.start, selection.end) >= 0)
    throw new Error(invalid);
  return { id: text(item.id, 4096), name: text(item.name, 1024), kind: text(item.kind, 64),
    location: { path, range: selection, contentSha256: hash(location.contentSha256) } };
}

function normalize(value: unknown, request: JavaSavedSymbolRequest): JavaSavedSymbolResponse {
  const reply = object(value);
  if (reply.workspaceId !== request.workspaceId || reply.generation !== request.generation || reply.requestId !== request.requestId)
    throw new Error(invalid);
  if (reply.status === "refused" || reply.status === "unavailable" || reply.status === "cancelled") {
    if (reply.result !== null) throw new Error(invalid);
    return { status: reply.status, message: text(reply.message, 4096) };
  }
  if (reply.status !== "ready") throw new Error(invalid);
  const result = object(reply.result);
  const scope = object(result.scope);
  const context = request.projectContext;
  const total = integer(result.total);
  if (scope.providerId !== request.scope.providerId || scope.moduleId !== request.scope.moduleId ||
    scope.sourceSetId !== request.scope.sourceSetId || (result.sourceSetKind !== "main" && result.sourceSetKind !== "test") ||
    result.snapshotHash !== context.snapshotHash || result.contextHash !== context.contextHash ||
    result.coverage !== "declarations" || !Array.isArray(result.symbols) || result.symbols.length > request.limit ||
    result.symbols.length > total || result.truncated !== (result.symbols.length < total)) throw new Error(invalid);
  const symbols = result.symbols.map(item => normalizedSymbol(item, context.projectPath));
  if (new Set(symbols.map(item => item.id)).size !== symbols.length) throw new Error(invalid);
  return { status: "ready", result: { scope: request.scope, sourceSetKind: result.sourceSetKind,
    snapshotHash: context.snapshotHash, contextHash: context.contextHash,
    coverage: "declarations", indexGeneration: integer(result.indexGeneration, 1),
    provenanceHash: hash(result.provenanceHash), total, truncated: result.truncated, symbols } };
}

export class TauriJavaSavedSymbolsAdapter implements JavaSavedSymbolsPort {
  async query(request: JavaSavedSymbolRequest): Promise<JavaSavedSymbolResponse> {
    const raw = await invokeTauri<unknown>("query_refactorkit_java_saved_symbols", { request });
    try { return normalize(raw, request); }
    catch { throw new Error(invalid); }
  }

  async cancel(authority: JavaProjectContextAuthority, requestId: string): Promise<void> {
    await invokeTauri("cancel_refactorkit_java_saved_symbols", { ...authority, requestId });
  }
}
