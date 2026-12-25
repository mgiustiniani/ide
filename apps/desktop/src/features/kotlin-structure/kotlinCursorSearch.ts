import type { KotlinStructureRequest, LanguagePosition } from "@ide/contracts";
import {
  readKotlinCallHierarchy, readKotlinDraftCallHierarchy, readKotlinDraftImplementations,
  readKotlinDraftReferences, readKotlinDraftTypeHierarchy, readKotlinImplementations,
  readKotlinReferences, readKotlinTypeHierarchy,
} from "@ide/tauri-adapters";
import type { KotlinSearchResults } from "./KotlinSearchResultLink";
import {
  describeKotlinDrafts, kotlinCallHierarchyPresentation, kotlinDraftUsageMessage,
  kotlinImplementationSearchMessage, kotlinSavedUsageMessage, kotlinTypeHierarchyPresentation,
  type KotlinDraftSearchScope,
} from "./kotlinCursorSearchPresentation";

export const kotlinSearchLabels = {
  usages: { panel: "Kotlin Usages", command: "Find Usages", subject: "usages" },
  implementations: { panel: "Kotlin Implementations", command: "Find Implementations", subject: "implementations" },
  "type-hierarchy": { panel: "Kotlin Type Hierarchy", command: "Show Type Hierarchy", subject: "the type hierarchy" },
  "call-hierarchy": { panel: "Kotlin Call Hierarchy", command: "Show Call Hierarchy", subject: "the call hierarchy" },
};
export type KotlinSearchKind = keyof typeof kotlinSearchLabels;

type ReadCurrent = <Result>(read: (signal?: AbortSignal) => Promise<Result>) => Promise<Result | null>;
type SearchOutcome = { message: string; result: KotlinSearchResults };

export async function readSavedKotlinCursorSearch(
  kind: KotlinSearchKind,
  request: KotlinStructureRequest,
  cursor: LanguagePosition,
  readCurrent: ReadCurrent,
  scriptScope: string | undefined,
  script: boolean,
): Promise<SearchOutcome | undefined> {
  if (kind === "call-hierarchy") {
    const result = await readCurrent(signal => readKotlinCallHierarchy(request, cursor, signal));
    if (!result) return;
    if (result.requestId !== request.requestId || result.path !== request.path)
      throw new Error("RefactorKit returned an unrelated Kotlin call hierarchy.");
    const { message, groups } = kotlinCallHierarchyPresentation(result, scriptScope);
    return { message, result: { groups, savedFiles: result.savedFiles } };
  } else if (kind === "type-hierarchy") {
    const result = await readCurrent(signal => readKotlinTypeHierarchy(request, cursor, signal));
    if (!result) return;
    if (result.requestId !== request.requestId || result.path !== request.path)
      throw new Error("RefactorKit returned an unrelated Kotlin type hierarchy.");
    const { message, groups } = kotlinTypeHierarchyPresentation(result, scriptScope);
    return { message, result: { groups, savedFiles: result.savedFiles } };
  } else if (kind === "implementations") {
    const result = await readCurrent(signal => readKotlinImplementations(request, cursor, signal));
    if (!result) return;
    if (result.requestId !== request.requestId || result.path !== request.path)
      throw new Error("RefactorKit returned invalid Kotlin implementation results.");
    return { message: kotlinImplementationSearchMessage(result, scriptScope),
      result: { groups: [{ locations: result.implementations }], savedFiles: result.savedFiles } };
  } else {
    const result = await readCurrent(signal => readKotlinReferences(request, cursor, signal));
    if (!result) return;
    if (result.requestId !== request.requestId || result.path !== request.path || result.complete !== false)
      throw new Error("RefactorKit returned invalid Kotlin usage results.");
    return { message: kotlinSavedUsageMessage(result, script),
      result: { groups: [{ locations: result.references }], savedFiles: result.savedFiles } };
  }
}

export async function readDraftKotlinCursorSearch(
  kind: "references" | "implementations" | "typeHierarchy" | "callHierarchy",
  base: KotlinStructureRequest,
  draft: Parameters<typeof readKotlinDraftReferences>[1],
  readCurrent: ReadCurrent,
  scope: KotlinDraftSearchScope,
): Promise<SearchOutcome | undefined> {
  const result = await readCurrent(async signal => {
    switch (kind) {
      case "implementations": return readKotlinDraftImplementations(base, draft, signal);
      case "typeHierarchy": return readKotlinDraftTypeHierarchy(base, draft, signal);
      case "callHierarchy": return readKotlinDraftCallHierarchy(base, draft, signal);
      case "references": return readKotlinDraftReferences(base, draft, signal);
    }
  });
  if (!result) return;
  if (result.requestId !== base.requestId || result.path !== base.path || result.version !== draft.version ||
      result.kind !== kind)
    throw new Error("RefactorKit returned an unrelated Kotlin draft search result.");

  const { savedFiles, draftVersions } = result;
  if (result.kind === "references") {
    if (result.complete !== false) throw new Error("RefactorKit returned invalid Kotlin draft usage results.");
    return { message: kotlinDraftUsageMessage(result, scope),
      result: { groups: [{ locations: result.references }], savedFiles, draftVersions } };
  }
  const { message, groups } = result.kind === "implementations"
    ? { message: kotlinImplementationSearchMessage(result, scope.scriptScope), groups: [{ locations: result.implementations }] }
    : result.kind === "typeHierarchy" ? kotlinTypeHierarchyPresentation(result, scope.scriptScope)
      : kotlinCallHierarchyPresentation(result, scope.scriptScope);
  const draftDescription = describeKotlinDrafts(scope.hasJavaDrafts, scope.hasKotlinDrafts);
  return { message: scope.script ? message : `${message} Includes ${draftDescription}.`,
    result: { groups, savedFiles, draftVersions } };
}
