import type {
  ApplyRefactorKitPlanRequest,
  ApplyRefactorKitPlanResult,
  DiscardRefactorKitPlanRequest,
  DiscardRefactorKitPlanResult,
  PreviewExternalJavaImportRequest,
  RefactorKitCapabilities,
  RefactorKitCommandResult,
  RefactorKitPatchPlan,
  RefactorKitStatus,
  RefactorApplyRequest,
  RefactorApplyResult,
  RefactorPreviewRequest,
  RefactorPreviewResult,
  RefactorRollbackRequest,
  RefactorRollbackResult,
  RollbackRefactorKitTransactionRequest,
  RollbackRefactorKitTransactionResult,
  SavedSnapshotDefinitionRequest,
  CSavedToolchain,
  SavedCSymbolApproval,
  SavedCSymbolRequest,
  SavedCSymbolResult,
  SavedCRenameMutation,
  SavedCRenameRequest,
  SavedCRenameReview,
  SavedSnapshotDefinitionResult,
  SavedSnapshotSemanticSessionStartRequest,
  SavedSnapshotSemanticSessionStartResult,
  SavedSnapshotSemanticSessionStopRequest,
  SavedSnapshotSemanticSessionStopResult,
  SavedSnapshotSymbolSearchRequest,
  SavedSnapshotSymbolSearchResult,
  TypeScriptDiagnosticsRequest,
  TypeScriptDiagnosticsResponse,
  TypeScriptRefactoringDescriptor,
  TypeScriptRefactoringPreviewRequest,
  TypeScriptRefactoringPreviewResult,
  RustLanguageCapabilities,
  PythonLanguageCapabilities,
  CppLanguageCapabilities,
  GenericLanguageCapabilities,
  ManagedRefactorLanguageId,
  LanguageDiagnosticsResult,
  LanguageFormatPreviewRequest,
  LanguageOrganizeImportsPreviewRequest,
  LanguageExtractPreviewRequest,
  LanguageRelocateFilePreviewRequest,
  LanguageSafeDeletePreviewRequest,
  LanguageInlinePreviewRequest,
  LanguageSignatureInspectRequest,
  LanguageSignatureInspectResult,
  LanguageChangeSignaturePreviewRequest,
  JavaAnnotationProcessorsInspectRequest,
  JavaAnnotationProcessorsInspectResult,
  JavaModernizePreviewRequest,
  LanguageRefactoringPreviewResult,
  LanguageRenamePreviewRequest,
  RustFormatPreviewRequest,
  CppFormatPreviewRequest,
  LanguageRefactoringApplyResult,
  LanguageRefactoringRollbackResult,
  LanguageNavigationRequest,
  LanguageNavigationResult,
  LanguageCallHierarchyRequest,
  LanguageCallHierarchyResult,
  LanguageDocumentSymbolsRequest,
  LanguageDocumentSymbolsResult,
  LanguageWorkspaceSymbolsRequest,
  LanguageWorkspaceSymbolsResult,
  LanguageHoverRequest,
  LanguageHoverResult,
  LanguageCompletionRequest,
  LanguageCompletionResult,
  LanguageSignatureHelpRequest,
  LanguageSignatureHelpResult,
  LanguageCodeActionsRequest,
  LanguageCodeActionsResult,
  EnterpriseWorkspaceInspectionRequest,
  EnterpriseWorkspaceInspectionResult,
  EnterpriseConfigRenamePreviewRequest,
  JavaEditorTransactionRequest,
  JavaEditorTransactionResult,
  JavaEditorRenameSelection,
  JavaEditorRenameSelectionRequest,
  MavenModuleRenamePreview,
  MavenModuleRenameApplyRequest,
  MavenModuleRenameApplyResult,
  MavenModuleRenameDiscardRequest,
  MavenModuleRenamePreviewRequest,
  MavenModuleRenameRollbackRequest,
  MavenModuleRenameRollbackResult,
} from "@ide/contracts";

/** A rollback request was refused before any source write; retry still requires full authority checks. */
export class RefactorRollbackNotStartedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RefactorRollbackNotStartedError";
  }
}

/** Provider-neutral boundary. Adapters alone translate these calls to an installed API. */
export interface RefactorKitPort {
  listTypeScriptRefactorings?(
    languageId: "typescript" | "javascript",
  ): Promise<readonly TypeScriptRefactoringDescriptor[]>;
  previewTypeScriptRefactoring?(
    request: TypeScriptRefactoringPreviewRequest,
  ): Promise<TypeScriptRefactoringPreviewResult>;
  getRustLanguageCapabilities?(): Promise<RustLanguageCapabilities>;
  getPythonLanguageCapabilities?(): Promise<PythonLanguageCapabilities>;
  getCppLanguageCapabilities?(): Promise<CppLanguageCapabilities>;
  getLanguageCapabilities?(
    languageId: ManagedRefactorLanguageId,
  ): Promise<GenericLanguageCapabilities>;
  checkLanguageDiagnostics?(
    languageId: ManagedRefactorLanguageId,
    file?: string,
    standard?: string,
  ): Promise<LanguageDiagnosticsResult>;
  previewRustFormat?(
    request: RustFormatPreviewRequest,
  ): Promise<LanguageRefactoringPreviewResult>;
  previewCppFormat?(
    request: CppFormatPreviewRequest,
  ): Promise<LanguageRefactoringPreviewResult>;
  previewLanguageFormat?(
    request: LanguageFormatPreviewRequest,
  ): Promise<LanguageRefactoringPreviewResult>;
  previewLanguageRename?(
    request: LanguageRenamePreviewRequest,
  ): Promise<LanguageRefactoringPreviewResult>;
  previewLanguageOrganizeImports?(
    request: LanguageOrganizeImportsPreviewRequest,
  ): Promise<LanguageRefactoringPreviewResult>;
  previewLanguageExtract?(
    request: LanguageExtractPreviewRequest,
  ): Promise<LanguageRefactoringPreviewResult>;
  previewLanguageRelocateFile?(
    request: LanguageRelocateFilePreviewRequest,
  ): Promise<LanguageRefactoringPreviewResult>;
  previewLanguageSafeDelete?(
    request: LanguageSafeDeletePreviewRequest,
  ): Promise<LanguageRefactoringPreviewResult>;
  previewLanguageInline?(
    request: LanguageInlinePreviewRequest,
  ): Promise<LanguageRefactoringPreviewResult>;
  inspectLanguageSignature?(
    request: LanguageSignatureInspectRequest,
  ): Promise<LanguageSignatureInspectResult>;
  previewLanguageChangeSignature?(
    request: LanguageChangeSignaturePreviewRequest,
  ): Promise<LanguageRefactoringPreviewResult>;
  inspectJavaAnnotationProcessors?(
    request?: JavaAnnotationProcessorsInspectRequest,
  ): Promise<JavaAnnotationProcessorsInspectResult>;
  previewJavaModernize?(
    request: JavaModernizePreviewRequest,
  ): Promise<LanguageRefactoringPreviewResult>;
  applyLanguageRefactoringPlan?(
    planId: string,
  ): Promise<LanguageRefactoringApplyResult>;
  discardLanguageRefactoringPlan?(planId: string): Promise<void>;
  rollbackLanguageRefactoringTransaction?(
    transactionId: string,
  ): Promise<LanguageRefactoringRollbackResult>;
  queryLanguageDefinition?(
    request: LanguageNavigationRequest,
  ): Promise<LanguageNavigationResult>;
  queryLanguageTypeDefinition?(
    request: LanguageNavigationRequest,
  ): Promise<LanguageNavigationResult>;
  queryLanguageImplementation?(
    request: LanguageNavigationRequest,
  ): Promise<LanguageNavigationResult>;
  queryLanguageReferences?(
    request: LanguageNavigationRequest,
  ): Promise<LanguageNavigationResult>;
  queryLanguageCallHierarchy?(
    request: LanguageCallHierarchyRequest,
  ): Promise<LanguageCallHierarchyResult>;
  queryLanguageDocumentSymbols?(
    request: LanguageDocumentSymbolsRequest,
  ): Promise<LanguageDocumentSymbolsResult>;
  queryLanguageWorkspaceSymbols?(
    request: LanguageWorkspaceSymbolsRequest,
  ): Promise<LanguageWorkspaceSymbolsResult>;
  queryLanguageHover?(
    request: LanguageHoverRequest,
  ): Promise<LanguageHoverResult>;
  queryLanguageCompletion?(
    request: LanguageCompletionRequest,
  ): Promise<LanguageCompletionResult>;
  queryLanguageSignatureHelp?(
    request: LanguageSignatureHelpRequest,
  ): Promise<LanguageSignatureHelpResult>;
  queryLanguageCodeActions?(
    request: LanguageCodeActionsRequest,
  ): Promise<LanguageCodeActionsResult>;
  inspectEnterpriseWorkspace?(
    request?: EnterpriseWorkspaceInspectionRequest,
  ): Promise<EnterpriseWorkspaceInspectionResult>;
  previewEnterpriseConfigRename?(
    request: EnterpriseConfigRenamePreviewRequest,
  ): Promise<LanguageRefactoringPreviewResult>;
  detectSavedCToolchain?(): Promise<Partial<CSavedToolchain>>;
  approveSavedCSymbolSession?(approval: SavedCSymbolApproval): Promise<void>;
  withdrawSavedCSymbolSession?(approvalId: string): Promise<void>;
  querySavedCSymbols?(request: SavedCSymbolRequest): Promise<SavedCSymbolResult>;
  cancelSavedCSymbolQuery?(requestId: string): Promise<void>;
  previewSavedCRename?(request: SavedCRenameRequest): Promise<SavedCRenameReview>;
  discardSavedCRename?(reviewId: string): Promise<void>;
  applySavedCRename?(reviewId: string): Promise<SavedCRenameMutation>;
  rollbackSavedCRename?(transactionId: string): Promise<SavedCRenameMutation>;
  /** Explicit editor-owned transactions; absence means unavailable. Never delegates to saved-source Apply. */
  editorTransaction?(request: JavaEditorTransactionRequest): Promise<JavaEditorTransactionResult>;
  selectJavaEditorRename?(request: JavaEditorRenameSelectionRequest): Promise<JavaEditorRenameSelection>;
  getStatus(): Promise<RefactorKitStatus>;
  getCapabilities(): Promise<RefactorKitCapabilities>;
  scan(): Promise<RefactorKitCommandResult>;
  diagnostics(request: TypeScriptDiagnosticsRequest): Promise<TypeScriptDiagnosticsResponse>;
  symbols(): Promise<RefactorKitCommandResult>;
  definition(symbol: string): Promise<RefactorKitCommandResult>;
  references(symbol: string): Promise<RefactorKitCommandResult>;
  startSavedSnapshotSemanticSession(
    request: SavedSnapshotSemanticSessionStartRequest,
  ): Promise<SavedSnapshotSemanticSessionStartResult>;
  stopSavedSnapshotSemanticSession(
    request: SavedSnapshotSemanticSessionStopRequest,
  ): Promise<SavedSnapshotSemanticSessionStopResult>;
  searchSavedSnapshotSymbols(
    request: SavedSnapshotSymbolSearchRequest,
  ): Promise<SavedSnapshotSymbolSearchResult>;
  resolveSavedSnapshotDefinition(
    request: SavedSnapshotDefinitionRequest,
  ): Promise<SavedSnapshotDefinitionResult>;
  previewExternalJavaImport(
    request: PreviewExternalJavaImportRequest,
  ): Promise<RefactorKitPatchPlan>;
  applyPlan(request: ApplyRefactorKitPlanRequest): Promise<ApplyRefactorKitPlanResult>;
  /** Adapters must reject this call when rollback is not advertised. */
  rollbackTransaction(
    request: RollbackRefactorKitTransactionRequest,
  ): Promise<RollbackRefactorKitTransactionResult>;
  discardPlan(request: DiscardRefactorKitPlanRequest): Promise<DiscardRefactorKitPlanResult>;

  // ---------------------------------------------------------------------------
  // General Java refactoring (rename / move / change-method-signature / safe-delete)
  // Provider-neutral boundary: adapters alone translate these calls to an
  // installed API. Preview is read-only and grants no apply authority; Apply
  // binds to the exact reviewed plan under explicit authority; Rollback is
  // exposed only when the provider advertises the relevant transaction class.
  // When the provider is absent, its capability metadata is unacceptable, or
  // the operation is unsupported, an adapter returns an honest unavailable /
  // unsupported outcome (refused / error status) and never fabricates a plan,
  // a successful result, or a fallback textual rewrite.
  // ---------------------------------------------------------------------------
  previewRefactoring(request: RefactorPreviewRequest): Promise<RefactorPreviewResult>;
  /** Read-only provider-owned Maven module rename preview. It grants no Apply authority. */
  previewMavenModuleRename(
    request: MavenModuleRenamePreviewRequest,
  ): Promise<MavenModuleRenamePreview>;
  discardMavenModuleRenamePreview(request: MavenModuleRenameDiscardRequest): Promise<boolean>;
  applyMavenModuleRename(
    request: MavenModuleRenameApplyRequest,
  ): Promise<MavenModuleRenameApplyResult>;
  rollbackMavenModuleRename(
    request: MavenModuleRenameRollbackRequest,
  ): Promise<MavenModuleRenameRollbackResult>;
  applyRefactoring(request: RefactorApplyRequest): Promise<RefactorApplyResult>;
  /** Adapters must reject this call when rollback is not advertised. */
  rollbackRefactoring(request: RefactorRollbackRequest): Promise<RefactorRollbackResult>;
  discardRefactoring(request: DiscardRefactorKitPlanRequest): Promise<DiscardRefactorKitPlanResult>;
}
