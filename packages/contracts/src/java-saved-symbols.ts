import type { LanguageRange } from "./language-service";
import type { JavaProjectContextAuthority, JavaProjectOperationContext } from "./java-project-context";
import type { RefactorKitCapabilities } from "./refactorkit";

export type JavaSavedSymbolProvider = "maven-effective-v1" | "gradle-effective-v1";

export interface JavaSavedSymbolScope {
  providerId: JavaSavedSymbolProvider;
  moduleId: string;
  sourceSetId: string;
}

export interface JavaSavedSymbolRequest extends JavaProjectContextAuthority {
  requestId: string;
  projectContext: JavaProjectOperationContext;
  scope: JavaSavedSymbolScope;
  query: string;
  limit: number;
}

export interface JavaSavedSymbol {
  id: string;
  name: string;
  kind: string;
  location: { path: string; range: LanguageRange; contentSha256: string };
}

export interface JavaSavedSymbols {
  scope: JavaSavedSymbolScope;
  sourceSetKind: "main" | "test";
  snapshotHash: string;
  contextHash: string;
  indexGeneration: number;
  provenanceHash: string;
  coverage: "declarations";
  total: number;
  truncated: boolean;
  symbols: readonly JavaSavedSymbol[];
}

export type JavaSavedSymbolResponse =
  | { status: "ready"; result: JavaSavedSymbols }
  | { status: "refused" | "unavailable" | "cancelled"; message: string };

export function javaSavedSymbolSearchOffered(
  capabilities: RefactorKitCapabilities | null | undefined,
  provider: JavaSavedSymbolProvider,
): boolean {
  const methods = capabilities?.methods?.filter(method => method.name === "intelligence.query") ?? [];
  const [query] = methods;
  return methods.length === 1 && query?.requiresProject === true && query.writesWorkspace === false &&
    query.features?.javaSavedWorkspaceSymbolsV1 === true &&
    query.features?.javaSavedWorkspaceSymbolsContentSha256 === true &&
    (provider === "maven-effective-v1" || query.features?.javaSavedWorkspaceSymbolsEvaluatedGradleV1 === true);
}
