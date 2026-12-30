// ---------------------------------------------------------------------------
// @ide/contracts – Public API
// ---------------------------------------------------------------------------
// Re‑export all contract types from a single entry point.

export * from "./file-tree";
export * from "./workspace-file-search";
export * from "./editor";
export * from "./editor-recovery";
export * from "./terminal";
export * from "./panel";
export * from "./workspace";
export * from "./ai-agent";
export * from "./agent-terminal";
export * from "./pi-workspace-agent";
export * from "./document";
export * from "./refactorkit";
export * from "./c-symbol-query";
export * from "./domain/refactorkit-typescript-diagnostics";
export * from "./domain/refactorkit-document-symbols";
export * from "./domain/refactorkit-typescript-symbol-navigation";
export * from "./domain/xcom2-module-activation";
export * from "./domain/xcom2-module-configuration-activation";
export * from "./domain/xcom2-module-configuration-diagnostics";
export * from "./domain/xcom2-project-foundry";
export * from "./domain/xcom2-project-build-recipe";
export * from "./domain/xcom2-project-build-recipe-policy";
export * from "./domain/xcom2-native-activation-evidence";
export * from "./domain/xcom2-native-activation-evidence-policy";
export * from "./language-service";
export * from "./java-intelligence";
export * from "./java-saved-symbols";
export * from "./java-navigation";
export * from "./java-editor-diagnostics";
export * from "./java-dependency-source";
export * from "./java-platform-source";
export * from "./java-project-context";
export * from "./java-project-dependency-cycles";
export * from "./java-editor-transaction";
export * from "./java-lsp-refactoring";
export * from "./java-project-operation-context";
export * from "./java-project-text-search";
export * from "./java-context-refactoring";
export * from "./java-execution";
export * from "./polyglot-execution";
export * from "./polyglot-project-scaffold";
export * from "./key-value-database";
export * from "./key-value-inspection";
export * from "./mongodb-metadata";
export * from "./mongodb-index-catalog";
export * from "./mongodb-document-id";
export * from "./java-debugger";
export * from "./dap-debugger";
export * from "./xcom2";
export * from "./xcom2-setup";
export * from "./workspace-terminal";
export * from "./agent-conversation-history";
export * from "./database-provider";
export * from "./java-coverage";
export * from "./http-client";
export * from "./java-database";
export * from "./git-workspace";
export * from "./local-discovery";
export * from "./peer-ide";
export * from "./self-upgrade";

export * from "./java-names";
export * from "./java-entry-points";
export * from "./java-project-declaration";

export type { KotlinCompilerSettings, KotlinStructureRequest, KotlinStructureResult, KotlinEntryPoint, KotlinEntryPointRequest, KotlinEntryPointResult, KotlinWorkspaceSymbolRequest, KotlinWorkspaceSymbol, KotlinWorkspaceSymbolScope, KotlinWorkspaceSymbolResult, KotlinDefinitionResult, KotlinDependencySourceDocument, KotlinPlatformSourceDocument, KotlinTestSourceRequest, KotlinTestSourceResult, KotlinDiagnosticsResult, KotlinReferencesResult, KotlinDraftReferencesResult, KotlinDraftImplementationsResult, KotlinDraftTypeHierarchyResult, KotlinDraftCallHierarchyResult, KotlinImplementationsResult, KotlinTypeHierarchyResult, KotlinCallHierarchyResult, KotlinEditMutation, KotlinFormatPreview, KotlinMovePreview, KotlinSafeDeletePreview, KotlinExtractVariablePreview, KotlinInlineVariablePreview, KotlinInlineMethodProposal, KotlinInlineMethodPreview, KotlinExtractMethodProposal, KotlinExtractMethodPreview, KotlinChangeSignatureOperation, KotlinChangeSignatureParameters, KotlinReorderParametersPreview, KotlinAddParameterPreview, KotlinRemoveParameterPreview, KotlinChangeParameterTypePreview, KotlinChangeReturnTypePreview, KotlinEditPreview, KotlinOrganizeImportsPreview, KotlinRenamePreview, KotlinDraftDefinitionResult, KotlinDraftDiagnosticsResult, KotlinDraftOverlayDocument, KotlinDraftQuery, KotlinDraftResult } from "./kotlin-structure";
export type { KotlinCompletionSymbolKind, KotlinParameterHint, KotlinParameterHintLines } from "./kotlin-structure";
export { KotlinCompilerSettingsRequiredError, KotlinFormatterSettingsRequiredError, KotlinProjectJdkRequiredError, KotlinScriptToolchainRequiredError } from "./kotlin-structure";
