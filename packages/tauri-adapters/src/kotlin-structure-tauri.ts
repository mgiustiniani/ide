import type { JavaProjectOperationContext, KotlinCompilerSettings, KotlinDefinitionResult, KotlinTestSourceRequest, KotlinTestSourceResult, KotlinDiagnosticsResult, KotlinImplementationsResult, KotlinTypeHierarchyResult, KotlinCallHierarchyResult, KotlinDraftDefinitionResult, KotlinDraftReferencesResult, KotlinDraftImplementationsResult, KotlinDraftTypeHierarchyResult, KotlinDraftCallHierarchyResult, KotlinDraftDiagnosticsResult, KotlinDraftOverlayDocument, KotlinParameterHintLines, KotlinDraftQuery, KotlinDraftResult, KotlinReferencesResult, KotlinEditMutation, KotlinChangeSignatureOperation, KotlinChangeSignatureParameters, KotlinReorderParametersPreview, KotlinAddParameterPreview, KotlinRemoveParameterPreview, KotlinChangeParameterTypePreview, KotlinChangeReturnTypePreview, KotlinExtractMethodProposal, KotlinExtractMethodPreview, KotlinExtractVariablePreview, KotlinFormatPreview, KotlinInlineMethodProposal, KotlinInlineMethodPreview, KotlinInlineVariablePreview, KotlinMovePreview, KotlinOrganizeImportsPreview, KotlinRenamePreview, KotlinSafeDeletePreview, KotlinStructureRequest, KotlinStructureResult, LanguagePosition, LanguageRange } from "@ide/contracts";
import { Channel } from "@tauri-apps/api/core";
import type { KotlinEntryPointRequest, KotlinEntryPointResult, KotlinWorkspaceSymbolRequest, KotlinWorkspaceSymbolResult } from "@ide/contracts";
import { KotlinCompilerSettingsRequiredError, KotlinFormatterSettingsRequiredError, KotlinProjectJdkRequiredError, KotlinScriptToolchainRequiredError } from "@ide/contracts";
import { invokeTauri, TauriAdapterError } from "./errors";

export async function readKotlinStyleRevisions(
  workspaceId: string, generation: number, paths: readonly string[],
): Promise<readonly (string | null)[]> {
  const revisions = await invokeTauri<unknown>("read_kotlin_style_revisions", { workspaceId, generation, paths });
  if (!Array.isArray(revisions) || revisions.length !== paths.length ||
    !revisions.every(revision => revision === null || (typeof revision === "string" && /^[0-9a-f]{64}$/.test(revision)))) {
    throw new Error("Could not verify the saved Kotlin style files.");
  }
  return revisions;
}

export function readKotlinStructure(request: KotlinStructureRequest, signal?: AbortSignal): Promise<KotlinStructureResult | null> {
  return invokeKotlinEditorRead("read_refactorkit_kotlin_structure", { request }, request.path.endsWith(".kts") ? signal : undefined);
}

export function discoverKotlinEntryPoints(request: KotlinEntryPointRequest, signal: AbortSignal): Promise<KotlinEntryPointResult | null> {
  return invokeKotlinEditorRead("discover_refactorkit_kotlin_entry_points", { request }, signal);
}

export function searchKotlinWorkspaceSymbols(request: KotlinWorkspaceSymbolRequest, signal: AbortSignal): Promise<KotlinWorkspaceSymbolResult | null> {
  return invokeKotlinEditorRead("search_refactorkit_kotlin_workspace_symbols", { request }, signal);
}

export function readKotlinScriptDraftOutline(
  request: KotlinStructureRequest,
  draft: { text: string; version: number },
  signal?: AbortSignal,
): Promise<(KotlinStructureResult & { version: number }) | null> {
  return invokeKotlinEditorRead("read_refactorkit_kotlin_structure", { request, draft }, signal);
}

export function readKotlinScriptParameterHints(
  request: KotlinStructureRequest,
  parameterHintLines: KotlinParameterHintLines,
  draft: { text: string; version: number } | undefined,
  signal: AbortSignal,
): Promise<(KotlinStructureResult & { version?: number }) | null> {
  return invokeKotlinEditorRead("read_refactorkit_kotlin_structure", { request, parameterHintLines, draft }, signal);
}

export function readKotlinDraftOutline(
  request: KotlinStructureRequest,
  { text, version, companions, parameterHintLines }: {
    text: string; version: number; companions: readonly KotlinDraftOverlayDocument[];
    parameterHintLines?: KotlinParameterHintLines;
  },
  signal?: AbortSignal,
  includeReferences = false,
): Promise<(KotlinStructureResult & { version: number }) | null> {
  const draft = { text, version, companions, kind: includeReferences ? "highlighting" : "documentSymbols" };
  return invokeKotlinDraft({ request, draft, ...(parameterHintLines && { parameterHintLines }) }, signal);
}

export function readKotlinDefinition(
  request: KotlinStructureRequest, position: LanguagePosition, signal?: AbortSignal,
): Promise<KotlinDefinitionResult | null> {
  return invokeKotlinEditorRead("read_refactorkit_kotlin_definition", { request, position }, signal);
}

export function readKotlinTypeDefinition(
  request: KotlinStructureRequest, position: LanguagePosition, signal?: AbortSignal,
): Promise<KotlinDefinitionResult | null> {
  return invokeKotlinEditorRead("read_refactorkit_kotlin_definition", { request, position, typeDefinition: true }, signal);
}

export function readKotlinDraftTypeDefinition(
  request: KotlinStructureRequest,
  draft: Parameters<typeof readKotlinDraftDefinition>[1],
  signal?: AbortSignal,
): Promise<KotlinDraftDefinitionResult<"typeDefinition"> | null> {
  const { position, ...typeDefinitionDraft } = draft;
  return invokeKotlinEditorRead("read_refactorkit_kotlin_definition",
    { request, position, typeDefinition: true, typeDefinitionDraft }, signal);
}

export function readKotlinTestSource(request: KotlinTestSourceRequest): Promise<KotlinTestSourceResult> {
  return invokeKotlinWithToolchainRecovery("read_refactorkit_kotlin_test_source", { request });
}

export function readKotlinDiagnostics(request: KotlinStructureRequest, signal?: AbortSignal): Promise<KotlinDiagnosticsResult | null> {
  return invokeKotlinEditorRead("read_refactorkit_kotlin_diagnostics", { request },
    request.path.endsWith(".kts") ? signal : undefined, true);
}

export function readKotlinImplementations(
  request: KotlinStructureRequest, position: LanguagePosition, signal?: AbortSignal,
): Promise<KotlinImplementationsResult | null> {
  return invokeKotlinEditorRead("read_refactorkit_kotlin_implementations", { request, position }, signal);
}

export function readKotlinTypeHierarchy(
  request: KotlinStructureRequest, position: LanguagePosition, signal?: AbortSignal,
): Promise<KotlinTypeHierarchyResult | null> {
  return invokeKotlinEditorRead("read_refactorkit_kotlin_type_hierarchy", { request, position }, signal);
}

export function readKotlinCallHierarchy(
  request: KotlinStructureRequest, position: LanguagePosition, signal?: AbortSignal,
): Promise<KotlinCallHierarchyResult | null> {
  return invokeKotlinEditorRead("read_refactorkit_kotlin_call_hierarchy", { request, position }, signal);
}

export function readKotlinReferences(
  request: KotlinStructureRequest, position: LanguagePosition, signal?: AbortSignal,
): Promise<KotlinReferencesResult | null> {
  return invokeKotlinEditorRead("read_refactorkit_kotlin_references", { request, position }, signal);
}

export function previewKotlinRename(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
  position: LanguagePosition,
  newName: string,
  acceptExternalConsumerRisk = false,
): Promise<KotlinRenamePreview> {
  return invokeKotlinWithToolchainRecovery("preview_refactorkit_kotlin_rename", {
    request, context, position, newName, ...(acceptExternalConsumerRisk && { acceptExternalConsumerRisk }),
  });
}

export function previewKotlinOrganizeImports(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
): Promise<KotlinOrganizeImportsPreview> {
  return invokeKotlinWithToolchainRecovery("preview_refactorkit_kotlin_organize_imports", { request, context });
}

export function previewKotlinFormat(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
): Promise<KotlinFormatPreview> {
  return invokeKotlinWithToolchainRecovery("preview_refactorkit_kotlin_format", { request, context });
}

export function previewKotlinMove(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
  position: LanguagePosition,
  targetPackage: string,
  acceptExternalConsumerRisk: boolean,
): Promise<KotlinMovePreview> {
  return invokeKotlinWithToolchainRecovery("preview_refactorkit_kotlin_move", {
    request, context, position, targetPackage, acceptExternalConsumerRisk,
  });
}

export function previewKotlinSafeDelete(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
  position: LanguagePosition,
): Promise<KotlinSafeDeletePreview> {
  return invokeKotlinWithToolchainRecovery("preview_refactorkit_kotlin_safe_delete", { request, context, position });
}

export function previewKotlinExtractVariable(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
  range: LanguageRange,
  newName: string,
): Promise<KotlinExtractVariablePreview> {
  return invokeKotlinWithToolchainRecovery("preview_refactorkit_kotlin_extract_variable", { request, context, range, newName });
}

export function previewKotlinInlineVariable(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
  position: LanguagePosition,
): Promise<KotlinInlineVariablePreview> {
  return invokeKotlinWithToolchainRecovery("preview_refactorkit_kotlin_inline_variable", { request, context, position });
}

export function previewKotlinInlineMethod(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
  position: LanguagePosition,
): Promise<KotlinInlineMethodProposal | KotlinInlineMethodPreview> {
  return invokeKotlinWithToolchainRecovery("preview_refactorkit_kotlin_inline_method", { request, context, position });
}

export function readKotlinChangeSignatureParameters(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
  position: LanguagePosition,
  operation: KotlinChangeSignatureOperation,
): Promise<KotlinChangeSignatureParameters> {
  return invokeKotlinWithToolchainRecovery("read_refactorkit_kotlin_parameters", { request, context, position, operation });
}

export function previewKotlinAddParameter(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
  position: LanguagePosition,
  name: string,
  defaultArgument: number,
): Promise<KotlinAddParameterPreview> {
  return invokeKotlinWithToolchainRecovery("preview_refactorkit_kotlin_add_parameter", { request, context, position, name, defaultArgument });
}

export function previewKotlinRemoveParameter(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
  position: LanguagePosition,
  name: string,
): Promise<KotlinRemoveParameterPreview> {
  return invokeKotlinWithToolchainRecovery("preview_refactorkit_kotlin_remove_parameter", { request, context, position, name });
}

export function previewKotlinChangeReturnType(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
  position: LanguagePosition,
  targetType: "Int" | "Long" = "Long",
  acceptExternalConsumerRisk = false,
): Promise<KotlinChangeReturnTypePreview> {
  return invokeKotlinWithToolchainRecovery("preview_refactorkit_kotlin_change_return_type", {
    request, context, position, targetType, acceptExternalConsumerRisk,
  });
}

export function previewKotlinChangeParameterType(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
  position: LanguagePosition,
  name: string,
): Promise<KotlinChangeParameterTypePreview> {
  return invokeKotlinWithToolchainRecovery("preview_refactorkit_kotlin_change_parameter_type", { request, context, position, name });
}

export function previewKotlinReorderParameters(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
  position: LanguagePosition,
  order: string[],
): Promise<KotlinReorderParametersPreview> {
  return invokeKotlinWithToolchainRecovery("preview_refactorkit_kotlin_reorder_parameters", { request, context, position, order });
}

export function previewKotlinExtractMethod(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
  range: LanguageRange,
  newName: string,
): Promise<KotlinExtractMethodProposal | KotlinExtractMethodPreview> {
  return invokeKotlinWithToolchainRecovery("preview_refactorkit_kotlin_extract_method", { request, context, range, newName });
}

export function applyKotlinEdit(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
  planId: string,
): Promise<KotlinEditMutation> {
  return invokeTauri("apply_refactorkit_kotlin_edit", { request, context, planId });
}

export function rollbackKotlinEdit(
  request: KotlinStructureRequest,
  context: JavaProjectOperationContext,
  transactionId: string,
): Promise<KotlinEditMutation> {
  return invokeTauri("rollback_refactorkit_kotlin_edit", { request, context, transactionId });
}

type KotlinDiagnosticsDraft = Omit<KotlinDraftOverlayDocument, "path"> & {
  companions?: readonly KotlinDraftOverlayDocument[];
};

export function readKotlinDraftDiagnostics(
  request: KotlinStructureRequest,
  draft: KotlinDiagnosticsDraft,
): Promise<KotlinDraftDiagnosticsResult>;
export function readKotlinDraftDiagnostics(
  request: KotlinStructureRequest,
  draft: KotlinDiagnosticsDraft,
  signal: AbortSignal,
): Promise<KotlinDraftDiagnosticsResult | null>;
export function readKotlinDraftDiagnostics(
  request: KotlinStructureRequest,
  draft: KotlinDiagnosticsDraft,
  signal?: AbortSignal,
): Promise<KotlinDraftDiagnosticsResult | null> {
  return invokeKotlinDraft({ request, draft: { ...draft, kind: "diagnostics" } }, signal);
}

export function readKotlinDraftDefinition(
  request: KotlinStructureRequest,
  draft: Omit<KotlinDraftOverlayDocument, "path"> & {
    position: LanguagePosition;
    companions: readonly KotlinDraftOverlayDocument[];
  },
  signal?: AbortSignal,
): Promise<KotlinDraftDefinitionResult | null> {
  return invokeKotlinDraft({ request, draft: { ...draft, kind: "definition" } }, signal);
}

export function readKotlinDraftReferences(
  request: KotlinStructureRequest,
  draft: Parameters<typeof readKotlinDraftDefinition>[1],
  signal?: AbortSignal,
): Promise<KotlinDraftReferencesResult | null> {
  return invokeKotlinDraft({ request, draft: { ...draft, kind: "references" } }, signal);
}

export function readKotlinDraftImplementations(
  request: KotlinStructureRequest,
  draft: Parameters<typeof readKotlinDraftDefinition>[1],
  signal?: AbortSignal,
): Promise<KotlinDraftImplementationsResult | null> {
  return invokeKotlinDraft({ request, draft: { ...draft, kind: "implementations" } }, signal);
}

export function readKotlinDraftTypeHierarchy(
  request: KotlinStructureRequest,
  draft: Parameters<typeof readKotlinDraftDefinition>[1],
  signal?: AbortSignal,
): Promise<KotlinDraftTypeHierarchyResult | null> {
  return invokeKotlinDraft({ request, draft: { ...draft, kind: "typeHierarchy" } }, signal);
}

export function readKotlinDraftCallHierarchy(
  request: KotlinStructureRequest,
  draft: Parameters<typeof readKotlinDraftDefinition>[1],
  signal?: AbortSignal,
): Promise<KotlinDraftCallHierarchyResult | null> {
  return invokeKotlinDraft({ request, draft: { ...draft, kind: "callHierarchy" } }, signal);
}

export function readKotlinDraft(
  request: KotlinStructureRequest,
  draft: Omit<KotlinDraftQuery, "path"> & { formatLines?: { startLine: number; endLine: number } },
  companions?: readonly KotlinDraftOverlayDocument[],
  savedScriptAssistance?: boolean,
  signal?: AbortSignal,
): Promise<KotlinDraftResult | null> {
  const { formatLines, ...source } = draft;
  const params = { request, draft: { ...source, companions }, savedScriptAssistance,
    ...(formatLines ? { formatLines } : {}) };
  return invokeKotlinDraft(params, signal);
}

function invokeKotlinDraft<Result>(
  params: { draft: { kind: string }; request: KotlinStructureRequest } & Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Result | null> {
  if (signal?.aborted) return Promise.resolve(null);
  const allowGradleScript = params.draft.kind === "format" || params.draft.kind === "diagnostics";
  return invokeKotlinEditorRead("read_refactorkit_kotlin_draft", params, signal, allowGradleScript);
}

async function invokeKotlinWithToolchainRecovery<Result>(
  command: string, args: Record<string, unknown>,
): Promise<Result> {
  try {
    return await invokeTauri<Result>(command, args);
  } catch (error) {
    const cause = error instanceof TauriAdapterError ? error.cause : undefined;
    if (typeof cause === "object" && cause !== null && "code" in cause && "message" in cause &&
      typeof cause.message === "string") {
      if (cause.code === "kotlin.compilerSettingsRequired") throw new KotlinCompilerSettingsRequiredError(cause.message);
      if (cause.code === "kotlin.formatterSettingsRequired") throw new KotlinFormatterSettingsRequiredError(cause.message);
      if (cause.code === "kotlin.projectJdkRequired") throw new KotlinProjectJdkRequiredError(cause.message);
      if (cause.code === "kotlin.scriptToolchainRequired") throw new KotlinScriptToolchainRequiredError(cause.message);
    }
    throw error;
  }
}

async function invokeKotlinEditorRead<Result>(
  command: string,
  params: { request: KotlinStructureRequest | KotlinWorkspaceSymbolRequest | KotlinEntryPointRequest } & Record<string, unknown>,
  signal?: AbortSignal,
  allowGradleScript = false,
): Promise<Result | null> {
  const { request } = params;
  if (signal?.aborted) return null;
  const supported = !("path" in request) || request.path.endsWith(".kt")
    || (request.path.endsWith(".kts") && !request.path.endsWith(".main.kts")
      && (allowGradleScript || !request.path.endsWith(".gradle.kts")));
  const read = (args: Record<string, unknown>) => invokeKotlinWithToolchainRecovery<Result | null>(command, args);
  if (!signal || !supported) {
    return read(params);
  }

  let registered = false;
  let cancellation: Promise<void> | undefined;
  let finished = false;
  const cancel = () => {
    if (finished || !registered || !signal.aborted || cancellation) return;
    const { workspaceId, workspaceGeneration, requestId } = request;
    cancellation = invokeTauri<void>("cancel_refactorkit_kotlin_draft", {
      cancellation: { workspaceId, workspaceGeneration, requestId },
    }).catch(() => {});
  };
  const onRegistered = new Channel<null>(() => {
    registered = true;
    cancel();
  });
  signal.addEventListener("abort", cancel);
  try {
    const result = await read({ ...params, onRegistered });
    return signal.aborted ? null : result;
  } catch (error) {
    if (signal.aborted) return null;
    throw error;
  } finally {
    finished = true;
    signal.removeEventListener("abort", cancel);
    await cancellation;
  }
}

export function readKotlinCompilerSettings(): Promise<KotlinCompilerSettings | null> {
  return invokeTauri("read_kotlin_compiler_settings", {});
}

export function discoverKotlinCompiler(repository?: string): Promise<KotlinCompilerSettings> {
  return invokeTauri("discover_kotlin_compiler", { repository: repository ?? null });
}

export function saveKotlinCompilerSettings(settings: KotlinCompilerSettings | null): Promise<void> {
  return invokeTauri("save_kotlin_compiler_settings", { settings });
}
