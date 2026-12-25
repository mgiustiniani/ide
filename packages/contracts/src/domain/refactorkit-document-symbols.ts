import type { LanguageRange } from "../language-service";
import type { RefactorKitCapabilities } from "../refactorkit";
import type { TypeScriptJavaScriptLanguageId } from "./refactorkit-typescript-symbol-navigation";

export interface RefactorKitDocumentSymbolsRequest {
  workspaceId: string;
  workspaceGeneration: number;
  sessionId: string;
  semanticLease: string;
  languageId: TypeScriptJavaScriptLanguageId;
  requestId: string;
  path: string;
  savedSha256: string;
  overlay?: { version: number; text: string };
}

export interface RefactorKitDocumentSymbol {
  id: string;
  name: string;
  kind: string;
  range: LanguageRange;
}

export interface RefactorKitDocumentSymbolsResult {
  requestId: string;
  truncated: boolean;
  symbols: readonly RefactorKitDocumentSymbol[];
}

export function supportsRefactorKitDocumentSymbols(
  capabilities: RefactorKitCapabilities | null,
  languageId: TypeScriptJavaScriptLanguageId,
  path: string,
): boolean {
  if (capabilities?.providerVersion !== "0.8.0" || !capabilities.languageKernel?.available) return false;
  const methods = capabilities.methods?.filter(({ name }) => name === "intelligence.query");
  const method = methods?.length === 1 ? methods[0] : undefined;
  if (!(method?.requiresProject && !method.writesWorkspace && method.stability === "experimental" &&
    method.features?.documentSymbols === true)) return false;
  const operations = capabilities.languageKernel.schema.adapters
    .filter(adapter => adapter.languageId === languageId)
    .flatMap(adapter => adapter.capabilities.filter(({ operation }) => operation === "documentSymbols"));
  const operation = operations.length === 1 ? operations[0] : undefined;
  return Boolean(operation?.backend === "typescript-lsp-explicit-v1" &&
    operation.stability === "experimental" && operation.evidence === "language-server" &&
    operation.mutationAuthority === "none" && operation.extensions.some(extension => path.endsWith(`.${extension}`)));
}
