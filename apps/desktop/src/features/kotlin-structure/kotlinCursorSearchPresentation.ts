import type {
  KotlinCallHierarchyResult,
  KotlinDraftReferencesResult,
  KotlinImplementationsResult,
  KotlinReferencesResult,
  KotlinTypeHierarchyResult,
} from "@ide/contracts";

export interface KotlinDraftSearchScope {
  script: boolean;
  scriptScope?: string;
  javaDraftUsages: boolean;
  mixedDraftUsages: boolean;
  hasJavaDrafts: boolean;
  hasKotlinDrafts: boolean;
}

export function describeKotlinDrafts(hasJavaDrafts: boolean, hasKotlinDrafts: boolean) {
  if (!hasJavaDrafts) return "Kotlin drafts";
  return hasKotlinDrafts ? "Kotlin and Java drafts" : "Java drafts";
}

const kotlinScriptUsageSubjects = {
  "same-script-kotlin-direct-calls": "direct calls",
  "same-script-kotlin-property-accesses": "property accesses",
  "same-script-kotlin-parameter-references": "parameter references",
  "same-script-kotlin-type-references": "type references",
} as const;
const kotlinTestMainUsagesCoverage = "Includes Kotlin usages in this module’s production and test sources.";

export function kotlinImplementationSearchMessage(result: KotlinImplementationsResult, scope = "this Kotlin source set") {
  const shown = result.implementations.length;
  const noun = shown === 1 ? "implementation" : "implementations";
  return result.scopeComplete
    ? `${shown === 0 ? "No" : shown} direct ${noun} of ${result.rootName} in ${scope}.`
    : `Showing ${shown} direct ${noun} of ${result.rootName}. Results are incomplete in ${scope}.`;
}

export function kotlinTypeHierarchyPresentation(result: KotlinTypeHierarchyResult, scope = "this Kotlin source set") {
  const { root, supertypes, subtypes } = result;
  const counts = [
    `${supertypes.length} ${supertypes.length === 1 ? "supertype" : "supertypes"}`,
    `${subtypes.length} ${subtypes.length === 1 ? "subtype" : "subtypes"}`,
  ].join(" and ");
  return {
    message: result.scopeComplete
      ? `${root.name} has ${counts} in ${scope}.`
      : `Showing ${counts} of ${root.name}. Results are incomplete in ${scope}.`,
    groups: [
      { title: "Selected type", locations: [root] },
      { title: "Supertypes", locations: supertypes },
      { title: "Subtypes", locations: subtypes },
    ],
  };
}

export function kotlinCallHierarchyPresentation(result: KotlinCallHierarchyResult, scope = "this Kotlin source set") {
  const { root, callers, callees } = result;
  const counts = [
    `${callers.length} ${callers.length === 1 ? "caller" : "callers"}`,
    `${callees.length} ${callees.length === 1 ? "callee" : "callees"}`,
  ].join(" and ");
  return {
    message: result.scopeComplete
      ? `${root.name} has ${counts} in ${scope}.`
      : `Showing ${counts} of ${root.name}. Results are incomplete in ${scope}.`,
    groups: [
      { title: "Selected callable", locations: [root] },
      { title: "Callers", locations: callers },
      { title: "Callees", locations: callees },
    ],
  };
}

export function kotlinDraftUsageMessage(
  result: KotlinDraftReferencesResult,
  { script, javaDraftUsages, mixedDraftUsages }: KotlinDraftSearchScope,
) {
  const shown = result.references.length;
  const count = result.truncated ? `Showing ${shown} of ${result.total} verified usages.`
    : `${shown} verified ${shown === 1 ? "usage" : "usages"}.`;
  const scope = result.sourceSetKind === "test" ? "test" : "production";
  const scriptSubject = kotlinScriptUsageSubjects[result.scriptCoverage ?? "same-script-kotlin-direct-calls"]
    + (result.scriptIncludesCallableReferences ? " and callable references" : "");
  const coverage = script ? `Search covers ${scriptSubject} in this Kotlin script draft.`
    : result.testMainDeclarationAnalyzed === true ? kotlinTestMainUsagesCoverage
    : result.sameModuleJavaMethodReferencesAnalyzed === true
      ? result.dependentMainModuleCount === undefined
        ? result.sourceSetKind === "test"
          ? "Includes Java and Kotlin calls to the selected Java overload in this test source set."
          : "Includes Java and Kotlin calls to the selected Java overload in this production module."
        : `Includes Kotlin drafts and saved Java and Kotlin calls across ${result.dependentMainModuleCount} verified dependent modules.`
    : result.sameModuleMixedDraftCallersAnalyzed === true
      ? "Includes Kotlin and Java drafts in this production module."
    : result.sameModuleJavaDraftCallersAnalyzed === true
      ? "Includes Java drafts and saved Kotlin calls in this production module."
      : result.sameModuleSavedJavaCallersAnalyzed === true
      ? "Includes Kotlin drafts and saved Java calls in this production module."
      : result.dependentMainModuleCount !== undefined
        ? `Includes ${javaDraftUsages ? "Java and Kotlin drafts" : "Kotlin drafts"} and saved sources in ${result.dependentMainModuleCount} verified dependent modules.`
      : result.downstreamMainAnalyzed === true
        ? "Includes Kotlin sources in this production source set and a direct dependent module."
        : javaDraftUsages
          ? `Uses ${mixedDraftUsages ? "Kotlin and Java drafts" : "Java drafts"} to resolve Kotlin usages in this ${scope} source set.`
          : `Includes Kotlin drafts in this ${scope} source set.`;
  return `${count} Results are partial. ${coverage}`;
}

export function kotlinSavedUsageMessage(result: KotlinReferencesResult, script: boolean) {
  const shown = result.references.length;
  const count = result.truncated ? `Showing ${shown} of ${result.total} verified usages.`
    : `${shown} verified ${shown === 1 ? "usage" : "usages"}.`;
  const scriptSubject = kotlinScriptUsageSubjects[result.scriptCoverage ?? "same-script-kotlin-direct-calls"]
    + (result.scriptIncludesCallableReferences ? " and callable references" : "");
  const testCoverage = script ? ` Search covers ${scriptSubject} in this Kotlin script.`
    : result.testMainDeclarationAnalyzed === true ? ` ${kotlinTestMainUsagesCoverage}`
    : result.sourceSetKind === "test" ? " Search covers the selected Kotlin test source set."
    : result.sameModuleKotlinTestsAnalyzed === true ? " Includes Kotlin tests in this module."
    : result.sameModuleKotlinTestsAnalyzed === false ? " Kotlin tests in this module could not be verified." : "";
  const dependentCoverage = result.sameModuleJavaMethodReferencesAnalyzed === true
    ? result.dependentMainModuleCount === undefined
      ? result.sourceSetKind === "test"
        ? " Includes Java and Kotlin calls to the selected Java overload in this test source set."
        : " Includes Java and Kotlin calls to the selected Java overload in this production module."
      : ` Includes Java and Kotlin calls to the selected Java overload across ${result.dependentMainModuleCount} verified dependent modules.`
    : result.dependentMainModuleCount !== undefined
    ? ` Includes production sources in ${result.dependentMainModuleCount} verified dependent modules.`
    : result.downstreamMainAnalyzed === true
      ? " Includes Java and Kotlin production sources in a dependent module." : "";
  return `${count} Results are partial.${testCoverage}${dependentCoverage}`;
}
