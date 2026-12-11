import type {
  KotlinEditPreview, RefactorKitCapabilities, RefactorKitLanguageKernel, RefactorKitMethodCapability,
} from "@ide/contracts";

export function kotlinReviewRuntimeIdentity(
  capabilities: RefactorKitCapabilities | null,
): string | null {
  if (!capabilities) return null;
  const methods = ["refactor.preview", "refactor.apply", "patch.rollback", "kotlin.changeSignatureParameters"];
  const contract = methods.map(name => capabilities.methods?.filter(method => method.name === name).map(method => [
    method.requiresProject, method.writesWorkspace,
    Object.keys(method.features ?? {}).filter(feature =>
      method.features?.[feature] === true && (name === "kotlin.changeSignatureParameters" || feature.startsWith("kotlin")),
    ).sort(),
  ]) ?? []);
  const proposals = (["extractMethod", "inlineMethod"] as const).map(operation =>
    kotlinReviewOffered(capabilities.methods, operation, capabilities.languageKernel?.schema));
  return JSON.stringify([capabilities.provider, capabilities.providerVersion,
    capabilities.apiVersion, contract, proposals]);
}

const previewFeatures = {
  renameSymbol: ["kotlinSavedPrivateCursorRename", "kotlinSavedPrivateRenameLeaseRebind"],
  moveDeclaration: ["kotlinSavedTopLevelFunctionMove", "kotlinSavedTopLevelFunctionMoveLeaseRebind"],
  safeDelete: ["kotlinSavedPrivateFunctionSafeDelete", "kotlinSavedPrivateFunctionSafeDeleteLeaseRebind"],
  extractVariable: ["kotlinSavedExtractVariableLocalInitializer", "kotlinSavedExtractVariableLocalInitializerLeaseRebind"],
  inlineVariable: ["kotlinSavedInlineVariableLocalInitializer", "kotlinSavedInlineVariableLocalInitializerLeaseRebind"],
  organizeImports: ["kotlinSavedOrganizeImports"],
  formatFile: ["kotlinSavedFormatDocument"],
  extractMethod: ["kotlinSavedExtractMethodIntExpression", "kotlinSavedExtractMethodIntExpressionLeaseRebind"],
  "changeSignature.changeReturnType": ["kotlinSavedChangeIntToLongReturnType", "kotlinSavedChangeIntToLongReturnTypeLeaseRebind"],
  "changeSignature.changeParameterType": ["kotlinSavedChangeIntToLongParameterType", "kotlinSavedChangeIntToLongParameterTypeLeaseRebind"],
  "changeSignature.removeParameter": ["kotlinSavedRemoveIntParameter", "kotlinSavedRemoveIntParameterLeaseRebind"],
  "changeSignature.addParameter": ["kotlinSavedAddIntParameter", "kotlinSavedAddIntParameterLeaseRebind"],
  "changeSignature.reorderParameters": ["kotlinSavedReorderIntParameters", "kotlinSavedReorderIntParametersLeaseRebind"],
  inlineMethod: ["kotlinSavedInlineMethodIntExpression", "kotlinSavedInlineMethodIntExpressionLeaseRebind"],
} satisfies Record<KotlinEditPreview["operation"], readonly string[]>;

export function kotlinCheckedReturnTypeOffered(methods: readonly RefactorKitMethodCapability[] | undefined): boolean {
  return kotlinReviewOffered(methods, "changeSignature.changeReturnType") &&
    methods?.find(method => method.name === "refactor.preview")?.features?.kotlinSavedChangeLongToIntReturnType === true;
}

export function kotlinReviewOffered(
  methods: readonly RefactorKitMethodCapability[] | undefined,
  operation: KotlinEditPreview["operation"],
  languageKernel?: RefactorKitLanguageKernel | null,
): boolean {
  const previews = methods?.filter(method => method.name === "refactor.preview") ?? [];
  const [preview] = previews;
  if (previews.length !== 1 || !preview.requiresProject || preview.writesWorkspace) return false;
  if (operation.startsWith("changeSignature.") && operation !== "changeSignature.changeReturnType") {
    const readers = methods?.filter(method => method.name === "kotlin.changeSignatureParameters") ?? [];
    if (readers.length !== 1 || !readers[0].requiresProject || readers[0].writesWorkspace ||
        !["declaredParameterOrder", "savedCursor", "semanticLease"].every(feature => readers[0].features?.[feature] === true) ||
        (operation === "changeSignature.addParameter" && readers[0].features?.addIntParameterTargets !== true) ||
        (operation === "changeSignature.removeParameter" && readers[0].features?.removeIntParameterTargets !== true) ||
        (operation === "changeSignature.changeParameterType" && readers[0].features?.changeIntToLongParameterTargets !== true))
      return false;
  }
  if (previewFeatures[operation].every(feature => preview.features?.[feature] === true)) return true;
  if (operation !== "inlineMethod" && operation !== "extractMethod") return false;
  const entries = languageKernel?.adapters.filter(adapter => adapter.languageId === "kotlin")
    .flatMap(adapter => adapter.capabilities.filter(capability => capability.operation === operation)) ?? [];
  return entries.length === 1 && entries[0].evidence === "compiler" &&
    entries[0].mutationAuthority === "proposal-only";
}
