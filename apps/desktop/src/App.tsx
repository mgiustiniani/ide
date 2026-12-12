import { openSavedBlameLocation } from "./features/git-workspace/openSavedBlameLocation";
import type { EditorPoint } from "@ide/contracts";
import { isNormalizedWorkspaceRelativePath } from "@ide/web-core/editor-open-coordinator";
import { useNavigationHistoryShortcuts } from "./features/document/useNavigationHistoryShortcuts";
import { useProblemNavigation } from "./features/document/useProblemNavigation";
// ---------------------------------------------------------------------------
// apps/desktop/src/App.tsx
// Desktop app shell for the IDE. Creates store instances, view models,
// and Tauri adapters; wires them together; renders PanelLayout with
// FileTree, Editor, and Terminal.
// ---------------------------------------------------------------------------

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { BottomPanelTab, KotlinDraftAssist, PanelLayoutActivity, PanelLayoutActivityContribution, ProblemItem } from "@ide/ui";

// ── Contracts ────────────────────────────────────────────────────────────
import {
  nextDocumentViewMode,
  javaContextRefactoringOffered,
  javaMoveClassTargetModuleSelectionOffered,
  javaEditorMutationOffered,
  javaRefactoringMutationAuthorized,
  KotlinFormatterSettingsRequiredError,
  type JavaNavigationLocation,
  type JavaNavigationRequest,
  type JavaNavigationResult,
  type JavaReferenceLocation,
  type JavaReferencesResponse,
  type KotlinChangeSignatureParameters, KotlinEditPreview,
  type KotlinDraftResult,
  type KotlinEditMutation,
  type LanguageRange,
  type JavaDefinitionsResponse,
  type JavaCallHierarchyRequest,
  type JavaCallHierarchyResponse,
  type JavaRenameDocumentEdits,
  type JavaEditorWorkspaceEdit,
  type JavaLspRefactoringCapabilities,
  type JavaWorkspaceSymbol,
  type RefactorKitAffectedFile,
  type JavaSavedSourceRecoveryRequest,
  type RefactorKitStatus,
  type KotlinImplementationsResult,
  type JavaCompilerDiagnostic,
  type KotlinTypeHierarchyResult,
  type KotlinCallHierarchyResult,
} from "@ide/contracts";

// ── Store creation ──────────────────────────────────────────────────────
import { createFileTreeStore } from "@ide/web-core/state";
import { createEditorStore } from "@ide/web-core/state";
import { createPanelStore } from "@ide/web-core/state";
import { mapXcom2ModuleConfigurationDiagnosticPresentation } from "@ide/web-core";

// ── View models ─────────────────────────────────────────────────────────
import { FileTreeViewModel } from "@ide/web-core/view-models";
import { EditorViewModel } from "@ide/web-core/view-models";

// ── Adapters ─────────────────────────────────────────────────────────────
// Tauri adapter factory (desktop-only bridge to Rust commands).
import { createTauriAdapters } from "./adapters";
import { TauriEditorOpenRangeAdapter, applyKotlinEdit, readKotlinChangeSignatureParameters, previewKotlinAddParameter, previewKotlinRemoveParameter, previewKotlinChangeParameterType, previewKotlinChangeReturnType, previewKotlinReorderParameters, previewKotlinExtractMethod, previewKotlinExtractVariable, previewKotlinFormat, previewKotlinInlineMethod, previewKotlinInlineVariable, previewKotlinMove, previewKotlinOrganizeImports, previewKotlinRename, previewKotlinSafeDelete, rollbackKotlinEdit,
  discoverKotlinCompiler, readKotlinCompilerSettings, readKotlinStyleRevisions, saveKotlinCompilerSettings,
  readRefactorKitRuntimePreference, saveRefactorKitRuntimePreference,
  readKotlinDefinition, readKotlinTypeDefinition, readKotlinDraftDefinition, readKotlinDraftTypeDefinition, readKotlinDraftReferences, readKotlinDraftImplementations, readKotlinDraftTypeHierarchy, readKotlinDraftCallHierarchy, readKotlinTestSource, readKotlinDiagnostics, readKotlinDraft, readKotlinDraftDiagnostics, readKotlinImplementations, readKotlinTypeHierarchy, readKotlinCallHierarchy, readKotlinReferences, readKotlinStructure, readKotlinScriptDraftOutline, readKotlinScriptParameterHints, readKotlinDraftOutline } from "@ide/tauri-adapters";
import { TauriJavaExecutionAdapter } from "@ide/tauri-adapters/java-execution-tauri";
import { TauriJavaNavigationAdapter } from "@ide/tauri-adapters/java-navigation-tauri";
import { TauriJavaEditorDiagnosticsAdapter } from "@ide/tauri-adapters/java-editor-diagnostics-tauri";
import { TauriJavaDependencySourceAdapter } from "@ide/tauri-adapters/java-dependency-source-tauri";
import { TauriJavaPlatformSourceAdapter } from "@ide/tauri-adapters/java-platform-source-tauri";
import { TauriJavaProjectDeclarationAdapter } from "@ide/tauri-adapters/java-project-declaration-tauri";
import { TauriJavaProjectContextAdapter } from "@ide/tauri-adapters/java-project-context-tauri";
import { TauriJavaEntryPointAdapter } from "@ide/tauri-adapters/java-entry-point-tauri";
import { javaMoveClassSourceSelection } from "./features/refactorkit-java/javaMoveClassTargetModules";
import { TauriJavaProjectPathPickerAdapter } from "@ide/tauri-adapters/java-project-path-picker-tauri";
import { TauriJavaProjectScaffoldAdapter } from "@ide/tauri-adapters/java-project-scaffold-tauri";
import { TauriJavaProjectTextSearchAdapter } from "@ide/tauri-adapters/java-project-text-search-tauri";
import { useJavaNavigationController } from "./features/java/useJavaNavigationController";
import { useJavaSignatureInspection } from "./features/java/useJavaSignatureInspection";
import { JavaSignatureNotice } from "./features/java/JavaSignatureNotice";
import { useJavaEditorDiagnosticsController } from "./features/java/useJavaEditorDiagnosticsController";
import { readJavaNavigationSource } from "./features/java/javaNavigationSource";
import { useJavaDependencySourceController } from "./features/java/useJavaDependencySourceController";
import { useJavaExecutionController } from "./features/java-execution/useJavaExecutionController";
import { useJavaDebugEditorController } from "./features/java-execution/useJavaDebugEditorController";
import { useJavaSourceBreakpoints } from "./features/java-execution/useJavaSourceBreakpoints";
import { JavaExecutionPanel } from "./features/java-execution/JavaExecutionPanel";
import { javaExecutionAvailability } from "./features/java-execution/javaExecutionAvailability";
import { javaExecutionCommands } from "./features/java-execution/javaExecutionCommands";
import { useJavaExecutionShortcuts } from "./features/java-execution/useJavaExecutionShortcuts";
import {
  resolveJavaTestClassSymbol,
  resolveJavaTestFailureLine,
  resolveJavaTestReportScope,
} from "./features/java-execution/javaTestSourceNavigation";
import { useJavaTestMethodNavigation } from "./features/java-execution/useJavaTestMethodNavigation";
import { JavaStructurePanel } from "./features/java/JavaStructurePanel";
import { KotlinStructurePanel } from "./features/kotlin-structure/KotlinStructurePanel";
import { KotlinWorkspaceSymbolsPanel } from "./features/kotlin-structure/KotlinWorkspaceSymbolsPanel";
import { kotlinToolchainRecovery, type KotlinToolchainRecovery } from "./features/kotlin-structure/KotlinToolchainRecovery";
import { discoverKotlinEntryPoints, searchKotlinWorkspaceSymbols } from "@ide/tauri-adapters";
import type { KotlinWorkspaceSymbol } from "@ide/contracts";
import { KotlinSearchResultLink, kotlinUsageFilters, kotlinUsageHighlights, matchesKotlinUsageFilter, withKotlinSearchExcerpts,
  type KotlinSearchLocation, type KotlinSearchResults, type KotlinUsageFilter } from "./features/kotlin-structure/KotlinSearchResultLink";
import { useKotlinUsageNavigation } from "./features/kotlin-structure/useKotlinUsageNavigation";
import { gradleKotlinProjectDefinition, gradleKotlinProjectUsages } from "./features/kotlin-structure/gradleKotlinBuildScript";
import { matchesJvmDraftBases, matchesSavedSource } from "./features/editor/savedSource";
import { kotlinSavedContentSha256, matchesKotlinSavedDigest } from "./features/kotlin-structure/kotlinSavedSource";
import { KotlinCompilerSettingsPanel } from "./features/kotlin-structure/KotlinCompilerSettingsPanel";
import { RefactorKitRuntimeSettings } from "./features/refactorkit/RefactorKitRuntimeSettings";
import { kotlinBuildDraftMessage, kotlinDraftOverlayDocuments, noKotlinDraftCompanions, readWhileKotlinEditorCurrent, sameKotlinDraftCompanions, type KotlinDraftBuffer } from "./features/kotlin-structure/kotlinDraftOverlay";
import { captureKotlinStyleInputs, kotlinStyleDraftMessage, recordKotlinStyleChanges } from "./features/kotlin-structure/kotlinStyleInputs";
import {
  changedSavedJvmBuildInput,
  hasJvmBuildDrafts,
  jvmBuildInputsChanged,
  jvmProjectBuildInputMatcher,
} from "./features/jvmProjectBuildInputs";
import { useKotlinDiagnostics } from "./features/kotlin-structure/useKotlinDiagnostics";
import { createKotlinReadQueue } from "./features/kotlin-structure/kotlinReadQueue";
import { GitWorkspacePanel } from "./features/git-workspace/GitWorkspacePanel";
import { useGitWorkspaceController } from "./features/git-workspace/useGitWorkspaceController";
import { useJavaTestSourceAction, type OpenJavaTestSource } from "./features/java-execution/useJavaTestSourceAction";
import {
  resolveJavaTestRuntimeOwner,
  resolveKotlinTestSourceOwner,
  kotlinTestMethodName, resolveJavaTestDeclaringOwner, javaTestSourceBelongsToOwner,
  type JavaTestSourceOwner,
} from "./features/java-execution/javaTestSourceOwnership";
import { javaCoverageSourcePaths } from "./features/java-execution/javaCoverageSourcePaths";
import { useDesktopEditorController } from "./features/editor/useDesktopEditorController";
import { useEditorCommandController } from "./features/editor/useEditorCommandController";
import { useEditorCloseGuard } from "./features/editor/useEditorCloseGuard";
import { useEditorDiskComparisonController } from "./features/editor/useEditorDiskComparisonController";
import { EditorDiskComparisonDialog } from "./features/editor/EditorDiskComparisonDialog";
import { KotlinEditDialog, type KotlinSignatureChange } from "./features/kotlin/KotlinEditDialog";
import { kotlinCheckedReturnTypeOffered, kotlinReviewOffered, kotlinReviewRuntimeIdentity } from "./features/kotlin/kotlinReviewCapabilities";
import { kotlinSourceRootForDirectory, kotlinSourceSetKindForFile } from "./features/kotlin/kotlinSourceRootForDirectory";
import { kotlinTestTemplateFrameworks } from "./features/kotlin/kotlinTestTemplateFrameworks";
import { TauriEditorRecoveryAdapter } from "@ide/tauri-adapters/editor-recovery-tauri";
import { useEditorRecoveryController } from "./features/editor/useEditorRecoveryController";
import { EditorRecoveryPanel } from "./features/editor/EditorRecoveryPanel";
import { useEditorExternalChangeMonitor } from "./features/editor/useEditorExternalChangeMonitor";
import { EditorBackgroundDiskChanges } from "./features/editor/EditorBackgroundDiskChanges";
import { useFileExplorerController } from "./features/editor/useFileExplorerController";
import { useDocumentNavigationController } from "./features/document/useDocumentNavigationController";
import { useDesktopShellController } from "./features/shell/useDesktopShellController";
import {
  useSettingsController,
  useSettingsOpenCoordinator,
} from "./features/shell/useSettingsController";
import { useWorkspaceEditorPreferences } from "./features/shell/useWorkspaceEditorPreferences";
import { useTerminalController } from "./features/terminal/useTerminalController";
import { workspaceTerminalCommands } from "./features/terminal/workspaceTerminalCommands";
import { createWorkspaceFileUri, useJavaLanguageController } from "./features/java/useJavaLanguageController";
import { useJavaLanguageServerRuntimePreference } from "./features/java/useJavaLanguageServerRuntimePreference";
import { queryJavaPositionAtCursor } from "./features/java/queryJavaPositionAtCursor";
import {
  useJavaProjectTextSearchShortcut,
  useJavaWorkspaceSymbolSearchShortcut,
} from "./features/java/useJavaWorkspaceSymbolSearchShortcut";
import { useAiAgentController } from "./features/ai-agent/useAiAgentController";
import { AgentWorkbench } from "./features/agent-workbench/AgentWorkbench";
import { WorkspaceTerminalHarnessLauncher } from "@ide/web-core/terminal/WorkspaceTerminalHarnessLauncher";
import { PiWorkspaceAgentActivity } from "./features/pi-workspace-agent/PiWorkspaceAgentActivity";
import { useDetachedAgentNavigation } from "./features/pi-workspace-agent/useDetachedAgentNavigation";
import { TauriDetachedAgentNavigationAdapter } from "@ide/tauri-adapters/detached-agent-navigation-tauri";
import { createDesktopChangesReview } from "./composition/createDesktopChangesReview";
import {
  REFACTOR_KIT_IMPORT_UNAVAILABLE,
  useRefactorKitImportController,
} from "./features/refactorkit-import/useRefactorKitImportController";
import {
  JAVA_REFACTORING_STALE_CONTEXT,
  useJavaRefactoringController,
} from "./features/refactorkit-java/useJavaRefactoringController";
import { useJavaFileActions } from "./features/refactorkit-java/useJavaFileActions";
import { JavaRefactoringPreviewDialog } from "./features/refactorkit-java/JavaRefactoringPreviewDialog";
import {
  JavaLspRefactoringDialog,
  type JavaLspRefactoringIntent,
} from "./features/refactorkit-java/JavaLspRefactoringDialog";
import {
  applicableJavaRefactoringOperations,
  availableJavaRefactoringOperations,
} from "./features/refactorkit-java/javaRefactoringAvailability";
import { useJavaTransactionRecoveryController } from "./features/refactorkit-java/useJavaTransactionRecoveryController";
import { JavaTransactionRecoveryDialog } from "./features/refactorkit-java/JavaTransactionRecoveryDialog";
import { reconcileRefactoringEditor } from "./features/editor/reconcileRefactoringEditor";
import { reconcileEditorRefactoring } from "./features/editor/reconcileEditorRefactoring";
import { useRefactorKitStatusController } from "./features/refactorkit-status/useRefactorKitStatusController";
import {
  useRefactorKitDiagnosticsController,
  type TypeScriptDiagnosticsEditorDocument,
} from "./features/refactorkit-status/useRefactorKitDiagnosticsController";
import { useRefactorKitSymbolNavigationController } from "./features/refactorkit-symbol-navigation/useRefactorKitSymbolNavigationController";
import { useJavaProjectModelController } from "./features/refactorkit-java-project-model/useJavaProjectModelController";
import {
  JavaProjectModelPanel,
  type JavaProjectModelTypeOperation,
} from "./features/refactorkit-java-project-model/JavaProjectModelPanel";
import type { MavenModuleRenameTransaction } from "./features/refactorkit-java-project-model/MavenModuleRenamePreview";
import { javaPackageMoveCommandForActiveFile } from "./features/refactorkit-java-project-model/javaPackageMoveCommand";
import { javaClassMoveCommandsForActiveFile } from "./features/refactorkit-java-project-model/javaClassMoveCommands";
import type {
  JavaProjectModelClass,
  JavaProjectModelPackage,
  JavaProjectModelSymbol,
} from "./features/refactorkit-java-project-model/useJavaProjectModelController";
import { projectSyncNotice, useJavaProjectContextController } from "./features/refactorkit-java-project-model/useJavaProjectContextController";
import { javaProjectContextCommands } from "./features/refactorkit-java-project-model/javaProjectContextCommands";
import { javaSourceRootTargetPath } from "./features/refactorkit-java-project-model/javaSourceRootTargetPath";
import {
  javaSourceRootWorkspacePath,
  javaTypeProjectContextForDirectory,
} from "./features/refactorkit-java-project-model/javaTypeProjectContext";
import { useJavaProjectTextSearchController } from "./features/refactorkit-java-project-model/useJavaProjectTextSearchController";
import {
  useWorkspaceController,
  type WorkspaceControllerCollaborators,
} from "./features/workspace/useWorkspaceController";
import { WorkspaceFileQuickOpenDialog } from "./features/workspace/WorkspaceFileQuickOpenDialog";
import {
  SearchEverywhereDialog,
  type SearchEverywhereTarget,
} from "./features/workspace/SearchEverywhereDialog";
import { useXcom2ModuleActivationController } from "./features/xcom2-module-activation/useXcom2ModuleActivationController";
import { useXcom2ProjectBuildRecipeController } from "./features/xcom2-project-build-recipe/useXcom2ProjectBuildRecipeController";
import {
  useXcom2SetupController,
  type Xcom2SetupEventSources,
} from "./features/xcom2-setup/useXcom2SetupController";
import {
  useXcom2ProjectFoundryController,
  type ProjectFoundryComposition,
} from "./features/xcom2-project-foundry/useXcom2ProjectFoundryController";

// ── UI Components ────────────────────────────────────────────────────────
import { PanelLayout } from "@ide/ui";
import { CommandPalette, javaReviewPaletteCommands, type CommandPaletteCommand } from "@ide/ui";
import { LeftSidebar } from "@ide/ui";
import { BottomPanel } from "@ide/ui";
import { FileTree } from "@ide/ui";
import { WorkspaceExplorer } from "@ide/ui";
import { Editor, type JavaEditorKotlinRenameActions, type JavaKotlinReviewKind } from "@ide/ui";
import { DocumentPreviewPanel } from "@ide/ui";
import { WorkspaceTerminalPanel } from "./features/terminal/WorkspaceTerminalPanel";
import { HttpClientFeature } from "./features/http-client/HttpClientFeature";
import { TauriHttpClientAdapter } from "@ide/tauri-adapters/http-client-tauri";
import { JavaDatabaseFeature } from "./features/java-database/JavaDatabaseFeature";
import { jdbcDatabaseProvider } from "./features/java-database/jdbcDatabaseProvider";
import { DatabaseWorkbench } from "./features/database/DatabaseWorkbench";
import { LocalKeyBrowser } from "./features/database/LocalKeyBrowser";
import { localKeyValueProvider } from "./features/database/localKeyValueProvider";
import { DatabaseProviderCatalog } from "@ide/web-core/database/DatabaseProviderCatalog";
import { DatabaseTransitionGuard } from "@ide/web-core/database/DatabaseTransitionGuard";
import { TauriJavaDatabaseAdapter } from "@ide/tauri-adapters/java-database-tauri";
import { TauriKeyValueDatabaseAdapter } from "@ide/tauri-adapters/key-value-database-tauri";
import { SettingsPanel } from "@ide/ui";
import { Icon } from "@ide/ui";
import { ProblemsPanel } from "@ide/ui";
import { ExternalJavaImportPreviewDialog } from "@ide/ui";
import { JavaIntelligencePanel } from "@ide/ui";
import { SemanticSymbolSearchPanel } from "@ide/ui";
import { Xcom2ProjectRecognitionPanel } from "@ide/ui";
import { Xcom2ProjectFoundryDialog } from "@ide/ui";

// ── Store hooks ──────────────────────────────────────────────────────────
// Zustand stores are created once and exposed as singletons for the app.
// Components subscribe via the generated hook selectors below.

// Create singleton stores (called once at module scope).
const fileTreeStore = createFileTreeStore();
const editorStore = createEditorStore();
const panelStore = createPanelStore();

const NO_ACTIVITY_CONTRIBUTIONS = Object.freeze(
  [] as readonly Readonly<PanelLayoutActivityContribution>[],
);

// Create singleton adapters.
const {
  gitWorkspaceAdapter,
  fileTreeAdapter,
  editorAdapter,
  terminalAdapter,
  aiAgentAdapter,
  piWorkspaceAgentAdapter,
  workspaceAdapter,
  clipboardAdapter,
  refactorKitAdapter,
  languageSessionAdapter,
  documentSyncAdapter,
  javaIntelligenceAdapter,
  javaLspRefactoringAdapter,
  xcom2SetupAdapter,
  xcom2SetupMonitorAdapter,
  xcom2NativeActivationEvidenceAdapter,
  xcom2ProjectBuildRecipeInspectionAdapter,
} = createTauriAdapters();

const xcom2SetupEventSources: Xcom2SetupEventSources = {
  subscribeMonitor: (listener) => xcom2SetupMonitorAdapter.subscribe(listener),
  subscribeTransactions: (listener) => xcom2SetupAdapter.subscribe({}, listener),
};

// Create singleton view models.
const fileTreeViewModel = new FileTreeViewModel(fileTreeStore.getState, fileTreeAdapter);
const editorViewModel = new EditorViewModel(editorStore.getState, editorAdapter);
const javaExecutionAdapter = new TauriJavaExecutionAdapter();
const detachedAgentNavigationAdapter = new TauriDetachedAgentNavigationAdapter();
const javaNavigationAdapter = new TauriJavaNavigationAdapter();
const javaEditorDiagnosticsAdapter = new TauriJavaEditorDiagnosticsAdapter();
const javaDependencySourceAdapter = new TauriJavaDependencySourceAdapter();
const javaPlatformSourceAdapter = new TauriJavaPlatformSourceAdapter();
const javaEntryPointAdapter = new TauriJavaEntryPointAdapter();
const javaProjectDeclarationAdapter = new TauriJavaProjectDeclarationAdapter();
const javaProjectContextAdapter = new TauriJavaProjectContextAdapter();
const javaProjectPathPickerAdapter = new TauriJavaProjectPathPickerAdapter();
const javaProjectScaffoldAdapter = new TauriJavaProjectScaffoldAdapter();
const javaProjectTextSearchAdapter = new TauriJavaProjectTextSearchAdapter();
const httpClientAdapter = new TauriHttpClientAdapter();
const javaDatabaseAdapter = new TauriJavaDatabaseAdapter();
const localKeyValueAdapter = new TauriKeyValueDatabaseAdapter();
const databaseProviderCatalog = new DatabaseProviderCatalog([jdbcDatabaseProvider, localKeyValueProvider]);
const editorRecoveryAdapter = new TauriEditorRecoveryAdapter();

function applyJavaSemanticEditsToOpenBuffers(
  edits: readonly JavaRenameDocumentEdits[],
  capturedDocuments: ReadonlyMap<string, { uri: string; version: number; text: string }>,
): boolean {
  if (!edits.length) return true;
  const buffers = editorViewModel.beginEditorTransaction();
  try {
    const currentDocuments = new Map(
      buffers.documents.map((document) => [document.path, document]),
    );
    const documentChanges: JavaEditorWorkspaceEdit["documentChanges"] = [];
    for (const entry of edits) {
      const captured = capturedDocuments.get(entry.document.path);
      const current = currentDocuments.get(entry.document.path);
      if (
        !captured ||
        !current ||
        captured.uri !== entry.document.uri ||
        captured.version !== entry.document.version ||
        current.text !== captured.text
      )
        return false;
      documentChanges.push({
        kind: "edit",
        path: current.path,
        version: current.version,
        edits: entry.edits,
      });
    }
    const staged = buffers.stage({ documentChanges });
    buffers.commit(staged);
    return true;
  } finally {
    buffers.release();
  }
}

// ── Hook wrappers ────────────────────────────────────────────────────────

/**
 * Hook that subscribes to file-tree store state.
 * Re-renders the component when relevant state changes.
 */
function useFileTreeState() {
  const rootNodes = fileTreeStore((s) => s.rootNodes);
  const expandedPaths = fileTreeStore((s) => s.expandedPaths);
  const selectedFilePath = fileTreeStore((s) => s.selectedFilePath);
  const isLoading = fileTreeStore((s) => s.isLoading);

  return { rootNodes, expandedPaths, selectedFilePath, isLoading };
}

/**
 * Hook that subscribes to editor store state.
 */
function useEditorState() {
  const activeFilePath = editorStore((s) => s.activeFilePath);
  const tabs = editorStore((s) => s.tabs);
  const contents = editorStore((s) => s.contents);
  const openFiles = editorStore((s) => s.openFiles);

  return { activeFilePath, tabs, contents, openFiles };
}

/**
 * Hook that subscribes to panel layout store state.
 */
function usePanelState() {
  const layout = panelStore((s) => s.layout);
  return { layout };
}

function useTypeScriptDiagnosticsDocument(
  filePath: string | null,
  language: string,
  content: string,
): Readonly<TypeScriptDiagnosticsEditorDocument> | null {
  const versionsRef = useRef(
    new Map<string, { readonly content: string; readonly version: number }>(),
  );
  return useMemo(() => {
    if (
      !filePath ||
      (language.toLowerCase() !== "typescript" && !/\.(?:cts|mts|tsx?)$/iu.test(filePath))
    ) {
      return null;
    }
    const previous = versionsRef.current.get(filePath);
    const version = previous ? previous.version + (previous.content === content ? 0 : 1) : 1;
    versionsRef.current.set(filePath, { content, version });
    return Object.freeze({ path: filePath, version, content });
  }, [content, filePath, language]);
}

// ── App Component ────────────────────────────────────────────────────────

export interface AppProps {
  readonly projectFoundry?: ProjectFoundryComposition;
}

export type { ProjectFoundryComposition } from "./features/xcom2-project-foundry/useXcom2ProjectFoundryController";

const kotlinSearchLabels = {
  usages: { panel: "Kotlin Usages", command: "Find Usages", subject: "usages" },
  implementations: { panel: "Kotlin Implementations", command: "Find Implementations", subject: "implementations" },
  "type-hierarchy": { panel: "Kotlin Type Hierarchy", command: "Show Type Hierarchy", subject: "the type hierarchy" },
  "call-hierarchy": { panel: "Kotlin Call Hierarchy", command: "Show Call Hierarchy", subject: "the call hierarchy" },
};
type KotlinSearchKind = keyof typeof kotlinSearchLabels;
type KotlinNavigationRecovery = KotlinToolchainRecovery | "project-sync";
const gradleUsagesBuildInputsChanged = "Gradle build inputs changed. Evaluate Gradle before finding project usages.";
type KotlinNavigationKind = "definition" | "typeDefinition" | KotlinSearchKind;

const kotlinJavaDraftNavigationMessage = (command: string) =>
  `RefactorKit does not support ${command} for Kotlin with unsaved Java files. Save or discard the open drafts, then retry.`;
const kotlinReviewLabels = {
  renameSymbol: { title: "Review Kotlin Rename", action: "Kotlin rename", undo: "Undo Kotlin Rename" },
  moveDeclaration: { title: "Review Kotlin Move", action: "Kotlin move", undo: "Undo Kotlin Move" },
  safeDelete: { title: "Review Kotlin Safe Delete", action: "Kotlin deletion", undo: "Undo Kotlin Safe Delete" },
  extractVariable: { title: "Review Kotlin Extract Variable", action: "Kotlin variable extraction", undo: "Undo Kotlin Extract Variable" },
  extractMethod: { title: "Review Kotlin Extract Method", action: "Kotlin method extraction", undo: "Undo Kotlin Extract Method" },
  inlineVariable: { title: "Review Kotlin Inline Variable", action: "Kotlin variable inlining", undo: "Undo Kotlin Inline Variable" },
  "changeSignature.changeReturnType": { title: "Review Kotlin Return Type", action: "Kotlin return type change", undo: "Undo Kotlin Return Type Change" },
  "changeSignature.changeParameterType": { title: "Review Kotlin Parameter Type", action: "Kotlin parameter type change", undo: "Undo Kotlin Parameter Type Change" },
  "changeSignature.removeParameter": { title: "Review Kotlin Remove Parameter", action: "Kotlin parameter removal", undo: "Undo Kotlin Remove Parameter" },
  "changeSignature.addParameter": { title: "Review Kotlin Add Parameter", action: "Kotlin parameter addition", undo: "Undo Kotlin Add Parameter" },
  "changeSignature.reorderParameters": { title: "Review Kotlin Parameter Order", action: "Kotlin parameter reorder", undo: "Undo Kotlin Parameter Reorder" },
  inlineMethod: { title: "Review Kotlin Inline Method", action: "Kotlin method inlining", undo: "Undo Kotlin Inline Method" },
  organizeImports: { title: "Review Kotlin Imports", action: "Kotlin import organization", undo: "Undo Kotlin Import Organization" },
  formatFile: { title: "Review Kotlin Formatting", action: "Kotlin formatting", undo: "Undo Kotlin Formatting" },
} as const;

const kotlinToolbarReviews = [
  "organizeImports",
  "formatFile",
  "moveDeclaration",
  "safeDelete",
  "changeSignature.changeReturnType",
  "changeSignature.changeParameterType",
  "changeSignature.removeParameter",
  "changeSignature.addParameter",
  "changeSignature.reorderParameters",
] as const;

const kotlinSavedSourceChanged = "The saved Kotlin source changed. Reload the file before trying again.";
const kotlinDraftBaseChanged = "The saved base of this Kotlin draft changed. Review the file on disk and run the command again.";
const kotlinCompanionBaseChanged = "A saved file used by this Kotlin draft changed or could not be read. Review the files on disk and run the command again.";
const kotlinEditSourceChanged = "The saved Kotlin source changed or could not be read. Review the file on disk before trying this edit again.";
const loadSavedKotlinSource = (path: string) => editorAdapter.readPreviewContent(path);
const matchesSavedNavigationFile = (path: string, text: string) =>
  matchesSavedSource(loadSavedKotlinSource, path, text);
const hasKotlinProjectDraft = (prefix: string, suffix: ".kt" | ".java") =>
  editorStore.getState().tabs.some(tab =>
    tab.isDirty && tab.filePath.startsWith(prefix) && tab.filePath.endsWith(suffix));
const kotlinScriptUsageSubjects = {
  "same-script-kotlin-direct-calls": "direct calls",
  "same-script-kotlin-property-accesses": "property accesses",
  "same-script-kotlin-parameter-references": "parameter references",
  "same-script-kotlin-type-references": "type references",
} as const;
type KotlinScriptNavigationKind = "definition" | "document-symbols" | KotlinSearchKind;
type KotlinEditTarget =
  | { operation: "renameSymbol" | "moveDeclaration" | "safeDelete" | "inlineVariable" | "inlineMethod" | "changeSignature.reorderParameters" | "changeSignature.addParameter" | "changeSignature.removeParameter" | "changeSignature.changeParameterType" | "changeSignature.changeReturnType"; position: { line: number; column: number } }
  | { operation: "extractVariable" | "extractMethod"; range: LanguageRange }
  | { operation: "organizeImports" | "formatFile" };
type KotlinNavigationTarget = { kind: "document-symbols" } | { kind: "project-symbols" } | { kind: "diagnostics" } |
  { kind: "edit-review"; path: string; edit: KotlinEditTarget } |
  { kind: KotlinNavigationKind; path: string; position: { line: number; column: number } };
type KotlinNavigationRequest = {
  controller: AbortController;
  projectRevision?: number;
  runtimeIsCurrent?(): boolean;
};
const kotlinScriptNavigationFeatures: Record<KotlinScriptNavigationKind, readonly [saved: string, draft: string]> = {
  definition: ["standaloneSavedDefinition", "standaloneDraftDefinition"],
  "document-symbols": ["standaloneSavedOutline", "standaloneDraftOutline"],
  usages: ["standaloneSavedReferences", "standaloneDraftReferences"],
  implementations: ["standaloneSavedImplementations", "standaloneDraftImplementations"],
  "type-hierarchy": ["standaloneSavedTypeHierarchy", "standaloneDraftTypeHierarchy"],
  "call-hierarchy": ["standaloneSavedCallHierarchy", "standaloneDraftCallHierarchy"],
};
const isStandaloneKotlinScript = (path: string) => path.endsWith(".kts") && !/\.(?:gradle|main)\.kts$/u.test(path);
const kotlinTestMainUsagesCoverage = "Includes Kotlin usages in this module’s production and test sources.";

function kotlinImplementationSearchMessage(result: KotlinImplementationsResult, scope = "this Kotlin source set") {
  const shown = result.implementations.length;
  const noun = shown === 1 ? "implementation" : "implementations";
  return result.scopeComplete
    ? `${shown === 0 ? "No" : shown} direct ${noun} of ${result.rootName} in ${scope}.`
    : `Showing ${shown} direct ${noun} of ${result.rootName}. Results are incomplete in ${scope}.`;
}

function kotlinTypeHierarchyPresentation(result: KotlinTypeHierarchyResult, scope = "this Kotlin source set") {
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

function kotlinCallHierarchyPresentation(result: KotlinCallHierarchyResult, scope = "this Kotlin source set") {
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

export function App({ projectFoundry }: AppProps = {}): JSX.Element {
  // Subscribe to stores.
  const fileTreeState = useFileTreeState();
  const editorState = useEditorState();
  const activeCursorPosition = editorStore((state) =>
    editorState.activeFilePath
      ? (state.cursorPositions?.[editorState.activeFilePath] ?? null)
      : null,
  );
  const panelState = usePanelState();
  const [databaseTransitionGuard] = useState(() => new DatabaseTransitionGuard(databaseProviderCatalog));
  const gitTransitionBlockReasonRef = useRef<string | null>(null);
  const onGitTransitionBlockReason = useCallback((reason: string | null) => { gitTransitionBlockReasonRef.current = reason; }, []);
  const onDatabaseTransitionBlockReason = useMemo(
    () => databaseTransitionGuard.reporter(jdbcDatabaseProvider.id), [databaseTransitionGuard],
  );
  const workspaceCollaboratorsRef = useRef<WorkspaceControllerCollaborators | null>(null);
  const [activeActivity, setActiveActivity] = useState<PanelLayoutActivity>("explorer");
  const [directoryToReveal, setDirectoryToReveal] = useState<{
    path: string; workspaceId: string; generation: number;
  } | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [workspaceFileQuickOpen, setWorkspaceFileQuickOpen] = useState(false);
  const [searchEverywhereOpen, setSearchEverywhereOpen] = useState(false);
  const [javaWorkspaceSymbolSearchFocus, setJavaWorkspaceSymbolSearchFocus] = useState(0);
  const [javaProjectTextSearchFocus, setJavaProjectTextSearchFocus] = useState(0);
  const [javaReferencesQueryFocus, setJavaReferencesQueryFocus] = useState(0);
  const [javaProjectNavigationStatus, setJavaProjectNavigationStatus] = useState<string | null>(
    null,
  );
  const [javaLspCapabilities, setJavaLspCapabilities] =
    useState<JavaLspRefactoringCapabilities | null>(null);
  const [javaLspIntent, setJavaLspIntent] = useState<JavaLspRefactoringIntent | null>(null);
  const [javaProjectWriting, setJavaProjectWriting] = useState(false);
  const [gitSourceWriting, setGitSourceWriting] = useState(false);
  const gitSourceWritingRef = useRef(false);
  const [documentViewMode, setDocumentViewMode] = useState<
    "split" | "preview-only" | "editor-only"
  >("split");
  const javaPositionRequestSequence = useRef(0);
  const javaDefinitionsCancellationRef = useRef<string | null>(null);
  const javaDefinitionSourceGuard = useRef<((afterOpen: boolean) => boolean) | null>(null);
  const javaCallHierarchyCancellationRef = useRef<string | null>(null);
  const settings = useSettingsController();
  const projectFoundryController = useXcom2ProjectFoundryController(projectFoundry);

  const openJavaWorkspaceSymbolSearch = useCallback(() => {
    panelStore.getState().setVisibility("leftSidebar", true);
    setActiveActivity("java-intelligence");
    setJavaWorkspaceSymbolSearchFocus((request) => request + 1);
  }, []);
  const openJavaProjectTextSearch = useCallback(() => {
    panelStore.getState().setVisibility("leftSidebar", true);
    setActiveActivity("java-project-model");
    setJavaProjectTextSearchFocus((request) => request + 1);
  }, []);
  const openJavaExecution = () => {
    panelStore.getState().setVisibility("leftSidebar", true);
    setActiveActivity("java-execution");
  };
  const openSearchEverywhere = useCallback(() => setSearchEverywhereOpen(true), []);
  useJavaWorkspaceSymbolSearchShortcut(openJavaWorkspaceSymbolSearch);
  useJavaProjectTextSearchShortcut(openJavaProjectTextSearch);
  const handleJavaProjectTextSearchFocusHandled = useCallback((request: number) => {
    setJavaProjectTextSearchFocus((current) => (current === request ? 0 : current));
  }, []);

  const refactorKitStatus = useRefactorKitStatusController({
    refactorKit: refactorKitAdapter,
    deferWorkspaceActivation: true,
  });
  const kotlinReviewRuntime = useMemo(
    () => kotlinReviewRuntimeIdentity(refactorKitStatus.capabilities),
    [refactorKitStatus.capabilities],
  );
  const currentKotlinReviewRuntime = useRef({ identity: kotlinReviewRuntime, capabilities: refactorKitStatus.capabilities });
  currentKotlinReviewRuntime.current = { identity: kotlinReviewRuntime, capabilities: refactorKitStatus.capabilities };
  const xcom2ModuleActivation = useXcom2ModuleActivationController({
    nativeEvidence: xcom2NativeActivationEvidenceAdapter,
  });
  const xcom2BuildRecipeCurrentModule = useMemo(() => {
    const project = xcom2ModuleActivation.projectSnapshot;
    const [currentModule] = xcom2ModuleActivation.activeProjectDecisions;
    if (!project || !currentModule || xcom2ModuleActivation.activeProjectDecisions.length !== 1) {
      return null;
    }
    return Object.freeze({
      workspaceId: project.workspaceId,
      workspaceGeneration: project.workspaceGeneration,
      moduleRoot: currentModule.moduleRoot,
    });
  }, [xcom2ModuleActivation.activeProjectDecisions, xcom2ModuleActivation.projectSnapshot]);
  const xcom2ProjectBuildRecipe = useXcom2ProjectBuildRecipeController({
    inspection: xcom2ProjectBuildRecipeInspectionAdapter,
    currentModule: xcom2BuildRecipeCurrentModule,
    authorizeInspection: xcom2ModuleActivation.authorizeBuildRecipeInspection,
  });
  const workspace = useWorkspaceController({
    workspace: workspaceAdapter,
    collaboratorsRef: workspaceCollaboratorsRef,
  });
  const workspaceStateRef = useRef(workspace);
  workspaceStateRef.current = workspace;
  const {
    workspaceInfo,
    workspaceRegistry,
    isLoading: isWorkspaceLoading,
    switchingWorkspaceId,
    error: workspaceError,
    refresh: loadWorkspaceMetadata,
    refreshWorkspace: handleRefreshWorkspace,
    switchWorkspace: handleSwitchWorkspace,
  } = workspace;
  const workspaceEditorPreferences = useWorkspaceEditorPreferences(workspace.currentWorkspaceId);
  const javaLanguageServerRuntimePreference = useJavaLanguageServerRuntimePreference();

  const aiAgent = useAiAgentController({
    aiAgent: aiAgentAdapter,
    workspaceInfo,
    isWorkspaceLoading,
    deferWorkspaceActivation: true,
    projectSessionMessages: false,
    projectRunTraceActivities: false,
  });
  const {
    settings: aiAgentSettings,
    status: aiAgentStatus,
    workspaceCollaborator: aiAgentWorkspaceCollaborator,
    loadConfiguration: loadAiAgentConfiguration,
    loadCommands: loadAiAgentCommands,
    refreshStatus: handleRefreshAiAgentStatus,
    saveSettings: handleSaveAiAgentSettings,
    installPiAgent: handleInstallPiAgent,
  } = aiAgent;

  const desktopEditorController = useDesktopEditorController({
    editorViewModel,
    fileTreeViewModel,
    editorState,
    getEditorState: editorStore.getState,
    getWorkspaceContext: workspace.getContext,
    clearFileTreeSelection: () => fileTreeStore.getState().setSelectedFilePath(null),
    resetEditorBuffers: () => {
      for (const openFile of [...editorStore.getState().openFiles]) {
        editorStore.getState().closeFile(openFile.filePath);
      }
    },
    deferSessionRestore: true,
  });
  const getWorkspaceContext = workspace.getContext;
  const openFileProgrammatically = desktopEditorController.openFileProgrammatically;
  const searchWorkspaceFiles = useCallback(
    async (query: string, generation: number) => {
      const before = getWorkspaceContext();
      if (!before.workspaceId || before.generation !== generation || before.isSwitching) {
        throw new Error("The workspace changed before file search.");
      }
      const result = await fileTreeAdapter.searchFiles(query);
      const after = getWorkspaceContext();
      if (
        !after.workspaceId ||
        after.generation !== generation ||
        after.isSwitching ||
        after.workspaceId !== before.workspaceId
      )
        throw new Error("The workspace changed while searching files. Try again.");
      return result;
    },
    [getWorkspaceContext],
  );
  const documentNavigationRef = useRef<ReturnType<typeof useDocumentNavigationController> | null>(null);
  /** Ready/opening/error presentation comes from the desktop editor controller. */
  const {
    diagnostic: editorDiagnostic,
    reconcileBufferRenames: reconcileOpenedBufferRenames,
    readyActiveFilePath: activeFilePath,
    activeContent,
    activeLanguage,
    editorFilePath,
    isEditorLoading: isEditorOpening,
  } = desktopEditorController;
  const reconcileBufferRenames = useCallback((changes: readonly { oldPath: string; path: string }[]) => {
    reconcileOpenedBufferRenames(changes);
    documentNavigationRef.current?.reconcileHistoryRenames(changes);
  }, [reconcileOpenedBufferRenames]);

  const readyActiveDocument = useMemo(
    () => (activeFilePath ? { path: activeFilePath, text: activeContent } : null),
    [activeContent, activeFilePath],
  );
  const typeScriptDiagnosticsDocument = useTypeScriptDiagnosticsDocument(
    activeFilePath,
    activeLanguage,
    activeContent,
  );
  const javaProjectContext = useJavaProjectContextController({
    port: javaProjectContextAdapter,
    workspaceId: workspace.currentWorkspaceId,
    generation: workspace.generation,
    supportsProviderQualifiedSourceAssociation:
      refactorKitStatus.capabilities?.methods?.some(
        (method) =>
          method.requiresProject &&
          !method.writesWorkspace &&
          method.features?.providerQualifiedSourceAssociation === true &&
          ((method.name === "project.context" && method.features.typedSchemaV3 === true) ||
            (method.name === "project.context.v5" && method.features.typedSchemaV5 === true) ||
            (method.name === "project.context.v6" && method.features.typedSchemaV6 === true) ||
            (method.name === "project.context.v7" && method.features.typedSchemaV7 === true)),
      ) ?? false,
    supportsJavaProjectContextV7:
      refactorKitStatus.capabilities?.methods?.some(
        (method) =>
          method.name === "project.context.v7" &&
          method.requiresProject &&
          !method.writesWorkspace &&
          method.features?.typedSchemaV7 === true &&
          method.features.providerQualifiedSourceAssociation === true,
      ) ?? false,
    supportsAggregateGradleCompositeIdentity:
      refactorKitStatus.capabilities?.methods?.some(
        (method) =>
          method.name === "project.context.aggregate" &&
          method.requiresProject &&
          !method.writesWorkspace &&
          method.features?.typedSchemaV3 === true &&
          method.features.aggregateGradleCompositeBuildIdentity === true &&
          method.features.requiresExplicitGradleSync === true &&
          method.features.snapshotBound === true &&
          method.features.readOnly === true,
      ) ?? false,
    getWorkspaceContext: workspace.getContext,
    isGitSourceWriteInProgress: () => gitSourceWritingRef.current,
    subscribeEditor: editorStore.subscribe,
    pendingEditorSaveCompletion: () => editorViewModel.pendingSaveCompletion(),
    canRefreshSourceContext: () => {
      if (javaWritesInProgressRef.current) return false;
      try { editorViewModel.captureEditorBuffers(); return true; } catch { return false; }
    },
    storage: globalThis.localStorage,
  });
  const javaProjectTextSearch = useJavaProjectTextSearchController({
    port: javaProjectTextSearchAdapter,
    workspaceId: workspace.currentWorkspaceId,
    generation: workspace.generation,
    getWorkspaceContext: workspace.getContext,
    getOpenTextDrafts: () => {
      const state = editorStore.getState();
      return state.tabs.flatMap((tab) => {
        if (!tab.isDirty) return [];
        const content = state.contents[tab.filePath];
        const lifetime = state.bufferLifetimes.get(tab.filePath);
        return typeof content === "string" && lifetime
          ? [{ path: tab.filePath, content, lifetime }]
          : [];
      });
    },
  });
  const getSearchWorkspaceContext = workspace.getContext;
  const searchProjectTextSnapshot = javaProjectTextSearch.searchAndGetSnapshot;
  const selectedJavaProjectPath = javaProjectContext.settings.projectPath;
  const searchProjectTextEverywhere = useCallback(
    async (query: string, generation: number) => {
      const before = getSearchWorkspaceContext();
      if (
        !before.workspaceId ||
        before.generation !== generation ||
        before.isSwitching ||
        before.isMetadataLoading
      )
        return null;
      const snapshot = await searchProjectTextSnapshot(query, false, selectedJavaProjectPath);
      const after = getSearchWorkspaceContext();
      if (
        after.workspaceId !== before.workspaceId ||
        after.generation !== generation ||
        after.isSwitching ||
        after.isMetadataLoading
      )
        return null;
      return snapshot;
    },
    [getSearchWorkspaceContext, searchProjectTextSnapshot, selectedJavaProjectPath],
  );
  const gradleImportScope = JSON.stringify([
    workspace.currentWorkspaceId,
    workspace.generation,
    javaProjectContext.settings.projectPath,
  ]);
  const [authorizedGradleImportScope, setAuthorizedGradleImportScope] = useState<string | null>(
    null,
  );
  const gradleImportEnabled = authorizedGradleImportScope === gradleImportScope;
  useEffect(() => {
    setAuthorizedGradleImportScope(null);
  }, [gradleImportScope]);

  const kotlinDefinitionSequence = useRef(0);
  const testSourceNavigationSequence = useRef(0);
  const kotlinDefinitionCancellation = useRef<KotlinNavigationRequest>();
  const waitingKotlinNavigation = useRef<{
    target: KotlinNavigationTarget;
    settle(navigate: (() => Promise<void>) | null): void;
  }>();
  const kotlinResultNavigationCancellation = useRef<AbortController>();
  const [kotlinDefinitionNotice, setKotlinDefinitionNotice] = useState<{
    path: string; lifetime: symbol; version: number; workspaceId: string; generation: number; message: string;
    typeDefinition: boolean;
    buildInputsRevision?: number;
    projectRevision?: number;
    buildInputBlock?: string;
    javaDraftProjectPrefix?: string;
    recovery?: KotlinNavigationRecovery;
  }>();
  const retireKotlinDefinition = useCallback(() => {
    kotlinDefinitionSequence.current += 1;
    kotlinDefinitionCancellation.current?.controller.abort();
    kotlinDefinitionCancellation.current = undefined;
    setKotlinDefinitionNotice(undefined);
  }, []);
  const retireKotlinNavigation = useCallback(() => {
    testSourceNavigationSequence.current += 1;
    waitingKotlinNavigation.current?.settle(null);
    retireKotlinDefinition();
    kotlinResultNavigationCancellation.current?.abort();
  }, [retireKotlinDefinition]);
  const openWorkspaceQuickOpenFile = useCallback(
    async (path: string, generation: number) => {
      const current = getWorkspaceContext();
      if (!current.workspaceId || current.generation !== generation || current.isSwitching) {
        throw new Error("The workspace changed before the file could be opened.");
      }
      retireKotlinNavigation();
      const opened = await openFileProgrammatically(
        {
          id: `quick-open-${path}`,
          path,
          name: path.split("/").at(-1) ?? path,
          type: "file",
        },
        true,
      );
      if (!opened) throw new Error("The selected workspace file could not be opened.");
      const after = getWorkspaceContext();
      if (after.generation !== generation || after.workspaceId !== current.workspaceId) {
        throw new Error("The workspace changed while opening the file.");
      }
      fileTreeStore.getState().setSelectedFilePath(path);
    },
    [getWorkspaceContext, openFileProgrammatically, retireKotlinNavigation],
  );

  const libraryCursorPositions = useRef(new Map<string, EditorPoint>());
  const javaLibrary = useJavaDependencySourceController({
    port: javaDependencySourceAdapter,
    platformPort: javaPlatformSourceAdapter,
    onNavigate: location => documentNavigationRef.current?.recordExternalNavigation(location),
    onActivate: retireKotlinNavigation,
    workspaceId: workspace.currentWorkspaceId,
    generation: workspace.generation,
    getContext: workspace.getContext,
    getEditorState: editorStore.getState,
    getProjectContext: () => ({
      settings: javaProjectContext.settings,
      context: javaProjectContext.context,
      revision: javaProjectContext.getContextRevision(),
      synchronizationNotice: projectSyncNotice(javaProjectContext.getProjectSyncRequirement()),
    }),
    editor: editorViewModel,
  });
  const libraryDocument = javaLibrary.activeDocument;
  const openKotlinLibrarySource = javaLibrary.openKotlinSource;
  useEffect(() => {
    const retained = new Set(javaLibrary.documents.map(document => document.uri));
    for (const uri of libraryCursorPositions.current.keys()) if (!retained.has(uri)) libraryCursorPositions.current.delete(uri);
  }, [javaLibrary.documents]);
  const showWorkspaceEditor = javaLibrary.showWorkspace;
  const workspaceOpenIntent =
    "intentId" in desktopEditorController.openState
      ? desktopEditorController.openState.intentId
      : 0;
  useLayoutEffect(() => {
    showWorkspaceEditor();
  }, [workspaceOpenIntent, showWorkspaceEditor]);
  useLayoutEffect(() => {
    if (libraryDocument) setDocumentViewMode("editor-only");
  }, [libraryDocument]);

  const javaLanguage = useJavaLanguageController({
    languageSession: languageSessionAdapter,
    documentSync: documentSyncAdapter,
    javaIntelligence: javaIntelligenceAdapter,
    applySemanticWorkspaceEdit: applyJavaSemanticEditsToOpenBuffers,
    openSemanticDocument: (path, isCurrent) =>
      editorViewModel.openFileInBackground(path, isCurrent),
    workspaceInfo,
    workspaceGeneration: workspace.generation,
    getEditorState: editorStore.getState,
    readyActiveDocument,
    projectJdkHome: javaProjectContext.settings.sdkHome || undefined,
    serverJdkHome: javaLanguageServerRuntimePreference.serverJdkHome || undefined,
    gradleImportEnabled,
    gradle: javaProjectContext.settings.gradle,
    projectPath: javaProjectContext.settings.projectPath,
    mavenRepository: javaProjectContext.settings.mavenRepository,
    activeMavenProfiles: javaProjectContext.settings.activeMavenProfiles,
    inactiveMavenProfiles: javaProjectContext.settings.inactiveMavenProfiles,
    javaFormatterProfile: workspaceEditorPreferences.preferences.javaFormatterProfile,
  });

  const javaProjectContextAvailable = javaProjectContext.context != null;
  const javaProjectContextHash = javaProjectContext.context?.contextHash;
  const javaProjectPathRef = useRef(javaProjectContext.settings.projectPath);
  javaProjectPathRef.current = javaProjectContext.settings.projectPath;
  const javaGradleSettings = javaProjectContext.settings.gradle;
  const applyJavaProjectLanguageSettings = javaProjectContext.applyLanguageSettings;
  const currentWorkspaceRuntimeContext = getWorkspaceContext();
  const workspaceMetadataLoading = currentWorkspaceRuntimeContext.isMetadataLoading;
  const workspaceSwitching = currentWorkspaceRuntimeContext.isSwitching;

  useEffect(() => {
    const workspaceId = workspace.currentWorkspaceId;
    const generation = workspace.generation;
    const sdkHome = javaProjectContext.settings.sdkHome.trim();
    if (!workspaceId || !sdkHome || workspaceSwitching) {
      setJavaLspCapabilities(null);
      return;
    }
    let current = true;
    setJavaLspCapabilities(null);
    void javaLspRefactoringAdapter
      .getCapabilities({ workspaceId, generation, sdkHome })
      .then((capabilities) => {
        if (current) setJavaLspCapabilities(capabilities);
      })
      .catch((error: unknown) => {
        if (current) {
          setJavaLspCapabilities({
            available: false,
            serverVersion: null,
            changeVisibility: false,
            extractParameter: false,
            extractSuperclass: false,
            detail: error instanceof Error ? error.message : "RefactorKit LSP is unavailable.",
          });
        }
      });
    return () => {
      current = false;
    };
  }, [
    workspace.currentWorkspaceId,
    workspace.generation,
    javaProjectContext.settings.sdkHome,
    workspaceSwitching,
  ]);

  useEffect(() => {
    setJavaLspIntent(null);
  }, [workspace.currentWorkspaceId, workspace.generation]);

  useEffect(() => {
    if (!javaProjectContextAvailable || !javaGradleSettings) return;
    void applyJavaProjectLanguageSettings().catch(() => undefined);
  }, [
    javaProjectContextAvailable,
    javaProjectContextHash,
    javaGradleSettings,
    javaProjectContext.settings.projectPath,
    applyJavaProjectLanguageSettings,
    javaLanguage.status?.generation,
    javaLanguage.status?.gradleImportEnabled,
    javaLanguage.status?.gradleSettingsConfigured,
    javaLanguage.status?.projectPath,
    javaLanguage.status?.state,
    javaLanguage.status?.workspaceId,
    workspace.currentWorkspaceId,
    workspace.generation,
    workspaceMetadataLoading,
    workspaceSwitching,
  ]);

  const refactorKitImport = useRefactorKitImportController({
    clipboard: clipboardAdapter,
    refactorKit: refactorKitAdapter,
    fileTree: fileTreeViewModel,
    workspaceId: workspace.currentWorkspaceId,
    getWorkspaceGeneration: workspace.getGeneration,
    openResultFile: desktopEditorController.openFileProgrammatically,
  });

  const javaRefactoring = useJavaRefactoringController({
    refactorKit: refactorKitAdapter,
    capabilities: refactorKitStatus.capabilities,
    workspaceId: workspace.currentWorkspaceId,
    getWorkspaceGeneration: workspace.getGeneration,
    getProjectContext: () => ({
      settings: javaProjectContext.settings,
      context: javaProjectContext.context,
    }),
    getJavaFormatterProfile: () => workspaceEditorPreferences.preferences.javaFormatterProfile,
    reviewSavedBuffers: (options) => editorViewModel.reviewSavedBuffers(options),
    captureEditorBuffers: () => editorViewModel.captureEditorBuffers(),
    getCursorPosition: (path) => editorViewModel.cursorPosition(path),
    beginWorkspaceWrite: () => editorViewModel.beginExternalWrite(),
    beginEditorTransaction: () => editorViewModel.beginEditorTransaction(),
    onEditorSourceChanged: () => javaProjectContext.retireContext(),
    onProjectContextStale: () => javaProjectContext.retireContext(JAVA_REFACTORING_STALE_CONTEXT),
    reconcileEditorBuffers: (changes, isCurrent) =>
      reconcileEditorRefactoring(
        { editor: desktopEditorController, documents: javaLanguage, fileTree: fileTreeViewModel },
        changes,
        isCurrent,
      ),
    onSourceChanged: () => javaProjectContext.retireContext(),
    reconcileChanges: (changes, isCurrent) =>
      reconcileRefactoringEditor(
        {
          editor: editorViewModel,
          navigation: { reconcileBufferRenames },
          documents: javaLanguage,
          fileTree: fileTreeViewModel,
          refreshProjectModel: async () => {
            if (javaProjectModel.model) await javaProjectModel.refresh();
          },
        },
        changes,
        isCurrent,
      ),
  });

  const moveClassContextRefreshKey = useRef<string | null>(null);
  useEffect(() => {
    const dialog = javaRefactoring.dialog;
    if (!dialog) {
      moveClassContextRefreshKey.current = null;
      return;
    }
    if (
      dialog.operation !== "move-class" ||
      dialog.status !== "idle" ||
      javaProjectContext.isBusy ||
      !javaMoveClassTargetModuleSelectionOffered(refactorKitStatus.capabilities)
    )
      return;

    const context = javaProjectContext.context;
    if (
      !context ||
      context.schemaVersion === "java-project-context-v3" ||
      context.schemaVersion === "java-project-context-v4" ||
      context.schemaVersion === "java-project-context-v5" ||
      context.schemaVersion === "java-project-context-v6" ||
      context.schemaVersion === "java-project-context-v7"
    )
      return;

    const source = javaMoveClassSourceSelection(
      context,
      dialog.target.path,
      javaProjectContext.settings.projectPath,
    );
    if (!source) return;
    const refreshKey = JSON.stringify([
      workspace.currentWorkspaceId,
      workspace.generation,
      context.schemaVersion,
      context.contextHash,
      dialog.target.path,
      source.providerId,
      source.moduleId,
      source.sourceSetId,
    ]);
    if (moveClassContextRefreshKey.current === refreshKey) return;
    moveClassContextRefreshKey.current = refreshKey;
    void javaProjectContext
      .refreshForExecution(javaProjectContext.settings, source)
      .catch(() => undefined);
  }, [
    javaProjectContext,
    javaRefactoring.dialog,
    refactorKitStatus.capabilities,
    workspace.currentWorkspaceId,
    workspace.generation,
  ]);

  const javaTransactionRecovery = useJavaTransactionRecoveryController({
    workspaceId: workspace.currentWorkspaceId,
    generation: workspace.generation,
    port: refactorKitAdapter,
    editor: editorViewModel,
    capabilities: refactorKitStatus.capabilities,
    getWorkspaceContext: workspace.getContext,
    getProjectContext: () => ({
      settings: javaProjectContext.settings,
      context: javaProjectContext.context,
    }),
    isOtherWriting: javaRefactoring.isWriting || javaProjectWriting || gitSourceWriting,
    onSourceChanged: () => javaProjectContext.retireContext(),
    reconcile: (changes, isCurrent) =>
      reconcileEditorRefactoring(
        { editor: desktopEditorController, documents: javaLanguage, fileTree: fileTreeViewModel },
        changes,
        isCurrent,
      ),
  });
  const beginJavaProjectWrite = useCallback(() => {
    const releaseWrite = editorViewModel.beginExternalWrite();
    setJavaProjectWriting(true);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      releaseWrite();
      setJavaProjectWriting(false);
    };
  }, []);
  const javaWritesInProgress =
    javaRefactoring.isWriting || javaTransactionRecovery.isWriting || javaProjectWriting || gitSourceWriting;
  const javaWritesInProgressRef = useRef(javaWritesInProgress);
  javaWritesInProgressRef.current = javaWritesInProgress;
  const gitWorkspace = useGitWorkspaceController({
    port: gitWorkspaceAdapter,
    activeFilePath,
    workspace: workspaceInfo,
    generation: workspace.generation,
    getContext: getWorkspaceContext,
    isDirty: path => editorStore.getState().tabs.some(tab => tab.filePath === path && tab.isDirty),
    canMutate: () => !javaWritesInProgressRef.current,
    openFile: async path => desktopEditorController.openFileProgrammatically({ id: path, name: path.split("/").at(-1) ?? path, path, type: "file" }),
    openBlameLocation: (path, line, fingerprint, isCurrent) => openSavedBlameLocation(path, line, fingerprint, {
      isCurrent,
      openFile: async path => desktopEditorController.openFileProgrammatically({ id: path, name: path.split("/").at(-1) ?? path, path, type: "file" }),
      readBuffer: path => {
        const state = editorStore.getState();
        const text = state.contents[path], lifetime = editorViewModel.bufferLifetime(path);
        const tab = state.tabs.find(tab => tab.filePath === path);
        return text !== undefined && lifetime !== null && lifetime !== undefined && tab
          ? { text, lifetime, dirty: tab.isDirty, active: state.activeFilePath === path } : undefined;
      },
      reveal: (path, line, guard) => documentNavigationRef.current?.revealCurrentLocation(path, {
        kind: "point", point: { lineNumber: line, column: 1 },
      }, guard) ?? false,
    }),
    onTransitionBlockReason: onGitTransitionBlockReason,
    beginBranchSwitch: () => {
      if (javaProjectContext.isSynchronizing())
        throw new Error("Wait for Java Project synchronization to finish before changing saved files with Git.");
      const release = editorViewModel.beginExternalWrite();
      const paths = editorStore.getState().tabs.map(tab => tab.filePath);
      gitSourceWritingRef.current = true;
      setGitSourceWriting(true);
      javaProjectContext.requireSynchronizationAfterGit();
      javaProjectModel.resetWorkspace();
      return {
        reconcile: async isCurrent => {
          if (!isCurrent()) return;
          javaProjectContext.requireSynchronizationAfterGit();
          javaProjectModel.resetWorkspace();
          const warning = await reconcileRefactoringEditor({
            editor: editorViewModel,
            navigation: { reconcileBufferRenames },
            documents: javaLanguage,
            fileTree: fileTreeViewModel,
          }, paths.map(path => ({ path, change: "edit" as const, primary: false })), isCurrent);
          // An empty editor still needs a refreshed explorer after a branch switch.
          if (paths.length === 0 && isCurrent()) await fileTreeViewModel.loadRoot(isCurrent);
          return warning;
        },
        release: () => {
          release();
          gitSourceWritingRef.current = false;
          setGitSourceWriting(false);
        },
      };
    },
  });
  const javaProjectCommandControllerRef = useRef(javaProjectContext);
  javaProjectCommandControllerRef.current = javaProjectContext;

  const reviewLspRefactoring = useCallback(
    (
      operation: JavaLspRefactoringIntent["operation"],
      document: { path: string; text: string; version?: number },
      cursor?: { line: number; column: number },
      selection?: { start: number; end: number },
    ) => {
      const context = getWorkspaceContext();
      const currentEditor = editorStore.getState();
      if (
        context.isSwitching ||
        !context.workspaceId ||
        context.workspaceId !== workspace.currentWorkspaceId ||
        context.generation !== workspace.generation ||
        javaWritesInProgressRef.current ||
        !javaProjectContext.settings.sdkHome.trim() ||
        currentEditor.activeFilePath !== document.path ||
        currentEditor.contents[document.path] !== document.text ||
        !document.path.toLowerCase().endsWith(".java")
      )
        throw new Error("The Java editor action is stale or RefactorKit LSP is unavailable.");
      setJavaLspIntent({
        operation,
        document,
        ...(cursor ? { cursor } : {}),
        ...(selection ? { selection } : {}),
      });
    },
    [
      getWorkspaceContext,
      workspace.currentWorkspaceId,
      workspace.generation,
      javaProjectContext.settings.sdkHome,
    ],
  );

  const javaFileActions = useJavaFileActions({
    workspaceId: workspace.currentWorkspaceId,
    generation: workspace.generation,
    rootPath: workspaceInfo?.rootPath ?? null,
    capabilities: refactorKitStatus.capabilities,
    lspCapabilities: javaLspCapabilities,
    sdkSelected: Boolean(javaProjectContext.settings.sdkHome.trim()),
    projectContextAvailable: javaProjectContext.context?.status === "available",
    javaWorkspaceSymbolsAvailable: javaLanguage.capabilities.workspaceSymbols,
    getCursorPosition: (path) => editorViewModel.cursorPosition(path),
    getContext: workspace.getContext,
    getEditorState: editorStore.getState,
    subscribeEditor: editorStore.subscribe,
    editor: editorViewModel,
    refactoring: javaRefactoring,
    reviewLsp: reviewLspRefactoring,
  });
  const javaProjectContextStatus = javaProjectContext.context?.status;
  const javaProjectContextModules = javaProjectContext.context?.modules;
  const javaRefactoringTargetSelection = javaRefactoring.dialog?.target.selection;
  const javaRefactoringAvailabilityForDialog = useMemo(() => {
    const options = {
      capabilities: refactorKitStatus.capabilities,
      sdkSelected: Boolean(javaProjectContext.settings.sdkHome.trim()),
      projectContextAvailable: javaProjectContextStatus === "available",
      javaWorkspaceSymbolsAvailable: javaLanguage.capabilities.workspaceSymbols,
      partialMavenProjectContextAvailable:
        javaProjectContextStatus === "partial" &&
        javaProjectContextModules?.some((module) => module.providerId === "maven-effective-v1"),
      partialGradleProjectContextAvailable:
        javaProjectContextStatus === "partial" &&
        javaProjectContextModules?.some((module) => module.providerId === "gradle-effective-v1"),
      projectPath: javaProjectContext.settings.projectPath,
      dirtyPaths: editorState.tabs.filter((tab) => tab.isDirty).map((tab) => tab.filePath),
      editorSelection:
        javaRefactoring.dialog?.target.identity === "@cursor" ||
        Boolean(
          javaRefactoringTargetSelection &&
          javaRefactoringTargetSelection.start < javaRefactoringTargetSelection.end,
        ) ||
        (javaRefactoring.dialog?.operation === "extract-method" &&
          Boolean(javaRefactoringTargetSelection)),
    };
    return {
      preview: availableJavaRefactoringOperations(options),
      apply: applicableJavaRefactoringOperations(options),
    };
  }, [
    editorState.tabs,
    javaRefactoring.dialog?.operation,
    javaRefactoring.dialog?.target.identity,
    javaRefactoringTargetSelection,
    javaProjectContextStatus,
    javaLanguage.capabilities.workspaceSymbols,
    javaProjectContextModules,
    javaProjectContext.settings.projectPath,
    javaProjectContext.settings.sdkHome,
    refactorKitStatus.capabilities,
  ]);

  const javaProjectModel = useJavaProjectModelController({
    refactorKit: refactorKitAdapter,
    status: refactorKitStatus.status,
    capabilities: refactorKitStatus.capabilities,
    isCheckingCapabilities: refactorKitStatus.isChecking,
    refreshCapabilities: refactorKitStatus.refreshWithSnapshot,
    workspaceInfo,
    workspaceGeneration: workspace.generation,
    getWorkspaceContext: workspace.getContext,
  });
  const currentJavaProjectModel = javaProjectModel.model;
  const refreshJavaProjectModel = javaProjectModel.refresh;
  const reconcileJavaProjectChanges = useCallback(
    (changes: readonly RefactorKitAffectedFile[], isCurrent: () => boolean, openPathsToRefresh?: readonly string[]) =>
      reconcileRefactoringEditor(
        {
          editor: editorViewModel,
          navigation: { reconcileBufferRenames },
          documents: javaLanguage,
          fileTree: fileTreeViewModel,
          refreshProjectModel: async () => {
            if (currentJavaProjectModel) await refreshJavaProjectModel();
          },
        },
        changes,
        isCurrent,
        openPathsToRefresh,
      ),
    [currentJavaProjectModel, javaLanguage, refreshJavaProjectModel, reconcileBufferRenames],
  );
  const [mavenModuleRenameTransaction, setMavenModuleRenameTransaction] =
    useState<MavenModuleRenameTransaction | null>(null);
  const retireJavaProjectContext = javaProjectContext.retireContext;
  const javaLanguageWasRunning = ["starting", "indexing", "ready", "degraded"].includes(
    javaLanguage.status?.state ?? "unavailable",
  );
  const reconcileMavenModuleRenameChanges = useCallback(
    async (changes: readonly RefactorKitAffectedFile[], isCurrent: () => boolean) => {
      if (!isCurrent()) return;
      await javaLanguage.load();
      const warning = await reconcileJavaProjectChanges(changes, isCurrent);
      if (javaLanguageWasRunning && isCurrent()) await javaLanguage.start();
      return warning;
    },
    [javaLanguage, javaLanguageWasRunning, reconcileJavaProjectChanges],
  );
  const onMavenModuleRenameSourceChanged = useCallback(
    () => retireJavaProjectContext(),
    [retireJavaProjectContext],
  );
  const recoverSavedJavaSourceProject = javaProjectContext.recoverSavedSources;
  const restartAfterSavedSourceRecovery = useRef<JavaSavedSourceRecoveryRequest | null>(null);
  const recoverSavedJavaSources = useCallback((request: JavaSavedSourceRecoveryRequest) =>
    recoverSavedJavaSourceProject?.(request, beginJavaProjectWrite, async (current, recovered) => {
      if (!current()) return;
      const shouldRestart = javaLanguageWasRunning || restartAfterSavedSourceRecovery.current === request;
      restartAfterSavedSourceRecovery.current = !recovered && shouldRestart ? request : null;
      await javaLanguage.load();
      const prefix = request.projectPath ? `${request.projectPath}/` : "";
      const openProjectFiles = editorStore.getState().tabs
        .filter((tab) => tab.filePath.startsWith(prefix))
        .map((tab) => tab.filePath);
      const warning = await reconcileJavaProjectChanges([], current, openProjectFiles);
      if (current() && openProjectFiles.length === 0) await fileTreeViewModel.loadRoot(current);
      if (recovered && shouldRestart && current()) await javaLanguage.start();
      return warning;
    }), [beginJavaProjectWrite, javaLanguage, javaLanguageWasRunning, reconcileJavaProjectChanges,
      recoverSavedJavaSourceProject]);

  const xcom2Setup = useXcom2SetupController({
    monitor: xcom2SetupMonitorAdapter,
    transactions: xcom2SetupAdapter,
    events: xcom2SetupEventSources,
    currentWorkspaceId: workspace.currentWorkspaceId,
    isSettingsOpen: settings.isOpen,
    deferWorkspaceActivation: true,
  });
  const {
    snapshot: xcom2SetupSnapshot,
    plan: xcom2SetupPlan,
    isLoading: isXcom2SetupLoading,
    error: xcom2SetupError,
    isStale: isXcom2SetupStale,
    transaction: xcom2SetupTransaction,
    transactions: xcom2SetupTransactions,
    isTransactionLoading: isXcom2SetupTransactionLoading,
    transactionError: xcom2SetupTransactionError,
    transactionProgressEvent: xcom2SetupTransactionProgressEvent,
    workspaceCollaborator: xcom2SetupWorkspaceCollaborator,
    refresh: handleRefreshXcom2Setup,
    planSetup: handlePlanXcom2Setup,
    prepare: handlePrepareXcom2Setup,
    apply: handleApplyXcom2Setup,
    cancel: handleCancelXcom2Setup,
    rollback: handleRollbackXcom2Setup,
    recover: handleRecoverXcom2Setup,
    refreshHistory: loadXcom2SetupTransactions,
  } = xcom2Setup;

  const {
    activeDiagnostics: javaActiveDiagnostics,
    activeDiagnosticDocument: javaActiveDiagnosticDocument,
    activeDiagnosticOwner: javaActiveDiagnosticOwner,
    problemItems: javaProblemItems,
    hasJavaContext,
    javaSemantics,
  } = javaLanguage;

  const terminal = useTerminalController({
    port: terminalAdapter,
    workspaceId: workspaceInfo?.id ?? null,
    generation: workspace.generation,
    ready: workspace.switchingWorkspaceId === null,
  });
  const agentHarnessLauncher = useMemo(
    () => new WorkspaceTerminalHarnessLauncher(terminal.controller), [terminal.controller],
  );
  const [terminalDirectoryRequest, setTerminalDirectoryRequest] = useState<{
    cwd: string;
    workspaceId: string;
    generation: number;
  }>();
  const fileExplorer = useFileExplorerController({
    fileTree: fileTreeViewModel,
    editor: desktopEditorController,
    getSelectedDirectoryPath: refactorKitImport.getSelectedDirectoryPath,
  });
  const generatedSourceReveal = useRef({
    context: javaProjectContext.context, activity: activeActivity, document: activeFilePath, request: 0,
  });
  generatedSourceReveal.current.context = javaProjectContext.context;
  generatedSourceReveal.current.activity = activeActivity;
  generatedSourceReveal.current.document = libraryDocument ? null : activeFilePath;
  const activeGeneratedJavaSource = useMemo(() => {
    if (libraryDocument || !activeFilePath?.toLowerCase().endsWith(".java") ||
      workspaceSwitching || workspaceMetadataLoading) return null;
    const directory = activeFilePath.slice(0, Math.max(0, activeFilePath.lastIndexOf("/")));
    const facts = javaTypeProjectContextForDirectory(
      directory, javaProjectContext.settings.projectPath, javaProjectContext.context,
    );
    return facts?.isGeneratedSource ? facts : null;
  }, [activeFilePath, javaProjectContext.context, javaProjectContext.settings.projectPath,
    libraryDocument, workspaceMetadataLoading, workspaceSwitching]);
  const activeGeneratedJavaRoot = activeGeneratedJavaSource?.generatedSourceRoot;
  const revealWorkspaceGeneratedJavaRoot = useCallback(async (path: string, document?: string) => {
    const context = javaProjectContext.context;
    const before = getWorkspaceContext();
    if (!context || context.status !== "available" || !before.workspaceId) return;
    const activity = generatedSourceReveal.current.activity;
    const request = ++generatedSourceReveal.current.request;
    const isCurrent = () => {
      const current = getWorkspaceContext();
      return current.workspaceId === before.workspaceId && current.generation === before.generation &&
        !current.isSwitching && !current.isMetadataLoading &&
        generatedSourceReveal.current.activity === activity &&
        (document === undefined ? activity === "java-project-model" : generatedSourceReveal.current.document === document) &&
        generatedSourceReveal.current.context === context && generatedSourceReveal.current.request === request;
    };
    setJavaProjectNavigationStatus(null);
    try {
      const folder = await fileTreeViewModel.revealFolder(path, isCurrent);
      if (!isCurrent()) return;
      if (!folder) throw new Error("Generated source root is unavailable.");
      setDirectoryToReveal({ path: folder.path, workspaceId: before.workspaceId, generation: before.generation });
      setActiveActivity("explorer");
    } catch {
      if (isCurrent()) {
        setJavaProjectNavigationStatus(`Could not reveal generated source root ${path}.`);
      }
    }
  }, [getWorkspaceContext, javaProjectContext.context]);
  const revealGeneratedJavaSourceRoot = useCallback((root: string) => {
    const context = javaProjectContext.context;
    if (!context) return;
    const path = javaSourceRootWorkspacePath(root, javaProjectContext.settings.projectPath, context.schemaVersion);
    if (path) void revealWorkspaceGeneratedJavaRoot(path);
    else setJavaProjectNavigationStatus(`Could not reveal generated source root ${root}.`);
  }, [javaProjectContext.context, javaProjectContext.settings.projectPath, revealWorkspaceGeneratedJavaRoot]);
  const clearDirectoryReveal = useCallback((path: string) => {
    setDirectoryToReveal((current) => current?.path === path ? null : current);
  }, []);
  const documentNavigation = useDocumentNavigationController({
    displayedFilePath: libraryDocument?.uri ?? activeFilePath,
    openFileProgrammatically: desktopEditorController.openFileProgrammatically,
    history: {
      workspaceId: workspace.currentWorkspaceId,
      generation: workspace.generation,
      ready: !workspace.isLoading && !workspace.switchingWorkspaceId,
      isCurrent: () => {
        const current = getWorkspaceContext();
        return current.workspaceId === workspace.currentWorkspaceId && current.generation === workspace.generation &&
          !current.isSwitching && !current.isMetadataLoading;
      },
      getCursorPosition: path => {
        const position = editorViewModel.cursorPosition(path);
        return position ? { lineNumber: position.line, column: position.column }
          : libraryCursorPositions.current.get(path) ?? (javaLibrary.revealRequest?.filePath === path
            ? { lineNumber: javaLibrary.revealRequest.line, column: javaLibrary.revealRequest.column ?? 1 } : null);
      },
      isAvailable: path => isNormalizedWorkspaceRelativePath(path) || javaLibrary.documents.some(document => document.uri === path),
      openLocation: async (location, isCurrent, signal) => {
        if (!isCurrent()) return false;
        if (javaLibrary.documents.some(document => document.uri === location.filePath))
          return javaLibrary.select(location.filePath, location.point);
        if (!isNormalizedWorkspaceRelativePath(location.filePath)) return false;
        retireKotlinNavigation();
        const previous = javaLibrary.activeDocument;
        const opened = await desktopEditorController.openFileProgrammatically({ id: location.filePath,
          path: location.filePath, name: location.filePath.split("/").at(-1) ?? location.filePath, type: "file" }, true, signal);
        if (!opened && previous && isCurrent()) javaLibrary.select(previous.uri, libraryCursorPositions.current.get(previous.uri));
        return opened;
      },
    },
  });
  documentNavigationRef.current = documentNavigation;
  useDetachedAgentNavigation({
    port: detachedAgentNavigationAdapter,
    workspaceId: workspace.currentWorkspaceId,
    generation: workspace.generation,
    ready: !workspace.isLoading && !workspace.switchingWorkspaceId,
    getContext: getWorkspaceContext,
    switchWorkspace: handleSwitchWorkspace,
    validateRange: async (request) => {
      if (workspaceInfo?.id !== request.workspaceId) return false;
      return (await new TauriEditorOpenRangeAdapter(workspaceInfo.rootPath).openRange({
        path: request.path, startLine: request.startLine, endLine: request.endLine,
      })).kind === "ok";
    },
    navigate: (request, current, signal, beforeReveal) => documentNavigation.navigateToLocation(request.path, {
      kind: "range", range: { start: { line: request.startLine - 1, character: 0 },
        end: { line: request.endLine, character: 0 } },
    }, current, signal, undefined, beforeReveal),
  });
  const readJavaStructureDocument = useCallback(() => {
    if (libraryDocument) return null;
    const state = editorStore.getState();
    const path = state.activeFilePath;
    if (!path?.endsWith(".java")) return null;
    const lifetime = editorViewModel.bufferLifetime(path);
    const text = state.contents[path];
    return lifetime && text !== undefined ? { path, text, lifetime } : null;
  }, [libraryDocument]);
  const kotlinProjectPath = javaProjectContext.settings.projectPath;
  const kotlinScriptMethods = refactorKitStatus.capabilities?.methods?.filter(method => method.name === "kotlin.script.query");
  const kotlinScriptMethod = kotlinScriptMethods?.length === 1 ? kotlinScriptMethods[0] : undefined;
  const kotlinScriptFeatures = kotlinScriptMethod?.requiresProject === true && kotlinScriptMethod.writesWorkspace === false
    ? kotlinScriptMethod.features : undefined;
  const kotlinScriptFormattingAvailable = kotlinScriptFeatures?.editorBufferFormat === true;
  const kotlinScriptSelectionFormatting = kotlinScriptFormattingAvailable && kotlinScriptFeatures?.editorBufferFormatSelection === true;
  const kotlinScriptDiagnosticsAvailable = kotlinScriptFeatures?.standaloneSavedDiagnostics === true;
  const kotlinScriptDraftDiagnosticsAvailable = kotlinScriptFeatures?.standaloneDraftDiagnostics === true;
  const supportsScriptNavigation = useCallback((kind: KotlinScriptNavigationKind, path: string, dirty: boolean) => {
    if (!isStandaloneKotlinScript(path)) return false;
    const [saved, draft] = kotlinScriptNavigationFeatures[kind];
    return kotlinScriptFeatures?.[dirty ? draft : saved] === true;
  }, [kotlinScriptFeatures]);
  const kotlinScriptOutlineAvailable = kotlinScriptFeatures?.standaloneSavedOutline === true;
  const kotlinScriptDraftOutlineAvailable = kotlinScriptFeatures?.standaloneDraftOutline === true;
  const standaloneSavedParameterHints = kotlinScriptFeatures?.standaloneSavedParameterHints === true;
  const standaloneDraftParameterHints = kotlinScriptFeatures?.standaloneDraftParameterHints === true;
  const standaloneSavedHover = kotlinScriptFeatures?.standaloneSavedHover === true;
  const standaloneDraftHover = kotlinScriptFeatures?.standaloneDraftHover === true;
  const standaloneSavedCompletion = kotlinScriptFeatures?.standaloneSavedCompletion === true;
  const standaloneDraftCompletion = kotlinScriptFeatures?.standaloneDraftCompletion === true;
  const standaloneSavedSignatureHelp = kotlinScriptFeatures?.standaloneSavedSignatureHelp === true;
  const standaloneDraftSignatureHelp = kotlinScriptFeatures?.standaloneDraftSignatureHelp === true;
  const kotlinScriptAssistance = useMemo(() => ({
    hover: { saved: standaloneSavedHover, draft: standaloneDraftHover },
    completion: { saved: standaloneSavedCompletion, draft: standaloneDraftCompletion },
    signatureHelp: { saved: standaloneSavedSignatureHelp, draft: standaloneDraftSignatureHelp },
  }), [standaloneSavedHover, standaloneDraftHover, standaloneSavedCompletion, standaloneDraftCompletion,
    standaloneSavedSignatureHelp, standaloneDraftSignatureHelp]);
  const kotlinScriptAssistanceAvailable = Object.values(kotlinScriptAssistance).some(({ saved, draft }) => saved || draft);
  const kotlinDraftMethods = refactorKitStatus.capabilities?.methods?.filter(method => method.name === "intelligence.query");
  const kotlinDraftMethod = kotlinDraftMethods?.length === 1 ? kotlinDraftMethods[0] : undefined;
  const kotlinCancellationMethods = refactorKitStatus.capabilities?.methods?.filter(method => method.name === "intelligence.cancel");
  const kotlinCancellation = kotlinCancellationMethods?.length === 1 && kotlinCancellationMethods[0].requiresProject === false &&
    kotlinCancellationMethods[0].writesWorkspace === false && kotlinCancellationMethods[0].features?.requestIdCancellation === true;
  const kotlinScriptCancellation = kotlinCancellation && kotlinScriptFeatures?.cooperativeCancellation === true;
  const kotlinDraftFeatures = kotlinDraftMethod?.requiresProject === true && kotlinDraftMethod.writesWorkspace === false
    ? kotlinDraftMethod.features : undefined;
  const kotlinProjectSelectionFormatting = kotlinDraftFeatures?.kotlinImmutableEditorOverlayFormat === true
    && kotlinDraftFeatures.kotlinImmutableEditorOverlayFormatSelection === true;
  const kotlinDraftOrganizeImportsAvailable = kotlinDraftFeatures?.kotlinDraftOrganizeImports === true;
  const kotlinOrganizeImportsWithJavaDrafts = kotlinDraftFeatures?.kotlinDraftLocalJavaOverlayOrganizeImports === true;
  const kotlinMultiDraftAvailable = kotlinDraftFeatures?.kotlinDraftSameSourceSetOverlayDocuments === true;
  const kotlinProjectDraftOutlineAvailable = kotlinDraftFeatures?.kotlinDraftSameSourceSetOutline === true &&
    ["mixedJvmJavaContext", "snapshotBound", "semanticLease"].every(feature => kotlinDraftFeatures[feature] === true);
  const mixedDraftOutline = kotlinDraftFeatures?.kotlinDraftLocalJavaOverlayOutline === true;
  const kotlinReferenceHighlightingAvailable = kotlinDraftFeatures?.kotlinDraftSameSourceSetOutlineReferences === true;
  const kotlinParameterHintsAvailable = kotlinDraftFeatures?.kotlinDraftSameSourceSetParameterHints === true;
  const kotlinParameterHintLinesAvailable = kotlinParameterHintsAvailable &&
    kotlinDraftFeatures?.kotlinDraftSameSourceSetParameterHintLines === true;
  const kotlinMultiDraftSignatureHelp = kotlinDraftFeatures?.kotlinDraftSameSourceSetOverlaySignatureHelp === true;
  const kotlinMultiDraftImports = kotlinDraftFeatures?.kotlinDraftSameSourceSetOverlayAddMissingImport === true;
  const kotlinImportsWithJavaDrafts = kotlinDraftFeatures?.kotlinDraftLocalJavaOverlayAddMissingImport === true;
  const kotlinDraftReferences = kotlinDraftFeatures?.kotlinDraftSameSourceSetReferences === true;
  const kotlinReferencesWithJavaDrafts =
    kotlinDraftFeatures?.mixedJvmSavedKotlinJavaDraftJvmStaticCompanionFunctionReferences === true;
  const kotlinReferencesWithMixedDrafts =
    kotlinDraftFeatures?.mixedJvmKotlinJavaDraftJvmStaticCompanionFunctionReferences === true;
  const kotlinJavaOverlayReferences = kotlinDraftFeatures?.kotlinDraftLocalJavaOverlayReferences === true;
  const kotlinMixedDownstreamReferences = kotlinDraftFeatures?.kotlinMixedDraftDownstreamMainFunctionReferenceGraph === true;
  const kotlinDraftImplementations = kotlinDraftFeatures?.kotlinDraftSameSourceSetImplementations === true;
  const kotlinDraftTypeHierarchy = kotlinDraftFeatures?.kotlinDraftSameSourceSetTypeHierarchy === true;
  const kotlinDraftCallHierarchy = kotlinDraftFeatures?.kotlinDraftSameSourceSetCallHierarchy === true;
  const kotlinProjectSearchAvailable = useMemo(() => {
    const saved = (feature: string) => kotlinDraftFeatures?.[feature] === true &&
      ["snapshotBound", "semanticLease", "mixedJvmJavaContext"].every(key => kotlinDraftFeatures[key] === true);
    return {
      usages: true,
      implementations: kotlinDraftImplementations || saved("kotlinSavedSnapshotImplementations"),
      "type-hierarchy": kotlinDraftTypeHierarchy || saved("kotlinSavedSnapshotTypeHierarchy"),
      "call-hierarchy": kotlinDraftCallHierarchy || saved("kotlinSavedSnapshotCallHierarchy"),
    };
  }, [kotlinDraftFeatures, kotlinDraftImplementations, kotlinDraftTypeHierarchy, kotlinDraftCallHierarchy]);
  const kotlinDraftJavaStructuralNavigation = kotlinDraftFeatures?.kotlinDraftLocalJavaOverlayStructuralNavigation === true;
  const kotlinDraftDependencyDefinition = kotlinDraftFeatures?.kotlinDraftMainDependencyDefinition === true;
  const kotlinDraftLocalJavaOverlayDefinition = kotlinDraftFeatures?.kotlinDraftLocalJavaOverlayDefinition === true;
  const kotlinDraftSavedDependencyDefinition = kotlinDraftFeatures?.kotlinDraftSavedUpstreamKotlinDefinition === true ||
    kotlinDraftFeatures?.kotlinDraftUpstreamKotlinTypeDefinition === true ||
    kotlinDraftFeatures?.kotlinDraftSavedUpstreamJavaDefinition === true;
  const kotlinDraftSourceSetDefinition = kotlinDraftFeatures?.kotlinDraftSameSourceSetDefinition === true ||
    kotlinDraftFeatures?.kotlinTestDraftSameSourceSetDefinition === true ||
    kotlinDraftFeatures?.kotlinDraftSameSourceSetSavedDefinition === true ||
    kotlinDraftFeatures?.kotlinTestDraftSameSourceSetSavedDefinition === true ||
    kotlinDraftFeatures?.kotlinDraftSameSourceSetCompanionFunctionDefinition === true ||
    kotlinDraftFeatures?.kotlinDraftSameSourceSetJvmStaticCompanionFunctionDefinition === true ||
    kotlinDraftFeatures?.kotlinTestDraftSameSourceSetCompanionFunctionDefinition === true ||
    kotlinDraftFeatures?.kotlinDraftSameSourceSetTypeDefinition === true ||
    kotlinDraftFeatures?.kotlinTestDraftSameSourceSetTypeDefinition === true ||
    kotlinDraftFeatures?.kotlinDraftSameSourceSetPropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinTestDraftSameSourceSetPropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinDraftSameSourceSetMemberPropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinTestDraftSameSourceSetMemberPropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinDraftSameSourceSetConstructorPropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinTestDraftSameSourceSetConstructorPropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinDraftSameSourceSetMutablePropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinTestDraftSameSourceSetMutablePropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinDraftSameSourceSetMutableConstructorPropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinDraftSameSourceSetMutableTopLevelPropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinTestDraftSameSourceSetMutableConstructorPropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinTestDraftSameSourceSetMutableTopLevelPropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinDraftSameSourceSetReadWritePropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinTestDraftSameSourceSetReadWritePropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinDraftSameSourceSetReadWriteConstructorPropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinDraftSameSourceSetReadWriteTopLevelPropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinTestDraftSameSourceSetReadWriteConstructorPropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinTestDraftSameSourceSetReadWriteTopLevelPropertyDefinition === true ||
    kotlinDraftFeatures?.kotlinDraftLocalJavaDefinition === true ||
    kotlinDraftFeatures?.kotlinTestDraftMainJavaDefinition === true ||
    kotlinDraftFeatures?.kotlinTestToMainDraftGeneratedDataClassDefinition === true ||
    kotlinDraftFeatures?.kotlinTestMainKotlinDefinition === true;
  const readKotlinDraftCompanions = useCallback((
    path: string, prefix: string, allowCompanions: boolean, suffixes: readonly string[] = [".kt"],
  ) => {
    const editor = editorStore.getState();
    const others = editor.tabs.filter(tab => tab.isDirty && tab.filePath !== path &&
      tab.filePath.startsWith(prefix) && /\.(kt|java)$/.test(tab.filePath));
    if (others.length === 0) return noKotlinDraftCompanions;
    if (!allowCompanions) return null;
    const companions: KotlinDraftBuffer[] = [];
    for (const tab of others) {
      const otherPath = tab.filePath;
      const lifetime = editorViewModel.bufferLifetime(otherPath);
      const text = editor.contents[otherPath];
      const savedBase = editor.lastSavedContents[otherPath];
      if (tab.isNew || !suffixes.some(suffix => otherPath.endsWith(suffix)) || !lifetime ||
          text === undefined || savedBase === undefined) return null;
      companions.push({ path: otherPath, text, savedBase, lifetime, version: editorViewModel.bufferVersion(otherPath) + 1 });
    }
    return companions.sort((left, right) => left.path.localeCompare(right.path));
  }, []);
  const jvmBuildInputRevision = useRef(0);
  const kotlinStyleInputRevisions = useRef(new Map<string, number>());
  const isJvmBuildInput = useMemo(
    () => jvmProjectBuildInputMatcher(kotlinProjectPath, javaProjectContext.context),
    [kotlinProjectPath, javaProjectContext.context],
  );
  const currentBuildInputMatcher = useRef(isJvmBuildInput);
  currentBuildInputMatcher.current = isJvmBuildInput;
  const getProjectSyncRequirement = javaProjectContext.getProjectSyncRequirement;
  const getKotlinBuildInputBlock = useCallback((path: string) => {
    if (path.endsWith(".kts")) return;
    if (hasJvmBuildDrafts(editorStore.getState().tabs, currentBuildInputMatcher.current)) return kotlinBuildDraftMessage;
    const change = projectSyncNotice(getProjectSyncRequirement());
    if (change) {
      return `${change} Synchronize the project in Java Project before using Kotlin project analysis.`;
    }
  }, [getProjectSyncRequirement]);
  const captureProjectBuildInputs = useCallback(() => {
    const revision = jvmBuildInputRevision.current;
    return () => jvmBuildInputRevision.current === revision;
  }, []);
  useLayoutEffect(() => {
    return editorStore.subscribe((state, previous) => {
      if (jvmBuildInputsChanged(previous, state, isJvmBuildInput) ||
          changedSavedJvmBuildInput(previous, state, isJvmBuildInput)) jvmBuildInputRevision.current += 1;
      recordKotlinStyleChanges(kotlinStyleInputRevisions.current, previous, state);
    });
  }, [isJvmBuildInput]);
  const readKotlinStructureDocument = useCallback((includeJava = false, gradleSyntax = false, openPath?: string) => {
    if (libraryDocument && !openPath) return null;
    const state = editorStore.getState();
    const path = openPath ?? state.activeFilePath;
    if (!path || !/\.kts?$/.test(path)) return null;
    const lifetime = editorViewModel.bufferLifetime(path);
    const text = state.contents[path];
    if (!lifetime || text === undefined) return null;
    const projectPrefix = kotlinProjectPath === "." || !kotlinProjectPath ? "" : `${kotlinProjectPath}/`;
    const activeTab = state.tabs.find(tab => tab.filePath === path);
    if (!activeTab) return null;
    const script = path.endsWith(".kts");
    const standaloneScript = isStandaloneKotlinScript(path);
    const supportedScriptDraft = standaloneScript || (gradleSyntax && path.endsWith(".gradle.kts"));
    const buildInputBlock = getKotlinBuildInputBlock(path);
    const otherDirty = !script && state.tabs.some(tab => tab.isDirty && tab.filePath !== path &&
      tab.filePath.startsWith(projectPrefix) && /\.(kt|java)$/.test(tab.filePath));
    const companions = script ? noKotlinDraftCompanions : readKotlinDraftCompanions(
      path, projectPrefix, kotlinMultiDraftAvailable, includeJava ? [".kt", ".java"] : undefined,
    );
    return {
      path, text, lifetime, version: editorViewModel.bufferVersion(path) + 1, companions,
      savedBase: activeTab.isDirty ? state.lastSavedContents[path] : text,
      buildInputBlock,
      buildInputsRevision: script ? undefined : jvmBuildInputRevision.current,
      bufferDirty: activeTab?.isDirty === true,
      dirty: Boolean(activeTab?.isDirty || activeTab?.isNew) || otherDirty || Boolean(buildInputBlock),
      canCheckDraft: Boolean(!buildInputBlock && activeTab && !activeTab.isNew && companions &&
        (activeTab.isDirty || companions.length > 0) && (script ? supportedScriptDraft : path.startsWith(projectPrefix))),
    };
  }, [getKotlinBuildInputBlock, libraryDocument, kotlinProjectPath, kotlinMultiDraftAvailable, readKotlinDraftCompanions]);
  const readKotlinOutlineDocument = useCallback(
    () => readKotlinStructureDocument(mixedDraftOutline),
    [readKotlinStructureDocument, mixedDraftOutline],
  );
  const kotlinDocument = readKotlinOutlineDocument();
  const kotlinTemplatePath = kotlinDocument?.path;
  const kotlinTemplateBuildBlocked = Boolean(kotlinDocument?.buildInputBlock);
  const kotlinTemplateFrameworks = useMemo(() => {
    if (!kotlinTemplatePath || kotlinTemplateBuildBlocked || workspace.isLoading ||
      workspace.switchingWorkspaceId || javaWritesInProgress) return undefined;
    return kotlinTestTemplateFrameworks(kotlinTemplatePath, javaProjectContext.settings.projectPath, javaProjectContext.context);
  }, [kotlinTemplatePath, kotlinTemplateBuildBlocked, workspace.isLoading, workspace.switchingWorkspaceId,
    javaWritesInProgress, javaProjectContext.settings.projectPath, javaProjectContext.context]);
  const [kotlinSymbolSearch, setKotlinSymbolSearch] = useState<{
    current(): boolean;
    status?: "waiting" | "unsupported";
  }>();
  const kotlinSymbolsMethods = refactorKitStatus.capabilities?.methods?.filter(method => method.name === "kotlin.symbols");
  const kotlinSymbolsMethod = kotlinSymbolsMethods?.length === 1 ? kotlinSymbolsMethods[0] : undefined;
  const kotlinSymbolsReadOnly = kotlinSymbolsMethod?.requiresProject === true && kotlinSymbolsMethod.writesWorkspace === false;
  const kotlinSavedProjectOutlineAvailable = kotlinSymbolsReadOnly &&
    ["compilerBacked", "exactUtf16Range", "documentFilter", "semanticLease"]
      .every(feature => kotlinSymbolsMethod.features?.[feature] === true);
  const supportsKotlinSymbolSearch = useCallback((document: NonNullable<ReturnType<typeof readKotlinOutlineDocument>>) => {
    if (document.buildInputBlock || (document.dirty && !document.canCheckDraft)) return false;
    if (document.path.endsWith(".kt"))
      return document.dirty ? kotlinProjectDraftOutlineAvailable : kotlinSavedProjectOutlineAvailable;
    return supportsScriptNavigation("document-symbols", document.path, document.dirty);
  }, [kotlinProjectDraftOutlineAvailable, kotlinSavedProjectOutlineAvailable, supportsScriptNavigation]);
  const semanticProject = activeFilePath?.endsWith(".kt") && kotlinCancellation && kotlinProjectDraftOutlineAvailable &&
    javaProjectContext.context?.status === "available" && kotlinDocument?.companions !== null && !kotlinDocument?.buildInputBlock;
  const semanticScript = activeFilePath?.endsWith(".kts") && !/\.(?:gradle|main)\.kts$/u.test(activeFilePath) &&
    kotlinScriptCancellation && (kotlinScriptOutlineAvailable || kotlinScriptDraftOutlineAvailable);
  const scriptParameterHints = activeFilePath?.endsWith(".kts") && !/\.(?:gradle|main)\.kts$/u.test(activeFilePath) &&
    kotlinScriptCancellation && (standaloneSavedParameterHints || standaloneDraftParameterHints);
  const kotlinSemanticHighlightingScope = !libraryDocument && !javaWritesInProgress && javaProjectContext.settings.sdkHome &&
    (semanticProject || semanticScript) ? JSON.stringify([
      workspace.generation, javaProjectContext.settings.sdkHome, javaProjectContext.settings.projectPath,
      semanticProject ? javaProjectContext.context?.contextHash : undefined,
      kotlinDocument?.buildInputsRevision, kotlinDocument?.companions?.map(({ path, version }) => [path, version]),
      kotlinReferenceHighlightingAvailable,
      kotlinParameterHintsAvailable,
    ]) : undefined;
  const [kotlinCompilerRevision, setKotlinCompilerRevision] = useState(0);
  const kotlinGradleContext = useMemo(() => {
    const { settings, context } = javaProjectContext;
    if (!settings.gradle || context?.status !== "available" ||
        !context.providers.some(provider => provider.providerId === "gradle-effective-v1")) return undefined;
    return {
      ...settings,
      contextSchemaVersion: context.schemaVersion,
      contextHash: context.contextHash,
      snapshotHash: context.snapshotHash,
      platformIdentities: context.sdk.map(sdk => sdk.identitySha256),
    };
  }, [javaProjectContext.settings, javaProjectContext.context]);
  const [kotlinReads] = useState(createKotlinReadQueue);
  const runKotlinQuery = kotlinReads.run;
  const compilerIsCurrent = kotlinReads.captureCompiler();
  const mixedDraftDiagnostics = kotlinDraftFeatures?.kotlinDraftLocalJavaOverlayDiagnostics === true;
  const mixedDraftCompletion = kotlinDraftFeatures?.kotlinDraftLocalJavaOverlayCompletion === true;
  const mixedDraftHover = kotlinDraftFeatures?.kotlinDraftLocalJavaOverlayHover === true;
  const mixedDraftSignatureHelp = kotlinDraftFeatures?.kotlinDraftLocalJavaOverlaySignatureHelp === true;
  const externalDisk = useEditorExternalChangeMonitor({
    port: editorAdapter,
    openFiles: editorState.openFiles,
    activeFile:
      editorState.openFiles.find((file) => file.filePath === editorState.activeFilePath) ?? null,
    workspaceId: workspaceInfo?.id ?? null,
    generation: workspace.generation,
    enabled: !workspace.isLoading,
    getContext: workspace.getContext,
    getOpenFiles: () => editorStore.getState().openFiles,
  });
  const readKotlinDiagnosticDocument = useCallback((path?: string) => {
    const source = readKotlinStructureDocument(mixedDraftDiagnostics, true, path);
    if (!source) return null;
    const diskChanged = externalDisk.issues.some(issue => issue.status !== "unavailable" &&
      (issue.filePath === source.path || source.companions?.some(companion => companion.path === issue.filePath)));
    return { ...source, diskChanged };
  }, [readKotlinStructureDocument, mixedDraftDiagnostics, externalDisk.issues]);
  const kotlinDiagnosticDocument = readKotlinDiagnosticDocument();
  const kotlinDiagnosticPath = kotlinDiagnosticDocument?.path;
  const diagnosticSourceSet = useMemo(() => kotlinDiagnosticPath
    ? kotlinSourceSetKindForFile(kotlinDiagnosticPath, kotlinProjectPath, javaProjectContext.context) : null,
  [kotlinDiagnosticPath, kotlinProjectPath, javaProjectContext.context]);
  const gradleDslDiagnostics = kotlinDiagnosticPath?.endsWith(".gradle.kts") === true;
  const savedScriptDiagnostics = gradleDslDiagnostics
    ? kotlinScriptFeatures?.gradleDslSavedSyntaxDiagnostics === true : kotlinScriptDiagnosticsAvailable;
  const draftScriptDiagnostics = gradleDslDiagnostics
    ? kotlinScriptFeatures?.gradleDslDraftSyntaxDiagnostics === true : kotlinScriptDraftDiagnosticsAvailable;
  const kotlinTestDraftDiagnosticsAvailable = kotlinDraftFeatures?.kotlinTestDraftDiagnostics === true;
  const kotlinDraftDiagnosticsAvailable = !javaWritesInProgress && kotlinDraftMethod?.requiresProject === true &&
    (diagnosticSourceSet !== "test" || kotlinTestDraftDiagnosticsAvailable) &&
    !kotlinDraftMethod.writesWorkspace && ["kotlinImmutableEditorOverlayDiagnostics", "snapshotBound", "semanticLease"]
      .every(feature => kotlinDraftMethod.features?.[feature] === true);
  const kotlinRuntime = [
    refactorKitStatus.status?.available, refactorKitStatus.status?.path, refactorKitStatus.status?.version,
    refactorKitStatus.capabilities?.provider, refactorKitStatus.capabilities?.providerVersion,
    refactorKitStatus.capabilities?.apiVersion,
  ];
  const projectDiagnosticsKey = JSON.stringify([
    ...kotlinRuntime, kotlinCancellation,
    refactorKitStatus.capabilities?.methods?.filter(method => method.name === "kotlin.diagnostics")
      .map(method => JSON.stringify([method.requiresProject, method.writesWorkspace,
        Object.keys(method.features ?? {}).filter(feature => method.features?.[feature] === true).sort()])).sort(),
    Object.keys(kotlinDraftFeatures ?? {}).filter(feature => kotlinDraftFeatures?.[feature] === true &&
      (feature.endsWith("Diagnostics") || ["semanticLease", "snapshotBound", "mixedJvmJavaContext",
        "kotlinDraftSameSourceSetOverlayDocuments", "kotlinDraftExpectedOverlayHash"].includes(feature))).sort(),
  ]);
  const scriptDiagnosticsKey = JSON.stringify([
    ...kotlinRuntime, kotlinScriptCancellation,
    Object.keys(kotlinScriptFeatures ?? {}).filter(feature =>
      feature.endsWith("Diagnostics") && kotlinScriptFeatures?.[feature] === true).sort(),
  ]);
  const projectDiagnosticsRuntime = useMemo(() => ({ key: projectDiagnosticsKey }), [projectDiagnosticsKey]);
  const scriptDiagnosticsRuntime = useMemo(() => ({ key: scriptDiagnosticsKey }), [scriptDiagnosticsKey]);
  const savedKotlinCheckMode = kotlinDiagnosticPath?.endsWith(".kts")
    ? !javaWritesInProgress && kotlinScriptCancellation && savedScriptDiagnostics ? "saved" : undefined
    : kotlinDraftDiagnosticsAvailable && kotlinCancellation && javaProjectContext.context?.status === "available"
      ? kotlinTestDraftDiagnosticsAvailable || diagnosticSourceSet === "main" ? "overlay" : "automatic-overlay"
      : undefined;
  const kotlinDiagnostics = useKotlinDiagnostics({
    document: kotlinDiagnosticDocument,
    workspaceId: workspace.currentWorkspaceId,
    generation: workspace.generation,
    compilerRevision: kotlinCompilerRevision,
    runtimes: { project: projectDiagnosticsRuntime, script: scriptDiagnosticsRuntime },
    settings: javaProjectContext.settings,
    gradleContext: kotlinGradleContext,
    draftAvailable: kotlinDraftDiagnosticsAvailable,
    getProjectContextRevision: javaProjectContext.getContextRevision,
    savedCheckMode: savedKotlinCheckMode,
    savedScriptAvailable: savedScriptDiagnostics,
    draftScriptAvailable: !javaWritesInProgress && draftScriptDiagnostics,
    automaticDraftCheck: kotlinDiagnosticPath?.endsWith(".kts") ? kotlinScriptCancellation : kotlinCancellation,
    getCurrentDocument: readKotlinDiagnosticDocument,
    isWorkspaceCurrent: (allowMetadataRefresh) => {
      const context = getWorkspaceContext();
      const workspaceReady = (allowMetadataRefresh && context.isMetadataLoading) ||
        (!context.isSwitching && !context.isMetadataLoading);
      return context.workspaceId === workspace.currentWorkspaceId && context.generation === workspace.generation &&
        compilerIsCurrent() && workspaceReady && !javaWritesInProgressRef.current;
    },
    loadSaved: loadSavedKotlinSource,
    read: (request, isCurrent, signal, automatic) => {
      if (!request.path.endsWith(".kts") || !kotlinScriptCancellation)
        return runKotlinQuery(() => readKotlinDiagnostics(request), isCurrent);
      const read = (worker: AbortSignal) => readKotlinDiagnostics(request, worker);
      return automatic ? kotlinReads.runBackground(read, isCurrent, signal)
        : kotlinReads.runManualDiagnostics(read, isCurrent, signal);
    },
    readDraft: (request, draft, isCurrent, signal, automatic) => {
      if (!(request.path.endsWith(".kts") ? kotlinScriptCancellation : kotlinCancellation))
        return runKotlinQuery(() => readKotlinDraftDiagnostics(request, draft), isCurrent);
      if (automatic)
        return kotlinReads.runBackground(worker => readKotlinDraftDiagnostics(request, draft, worker), isCurrent, signal);
      return kotlinReads.runManualDiagnostics(worker => readKotlinDraftDiagnostics(request, draft, worker), isCurrent, signal);
    },
  });
  const revealKotlinLocation = documentNavigation.revealCurrentLocation;
  const openKotlinLocation = documentNavigation.navigateToLocation;
  const cancelHistoryTravel = documentNavigation.cancelHistoryTravel;
  const beginKotlinResultNavigation = useCallback(() => {
    cancelHistoryTravel();
    retireKotlinNavigation();
    const cancellation = new AbortController();
    kotlinResultNavigationCancellation.current = cancellation;
    return cancellation.signal;
  }, [cancelHistoryTravel, retireKotlinNavigation]);
  const kotlinSearchSequence = useRef(0);
  const kotlinSearchCancellation = useRef<KotlinNavigationRequest>();
  const getKotlinProjectContextRevision = javaProjectContext.getContextRevision;
  const kotlinProjectContextRevision = getKotlinProjectContextRevision();
  const kotlinProjectPrefix = kotlinProjectPath === "." || !kotlinProjectPath ? "" : `${kotlinProjectPath}/`;
  const kotlinDraftToolchainRevision = [
    workspace.generation,
    kotlinCompilerRevision,
    javaProjectContext.settings.sdkHome,
  ];
  const projectAssistanceKey = JSON.stringify([
    ...kotlinRuntime, kotlinCancellation, javaWritesInProgress,
    Object.keys(kotlinDraftFeatures ?? {}).filter(feature => kotlinDraftFeatures?.[feature] === true &&
      (feature.startsWith("kotlin") || ["semanticLease", "snapshotBound", "mixedJvmJavaContext"].includes(feature))).sort(),
  ]);
  const scriptAssistanceKey = JSON.stringify([
    ...kotlinRuntime, kotlinScriptCancellation, javaWritesInProgress,
    Object.keys(kotlinScriptFeatures ?? {}).filter(feature => kotlinScriptFeatures?.[feature] === true).sort(),
  ]);
  const projectAssistanceRuntime = useMemo(() => ({ key: projectAssistanceKey }), [projectAssistanceKey]);
  const scriptAssistanceRuntime = useMemo(() => ({ key: scriptAssistanceKey }), [scriptAssistanceKey]);
  const currentKotlinAssistanceRuntime = useRef({ project: projectAssistanceRuntime, script: scriptAssistanceRuntime });
  currentKotlinAssistanceRuntime.current = { project: projectAssistanceRuntime, script: scriptAssistanceRuntime };
  const projectNavigationKey = JSON.stringify([
    ...kotlinRuntime, kotlinCancellation,
    refactorKitStatus.capabilities?.methods
      ?.filter(method => ["intelligence.query", "kotlin.symbols", "kotlin.dependencySource"].includes(method.name))
      .map(method => JSON.stringify([method.name, method.requiresProject, method.writesWorkspace,
        Object.keys(method.features ?? {}).filter(feature => method.features?.[feature] === true).sort()]))
      .sort(),
  ]);
  const projectNavigationRuntime = useMemo(() => ({ key: projectNavigationKey }), [projectNavigationKey]);
  const currentKotlinNavigationRuntime = useRef({ project: projectNavigationRuntime, script: scriptAssistanceRuntime });
  currentKotlinNavigationRuntime.current = { project: projectNavigationRuntime, script: scriptAssistanceRuntime };
  const captureKotlinNavigationRuntime = useCallback((script: boolean) => {
    const scope = script ? "script" : "project";
    const runtime = script ? scriptAssistanceRuntime : projectNavigationRuntime;
    return () => currentKotlinNavigationRuntime.current[scope] === runtime;
  }, [projectNavigationRuntime, scriptAssistanceRuntime]);
  const kotlinAssistDiskChanges = externalDisk.issues
    .filter(({ filePath, status }) => status !== "unavailable" && (
      filePath === activeFilePath ||
      (activeFilePath?.endsWith(".kt") && filePath.startsWith(kotlinProjectPrefix) && /\.(kt|java)$/.test(filePath))
    ))
    .map(({ filePath, status }) => [filePath, status]);
  const kotlinDraftAssistRevision = activeFilePath?.endsWith(".kt") ? JSON.stringify([
    ...kotlinDraftToolchainRevision,
    projectAssistanceRuntime.key,
    kotlinAssistDiskChanges,
    kotlinProjectContextRevision,
    kotlinDocument?.buildInputsRevision,
    kotlinDocument?.buildInputBlock,
    readKotlinDraftCompanions(activeFilePath, kotlinProjectPrefix, true, [".kt", ".java"])
      ?.map(({ path, version }) => [path, version]),
  ]) : activeFilePath?.endsWith(".kts")
    ? JSON.stringify([...kotlinDraftToolchainRevision, scriptAssistanceRuntime.key, kotlinAssistDiskChanges])
    : undefined;
  useLayoutEffect(() => {
    for (const operation of [kotlinDefinitionCancellation.current, kotlinSearchCancellation.current]) {
      if (!operation) continue;
      if (operation.runtimeIsCurrent?.() === false) {
        if (operation === kotlinDefinitionCancellation.current) retireKotlinDefinition();
        else {
          operation.controller.abort();
          kotlinSearchCancellation.current = undefined;
        }
      } else if (operation.projectRevision !== undefined && operation.projectRevision !== kotlinProjectContextRevision) {
        operation.controller.abort();
      }
    }
  }, [captureKotlinNavigationRuntime, kotlinProjectContextRevision, retireKotlinDefinition]);
  const kotlinDefinitionSettings = useRef(javaProjectContext.settings);
  kotlinDefinitionSettings.current = javaProjectContext.settings;
  const kotlinDefinitionGradleContext = useRef(kotlinGradleContext);
  kotlinDefinitionGradleContext.current = kotlinGradleContext;
  const currentKotlinProjectContext = useRef(javaProjectContext.context);
  currentKotlinProjectContext.current = javaProjectContext.context;
  const kotlinEditSequence = useRef(0);
  const [kotlinEditReview, setKotlinEditReview] = useState<{
    id: number;
    path: string;
    title: string;
    operation: KotlinEditPreview["operation"];
    isCurrent(): boolean;
    reportStaleBuffers(): void;
    loadParameters?(): Promise<KotlinChangeSignatureParameters>;
    preview(name: string, acceptExternalConsumerRisk: boolean, signature?: KotlinSignatureChange): Promise<KotlinEditPreview>;
    apply(preview: KotlinEditPreview): Promise<void>;
  }>();
  useLayoutEffect(() => {
    if (!kotlinEditReview) return;
    const retireObsoleteReview = () => {
      if (kotlinEditSequence.current !== kotlinEditReview.id || kotlinEditReview.isCurrent()) return;
      kotlinEditSequence.current += 1;
      setKotlinEditReview(current => current === kotlinEditReview ? undefined : current);
      kotlinEditReview.reportStaleBuffers();
    };
    retireObsoleteReview();
    return editorStore.subscribe(retireObsoleteReview);
  }, [kotlinEditReview, kotlinReviewRuntime]);
  const [kotlinEditUndo, setKotlinEditUndo] = useState<{
    label: string;
    isCurrent(): boolean;
    undo(): Promise<void>;
  }>();
  const [kotlinEditNotice, setKotlinEditNotice] = useState<{
    isCurrent(): boolean;
    message: string;
    error?: boolean;
    pending?: true;
  }>();
  const writeKotlinEdit = useCallback((
    path: string,
    before: string,
    isCurrent: () => boolean,
    validate: () => void,
    write: () => Promise<KotlinEditMutation>,
    destination?: string,
    affectedPaths?: readonly string[],
  ) => kotlinReads.runMutation(async () => {
    if (javaWritesInProgressRef.current || !isCurrent())
      throw new Error("Finish the active source operation before changing saved Kotlin.");
    validate();
    const finish = beginJavaProjectWrite();
    try {
      const beforeWrite = new Map([[path, before]]);
      if (affectedPaths) {
        const contents = editorStore.getState().contents;
        for (const affected of affectedPaths) {
          if (affected !== path && contents[affected] !== undefined)
            beforeWrite.set(affected, contents[affected]);
        }
      }
      let result;
      try {
        result = await write();
      } catch (error) {
        if (isCurrent()) {
          const changed = (await Promise.all([...beforeWrite].map(async ([filePath, text]) => {
            const saved = await editorAdapter.readPreviewContent(filePath).catch(() => undefined);
            return saved?.content === text ? undefined : {
              path: filePath, change: "edit" as const, primary: filePath === path,
            };
          }))).filter(change => change !== undefined);
          if (isCurrent() && changed.length > 0) {
            retireJavaProjectContext();
            if (!destination)
              await reconcileJavaProjectChanges(changed, isCurrent);
          }
        }
        throw error;
      }
      if (!isCurrent()) throw new Error("The workspace changed while RefactorKit was writing.");
      if (result.path !== (destination ?? path) || (destination && !result.changedFiles?.some(change =>
        change.change === "move" && change.previousPath === path && change.path === destination))) {
        retireJavaProjectContext();
        throw new Error("RefactorKit returned an unrelated Kotlin transaction. Check the saved source before retrying.");
      }
      retireJavaProjectContext();
      const warning = await reconcileJavaProjectChanges(result.changedFiles ?? [{ path, change: "edit", primary: true }], isCurrent);
      return { result, warning, messages: result.warnings.join(" ") };
    } finally {
      finish();
    }
  }, isCurrent), [beginJavaProjectWrite, kotlinReads, reconcileJavaProjectChanges, retireJavaProjectContext]);
  const reviewKotlinEdit = useCallback((path: string, target: KotlinEditTarget) => {
    const source = readKotlinStructureDocument();
    const { workspaceId, generation, isSwitching, isMetadataLoading } = getWorkspaceContext();
    const { identity: runtime, capabilities } = currentKotlinReviewRuntime.current;
    if (!workspaceId || isSwitching || isMetadataLoading || javaWritesInProgressRef.current || source?.path !== path ||
        !path.endsWith(".kt") || source.buildInputBlock || !runtime ||
        !kotlinReviewOffered(capabilities?.methods, target.operation, capabilities?.languageKernel?.schema)) return;
    const id = ++kotlinEditSequence.current;
    const projectRevision = getKotlinProjectContextRevision();
    const settings = kotlinDefinitionSettings.current;
    const context = currentKotlinProjectContext.current;
    const inWorkspace = () => {
      const workspace = getWorkspaceContext();
      return workspace.workspaceId === workspaceId && workspace.generation === generation &&
        !workspace.isSwitching && !workspace.isMetadataLoading;
    };
    const sameBuffer = () => inWorkspace() && editorStore.getState().activeFilePath === path &&
      editorViewModel.bufferLifetime(path) === source.lifetime;
    const isCurrent = () => {
      const document = readKotlinStructureDocument();
      return kotlinEditSequence.current === id && sameBuffer() &&
        currentKotlinReviewRuntime.current.identity === runtime &&
        getKotlinProjectContextRevision() === projectRevision &&
        kotlinDefinitionSettings.current === settings && currentKotlinProjectContext.current === context &&
        document?.path === path && document.version === source.version && document.text === source.text &&
        !document.buildInputBlock && document.buildInputsRevision === source.buildInputsRevision;
    };
    const requestId = `kotlin-edit-${id}`;
    const labels = kotlinReviewLabels[target.operation];
    const request = {
      workspaceId, workspaceGeneration: generation, requestId, path, text: source.text,
      projectPath: settings.projectPath, sdkHome: settings.sdkHome, mavenRepository: settings.mavenRepository,
      activeMavenProfiles: settings.activeMavenProfiles, inactiveMavenProfiles: settings.inactiveMavenProfiles,
    };
    const operationContext = context?.status === "available" ? {
      ...settings,
      snapshotHash: context.snapshotHash,
      contextHash: context.contextHash,
      contextSchemaVersion: context.schemaVersion,
      platformIdentities: context.sdk.map(sdk => sdk.identitySha256),
    } : undefined;
    let approval: { preview: KotlinEditPreview; verifySaved(): void } | undefined;
    let verifyParameterBuffers: (() => void) | undefined;
    let verifyReviewBuffers: (() => void) | undefined;
    const savedBuffersAreCurrent = () => {
      try {
        verifyReviewBuffers?.();
        return true;
      } catch {
        return false;
      }
    };

    const { operation } = target;
    const readsParameters = operation === "changeSignature.reorderParameters" ||
      operation === "changeSignature.addParameter" || operation === "changeSignature.removeParameter" ||
      operation === "changeSignature.changeParameterType";
    setKotlinEditReview({
      id, path, title: labels.title, operation: target.operation,
      isCurrent: () => isCurrent() && savedBuffersAreCurrent(),
      reportStaleBuffers() {
        if (savedBuffersAreCurrent() || !sameBuffer()) return;
        const retiredRevision = kotlinEditSequence.current;
        setKotlinEditNotice({ isCurrent: () => kotlinEditSequence.current === retiredRevision && sameBuffer(),
          message: "Editor buffers changed after the review started. Reopen the Kotlin review.", error: true });
      },
      loadParameters: readsParameters ? async () => {
        if (!operationContext || source.dirty || !isCurrent())
          throw new Error("Synchronize the saved Kotlin project before reading parameters.");
        const verifySaved = editorViewModel.reviewSavedBuffers();
        verifySaved();
        verifyReviewBuffers = verifySaved;
        const result = await runKotlinQuery(() => {
          verifySaved();
          return readKotlinChangeSignatureParameters(request, operationContext, {
            line: target.position.line - 1, character: target.position.column - 1,
          }, operation);
        }, isCurrent);
        verifySaved();
        if (!isCurrent() || result.requestId !== requestId || result.path !== path)
          throw new Error("The saved Kotlin parameter list is no longer current.");
        verifyParameterBuffers = verifySaved;
        return result;
      } : undefined,
      async preview(name, acceptExternalConsumerRisk, signature) {
        approval = undefined;
        const style = operation === "formatFile" || operation === "organizeImports"
          ? captureKotlinStyleInputs(path, settings.projectPath, kotlinStyleInputRevisions.current, editorStore.getState)
          : undefined;
        const verifyStyle = () => {
          const dirtyStyle = style?.dirtyPath();
          if (dirtyStyle) throw new Error(kotlinStyleDraftMessage(dirtyStyle));
          if (style && !style.isCurrent()) throw new Error("The Kotlin project style changed. Preview the edit again.");
        };
        verifyStyle();
        if (source.dirty) throw new Error("Save the modified project files and reopen the Kotlin review.");
        if (!operationContext)
          throw new Error("Synchronize the project in Java Project and reopen the Kotlin review.");
        const verifyBuffers = readsParameters ? verifyParameterBuffers : editorViewModel.reviewSavedBuffers();
        if (!verifyBuffers) throw new Error("Reopen the Kotlin review to read the current parameters.");
        const verifySaved = () => {
          verifyStyle();
          verifyBuffers();
        };
        const verifyCurrent = () => {
          if (!isCurrent()) throw new Error("The saved source is no longer current. Reopen the Kotlin review.");
          verifySaved();
        };
        verifyCurrent();
        verifyReviewBuffers = verifySaved;
        const prepare = (): Promise<KotlinEditPreview> => {
          if (target.operation === "extractVariable")
            return previewKotlinExtractVariable(request, operationContext, target.range, name);
          if (target.operation === "extractMethod")
            return previewKotlinExtractMethod(request, operationContext, target.range, name);
          if ("position" in target) {
            const position = { line: target.position.line - 1, character: target.position.column - 1 };
            switch (target.operation) {
              case "renameSymbol": return previewKotlinRename(request, operationContext, position, name, acceptExternalConsumerRisk);
              case "moveDeclaration": return previewKotlinMove(request, operationContext, position, name, acceptExternalConsumerRisk);
              case "safeDelete": return previewKotlinSafeDelete(request, operationContext, position);
              case "inlineVariable": return previewKotlinInlineVariable(request, operationContext, position);
              case "inlineMethod": return previewKotlinInlineMethod(request, operationContext, position);
              case "changeSignature.reorderParameters":
                if (!signature || !("order" in signature)) throw new Error("Choose a Kotlin parameter order before preview.");
                return previewKotlinReorderParameters(request, operationContext, position, signature.order);
              case "changeSignature.addParameter":
                if (!signature || !("defaultArgument" in signature)) throw new Error("Enter an Int argument for existing calls.");
                return previewKotlinAddParameter(request, operationContext, position, name, signature.defaultArgument);
              case "changeSignature.removeParameter":
                return previewKotlinRemoveParameter(request, operationContext, position, name);
              case "changeSignature.changeReturnType":
                return previewKotlinChangeReturnType(request, operationContext, position,
                  signature && "returnType" in signature ? signature.returnType : "Long", acceptExternalConsumerRisk);
              case "changeSignature.changeParameterType":
                return previewKotlinChangeParameterType(request, operationContext, position, name);
            }
          }
          return target.operation === "formatFile"
            ? previewKotlinFormat(request, operationContext)
            : previewKotlinOrganizeImports(request, operationContext);
        };
        const result = await runKotlinQuery(() => {
          verifyCurrent();
          return prepare();
        }, isCurrent);
        verifyCurrent();
        if (result.requestId !== requestId || result.path !== path ||
            result.operation !== target.operation ||
            ((result.operation === "renameSymbol" || result.operation === "extractVariable" || result.operation === "extractMethod") && result.newName !== name) ||
            (result.operation === "moveDeclaration" && result.targetPackage !== name) ||
            (result.operation === "changeSignature.reorderParameters" && (!signature || !("order" in signature) ||
              result.order.length !== signature.order.length ||
              result.order.some((name, index) => name !== signature.order[index]))) ||
            ((result.operation === "changeSignature.removeParameter" || result.operation === "changeSignature.changeParameterType") && result.parameterName !== name) ||
            (result.operation === "changeSignature.addParameter" && (!signature || !("defaultArgument" in signature) ||
              result.parameterName !== name || result.defaultArgument !== signature.defaultArgument)))
          throw new Error("RefactorKit returned a preview for a different Kotlin edit.");
        approval = { preview: result, verifySaved };
        return result;
      },
      async apply(preview) {
        if (!preview.canApply || !isCurrent() || !operationContext ||
            approval?.preview !== preview)
          throw new Error("Review the current saved Kotlin edit before applying it.");
        const { verifySaved } = approval;
        verifySaved();
        approval = undefined;
        const destination = preview.operation === "moveDeclaration" ? preview.destination : undefined;
        const affectedPaths = "affectedFiles" in preview ? preview.affectedFiles : undefined;
        const { result, warning, messages } = await writeKotlinEdit(path, source.text, inWorkspace, () => {
          if (!isCurrent()) throw new Error("The Kotlin project context changed. Reopen the review.");
          verifySaved();
          verifyReviewBuffers = undefined;
        }, () => applyKotlinEdit(request, operationContext, preview.planId), destination, affectedPaths);
        if (!inWorkspace()) return;
        const committedPath = destination ?? path;
        const activeAt = (filePath: string) => {
          const lifetime = editorViewModel.bufferLifetime(filePath);
          return () => inWorkspace() && Boolean(lifetime) && editorStore.getState().activeFilePath === filePath &&
            editorViewModel.bufferLifetime(filePath) === lifetime;
        };
        const editedPaths = !destination && affectedPaths && affectedPaths.length > 1 ? new Set(affectedPaths) : undefined;
        const committed = editedPaths ? () => {
          const active = editorStore.getState().activeFilePath;
          return inWorkspace() && active !== null && editedPaths.has(active) && Boolean(editorViewModel.bufferLifetime(active));
        } : destination ? activeAt(committedPath) : sameBuffer;
        setKotlinEditReview(undefined);
        setKotlinEditNotice({ isCurrent: committed, message: warning ?? (messages || `${labels.action} applied.`), error: Boolean(warning) });
        setKotlinEditUndo({
          label: labels.undo,
          isCurrent: committed,
          async undo() {
            try {
              if (!committed()) throw new Error("Open a file from the Kotlin edit before undoing.");
              const verifySaved = editorViewModel.reviewSavedBuffers();
              const document = editedPaths ? undefined : readKotlinStructureDocument();
              if (!editedPaths && (!document || document.dirty || document.path !== committedPath))
                throw new Error("Save modified files before undoing the Kotlin edit.");
              const saved = document ? { filePath: document.path, content: document.text }
                : await editorAdapter.readPreviewContent(committedPath);
              if (saved.filePath !== committedPath) throw new Error("Could not verify the saved Kotlin edit source.");
              const text = saved.content;
              verifySaved();
              if (!committed()) throw new Error("Open a file from the Kotlin edit before undoing.");
              const { warning, messages } = await writeKotlinEdit(committedPath, text, inWorkspace,
                () => {
                  if (!committed()) throw new Error("Open a file from the Kotlin edit before undoing.");
                  verifySaved();
                },
                () => rollbackKotlinEdit({ ...request, path: committedPath, text }, operationContext, result.transactionId),
                destination ? path : undefined, affectedPaths);
              if (inWorkspace()) {
                setKotlinEditUndo(undefined);
                setKotlinEditNotice({ isCurrent: destination ? activeAt(path) : committed,
                  message: warning ?? [`${labels.action} undone.`, messages].filter(Boolean).join(" "), error: Boolean(warning) });
              }
            } catch (cause) {
              if (inWorkspace()) setKotlinEditNotice({ isCurrent: committed, error: true,
                message: cause instanceof Error ? cause.message : String(cause) });
            }
          },
        });
      },
    });
  }, [getWorkspaceContext, getKotlinProjectContextRevision, readKotlinStructureDocument, runKotlinQuery, writeKotlinEdit]);
  const supportsKotlinReview = (operation: KotlinEditPreview["operation"]) =>
    kotlinReviewRuntime !== null && kotlinReviewOffered(refactorKitStatus.capabilities?.methods, operation,
      refactorKitStatus.capabilities?.languageKernel?.schema);
  const kotlinReviewBlocked = Boolean(kotlinDocument?.buildInputBlock);
  const kotlinVariableReviewReady = javaProjectContext.context?.status === "available" &&
    !javaWritesInProgress && !kotlinDocument?.dirty && kotlinDocument?.path.endsWith(".kt");
  const kotlinDraftSequence = useRef(0);
  const [kotlinAssistNotice, setKotlinAssistNotice] = useState<{
    isCurrent(): boolean;
    message: string;
    recovery: KotlinToolchainRecovery | "formatter";
  }>();
  const assistKotlinDraft = useCallback<KotlinDraftAssist>(async ({ path, ...draft }, signal) => {
    const compilerIsCurrent = kotlinReads.captureCompiler();
    const buildInputsRevision = jvmBuildInputRevision.current;
    const origin = getWorkspaceContext();
    const { workspaceId, generation } = origin;
    const settings = kotlinDefinitionSettings.current;
    const script = path.endsWith(".kts");
    const runtime = script ? scriptAssistanceRuntime : projectAssistanceRuntime;
    const runtimeIsCurrent = () => currentKotlinAssistanceRuntime.current[script ? "script" : "project"] === runtime;
    const projectRevision = script ? undefined : getKotlinProjectContextRevision();
    const gradleContext = script ? undefined : kotlinDefinitionGradleContext.current;
    const lifetime = editorViewModel.bufferLifetime(path);
    if (!workspaceId || !lifetime || !settings.sdkHome || !runtimeIsCurrent() || javaWritesInProgressRef.current ||
        (!path.endsWith(".kt") && !script)) return null;
    const editorState = editorStore.getState();
    const selectedTab = editorState.tabs.find(tab => tab.filePath === path);
    if (!selectedTab || selectedTab.isNew) return null;
    const dirty = selectedTab.isDirty === true;
    const savedBase = dirty ? editorState.lastSavedContents[path] : draft.text;
    const usesStyle = draft.kind === "format" || draft.kind === "organizeImports";
    const editsBuffer = usesStyle || draft.kind === "quickFix";
    if (draft.kind === "organizeImports" && (script || !kotlinDraftOrganizeImportsAvailable)) return null;
    if (draft.kind === "documentSymbols" && !(script ? kotlinScriptCancellation
      : kotlinCancellation && kotlinProjectDraftOutlineAvailable && currentKotlinProjectContext.current?.status === "available")) return null;
    if (draft.kind === "documentSymbols" && draft.parameterHintLines && !script && !kotlinParameterHintLinesAvailable) return null;
    if (draft.kind === "format" && draft.formatLines &&
        !(script ? kotlinScriptSelectionFormatting : kotlinProjectSelectionFormatting)) return null;
    if (script) {
      if (draft.kind === "quickFix" || draft.kind === "organizeImports" || path.endsWith(".main.kts")) return null;
      if (draft.kind === "format") {
        if (!kotlinScriptFormattingAvailable) return null;
      } else if (draft.kind === "documentSymbols") {
        const supported = draft.parameterHintLines
          ? (dirty ? standaloneDraftParameterHints : standaloneSavedParameterHints)
          : (dirty ? kotlinScriptDraftOutlineAvailable : kotlinScriptOutlineAvailable);
        if (path.endsWith(".gradle.kts") || !supported) return null;
      } else {
        if (path.endsWith(".gradle.kts")) return null;
        const capability = kotlinScriptAssistance[draft.kind];
        if (!(dirty ? capability.draft : capability.saved)) return null;
      }
    }
    const prefix = settings.projectPath === "." || !settings.projectPath ? "" : `${settings.projectPath}/`;
    const style = usesStyle
      ? captureKotlinStyleInputs(path, script ? "." : settings.projectPath, kotlinStyleInputRevisions.current, editorStore.getState)
      : undefined;
    const dirtyStyle = style?.dirtyPath();
    if (dirtyStyle) {
      if (!signal.aborted) setKotlinEditNotice({
        isCurrent: () => {
          const workspace = getWorkspaceContext();
          return workspace.workspaceId === workspaceId && workspace.generation === generation &&
            !workspace.isSwitching && !workspace.isMetadataLoading &&
            editorStore.getState().activeFilePath === path && editorViewModel.bufferLifetime(path) === lifetime &&
            style?.dirtyPath() === dirtyStyle;
        },
        message: kotlinStyleDraftMessage(dirtyStyle), error: true,
      });
      return null;
    }
    if (!(script && draft.kind === "format") && getKotlinBuildInputBlock(path)) return null;
    const allowCompanions = draft.kind === "signatureHelp" ? kotlinMultiDraftSignatureHelp
      : draft.kind === "quickFix" ? kotlinMultiDraftImports
      : draft.kind === "organizeImports" || kotlinMultiDraftAvailable;
    const includeJava = (draft.kind === "completion" && mixedDraftCompletion)
      || (draft.kind === "hover" && mixedDraftHover)
      || (draft.kind === "signatureHelp" && mixedDraftSignatureHelp)
      || (draft.kind === "quickFix" && kotlinImportsWithJavaDrafts)
      || (draft.kind === "organizeImports" && kotlinOrganizeImportsWithJavaDrafts)
      || (draft.kind === "documentSymbols" && mixedDraftOutline);
    const suffixes = includeJava ? [".kt", ".java"] : undefined;
    const companions = script || draft.kind === "format" ? noKotlinDraftCompanions
      : readKotlinDraftCompanions(path, prefix, allowCompanions, suffixes);
    if (!companions) return null;
    const activeVersion = editorViewModel.bufferVersion(path);
    const scopeIsCurrent = () => {
      const workspace = getWorkspaceContext();
      return compilerIsCurrent() && runtimeIsCurrent() && !javaWritesInProgressRef.current && !workspace.isSwitching && !workspace.isMetadataLoading &&
        workspace.workspaceId === workspaceId && workspace.generation === generation &&
        kotlinDefinitionSettings.current === settings &&
        (script || (!getKotlinBuildInputBlock(path) && jvmBuildInputRevision.current === buildInputsRevision &&
          getKotlinProjectContextRevision() === projectRevision && kotlinDefinitionGradleContext.current === gradleContext)) &&
        editorStore.getState().activeFilePath === path && editorViewModel.bufferLifetime(path) === lifetime;
    };
    const current = () => {
      const editor = editorStore.getState();
      return scopeIsCurrent() &&
        editor.tabs.some(tab => tab.filePath === path && !tab.isNew && (tab.isDirty === true) === dirty) &&
        (!dirty || editor.lastSavedContents[path] === savedBase) &&
        (script || draft.kind === "format" || sameKotlinDraftCompanions(
          companions, readKotlinDraftCompanions(path, prefix, allowCompanions, suffixes))) &&
        (!style || style.isCurrent()) &&
        editorViewModel.bufferVersion(path) === activeVersion && editor.contents[path] === draft.text;
    };
    const sdkHome = settings.sdkHome;
    let finishEditNotice: (() => void) | undefined;
    try {
      const response = await readWhileKotlinEditorCurrent(editorStore.subscribe, current, signal, async cancellation => {
        if (usesStyle) {
          const notice = {
            isCurrent: () => !cancellation.aborted && current(),
            message: draft.kind === "organizeImports" ? "Organizing Kotlin imports…" : "Formatting Kotlin…",
            pending: true as const,
          };
          const clear = () => setKotlinEditNotice(active => active === notice ? undefined : active);
          cancellation.addEventListener("abort", clear, { once: true });
          finishEditNotice = () => {
            cancellation.removeEventListener("abort", clear);
            clear();
          };
          setKotlinEditNotice(notice);
        }
        const [saved, companionsMatch] = await Promise.all([
          loadSavedKotlinSource(path),
          matchesJvmDraftBases(loadSavedKotlinSource, companions, () => !cancellation.aborted && current(), cancellation),
        ]);
        if (cancellation.aborted || !current()) return null;
        if (saved.filePath !== path || saved.content !== savedBase || !companionsMatch) {
          if (editsBuffer) setKotlinEditNotice({ isCurrent: current, error: true,
            message: companionsMatch ? kotlinEditSourceChanged : kotlinCompanionBaseChanged });
          return null;
        }
        const styleRevisions = style && await readKotlinStyleRevisions(workspaceId, generation, style.paths);
        if (cancellation.aborted || !current()) return null;
        const request = {
          workspaceId, workspaceGeneration: generation, path, text: saved.content,
          projectPath: settings.projectPath, sdkHome, mavenRepository: settings.mavenRepository,
          activeMavenProfiles: settings.activeMavenProfiles, inactiveMavenProfiles: settings.inactiveMavenProfiles,
          requestId: `kotlin-draft-${++kotlinDraftSequence.current}`, gradleContext,
        };
        let result: KotlinDraftResult | null;
        if (draft.kind === "documentSymbols") {
          const usesDraft = !script || dirty;
          const outline = await kotlinReads.runBackground(
            backgroundSignal => script
              ? draft.parameterHintLines ? readKotlinScriptParameterHints(
                  request, draft.parameterHintLines, usesDraft ? { text: draft.text, version: draft.version } : undefined, backgroundSignal)
                : usesDraft ? readKotlinScriptDraftOutline(request, draft, backgroundSignal) : readKotlinStructure(request, backgroundSignal)
              : readKotlinDraftOutline(request, { ...draft, companions: kotlinDraftOverlayDocuments(companions) },
                backgroundSignal, kotlinReferenceHighlightingAvailable && !draft.parameterHintLines),
            current, cancellation,
          );
          if (!outline || outline.path !== path || outline.requestId !== request.requestId ||
              (usesDraft && (!("version" in outline) || outline.version !== draft.version))) return null;
          result = { kind: "documentSymbols", path, version: draft.version, symbols: outline.symbols,
            references: outline.references, parameterHints: outline.parameterHints, inferredTypeHints: outline.inferredTypeHints,
            parameterHintLines: outline.parameterHintLines };
        } else if ((draft.kind === "hover" || draft.kind === "completion" || draft.kind === "signatureHelp") &&
            (script ? kotlinScriptCancellation : kotlinCancellation)) {
          result = await kotlinReads.runCursor(
            draft.kind === "hover" ? "hover" : "typing",
            cursorSignal => readKotlinDraft(request, draft, kotlinDraftOverlayDocuments(companions),
              script ? !dirty : undefined, cursorSignal),
            current, cancellation,
          );
        } else {
          result = await runKotlinQuery(
            () => readKotlinDraft(request, draft, kotlinDraftOverlayDocuments(companions),
              script && draft.kind !== "format" ? !dirty : undefined,
              script && !kotlinScriptCancellation ? undefined : cancellation),
            () => !cancellation.aborted && current(),
          );
        }
        if (result && !editsBuffer && (cancellation.aborted ||
            !await matchesJvmDraftBases(loadSavedKotlinSource, [{ path, savedBase: saved.content }, ...companions],
              () => !cancellation.aborted && current(), cancellation))) {
          return null;
        }
        return { result, savedText: saved.content, styleRevisions };
      });
      if (!response || signal.aborted || !current()) return null;
      const { result, savedText, styleRevisions } = response;
      if (result) setKotlinAssistNotice(previous =>
        previous?.recovery === "formatter" && draft.kind !== "format" ? previous : undefined);
      return result?.kind === "quickFix" || result?.kind === "format" || result?.kind === "organizeImports"
        ? { ...result, isCurrent: current, async verifySavedInputs(isEditCurrent) {
            const canApply = () => current() && isEditCurrent();
            const verified = await readWhileKotlinEditorCurrent(editorStore.subscribe, canApply, signal, async checking => {
              const [matches, companionsMatch, styleMatches] = await Promise.all([
                matchesSavedNavigationFile(path, savedText),
                matchesJvmDraftBases(loadSavedKotlinSource, companions, () => !checking.aborted && canApply(), checking),
                style && styleRevisions
                  ? readKotlinStyleRevisions(workspaceId, generation, style.paths).then(
                      found => found.length === styleRevisions.length &&
                        found.every((revision, index) => revision === styleRevisions[index]),
                      () => false,
                    )
                  : true,
              ]);
              if (checking.aborted || !canApply()) return false;
              if (!matches || !companionsMatch || !styleMatches) setKotlinEditNotice({ isCurrent: current, error: true,
                message: !matches
                  ? kotlinEditSourceChanged
                  : !companionsMatch ? kotlinCompanionBaseChanged
                    : "A saved .editorconfig changed or could not be read. Run the Kotlin command again." });
              else if (result.kind === "quickFix") setKotlinEditNotice(undefined);
              return matches && companionsMatch && styleMatches;
            });
            return verified === true;
          } } : result;
    } catch (cause) {
      const recovery = cause instanceof KotlinFormatterSettingsRequiredError ? "formatter" : kotlinToolchainRecovery(cause);
      if (recovery && cause instanceof Error) {
        if (!signal.aborted && current()) {
          const message = cause.message;
          setKotlinAssistNotice(previous =>
            previous?.isCurrent() && previous.recovery === recovery && previous.message === message ? previous
              : { isCurrent: scopeIsCurrent, message, recovery });
        }
        return null;
      }
      if (!usesStyle) throw cause;
      if (!signal.aborted && current()) setKotlinEditNotice({ isCurrent: current, error: true,
        message: cause instanceof Error ? cause.message : String(cause) });
      return null;
    } finally {
      finishEditNotice?.();
    }
  }, [getKotlinBuildInputBlock, getWorkspaceContext, getKotlinProjectContextRevision, javaProjectContext.settings, kotlinReads, kotlinMultiDraftAvailable,
    kotlinMultiDraftSignatureHelp, kotlinMultiDraftImports, kotlinImportsWithJavaDrafts, kotlinScriptAssistance,
    kotlinScriptCancellation, kotlinScriptFormattingAvailable, kotlinScriptSelectionFormatting, kotlinProjectSelectionFormatting,
    kotlinDraftOrganizeImportsAvailable, kotlinOrganizeImportsWithJavaDrafts, kotlinCancellation, kotlinProjectDraftOutlineAvailable, kotlinReferenceHighlightingAvailable,
    kotlinScriptOutlineAvailable, kotlinScriptDraftOutlineAvailable, kotlinParameterHintLinesAvailable,
    standaloneSavedParameterHints, standaloneDraftParameterHints,
    mixedDraftCompletion, mixedDraftHover, mixedDraftSignatureHelp, mixedDraftOutline,
    readKotlinDraftCompanions, runKotlinQuery, workspace.generation, projectAssistanceRuntime, scriptAssistanceRuntime]);
  const onKotlinCompilerChanged = useCallback(() => {
    retireKotlinNavigation();
    kotlinSearchSequence.current += 1;
    kotlinSearchCancellation.current?.controller.abort();
    kotlinEditSequence.current += 1;
    setKotlinEditReview(undefined);
    setKotlinCompilerRevision(kotlinReads.compilerChanged());
  }, [kotlinReads, retireKotlinNavigation]);
  const gradleDslDefinitionAvailable = refactorKitStatus.capabilities?.methods?.some(method =>
    (method.name === "project.context.aggregate" || method.name === "project.context.v7") &&
    method.requiresProject && !method.writesWorkspace &&
    (method.features?.gradleKotlinBuildScriptDependencies === true || method.features?.gradleKotlinSettingsNavigation === true ||
      method.features?.gradleKotlinIncludedBuildNavigation === true));
  const kotlinSavedTypeDefinition = kotlinDraftFeatures?.kotlinSavedExpressionTypeDefinition === true;
  const kotlinDraftTypeDefinition = kotlinDraftFeatures?.kotlinDraftExpressionTypeDefinition === true;
  const kotlinMixedDraftTypeDefinition = kotlinDraftFeatures?.kotlinDraftLocalJavaOverlayExpressionTypeDefinition === true;
  const discoveringKotlinNavigation = refactorKitStatus.isChecking &&
    refactorKitStatus.status === null && refactorKitStatus.capabilities === null;
  const canWaitForKotlinNavigation = useCallback((source: NonNullable<ReturnType<typeof readKotlinStructureDocument>>) =>
    discoveringKotlinNavigation && !!kotlinDefinitionSettings.current.sdkHome && !source.buildInputBlock &&
    (source.path.endsWith(".kt") || (isStandaloneKotlinScript(source.path) && (!source.dirty || source.canCheckDraft))),
  [discoveringKotlinNavigation]);
  const captureKotlinNavigationSource = useCallback((
    source: NonNullable<ReturnType<typeof readKotlinStructureDocument>>,
    position: { line: number; column: number } | undefined, prefix: string, authorityIsCurrent: () => boolean,
  ) => {
    const suffixes = [".kt", ".java"];
    const script = source.path.endsWith(".kts");
    const companions = script ? noKotlinDraftCompanions : readKotlinDraftCompanions(source.path, prefix, true, suffixes);
    if (!companions) return null;
    return () => {
      const document = readKotlinStructureDocument();
      const cursor = editorViewModel.cursorPosition(source.path);
      return authorityIsCurrent() && !javaWritesInProgressRef.current &&
        (!position || (cursor?.line === position.line && cursor?.column === position.column)) &&
        document?.path === source.path && !document.buildInputBlock && document.lifetime === source.lifetime &&
        document.buildInputsRevision === source.buildInputsRevision &&
        document.version === source.version && document.text === source.text &&
        document.savedBase === source.savedBase && document.dirty === source.dirty &&
        (script || sameKotlinDraftCompanions(companions, readKotlinDraftCompanions(source.path, prefix, true, suffixes)));
    };
  }, [readKotlinStructureDocument, readKotlinDraftCompanions]);
  const waitForKotlinNavigation = useCallback((
    target: KotlinNavigationTarget, current: () => boolean, cancellation: AbortSignal,
  ) => readWhileKotlinEditorCurrent(editorStore.subscribe, current, cancellation, signal =>
    new Promise<(() => Promise<void>) | null>(resolve => {
      const cancel = () => settle(null);
      const settle = (navigate: (() => Promise<void>) | null) => {
        signal.removeEventListener("abort", cancel);
        if (waitingKotlinNavigation.current?.settle === settle) waitingKotlinNavigation.current = undefined;
        resolve(navigate);
      };
      waitingKotlinNavigation.current = { target, settle };
      signal.addEventListener("abort", cancel, { once: true });
    })), []);
  const latestKotlinDiagnosticDocument = useRef(readKotlinDiagnosticDocument);
  latestKotlinDiagnosticDocument.current = readKotlinDiagnosticDocument;
  const [kotlinCheckDiscovery, setKotlinCheckDiscovery] = useState<{
    current(): boolean;
    status: "waiting" | "unsupported";
  }>();
  const kotlinCheckDiscoveryStatus = kotlinCheckDiscovery?.current() ? kotlinCheckDiscovery.status : undefined;
  const canQueueKotlinCheck = Boolean(discoveringKotlinNavigation && kotlinDiagnosticDocument &&
    javaProjectContext.settings.sdkHome.trim() && !javaWritesInProgress &&
    !kotlinDiagnosticDocument.buildInputBlock && !kotlinDiagnosticDocument.diskChanged &&
    kotlinDiagnosticDocument.savedBase !== undefined &&
    (kotlinDiagnosticDocument.path.endsWith(".kt") ||
      ((gradleDslDiagnostics || isStandaloneKotlinScript(kotlinDiagnosticDocument.path)) &&
        (!kotlinDiagnosticDocument.dirty || kotlinDiagnosticDocument.canCheckDraft))));
  const canCheckKotlin = canQueueKotlinCheck || (!discoveringKotlinNavigation && kotlinDiagnostics.canCheck);
  const checkingKotlin = kotlinDiagnostics.checkingManually || kotlinCheckDiscoveryStatus === "waiting";
  const checkingKotlinDraft = kotlinDiagnostics.draft || (canQueueKotlinCheck && kotlinDiagnosticDocument?.dirty);
  const kotlinCheckLabel = gradleDslDiagnostics ? "Check Gradle script syntax"
    : kotlinDiagnosticDocument?.path.endsWith(".kts")
      ? checkingKotlinDraft ? "Check Kotlin script draft" : "Check saved Kotlin script"
      : checkingKotlinDraft ? "Check Kotlin draft" : "Check saved Kotlin";
  const requestKotlinCheck = useCallback(async () => {
    const source = readKotlinDiagnosticDocument();
    const origin = getWorkspaceContext();
    if (!source || !origin.workspaceId || origin.isSwitching || origin.isMetadataLoading ||
        javaWritesInProgressRef.current) return;
    if (!canQueueKotlinCheck) {
      if (!discoveringKotlinNavigation) await kotlinDiagnostics.check();
      return;
    }
    const settings = kotlinDefinitionSettings.current;
    const compilerCurrent = kotlinReads.captureCompiler();
    const projectRevision = getKotlinProjectContextRevision();
    const gradleContext = kotlinDefinitionGradleContext.current;
    const script = source.path.endsWith(".kts");
    const prefix = settings.projectPath === "." || !settings.projectPath ? "" : `${settings.projectPath}/`;
    const current = captureKotlinNavigationSource(source, undefined, prefix, () => {
      const workspace = getWorkspaceContext();
      const document = latestKotlinDiagnosticDocument.current();
      return workspace.workspaceId === origin.workspaceId && workspace.generation === origin.generation &&
        !workspace.isSwitching && !workspace.isMetadataLoading &&
        document?.path === source.path && !document.diskChanged && compilerCurrent() &&
        kotlinDefinitionSettings.current === settings &&
        (script || (getKotlinProjectContextRevision() === projectRevision && kotlinDefinitionGradleContext.current === gradleContext));
    });
    if (!current?.()) return;
    waitingKotlinNavigation.current?.settle(null);
    const pending = { current, status: "waiting" as const };
    setKotlinCheckDiscovery(pending);
    const resume = await waitForKotlinNavigation({ kind: "diagnostics" }, current, new AbortController().signal);
    if (resume && current()) return resume();
    setKotlinCheckDiscovery(check => check === pending ? undefined : check);
  }, [getWorkspaceContext, readKotlinDiagnosticDocument, canQueueKotlinCheck, discoveringKotlinNavigation,
    kotlinDiagnostics.check, kotlinReads, getKotlinProjectContextRevision, captureKotlinNavigationSource, waitForKotlinNavigation]);
  const resumeKotlinCheck = useCallback(async () => {
    const canCheck = kotlinDiagnostics.canCheck;
    setKotlinCheckDiscovery(check => check?.status !== "waiting" ? check :
      canCheck ? undefined : { ...check, status: "unsupported" });
    if (canCheck) await kotlinDiagnostics.check();
  }, [kotlinDiagnostics.canCheck, kotlinDiagnostics.check]);
  useLayoutEffect(() => {
    if (kotlinCheckDiscovery?.status !== "waiting" || kotlinCheckDiscoveryStatus) return;
    const pending = waitingKotlinNavigation.current;
    if (pending?.target.kind === "diagnostics") pending.settle(null);
  }, [kotlinCheckDiscovery, kotlinCheckDiscoveryStatus]);
  const canQueueKotlinReview = Boolean(kotlinDocument?.path.endsWith(".kt") && !kotlinDocument.dirty &&
    !javaWritesInProgress && javaProjectContext.context?.status === "available" &&
    canWaitForKotlinNavigation(kotlinDocument));
  const requestKotlinEditReview = useCallback((path: string, edit: KotlinEditTarget, expectedText?: string, selection?: AbortSignal) => {
    const source = readKotlinStructureDocument();
    if (selection?.aborted || (expectedText !== undefined &&
        (source?.path !== path || source.text !== expectedText || source.dirty))) return;
    if (!discoveringKotlinNavigation) {
      reviewKotlinEdit(path, edit);
      return;
    }
    const origin = getWorkspaceContext();
    const context = currentKotlinProjectContext.current;
    const settings = kotlinDefinitionSettings.current;
    if (source?.path !== path || !path.endsWith(".kt") || source.dirty || !settings.sdkHome.trim() ||
        context?.status !== "available" || !origin.workspaceId || origin.isSwitching || origin.isMetadataLoading) return;

    const compilerCurrent = kotlinReads.captureCompiler();
    const projectRevision = getKotlinProjectContextRevision();
    const reviewSequence = kotlinEditSequence.current;
    const prefix = settings.projectPath === "." || !settings.projectPath ? "" : `${settings.projectPath}/`;
    const position = "position" in edit ? edit.position : undefined;
    if (position) editorViewModel.updateCursorPosition(path, position);
    const current = captureKotlinNavigationSource(source, position, prefix, () => {
      const workspace = getWorkspaceContext();
      return !selection?.aborted && workspace.workspaceId === origin.workspaceId && workspace.generation === origin.generation &&
        !workspace.isSwitching && !workspace.isMetadataLoading && compilerCurrent() &&
        currentKotlinProjectContext.current === context && kotlinDefinitionSettings.current === settings &&
        getKotlinProjectContextRevision() === projectRevision && kotlinEditSequence.current === reviewSequence;
    });
    if (!current?.()) return;
    waitingKotlinNavigation.current?.settle(null);
    const pending = { isCurrent: current, message: "Waiting for RefactorKit capability discovery…" };
    setKotlinEditNotice(pending);
    return waitForKotlinNavigation({ kind: "edit-review", path, edit }, current, selection ?? new AbortController().signal)
      .then(resume => {
        setKotlinEditNotice(notice => notice === pending ? undefined : notice);
        if (!resume || !current()) return;
        const { identity, capabilities } = currentKotlinReviewRuntime.current;
        if (!identity || !kotlinReviewOffered(capabilities?.methods, edit.operation, capabilities?.languageKernel?.schema)) {
          setKotlinEditNotice({ isCurrent: current, message: `RefactorKit does not support ${kotlinReviewLabels[edit.operation].action}.`, error: true });
          return;
        }
        return resume();
      });
  }, [discoveringKotlinNavigation, reviewKotlinEdit, readKotlinStructureDocument, getWorkspaceContext, kotlinReads,
    getKotlinProjectContextRevision, captureKotlinNavigationSource, waitForKotlinNavigation]);
  const reviewKotlinRename = useCallback((path: string, position: { line: number; column: number }) =>
    requestKotlinEditReview(path, { operation: "renameSymbol", position }), [requestKotlinEditReview]);
  const reviewKotlinExtractMethod = useCallback((path: string, range: LanguageRange, text: string, selection: AbortSignal) =>
    requestKotlinEditReview(path, { operation: "extractMethod", range }, text, selection), [requestKotlinEditReview]);
  const reviewKotlinExtractVariable = useCallback((path: string, range: LanguageRange, text: string, selection: AbortSignal) =>
    requestKotlinEditReview(path, { operation: "extractVariable", range }, text, selection), [requestKotlinEditReview]);
  const reviewKotlinInlineVariable = useCallback((path: string, position: { line: number; column: number }, text: string) =>
    requestKotlinEditReview(path, { operation: "inlineVariable", position }, text), [requestKotlinEditReview]);
  const reviewKotlinInlineMethod = useCallback((path: string, position: { line: number; column: number }, text: string) =>
    requestKotlinEditReview(path, { operation: "inlineMethod", position }, text), [requestKotlinEditReview]);
  const canSearchKotlinDocument = Boolean(kotlinDocument && !javaWritesInProgress &&
    (supportsKotlinSymbolSearch(kotlinDocument) || canWaitForKotlinNavigation(kotlinDocument)));
  const requestKotlinSymbolSearch = useCallback(async (resumed: boolean) => {
    const origin = getWorkspaceContext();
    const source = readKotlinOutlineDocument();
    if (!source || javaWritesInProgressRef.current || !origin.workspaceId || origin.isSwitching || origin.isMetadataLoading) return;
    const wait = canWaitForKotlinNavigation(source);
    const supported = supportsKotlinSymbolSearch(source);
    if (!wait && !supported && !resumed) return;
    const settings = kotlinDefinitionSettings.current;
    const gradleContext = kotlinDefinitionGradleContext.current;
    const script = isStandaloneKotlinScript(source.path);
    const projectRevision = getKotlinProjectContextRevision();
    const runtimeIsCurrent = wait ? undefined : captureKotlinNavigationRuntime(script);
    const prefix = settings.projectPath === "." || !settings.projectPath ? "" : `${settings.projectPath}/`;
    const current = captureKotlinNavigationSource(source, undefined, prefix, () => {
      const workspace = getWorkspaceContext();
      return workspace.workspaceId === origin.workspaceId && workspace.generation === origin.generation &&
        !workspace.isSwitching && !workspace.isMetadataLoading &&
        kotlinDefinitionSettings.current === settings && runtimeIsCurrent?.() !== false &&
        (script || (getKotlinProjectContextRevision() === projectRevision && kotlinDefinitionGradleContext.current === gradleContext));
    });
    if (!current?.()) return;
    waitingKotlinNavigation.current?.settle(null);
    panelStore.getState().setVisibility("leftSidebar", true);
    setActiveActivity("kotlin-structure");
    if (!wait) {
      setKotlinSymbolSearch({ current, status: supported ? undefined : "unsupported" });
      return;
    }
    const pending = { current, status: "waiting" as const };
    setKotlinSymbolSearch(pending);
    const resume = await waitForKotlinNavigation({ kind: "document-symbols" }, current, new AbortController().signal);
    if (resume && current()) return resume();
    setKotlinSymbolSearch(request => request === pending ? undefined : request);
  }, [getWorkspaceContext, readKotlinOutlineDocument, supportsKotlinSymbolSearch, canWaitForKotlinNavigation,
    getKotlinProjectContextRevision, captureKotlinNavigationRuntime, captureKotlinNavigationSource, waitForKotlinNavigation]);
  const openKotlinSymbolSearch = useCallback(() => requestKotlinSymbolSearch(false), [requestKotlinSymbolSearch]);
  useLayoutEffect(() => {
    if (activeActivity === "kotlin-structure") return;
    const pending = waitingKotlinNavigation.current;
    if (pending?.target.kind === "document-symbols") pending.settle(null);
    setKotlinSymbolSearch(undefined);
  }, [activeActivity]);
  const goToKotlinDefinitionFromEditor = useCallback(async (path: string, position: { line: number; column: number },
    kind: "definition" | "typeDefinition" = "definition") => {
    const typeDefinition = kind === "typeDefinition";
    const commandLabel = typeDefinition ? "Go to Type Definition" : "Go to Definition";
    const source = readKotlinStructureDocument();
    const origin = getWorkspaceContext();
    const script = path.endsWith(".kts");
    const gradleDsl = path.endsWith(".gradle.kts");
    const standaloneScript = isStandaloneKotlinScript(path);
    if (!source || source.path !== path || !origin.workspaceId ||
        origin.isSwitching || origin.isMetadataLoading) return;
    if (typeDefinition && !path.endsWith(".kt")) return;
    if (!path.endsWith(".kt") && !standaloneScript && !(gradleDsl && gradleDslDefinitionAvailable)) return;
    const settings = kotlinDefinitionSettings.current;
    const gradleContext = script ? undefined : kotlinDefinitionGradleContext.current;
    const waitForDiscovery = canWaitForKotlinNavigation(source);
    const runtimeIsCurrent = gradleDsl || waitForDiscovery ? undefined : captureKotlinNavigationRuntime(script);
    if (runtimeIsCurrent?.() === false) return;
    waitingKotlinNavigation.current?.settle(null);
    cancelHistoryTravel();
    kotlinResultNavigationCancellation.current?.abort();
    const sequence = ++kotlinDefinitionSequence.current;
    kotlinDefinitionCancellation.current?.controller.abort();
    const projectRevision = script && !gradleDsl ? undefined : getKotlinProjectContextRevision();
    const cancellation = new AbortController();
    kotlinDefinitionCancellation.current = { controller: cancellation, projectRevision, runtimeIsCurrent };
    const requestId = `kotlin-definition-${sequence}`;
    const notify = (message: string, javaDraftProjectPrefix?: string, recovery?: KotlinNavigationRecovery) => setKotlinDefinitionNotice({ path, lifetime: source.lifetime,
      version: source.version, workspaceId: origin.workspaceId!, generation: origin.generation, message, typeDefinition,
      buildInputsRevision: source.buildInputsRevision, buildInputBlock: source.buildInputBlock, projectRevision, javaDraftProjectPrefix,
      recovery });
    const clearNotice = () => {
      if (kotlinDefinitionSequence.current === sequence) setKotlinDefinitionNotice(undefined);
    };
    const authorityIsCurrent = () => {
      const context = getWorkspaceContext();
      return kotlinDefinitionSequence.current === sequence && !cancellation.signal.aborted &&
        !context.isSwitching && !context.isMetadataLoading &&
        context.workspaceId === origin.workspaceId && context.generation === origin.generation &&
        (script || getKotlinProjectContextRevision() === projectRevision) &&
        (script || jvmBuildInputRevision.current === source.buildInputsRevision) &&
        kotlinDefinitionSettings.current === settings && (script || kotlinDefinitionGradleContext.current === gradleContext);
    };
    const cursorIsCurrent = () => {
      const cursor = editorViewModel.cursorPosition(path);
      return cursor?.line === position.line && cursor?.column === position.column;
    };
    const prefix = settings.projectPath === "." || !settings.projectPath ? "" : `${settings.projectPath}/`;
    const mixedSuffixes = [".kt", ".java"];
    if (waitForDiscovery) {
      editorViewModel.updateCursorPosition(path, position);
      const current = captureKotlinNavigationSource(source, position, prefix, authorityIsCurrent);
      if (!current) {
        notify(`Save the modified Java and Kotlin files before using ${commandLabel}.`);
        return;
      }
      if (!current()) return clearNotice();
      notify("Waiting for RefactorKit capability discovery…");
      const navigate = await waitForKotlinNavigation({ kind, path, position }, current, cancellation.signal);
      if (!navigate || !current()) return clearNotice();
      return navigate();
    }
    if (typeDefinition && !(source.dirty ? kotlinDraftTypeDefinition : kotlinSavedTypeDefinition)) {
      notify(`RefactorKit does not support Go to Type Definition for ${source.dirty ? "this Kotlin draft" : "this saved Kotlin source"}.`);
      return;
    }
    if (standaloneScript && !supportsScriptNavigation("definition", path, source.dirty)) {
      notify(`RefactorKit does not support Go to Definition for ${source.dirty ? "this Kotlin script draft" : "this saved Kotlin script"}.`);
      return;
    }
    if (gradleDsl) {
      if (source.dirty || hasJvmBuildDrafts(editorStore.getState().tabs, currentBuildInputMatcher.current)) {
        notify("Save build inputs and evaluate Gradle before opening a Gradle project reference.");
        return;
      }
      const syncNotice = projectSyncNotice(javaProjectContext.getProjectSyncRequirement());
      if (syncNotice || javaProjectContext.context?.status !== "available") {
        notify(`${syncNotice ? `${syncNotice} ` : ""}Evaluate Gradle before opening a Gradle project reference.`,
          undefined, "project-sync");
        return;
      }
      const dependency = gradleKotlinProjectDefinition(javaProjectContext.context, path, {
        line: position.line - 1, character: position.column - 1,
      });
      if (!dependency) {
        notify("No evaluated Gradle project reference is available at the cursor.");
        return;
      }
      editorViewModel.updateCursorPosition(path, position);
      const inputsRevision = jvmBuildInputRevision.current;
      const current = () => {
        const workspaceContext = getWorkspaceContext();
        const cursor = editorViewModel.cursorPosition(path);
        return kotlinDefinitionSequence.current === sequence && !cancellation.signal.aborted &&
          workspaceContext.workspaceId === origin.workspaceId && workspaceContext.generation === origin.generation &&
          !workspaceContext.isSwitching && !workspaceContext.isMetadataLoading &&
          !javaWritesInProgressRef.current && getKotlinProjectContextRevision() === projectRevision &&
          jvmBuildInputRevision.current === inputsRevision && !javaProjectContext.getProjectSyncRequirement() &&
          editorViewModel.bufferLifetime(path) === source.lifetime &&
          editorViewModel.bufferVersion(path) + 1 === source.version &&
          cursor?.line === position.line && cursor?.column === position.column;
      };
      let opening = false;
      const currentEditor = () => {
        const activePath = editorStore.getState().activeFilePath;
        return current() && (activePath === path || (opening && activePath === dependency.target.path));
      };
      try {
        await readWhileKotlinEditorCurrent(editorStore.subscribe, currentEditor, cancellation.signal, async signal => {
          const [saved, target] = await Promise.all([
            loadSavedKotlinSource(path), loadSavedKotlinSource(dependency.target.path),
          ]);
          if (signal.aborted || !currentEditor()) return;
          const matches = saved.content === source.text &&
            (await matchesKotlinSavedDigest(dependency.source, saved)) &&
            (await matchesKotlinSavedDigest(dependency.target, target));
          if (signal.aborted || !currentEditor()) return;
          if (!matches) {
            notify("Gradle build inputs changed. Evaluate Gradle before opening the project reference.",
              undefined, "project-sync");
            return;
          }
          opening = true;
          const opened = await openKotlinLocation(dependency.target.path, {
            kind: "point", point: { lineNumber: 1, column: 1 },
          }, afterOpen => {
            if (signal.aborted || !current()) return false;
            const state = editorStore.getState();
            return afterOpen ? state.activeFilePath === dependency.target.path &&
              state.contents[dependency.target.path] === target.content : state.activeFilePath === path;
          }, signal, target.content);
          if (!signal.aborted && currentEditor()) {
            if (opened) clearNotice();
            else notify("Could not open the Gradle dependency build script.");
          }
        });
      } catch {
        if (currentEditor()) notify("Could not verify the Gradle dependency build script.");
      }
      return;
    }
    if (source.buildInputBlock) {
      notify(source.buildInputBlock);
      return;
    }
    const selectedTab = editorStore.getState().tabs.find(tab => tab.filePath === path);
    const selectedDirty = source.bufferDirty;
    const canCaptureProjectDraft = !script && source.dirty &&
      path.startsWith(prefix) && selectedTab && !selectedTab.isNew;
    const mixedDefinitionSupported = typeDefinition ? kotlinMixedDraftTypeDefinition : kotlinDraftLocalJavaOverlayDefinition;
    const mixedCompanions = canCaptureProjectDraft && mixedDefinitionSupported
      ? readKotlinDraftCompanions(path, prefix, true, mixedSuffixes) : null;
    const withJavaDrafts = mixedCompanions?.some(document => document.path.endsWith(".java")) === true;
    const kotlinCompanions = canCaptureProjectDraft && !withJavaDrafts
      ? readKotlinDraftCompanions(path, prefix, true) : null;
    const projectDraftSupported = typeDefinition ? kotlinDraftTypeDefinition : kotlinDraftSourceSetDefinition || kotlinDraftSavedDependencyDefinition ||
      (kotlinDraftDependencyDefinition && Boolean(kotlinCompanions?.length));
    const scriptCompanions = script && source.canCheckDraft && supportsScriptNavigation("definition", path, true)
      ? source.companions : null;
    const projectCompanions = projectDraftSupported ? kotlinCompanions : null;
    const draftCompanions = withJavaDrafts ? mixedCompanions : scriptCompanions ?? projectCompanions;
    const javaDraftPresent = !script && path.startsWith(prefix) && hasKotlinProjectDraft(prefix, ".java");
    if (source.dirty && (!draftCompanions || (javaDraftPresent && !withJavaDrafts))) {
      const javaDraftUnavailable = !script && kotlinDraftFeatures !== undefined &&
        !mixedDefinitionSupported && javaDraftPresent;
      if (javaDraftUnavailable) notify(kotlinJavaDraftNavigationMessage(commandLabel), prefix);
      else notify(script ? "Save the Kotlin script before going to its definition."
        : "Save the modified Java and Kotlin files before going to a Kotlin definition.");
      return;
    }
    if (!settings.sdkHome) {
      notify("Select a project JDK in Java Project before going to a Kotlin definition.", undefined, "jdk");
      return;
    }
    editorViewModel.updateCursorPosition(path, position);
    const workspaceIsCurrent = () => authorityIsCurrent() && runtimeIsCurrent?.() === true;
    const overlayIsCurrent = () => {
      const editor = editorStore.getState();
      return !!draftCompanions && !javaWritesInProgressRef.current &&
        editor.tabs.some(tab => tab.filePath === path && tab.isDirty === selectedDirty && !tab.isNew) &&
        (!selectedDirty || editor.lastSavedContents[path] === source.savedBase) &&
        editorViewModel.bufferLifetime(path) === source.lifetime &&
        editorViewModel.bufferVersion(path) + 1 === source.version && editor.contents[path] === source.text &&
        (script || sameKotlinDraftCompanions(draftCompanions,
          readKotlinDraftCompanions(path, prefix, true, withJavaDrafts ? mixedSuffixes : undefined)));
    };
    const current = () => {
      const document = readKotlinStructureDocument();
      return workspaceIsCurrent() && document?.path === path && !document.buildInputBlock &&
        (draftCompanions ? overlayIsCurrent() : !document.dirty) &&
        document.lifetime === source.lifetime && document.version === source.version && document.text === source.text &&
        cursorIsCurrent();
    };
    const originIsCurrent = () => {
      const state = editorStore.getState();
      return workspaceIsCurrent() && cursorIsCurrent() && (draftCompanions ? overlayIsCurrent() :
        editorViewModel.bufferLifetime(path) === source.lifetime &&
        editorViewModel.bufferVersion(path) + 1 === source.version && state.contents[path] === source.text &&
        !state.tabs.some(tab => tab.filePath === path && tab.isDirty));
    };
    let openingPath: string | undefined;
    const openSavedDestination = async (target: string, savedText: string, range: LanguageRange) => {
      const canReveal = (afterOpen: boolean) => {
        const state = editorStore.getState();
        const destination = state.tabs.find(tab => tab.filePath === target);
        if (destination && (destination.isDirty || destination.isNew || state.contents[target] !== savedText)) return false;
        if (!afterOpen) return current();
        return originIsCurrent() && state.activeFilePath === target && !!destination;
      };
      if (!canReveal(false) || !await matchesSavedNavigationFile(target, savedText) || !canReveal(false)) return false;
      openingPath = target;
      return openKotlinLocation(target, { kind: "range", range }, canReveal, cancellation.signal, savedText);
    };
    const verifySavedSource = async (text = source.text, companions = noKotlinDraftCompanions) => {
      const [matches, companionsMatch] = await Promise.all([
        matchesSavedNavigationFile(path, text),
        matchesJvmDraftBases(loadSavedKotlinSource, companions, current, cancellation.signal),
      ]);
      if (!current()) {
        clearNotice();
        return false;
      }
      if (!matches || !companionsMatch)
        notify(!companionsMatch ? kotlinCompanionBaseChanged : selectedDirty ? kotlinDraftBaseChanged : kotlinSavedSourceChanged);
      return matches && companionsMatch;
    };
    const unsubscribe = editorStore.subscribe(state => {
      if (cancellation.signal.aborted) return;
      const valid = state.activeFilePath === openingPath ? originIsCurrent() : current();
      if (!valid) {
        cancellation.abort();
        clearNotice();
      }
    });
    notify(typeDefinition ? "Resolving Kotlin type definition…" : "Resolving Kotlin definition…");
    try {
      const request = {
        workspaceId: origin.workspaceId, workspaceGeneration: origin.generation,
        projectPath: settings.projectPath, sdkHome: settings.sdkHome, mavenRepository: settings.mavenRepository,
        activeMavenProfiles: settings.activeMavenProfiles, inactiveMavenProfiles: settings.inactiveMavenProfiles,
        gradleContext,
        requestId, path, text: source.text,
      };
      const cursor = { line: position.line - 1, character: position.column - 1 };
      const readCurrent = <Result,>(read: (signal?: AbortSignal) => Promise<Result>) =>
        runKotlinQuery(() => read((script ? kotlinScriptCancellation : kotlinCancellation) ? cancellation.signal : undefined),
          current);
      if (draftCompanions) {
        const [{ filePath, content: savedText }, companionsMatch] = await Promise.all([
          loadSavedKotlinSource(path),
          matchesJvmDraftBases(loadSavedKotlinSource, draftCompanions, current, cancellation.signal),
        ]);
        if (!current()) return clearNotice();
        if (filePath !== path) throw new Error("Could not verify the saved base of the Kotlin draft.");
        if (savedText !== source.savedBase)
          throw new Error(selectedDirty ? kotlinDraftBaseChanged : kotlinSavedSourceChanged);
        if (!companionsMatch) throw new Error(kotlinCompanionBaseChanged);
        const result = await readCurrent(async signal =>
          (typeDefinition ? readKotlinDraftTypeDefinition : readKotlinDraftDefinition)({ ...request, text: savedText }, {
            text: source.text, version: source.version, position: cursor,
            companions: kotlinDraftOverlayDocuments(draftCompanions),
          }, signal));
        if (!result || !current()) return clearNotice();
        if (result.kind !== kind || result.requestId !== requestId ||
            result.path !== path || result.version !== source.version)
          throw new Error("RefactorKit returned an invalid Kotlin draft definition.");
        if (!await verifySavedSource(savedText, draftCompanions)) return;
        const platformSource = "platformSource" in result ? result.platformSource : undefined;
        const librarySource = platformSource ?? result.dependencySource;
        if (librarySource) {
          if (script || (withJavaDrafts && !typeDefinition) || result.location ||
              (platformSource && (!typeDefinition || result.dependencySource)))
            throw new Error("RefactorKit returned an invalid Kotlin library source destination.");
          openKotlinLibrarySource(librarySource, current);
          return clearNotice();
        }
        const { location } = result;
        if (!location) throw new Error("RefactorKit returned no Kotlin draft definition destination.");
        const range = { kind: "range" as const, range: location.range };
        if (script && (location.path !== path || location.version !== source.version || location.savedText !== undefined))
          throw new Error("RefactorKit returned a definition outside the captured Kotlin script.");
        if (typeof location.savedText === "string") {
          if (location.path === path || draftCompanions.some(document => document.path === location.path) ||
              !isNormalizedWorkspaceRelativePath(location.path) || !/\.(kt|java)$/.test(location.path))
            throw new Error("RefactorKit returned an invalid saved Kotlin definition destination.");
          if (!await openSavedDestination(location.path, location.savedText, location.range) && current()) {
            notify("The definition destination changed. Reload the file before trying again.");
            return;
          }
          return clearNotice();
        }
        if (location.path === path && location.version === source.version) {
          revealKotlinLocation(path, range, current);
          return clearNotice();
        }
        const target = draftCompanions.find(document => document.path === location.path && document.version === location.version);
        if (!target) throw new Error("The Kotlin draft definition is outside the captured buffers.");
        const canReveal = (afterOpen: boolean) => originIsCurrent() &&
          (afterOpen ? editorStore.getState().activeFilePath === target.path : current());
        openingPath = target.path;
        if (!await openKotlinLocation(target.path, range, canReveal, cancellation.signal, target.text) && current()) {
          notify(`The destination draft changed. Run ${commandLabel} again.`);
          return;
        }
        return clearNotice();
      }
      const result = await readCurrent(signal => (typeDefinition ? readKotlinTypeDefinition : readKotlinDefinition)(request, cursor, signal));
      if (!result || !current()) return clearNotice();
      if (result.requestId !== requestId || result.path !== path)
        throw new Error("RefactorKit returned a Kotlin definition for a different request.");
      if (!await verifySavedSource()) return;
      const location = result.location;
      const { platformSource } = result;
      const librarySource = platformSource ?? result.dependencySource;
      if (librarySource) {
        if (script || location ||
            (platformSource && (!typeDefinition || result.dependencySource)))
          throw new Error("RefactorKit returned an invalid Kotlin library source destination.");
        openKotlinLibrarySource(librarySource, current);
        return clearNotice();
      }
      if (!location) {
        notify(typeDefinition ? "No Kotlin source type found at the saved cursor." : "No Kotlin declaration found at the saved cursor.");
        return;
      }
      const range = { kind: "range" as const, range: location.range };
      if (location.path === path) {
        revealKotlinLocation(path, range, current);
      } else {
        const { path: target, savedText } = location;
        if (!isNormalizedWorkspaceRelativePath(target) || !/\.(kt|java)$/.test(target) || savedText === undefined)
          throw new Error("RefactorKit returned an invalid definition destination.");
        if (!await openSavedDestination(target, savedText, location.range) && current()) {
          notify("The definition destination changed. Reload the file before trying again.");
          return;
        }
      }
    } catch (error) {
      if (current()) notify(error instanceof Error ? error.message : `Kotlin ${commandLabel} is unavailable.`, undefined,
        kotlinToolchainRecovery(error));
      else clearNotice();
      return;
    } finally {
      unsubscribe();
    }
    clearNotice();
  }, [revealKotlinLocation, openKotlinLocation, openKotlinLibrarySource, cancelHistoryTravel, getWorkspaceContext, getKotlinProjectContextRevision, readKotlinStructureDocument,
    supportsScriptNavigation, gradleDslDefinitionAvailable, captureKotlinNavigationRuntime,
    javaProjectContext.context, javaProjectContext.getProjectSyncRequirement,
    readKotlinDraftCompanions, kotlinDraftDependencyDefinition, kotlinDraftSavedDependencyDefinition,
    kotlinDraftSourceSetDefinition, kotlinDraftLocalJavaOverlayDefinition, kotlinSavedTypeDefinition, kotlinDraftTypeDefinition,
    kotlinMixedDraftTypeDefinition, kotlinDraftFeatures, kotlinCancellation, kotlinScriptCancellation, runKotlinQuery,
    canWaitForKotlinNavigation, captureKotlinNavigationSource, waitForKotlinNavigation]);
  const goToKotlinTypeDefinitionFromEditor = useCallback((path: string, position: { line: number; column: number }) =>
    goToKotlinDefinitionFromEditor(path, position, "typeDefinition"), [goToKotlinDefinitionFromEditor]);

  const [kotlinSearch, setKotlinSearch] = useState<{
    kind: KotlinSearchKind;
    current(): boolean;
    message: string;
    savedSource?: { path: string; text: string; dirty: boolean };
    draftSource?: Pick<KotlinDraftBuffer, "path" | "version" | "lifetime" | "text">;
    draftCompanions?: readonly KotlinDraftBuffer[];
    gradleTarget?: { path: string; text: string };
    result?: KotlinSearchResults;
    recovery?: KotlinNavigationRecovery;
  }>();
  const searchKotlin = useCallback(async (
    kind: KotlinSearchKind, path: string, position: { line: number; column: number },
  ) => {
    const source = readKotlinStructureDocument();
    const origin = getWorkspaceContext();
    const script = path.endsWith(".kts");
    if (!source || source.path !== path ||
        (!path.endsWith(".kt") && !isStandaloneKotlinScript(path)) || !origin.workspaceId ||
        origin.isSwitching || origin.isMetadataLoading) return;
    const settings = kotlinDefinitionSettings.current;
    const gradleContext = script ? undefined : kotlinDefinitionGradleContext.current;
    const waitForDiscovery = canWaitForKotlinNavigation(source);
    const runtimeIsCurrent = waitForDiscovery ? undefined : captureKotlinNavigationRuntime(script);
    if (runtimeIsCurrent?.() === false) return;
    waitingKotlinNavigation.current?.settle(null);
    const sequence = ++kotlinSearchSequence.current;
    kotlinSearchCancellation.current?.controller.abort();
    kotlinResultNavigationCancellation.current?.abort();
    const projectRevision = script ? undefined : getKotlinProjectContextRevision();
    const cancellation = new AbortController();
    kotlinSearchCancellation.current = { controller: cancellation, projectRevision, runtimeIsCurrent };
    const requestId = `kotlin-${kind}-${sequence}`;
    const projectPrefix = settings.projectPath === "." || !settings.projectPath ? "" : `${settings.projectPath}/`;
    const authorityIsCurrent = () => {
      const workspace = getWorkspaceContext();
      return kotlinSearchSequence.current === sequence && !cancellation.signal.aborted &&
        workspace.workspaceId === origin.workspaceId && workspace.generation === origin.generation &&
        !workspace.isSwitching && !workspace.isMetadataLoading &&
        (script || getKotlinProjectContextRevision() === projectRevision) &&
        (script || jvmBuildInputRevision.current === source.buildInputsRevision) &&
        kotlinDefinitionSettings.current === settings && (script || kotlinDefinitionGradleContext.current === gradleContext);
    };
    panelStore.getState().setVisibility("leftSidebar", true);
    setActiveActivity(`kotlin-${kind}`);
    if (waitForDiscovery) {
      editorViewModel.updateCursorPosition(path, position);
      const current = captureKotlinNavigationSource(source, position, projectPrefix, authorityIsCurrent);
      if (!current) {
        setKotlinSearch({ kind, current: authorityIsCurrent,
          message: `Save the modified Java and Kotlin files before using ${kotlinSearchLabels[kind].command}.` });
        return;
      }
      if (!current()) return;
      setKotlinSearch({ kind, current, message: "Waiting for RefactorKit capability discovery…" });
      const navigate = await waitForKotlinNavigation({ kind, path, position }, current, cancellation.signal);
      setKotlinSearch(search => search?.current === current ? undefined : search);
      if (navigate && current()) return navigate();
      return;
    }
    const hasDraft = () => !script && editorStore.getState().tabs.some(tab => tab.isDirty &&
      tab.filePath.startsWith(projectPrefix) && /\.(kt|java)$/.test(tab.filePath));
    const beganWithDraft = source.dirty || hasDraft();
    const scriptScope = script ? (beganWithDraft ? "this Kotlin script draft" : "this Kotlin script") : undefined;
    const inProjectDraft = (suffix: ".kt" | ".java") => hasKotlinProjectDraft(projectPrefix, suffix);
    const selectedDirty = source.bufferDirty;
    let savedSource = selectedDirty ? undefined : { path, text: source.text, dirty: false };
    const hasKotlinDrafts = inProjectDraft(".kt");
    const hasJavaDrafts = inProjectDraft(".java");
    const javaDraftUsages = !script && kind === "usages" && hasJavaDrafts &&
      (kotlinJavaOverlayReferences || kotlinMixedDownstreamReferences
        || (hasKotlinDrafts ? kotlinReferencesWithMixedDrafts : kotlinReferencesWithJavaDrafts));
    const mixedDraftUsages = javaDraftUsages && hasKotlinDrafts;
    const mixedStructuralDrafts = !script && kind !== "usages" && hasJavaDrafts && kotlinDraftJavaStructuralNavigation;
    const javaDraftUnavailable = !script && kotlinDraftFeatures !== undefined && path.startsWith(projectPrefix) &&
      hasJavaDrafts && !javaDraftUsages && !mixedStructuralDrafts;
    const companionSuffixes = mixedDraftUsages || mixedStructuralDrafts ? [".kt", ".java"]
      : javaDraftUsages ? [".java"] : [".kt"];
    const draftSearch = kind === "usages" && (script || kotlinDraftReferences || javaDraftUsages) ? "references"
      : kind === "implementations" && (script || kotlinDraftImplementations) ? "implementations"
      : kind === "type-hierarchy" && (script || kotlinDraftTypeHierarchy) ? "typeHierarchy"
      : kind === "call-hierarchy" && (script || kotlinDraftCallHierarchy) ? "callHierarchy" : undefined;
    const draftCompanions = script
      ? beganWithDraft && source.canCheckDraft ? noKotlinDraftCompanions : null
      : !source.buildInputBlock && beganWithDraft && draftSearch &&
      path.startsWith(projectPrefix) && editorStore.getState().tabs.some(tab => tab.filePath === path && !tab.isNew)
      ? readKotlinDraftCompanions(path, projectPrefix, true, companionSuffixes) : null;
    const current = () => {
      const editor = editorStore.getState();
      const sourceCurrent = script
        ? !javaWritesInProgressRef.current &&
          editor.tabs.some(tab => tab.filePath === path && !tab.isNew && tab.isDirty === source.dirty)
        : getKotlinBuildInputBlock(path) === source.buildInputBlock &&
          (draftCompanions ? !javaWritesInProgressRef.current &&
            editor.tabs.some(tab => tab.filePath === path && !tab.isNew && tab.isDirty === selectedDirty) &&
            (kind !== "usages" || (inProjectDraft(".java") === hasJavaDrafts &&
              inProjectDraft(".kt") === hasKotlinDrafts)) &&
            sameKotlinDraftCompanions(draftCompanions, readKotlinDraftCompanions(path, projectPrefix, true, companionSuffixes))
            : beganWithDraft || !hasDraft());
      return authorityIsCurrent() && runtimeIsCurrent?.() === true &&
        (!javaDraftUnavailable || (inProjectDraft(".java") && inProjectDraft(".kt") === hasKotlinDrafts)) &&
        sourceCurrent &&
        (!selectedDirty || editor.lastSavedContents[path] === source.savedBase) &&
        editorViewModel.bufferLifetime(path) === source.lifetime &&
        editorViewModel.bufferVersion(path) + 1 === source.version && editor.contents[path] === source.text;
    };
    const update = (message: string, result?: KotlinSearchResults, recovery?: KotlinToolchainRecovery) =>
      setKotlinSearch({ kind, current, message, savedSource, recovery, draftCompanions: draftCompanions ?? undefined,
        draftSource: draftCompanions ? source : undefined,
        result: result && withKotlinSearchExcerpts(result, draftCompanions ? [source, ...draftCompanions] : []) });
    if (source.buildInputBlock) {
      update(source.buildInputBlock);
      return;
    }
    if (script ? !supportsScriptNavigation(kind, path, source.dirty) : !kotlinProjectSearchAvailable[kind]) {
      const sourceKind = script ? source.dirty ? "this Kotlin script draft" : "this saved Kotlin script" : "this Kotlin project";
      update(`RefactorKit does not support ${kotlinSearchLabels[kind].command} for ${sourceKind}.`);
      return;
    }
    if ((beganWithDraft && !draftCompanions) || !settings.sdkHome) {
      const action = kind.endsWith("-hierarchy") ? `showing ${kotlinSearchLabels[kind].subject}` : `finding ${kind}`;
      update(beganWithDraft && !draftCompanions
        ? (javaDraftUnavailable ? kotlinJavaDraftNavigationMessage(kotlinSearchLabels[kind].command)
          : script ? `Save the Kotlin script before ${action}.` : `Save the modified Java and Kotlin files before ${action}.`)
        : `Select a project JDK in Java Project before ${action}.`, undefined,
        beganWithDraft && !draftCompanions ? undefined : "jdk");
      return;
    }
    update(mixedDraftUsages ? "Finding JVM usages with Kotlin and Java drafts…"
      : javaDraftUsages ? "Finding JVM usages with Java drafts…"
      : mixedStructuralDrafts ? `Finding ${kotlinSearchLabels[kind].subject} with Kotlin and Java drafts…`
      : draftCompanions ? `Finding ${kotlinSearchLabels[kind].subject} in Kotlin drafts…`
      : kind.endsWith("-hierarchy") ? `Finding the saved Kotlin ${kind.replace("-", " ")}…`
      : `Finding saved Kotlin ${kind}…`);
    try {
      const request = {
        workspaceId: origin.workspaceId, workspaceGeneration: origin.generation,
        projectPath: settings.projectPath, sdkHome: settings.sdkHome, mavenRepository: settings.mavenRepository,
        activeMavenProfiles: settings.activeMavenProfiles, inactiveMavenProfiles: settings.inactiveMavenProfiles,
        path, text: source.text, requestId, gradleContext,
      };
      const cursor = { line: position.line - 1, character: position.column - 1 };
      const readCurrent = async <Result,>(read: (signal?: AbortSignal) => Promise<Result>) => {
        const result = await readWhileKotlinEditorCurrent(editorStore.subscribe, current, cancellation.signal, signal =>
          runKotlinQuery(() => read((script ? kotlinScriptCancellation : kotlinCancellation) ? signal : undefined),
            () => !signal.aborted && current()));
        if (result === null || !current()) return null;
        if (savedSource) {
          const [matches, companionsMatch] = await Promise.all([
            matchesSavedNavigationFile(savedSource.path, savedSource.text),
            matchesJvmDraftBases(loadSavedKotlinSource, draftCompanions ?? noKotlinDraftCompanions, current, cancellation.signal),
          ]);
          if (!current()) return null;
          if (!matches || !companionsMatch) {
            update(!companionsMatch ? kotlinCompanionBaseChanged
              : selectedDirty ? kotlinDraftBaseChanged : kotlinSavedSourceChanged);
            return null;
          }
        }
        return result;
      };
      if (draftCompanions) {
        const [saved, companionsMatch] = await Promise.all([
          loadSavedKotlinSource(path),
          matchesJvmDraftBases(loadSavedKotlinSource, draftCompanions, current, cancellation.signal),
        ]);
        if (!current()) return;
        if (saved.filePath !== path) throw new Error("Could not verify the saved base of the Kotlin draft.");
        if (saved.content !== source.savedBase)
          throw new Error(selectedDirty ? kotlinDraftBaseChanged : kotlinSavedSourceChanged);
        if (!companionsMatch) throw new Error(kotlinCompanionBaseChanged);
        savedSource = { path, text: saved.content, dirty: selectedDirty };
        const base = { ...request, text: saved.content };
        const draft = {
          text: source.text, version: source.version, position: cursor,
          companions: kotlinDraftOverlayDocuments(draftCompanions),
        };
        const result = await readCurrent(async signal => {
          switch (draftSearch) {
            case "implementations": return readKotlinDraftImplementations(base, draft, signal);
            case "typeHierarchy": return readKotlinDraftTypeHierarchy(base, draft, signal);
            case "callHierarchy": return readKotlinDraftCallHierarchy(base, draft, signal);
            default: return readKotlinDraftReferences(base, draft, signal);
          }
        });
        if (!result || !current()) return;
        if (result.requestId !== requestId || result.path !== path || result.version !== source.version ||
            result.kind !== draftSearch)
          throw new Error("RefactorKit returned an unrelated Kotlin draft search result.");
        if (result.kind === "implementations") {
          const message = kotlinImplementationSearchMessage(result, scriptScope);
          update(script ? message : `${message} Includes Kotlin drafts.`, {
            groups: [{ locations: result.implementations }], savedFiles: result.savedFiles, draftVersions: result.draftVersions,
          });
          return;
        }
        if (result.kind === "typeHierarchy" || result.kind === "callHierarchy") {
          const { message, groups } = result.kind === "typeHierarchy"
            ? kotlinTypeHierarchyPresentation(result, scriptScope)
            : kotlinCallHierarchyPresentation(result, scriptScope);
          update(script ? message : `${message} Includes Kotlin drafts.`, {
            groups, savedFiles: result.savedFiles, draftVersions: result.draftVersions,
          });
          return;
        }
        if (result.complete !== false)
          throw new Error("RefactorKit returned invalid Kotlin draft usage results.");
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
        update(`${count} Results are partial. ${coverage}`, {
          groups: [{ locations: result.references }], savedFiles: result.savedFiles, draftVersions: result.draftVersions,
        });
        return;
      }
      if (kind === "call-hierarchy") {
        const result = await readCurrent(signal => readKotlinCallHierarchy(request, cursor, signal));
        if (!result || !current()) return;
        if (result.requestId !== requestId || result.path !== path)
          throw new Error("RefactorKit returned an unrelated Kotlin call hierarchy.");
        const { message, groups } = kotlinCallHierarchyPresentation(result, scriptScope);
        update(message, { groups, savedFiles: result.savedFiles });
      } else if (kind === "type-hierarchy") {
        const result = await readCurrent(signal => readKotlinTypeHierarchy(request, cursor, signal));
        if (!result || !current()) return;
        if (result.requestId !== requestId || result.path !== path)
          throw new Error("RefactorKit returned an unrelated Kotlin type hierarchy.");
        const { message, groups } = kotlinTypeHierarchyPresentation(result, scriptScope);
        update(message, { groups, savedFiles: result.savedFiles });
      } else if (kind === "implementations") {
        const result = await readCurrent(signal => readKotlinImplementations(request, cursor, signal));
        if (!result || !current()) return;
        if (result.requestId !== requestId || result.path !== path)
          throw new Error("RefactorKit returned invalid Kotlin implementation results.");
        update(kotlinImplementationSearchMessage(result, scriptScope), {
          groups: [{ locations: result.implementations }], savedFiles: result.savedFiles,
        });
      } else {
        const result = await readCurrent(signal => readKotlinReferences(request, cursor, signal));
        if (!result || !current()) return;
        if (result.requestId !== requestId || result.path !== path || result.complete !== false)
          throw new Error("RefactorKit returned invalid Kotlin usage results.");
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
        update(`${count} Results are partial.${testCoverage}${dependentCoverage}`, { groups: [{ locations: result.references }], savedFiles: result.savedFiles });
      }
    } catch (error) {
      if (current()) update(error instanceof Error ? error.message : `Kotlin analysis for ${kotlinSearchLabels[kind].subject} is unavailable.`,
        undefined, kotlinToolchainRecovery(error));
    }
  }, [getWorkspaceContext, getKotlinProjectContextRevision, kotlinDraftCallHierarchy, kotlinDraftImplementations, kotlinDraftReferences, kotlinDraftTypeHierarchy,
    kotlinDraftJavaStructuralNavigation,
    kotlinReferencesWithJavaDrafts, kotlinReferencesWithMixedDrafts, kotlinJavaOverlayReferences, kotlinMixedDownstreamReferences,
    kotlinDraftFeatures, kotlinCancellation, kotlinScriptCancellation,
    getKotlinBuildInputBlock, readKotlinDraftCompanions, readKotlinStructureDocument, runKotlinQuery,
    supportsScriptNavigation, captureKotlinNavigationRuntime, canWaitForKotlinNavigation, captureKotlinNavigationSource,
    waitForKotlinNavigation, kotlinProjectSearchAvailable]);
  const findKotlinUsages = useCallback(async (path: string, position: { line: number; column: number }) => {
    if (!path.endsWith(".gradle.kts")) return searchKotlin("usages", path, position);
    if (!gradleDslDefinitionAvailable) return;
    const source = readKotlinStructureDocument();
    const origin = getWorkspaceContext();
    if (!source || source.path !== path || !origin.workspaceId || origin.isSwitching || origin.isMetadataLoading) return;
    const sequence = ++kotlinSearchSequence.current;
    kotlinSearchCancellation.current?.controller.abort();
    kotlinResultNavigationCancellation.current?.abort();
    const projectRevision = getKotlinProjectContextRevision();
    const cancellation = new AbortController();
    kotlinSearchCancellation.current = { controller: cancellation, projectRevision };
    const syncRequirement = javaProjectContext.getProjectSyncRequirement();
    const buildInputsRevision = jvmBuildInputRevision.current;
    const hasBuildDrafts = () => hasJvmBuildDrafts(editorStore.getState().tabs, currentBuildInputMatcher.current);
    const beganWithBuildDrafts = hasBuildDrafts();
    const current = () => {
      const workspace = getWorkspaceContext();
      return kotlinSearchSequence.current === sequence && !cancellation.signal.aborted &&
        workspace.workspaceId === origin.workspaceId && workspace.generation === origin.generation &&
        !workspace.isSwitching && !workspace.isMetadataLoading && !javaWritesInProgressRef.current &&
        getKotlinProjectContextRevision() === projectRevision &&
        javaProjectContext.getProjectSyncRequirement() === syncRequirement &&
        hasBuildDrafts() === beganWithBuildDrafts &&
        jvmBuildInputRevision.current === buildInputsRevision &&
        editorViewModel.bufferLifetime(path) === source.lifetime &&
        editorViewModel.bufferVersion(path) + 1 === source.version &&
        editorStore.getState().contents[path] === source.text;
    };
    const update = (message: string, details?: {
      result?: KotlinSearchResults; gradleTarget?: { path: string; text: string }; recovery?: KotlinNavigationRecovery;
    }) => setKotlinSearch({ kind: "usages", current, message, ...details,
        savedSource: { path, text: source.text, dirty: false },
        result: details?.result && withKotlinSearchExcerpts(details.result, []) });
    panelStore.getState().setVisibility("leftSidebar", true);
    setActiveActivity("kotlin-usages");
    if (source.dirty || beganWithBuildDrafts) {
      update("Save build inputs and evaluate Gradle before finding Gradle project usages.");
      return;
    }
    const syncNotice = projectSyncNotice(syncRequirement);
    if (syncNotice || javaProjectContext.context?.status !== "available") {
      update(`${syncNotice ? `${syncNotice} ` : ""}Evaluate Gradle before finding Gradle project usages.`,
        { recovery: "project-sync" });
      return;
    }
    const selected = gradleKotlinProjectUsages(javaProjectContext.context, path, {
      line: position.line - 1, character: position.column - 1,
    });
    if (!selected) {
      update("No evaluated Gradle project reference is available at the cursor.");
      return;
    }
    const usages = selected.usages.slice(0, 100);
    const locations = selected.declaration ? [selected.declaration, ...usages] : usages;
    const evidence = [selected.source, selected.target, ...locations];
    const savedFiles = new Map<string, Awaited<ReturnType<typeof loadSavedKotlinSource>>>();
    update("Finding Gradle project usages…");
    try {
      for (const file of evidence) {
        const saved = savedFiles.get(file.path) ?? await loadSavedKotlinSource(file.path);
        if (!current()) return;
        if (!await matchesKotlinSavedDigest(file, saved) || (file.path === path && saved.content !== source.text)) {
          if (current()) update(gradleUsagesBuildInputsChanged, { recovery: "project-sync" });
          return;
        }
        savedFiles.set(file.path, saved);
      }
      if (!current()) return;
      const count = selected.usages.length;
      const message = count > usages.length ? `Showing the first ${usages.length} of ${count} Gradle project usages.`
        : `${count} verified Gradle project ${count === 1 ? "usage" : "usages"}.`;
      const groups = selected.declaration
        ? [{ title: "Declaration", locations: [selected.declaration] }, { title: "Usages", locations: usages }]
        : [{ locations: usages }];
      update(`${message} Results are partial.`, {
        result: { groups, savedFiles: Object.fromEntries(locations.map(file => [file.path, savedFiles.get(file.path)!.content])) },
        gradleTarget: { path: selected.target.path, text: savedFiles.get(selected.target.path)!.content },
      });
    } catch {
      if (current()) update("Gradle build inputs could not be verified. Evaluate Gradle before finding project usages.",
        { recovery: "project-sync" });
    }
  }, [getKotlinProjectContextRevision, getWorkspaceContext, gradleDslDefinitionAvailable, javaProjectContext.context,
    javaProjectContext.getProjectSyncRequirement, readKotlinStructureDocument, searchKotlin]);
  useEffect(() => () => {
    waitingKotlinNavigation.current?.settle(null);
    kotlinDefinitionCancellation.current?.controller.abort();
    kotlinSearchCancellation.current?.controller.abort();
  }, []);
  const findKotlinImplementations = useCallback((path: string, position: { line: number; column: number }) =>
    searchKotlin("implementations", path, position), [searchKotlin]);
  const showKotlinTypeHierarchy = useCallback((path: string, position: { line: number; column: number }) =>
    searchKotlin("type-hierarchy", path, position), [searchKotlin]);
  const showKotlinCallHierarchy = useCallback((path: string, position: { line: number; column: number }) =>
    searchKotlin("call-hierarchy", path, position), [searchKotlin]);
  const openKotlinSearchResult = useCallback(async (location: KotlinSearchLocation) => {
    if (!kotlinSearch?.current() || !isNormalizedWorkspaceRelativePath(location.path)) return false;
    const signal = beginKotlinResultNavigation();
    const searchIsCurrent = () => !signal.aborted && kotlinSearch.current();
    const invalidateResult = (message: string) => {
      setKotlinSearch({ ...kotlinSearch, result: undefined,
        message: kotlinSearch.gradleTarget ? gradleUsagesBuildInputsChanged : message,
        recovery: kotlinSearch.gradleTarget ? "project-sync" : kotlinSearch.recovery });
    };
    if (kotlinSearch.savedSource) {
      const { path, text, dirty } = kotlinSearch.savedSource;
      const [matches, companionsMatch] = await Promise.all([
        matchesSavedNavigationFile(path, text),
        matchesJvmDraftBases(loadSavedKotlinSource, kotlinSearch.draftCompanions ?? noKotlinDraftCompanions, searchIsCurrent, signal),
      ]);
      if (!searchIsCurrent()) return false;
      if (!matches || !companionsMatch) {
        invalidateResult(!companionsMatch ? kotlinCompanionBaseChanged : dirty ? kotlinDraftBaseChanged : kotlinSavedSourceChanged);
        return false;
      }
    }
    if (kotlinSearch.gradleTarget) {
      const { path, text } = kotlinSearch.gradleTarget;
      const matches = await matchesSavedNavigationFile(path, text);
      if (!searchIsCurrent()) return false;
      if (!matches) {
        invalidateResult(gradleUsagesBuildInputsChanged);
        return false;
      }
    }
    const draftVersion = kotlinSearch.result?.draftVersions?.[location.path];
    if (draftVersion !== undefined) {
      const { draftSource, draftCompanions } = kotlinSearch;
      const captured = draftSource?.path === location.path ? draftSource
        : draftCompanions?.find(document => document.path === location.path);
      if (!captured || captured.version !== draftVersion) return false;
      const range = { kind: "range" as const, range: location.range };
      const current = () => {
        const editor = editorStore.getState();
        return searchIsCurrent() && editor.tabs.some(tab => tab.filePath === location.path && !tab.isNew) &&
          editorViewModel.bufferLifetime(location.path) === captured.lifetime &&
          editorViewModel.bufferVersion(location.path) + 1 === draftVersion &&
          editor.contents[location.path] === captured.text;
      };
      if (!current()) return false;
      return revealKotlinLocation(location.path, range, current) ||
        await openKotlinLocation(location.path, range, current, signal, captured.text);
    }
    const saved = kotlinSearch.result?.savedFiles[location.path];
    if (saved === undefined) return false;
    const current = () => {
      const editor = editorStore.getState();
      const target = editor.tabs.find(tab => tab.filePath === location.path);
      return searchIsCurrent() && (!target || (!target.isDirty && editor.contents[location.path] === saved));
    };
    try {
      if (current() && await matchesSavedNavigationFile(location.path, saved) && current() &&
          await openKotlinLocation(location.path, { kind: "range", range: location.range }, current, signal, saved)) return true;
    } catch {
      // The file may have been removed since the query.
    }
    if (searchIsCurrent()) {
      const action = kotlinSearchLabels[kotlinSearch.kind].command;
      invalidateResult(`The result file changed. Run ${action} again.`);
    }
    return false;
  }, [beginKotlinResultNavigation, kotlinSearch, openKotlinLocation, revealKotlinLocation]);
  const usageResult = kotlinSearch?.kind === "usages" ? kotlinSearch.result : undefined;
  const [usageFilter, setUsageFilter] = useState<{ sequence: number; value: KotlinUsageFilter }>();
  const selectedUsageFilter = usageFilter?.sequence === kotlinSearchSequence.current ? usageFilter.value : "all";
  const { availableUsageFilters, returnedUsageCount } = useMemo(() => {
    const usages = usageResult?.groups.filter(group => group.title !== "Declaration").flatMap(group => group.locations) ?? [];
    return {
      availableUsageFilters: kotlinUsageFilters.filter(({ value }) => value === "all" ||
        usages.some(location => matchesKotlinUsageFilter(location, value))),
      returnedUsageCount: usages.length,
    };
  }, [usageResult]);
  const filteredUsageResult = useMemo(() => {
    if (!usageResult || selectedUsageFilter === "all") return usageResult;
    return { ...usageResult, groups: usageResult.groups.map(group => group.title === "Declaration" ? group : {
      ...group, locations: group.locations.filter(location => matchesKotlinUsageFilter(location, selectedUsageFilter)),
    }) };
  }, [selectedUsageFilter, usageResult]);
  const kotlinUsageLocations = useMemo(() => filteredUsageResult?.groups
    .filter(group => group.title !== "Declaration").flatMap(group => group.locations), [filteredUsageResult]);
  const selectUsageFilter = useCallback((value: string) => {
    const filter = availableUsageFilters.find(option => option.value === value);
    if (!filter || !kotlinSearch?.current()) return;
    kotlinResultNavigationCancellation.current?.abort();
    setUsageFilter({ sequence: kotlinSearchSequence.current, value: filter.value });
  }, [availableUsageFilters, kotlinSearch]);
  const canStepKotlinUsages = activeActivity === "kotlin-usages" && panelState.layout.visibility.leftSidebar.visible &&
    !javaWritesInProgress && Boolean(kotlinUsageLocations?.length && kotlinSearch?.current());
  const { currentIndex: kotlinUsageIndex, select: selectKotlinUsage, step: stepKotlinUsage } = useKotlinUsageNavigation(
    kotlinUsageLocations, { enabled: canStepKotlinUsages, isCurrent: kotlinSearch?.current, open: openKotlinSearchResult },
  );
  const kotlinSearchTitle = kotlinSearch ? kotlinSearchLabels[kotlinSearch.kind].panel : "";
  const kotlinWorkspaceSymbolContext = useMemo(() => {
    const { context, settings } = javaProjectContext;
    if (context?.status !== "available" || !context.providers.some(provider =>
      ["maven-effective-v1", "gradle-effective-v1"].includes(provider.providerId))) return;
    return { ...settings, contextSchemaVersion: context.schemaVersion, contextHash: context.contextHash,
      snapshotHash: context.snapshotHash, platformIdentities: context.sdk.map(sdk => sdk.identitySha256) };
  }, [javaProjectContext.context, javaProjectContext.settings]);
  const kotlinWorkspaceSymbolsAvailable = kotlinSymbolsReadOnly &&
    ["evaluatedWorkspaceSymbols", "compilerBacked", "exactUtf16Range", "semanticLease"]
      .every(feature => kotlinSymbolsMethod.features?.[feature] === true);
  const kotlinSymbolBuildRevision = jvmBuildInputRevision.current;
  const kotlinSymbolScopeKey = JSON.stringify([
    ...kotlinRuntime, kotlinWorkspaceSymbolsAvailable, workspace.currentWorkspaceId, workspace.generation,
    kotlinCompilerRevision, kotlinProjectContextRevision, kotlinSymbolBuildRevision,
    kotlinWorkspaceSymbolContext?.snapshotHash, kotlinWorkspaceSymbolContext?.contextHash,
  ]);
  const kotlinSymbolScope = useMemo(() => ({ key: kotlinSymbolScopeKey }), [kotlinSymbolScopeKey]);
  const currentKotlinSymbolScope = useRef(kotlinSymbolScope);
  currentKotlinSymbolScope.current = kotlinSymbolScope;
  const kotlinWorkspaceSymbolsSequence = useRef(0);
  const captureKotlinWorkspaceSymbolAuthority = useCallback(() => {
    const origin = getWorkspaceContext();
    const compilerCurrent = kotlinReads.captureCompiler();
    return () => {
      const current = getWorkspaceContext();
      const context = currentKotlinProjectContext.current;
      return !!kotlinWorkspaceSymbolContext && context?.status === "available" &&
        context.contextHash === kotlinWorkspaceSymbolContext.contextHash &&
        context.snapshotHash === kotlinWorkspaceSymbolContext.snapshotHash &&
        jvmBuildInputRevision.current === kotlinSymbolBuildRevision &&
        Boolean(origin.workspaceId) && current.workspaceId === origin.workspaceId &&
        current.generation === origin.generation && !current.isSwitching && !current.isMetadataLoading &&
        compilerCurrent() && getKotlinProjectContextRevision() === kotlinProjectContextRevision &&
        !javaWritesInProgressRef.current && !getProjectSyncRequirement() &&
        !hasJvmBuildDrafts(editorStore.getState().tabs, currentBuildInputMatcher.current);
    };
  }, [getWorkspaceContext, kotlinReads, getKotlinProjectContextRevision, kotlinProjectContextRevision, getProjectSyncRequirement,
    kotlinWorkspaceSymbolContext, kotlinSymbolBuildRevision]);
  const kotlinWorkspaceSymbolGuard = useCallback((signal: AbortSignal) => {
    const current = captureKotlinWorkspaceSymbolAuthority();
    return () => !signal.aborted && kotlinWorkspaceSymbolsAvailable &&
      currentKotlinSymbolScope.current === kotlinSymbolScope && current();
  }, [captureKotlinWorkspaceSymbolAuthority, kotlinWorkspaceSymbolsAvailable, kotlinSymbolScope]);
  const queryKotlinWorkspaceSymbols = useCallback(async (query: string, signal: AbortSignal) => {
    const origin = getWorkspaceContext();
    const current = kotlinWorkspaceSymbolGuard(signal);
    if (!origin.workspaceId || !kotlinWorkspaceSymbolContext || !current())
      throw new Error("Synchronize the project before searching Kotlin symbols.");
    const requestId = `kotlin-workspace-symbols-${++kotlinWorkspaceSymbolsSequence.current}`;
    const result = await runKotlinQuery(() => searchKotlinWorkspaceSymbols({
      workspaceId: origin.workspaceId!, workspaceGeneration: origin.generation,
      requestId, context: kotlinWorkspaceSymbolContext, query,
    }, signal), current);
    return current() && result?.requestId === requestId ? result : null;
  }, [getWorkspaceContext, kotlinWorkspaceSymbolContext, kotlinWorkspaceSymbolGuard, runKotlinQuery]);
  const openKotlinWorkspaceSymbol = useCallback(async (symbol: KotlinWorkspaceSymbol, signal: AbortSignal) => {
    const { path, range } = symbol.location;
    if (!isNormalizedWorkspaceRelativePath(path)) return;
    const searchCurrent = kotlinWorkspaceSymbolGuard(signal);
    if (signal.aborted) return;
    if (!searchCurrent()) throw new Error("The Kotlin project changed. Search again.");
    const navigation = beginKotlinResultNavigation();
    const saved = await loadSavedKotlinSource(path);
    const matches = await matchesKotlinSavedDigest({ path, contentSha256: symbol.contentSha256 }, saved);
    const current = () => {
      const editor = editorStore.getState();
      const buffer = editor.tabs.find(tab => tab.filePath === path);
      return searchCurrent() && !navigation.aborted && (!buffer || (!buffer.isDirty && editor.contents[path] === saved.content));
    };
    if (signal.aborted || navigation.aborted) return;
    if (!searchCurrent()) throw new Error("The Kotlin project changed. Search again.");
    const location = { kind: "range" as const, range };
    if (!matches || !current() || !(revealKotlinLocation(path, location, current) ||
      await openKotlinLocation(path, location, current, navigation, saved.content))) {
      if (searchCurrent() && !navigation.aborted)
        throw new Error("The Kotlin symbol file changed. Save or reload it before searching again.");
    }
  }, [beginKotlinResultNavigation, openKotlinLocation, revealKotlinLocation, kotlinWorkspaceSymbolGuard]);
  const [kotlinProjectSymbolDiscovery, setKotlinProjectSymbolDiscovery] = useState<{
    status: "waiting" | "unsupported";
    current(): boolean;
  }>();
  const pendingKotlinProjectSymbolDiscovery = useRef<typeof kotlinProjectSymbolDiscovery>(undefined);
  const canWaitForKotlinWorkspaceSymbols = discoveringKotlinNavigation && !!kotlinWorkspaceSymbolContext?.sdkHome &&
    captureKotlinWorkspaceSymbolAuthority()();
  const requestKotlinWorkspaceSymbols = useCallback(async (resumed: boolean) => {
    const current = captureKotlinWorkspaceSymbolAuthority();
    if (!kotlinWorkspaceSymbolContext || (!canWaitForKotlinWorkspaceSymbols && !kotlinWorkspaceSymbolsAvailable && !resumed)) return;
    if ((canWaitForKotlinWorkspaceSymbols || resumed) && !current()) return;
    waitingKotlinNavigation.current?.settle(null);
    panelStore.getState().setVisibility("leftSidebar", true);
    setActiveActivity("kotlin-project-symbols");
    if (!canWaitForKotlinWorkspaceSymbols) {
      pendingKotlinProjectSymbolDiscovery.current = undefined;
      setKotlinProjectSymbolDiscovery(kotlinWorkspaceSymbolsAvailable ? undefined : {
        status: "unsupported",
        current: () => currentKotlinSymbolScope.current === kotlinSymbolScope && current(),
      });
      return;
    }
    const previousActivity = activeActivity === "kotlin-project-symbols" ? "explorer" : activeActivity;
    const pending = { status: "waiting" as const, current };
    pendingKotlinProjectSymbolDiscovery.current = pending;
    setKotlinProjectSymbolDiscovery(pending);
    const resume = await waitForKotlinNavigation({ kind: "project-symbols" }, current, new AbortController().signal);
    if (pendingKotlinProjectSymbolDiscovery.current !== pending) return;
    if (resume && current()) return resume();
    pendingKotlinProjectSymbolDiscovery.current = undefined;
    setKotlinProjectSymbolDiscovery(undefined);
    setActiveActivity(activity => activity === "kotlin-project-symbols" ? previousActivity : activity);
  }, [activeActivity, canWaitForKotlinWorkspaceSymbols, captureKotlinWorkspaceSymbolAuthority,
    kotlinWorkspaceSymbolContext, kotlinWorkspaceSymbolsAvailable, kotlinSymbolScope, waitForKotlinNavigation]);
  const openKotlinWorkspaceSymbols = useCallback(() => requestKotlinWorkspaceSymbols(false), [requestKotlinWorkspaceSymbols]);
  const projectSymbolDiscoveryStatus = kotlinProjectSymbolDiscovery?.current()
    ? kotlinProjectSymbolDiscovery.status : undefined;
  useLayoutEffect(() => {
    if (kotlinProjectSymbolDiscovery?.status !== "waiting" || projectSymbolDiscoveryStatus) return;
    const pending = waitingKotlinNavigation.current;
    if (pending?.target.kind === "project-symbols") pending.settle(null);
  }, [kotlinProjectSymbolDiscovery, projectSymbolDiscoveryStatus]);
  useLayoutEffect(() => {
    if (activeActivity === "kotlin-project-symbols") return;
    pendingKotlinProjectSymbolDiscovery.current = undefined;
    const pending = waitingKotlinNavigation.current;
    if (pending?.target.kind === "project-symbols") pending.settle(null);
    setKotlinProjectSymbolDiscovery(undefined);
  }, [activeActivity]);
  useLayoutEffect(() => {
    if (refactorKitStatus.isChecking) return;
    const pending = waitingKotlinNavigation.current;
    if (!pending) return;
    const target = pending.target;
    if (target.kind === "document-symbols") {
      pending.settle(() => requestKotlinSymbolSearch(true));
    } else if (target.kind === "diagnostics") {
      pending.settle(resumeKotlinCheck);
    } else if (target.kind === "project-symbols") {
      pending.settle(() => requestKotlinWorkspaceSymbols(true));
    } else if (target.kind === "edit-review") {
      pending.settle(async () => { reviewKotlinEdit(target.path, target.edit); });
    } else {
      const { kind, path, position } = target;
      pending.settle(() => kind === "definition" ? goToKotlinDefinitionFromEditor(path, position)
        : kind === "typeDefinition" ? goToKotlinTypeDefinitionFromEditor(path, position)
        : searchKotlin(kind, path, position));
    }
  }, [refactorKitStatus.isChecking, goToKotlinDefinitionFromEditor, goToKotlinTypeDefinitionFromEditor, searchKotlin,
    requestKotlinSymbolSearch, requestKotlinWorkspaceSymbols, resumeKotlinCheck, reviewKotlinEdit]);
  useNavigationHistoryShortcuts({
    enabled: Boolean(workspace.currentWorkspaceId && !workspace.isLoading && !workspace.switchingWorkspaceId),
    canGoBack: documentNavigation.canGoBack, canGoForward: documentNavigation.canGoForward,
    goBack: documentNavigation.goBack, goForward: documentNavigation.goForward,
  });
  const javaWorkspaceId = workspace.currentWorkspaceId;
  const javaWorkspaceGeneration = workspace.generation;
  const javaLanguageStatus = javaLanguage.status;
  const searchJavaWorkspaceSymbols = javaLanguage.searchWorkspaceSymbols;
  const navigateToDocumentLocation = documentNavigation.navigateToLocation;
  const navigateSearchEverywhereResult = useCallback(
    async (path: string, target: SearchEverywhereTarget, generation: number) => {
      const before = getWorkspaceContext();
      if (!before.workspaceId || before.generation !== generation || before.isSwitching)
        throw new Error("The workspace changed before the result could be opened.");
      const canReveal = () => {
        const current = getWorkspaceContext();
        return (
          current.workspaceId === before.workspaceId &&
          current.generation === generation &&
          !current.isSwitching
        );
      };
      const location =
        target.kind === "range"
          ? { kind: "range" as const, range: target.range }
          : {
              kind: "point" as const,
              point: { lineNumber: target.line, column: target.column },
            };
      const navigated = await navigateToDocumentLocation(path, location, canReveal);
      if (!navigated) throw new Error("The selected result could not be opened in this workspace.");
    },
    [getWorkspaceContext, navigateToDocumentLocation],
  );
  const javaCompilerDiagnostics = useJavaEditorDiagnosticsController({
    port: javaEditorDiagnosticsAdapter,
    getEditorState: editorStore.getState,
    captureProjectBuildInputs,
    navigate: (location, canReveal) => documentNavigation.navigateToLocation(location.path, { kind: "range", range: location.range }, canReveal),
    workspaceId: workspace.currentWorkspaceId,
    generation: workspace.generation,
    activeDocument: !libraryDocument && activeLanguage === "java" ? readyActiveDocument : null,
    getContext: workspace.getContext,
    getProjectContext: () => ({ settings: javaProjectContext.settings, context: javaProjectContext.context }),
    editor: editorViewModel,
    subscribeEditor: editorStore.subscribe,
    onProjectContextRetired: javaProjectContext.retireContext,
  });
  const javaPositionFeatures = refactorKitStatus.capabilities?.methods?.find(method =>
    method.name === "intelligence.query" && method.requiresProject && !method.writesWorkspace,
  )?.features;
  const supportsJavaSignatureInspection = javaPositionFeatures?.javaImmutableEditorOverlaySignatureHelp === true;
  const javaSignatureInspection = useJavaSignatureInspection({
    enabled: supportsJavaSignatureInspection && !libraryDocument && activeLanguage === "java",
    runtimeIdentity: JSON.stringify([
      refactorKitStatus.status?.available, refactorKitStatus.status?.path, refactorKitStatus.status?.version,
      refactorKitStatus.capabilities?.provider, refactorKitStatus.capabilities?.providerVersion,
      refactorKitStatus.capabilities?.apiVersion,
    ]),
    port: javaNavigationAdapter,
    editor: editorViewModel,
    getActivePath: () => editorStore.getState().activeFilePath,
    getWorkspace: workspace.getContext,
    getProject: () => ({ settings: javaProjectContext.settings, context: javaProjectContext.context }),
    getProjectRevision: javaProjectContext.getContextRevision,
    projectBlock: () => {
      if (javaWritesInProgressRef.current) return "Wait for the workspace write to finish.";
      if (hasJvmBuildDrafts(editorStore.getState().tabs, currentBuildInputMatcher.current))
        return "Save build inputs and synchronize the Java project before showing the signature.";
      return projectSyncNotice(javaProjectContext.getProjectSyncRequirement());
    },
    captureBuildInputs: captureProjectBuildInputs,
    subscribeEditor: editorStore.subscribe,
    retireContext: javaProjectContext.retireContext,
  });
  const javaMixedJvmDraftReferences =
    javaPositionFeatures?.javaMixedDraftJvmStaticCompanionFunctionReferences === true;
  const javaMethodDraftReferences = javaPositionFeatures?.javaDraftLocalJavaOverlayReferences === true;
  const javaMixedDownstreamDraft = javaPositionFeatures?.javaMixedDraftDownstreamKotlinMethodReferences === true;
  const javaPositionNavigation = useJavaNavigationController({
    port: javaNavigationAdapter,
    loadSaved: loadSavedKotlinSource,
    workspaceId: workspace.currentWorkspaceId,
    generation: workspace.generation,
    getContext: workspace.getContext,
    getEditorState: editorStore.getState,
    supportsMixedJvmDraftReferences: javaMixedJvmDraftReferences || javaMethodDraftReferences || javaMixedDownstreamDraft,
    supportsMixedJvmDraftDefinition: javaMixedDownstreamDraft ||
      javaPositionFeatures?.javaMixedDraftJvmStaticCompanionFunctionDefinition === true,
    captureKotlinCompiler: kotlinReads.captureCompiler,
    captureProjectBuildInputs,
    getProjectContext: () => ({
      settings: javaProjectContext.settings,
      context: javaProjectContext.context,
      revision: javaProjectContext.getContextRevision(),
      synchronizationNotice: projectSyncNotice(javaProjectContext.getProjectSyncRequirement()),
    }),
    editor: editorViewModel,
    navigate: (location, canReveal, expectedText) =>
      documentNavigation.navigateToLocation(
        location.path,
        { kind: "range", range: location.range },
        canReveal,
        undefined,
        expectedText,
      ),
    onProjectContextRetired: javaProjectContext.retireContext,
  });
  const queryJavaPosition = useCallback(
    async (
      kind: "definition" | "references" | "typeDefinition" | "typeHierarchy" | "callHierarchy" | "implementations",
      direction?: "supertypes" | "subtypes" | "both" | "incoming" | "outgoing",
      reviewKotlinTarget?: JavaNavigationRequest["reviewKotlinTarget"],
    ): Promise<JavaNavigationResult | null> => {
      const navigation = javaPositionNavigation.navigation;
      const path = activeFilePath;
      const workspaceId = workspace.currentWorkspaceId;
      const cursor = path ? editorViewModel.cursorPosition(path) : null;
      const recordQueryTrace = (entry: Record<string, unknown>) => {
        if (!globalThis.document.body.hasAttribute("data-native-java-navigation-diagnostics"))
          return;
        const attribute = "data-native-java-position-query-trace";
        let history: Record<string, unknown>[] = [];
        try {
          const value = JSON.parse(
            globalThis.document.documentElement.getAttribute(attribute) ?? "[]",
          );
          if (Array.isArray(value)) history = value;
        } catch {
          history = [];
        }
        history.push({ kind, direction: direction ?? null, ...entry });
        globalThis.document.documentElement.setAttribute(
          attribute,
          JSON.stringify(history.slice(-8)),
        );
      };
      if (
        !navigation ||
        !workspaceId ||
        activeLanguage !== "java" ||
        !path?.endsWith(".java") ||
        !cursor
      ) {
        recordQueryTrace({
          phase: "guard",
          reason: !navigation
            ? "navigation-unavailable"
            : !workspaceId
              ? "workspace-unavailable"
              : activeLanguage !== "java"
                ? "active-file-not-java"
                : !path?.endsWith(".java")
                  ? "active-file-not-java-source"
                  : "cursor-unavailable",
          hasNavigation: Boolean(navigation),
          hasWorkspace: Boolean(workspaceId),
          hasJavaFile: activeLanguage === "java" && Boolean(path?.endsWith(".java")),
          hasCursor: Boolean(cursor),
        });
        return null;
      }
      try {
        const capture = editorViewModel.captureEditorBuffers();
        const document = capture.documents.find((candidate) => candidate.path === path);
        if (!document) {
          recordQueryTrace({ phase: "guard", reason: "captured-document-unavailable" });
          return null;
        }
        const request: JavaNavigationRequest = {
          ...navigation.context,
          requestId: `java-position-panel-${Date.now().toString(36)}-${++javaPositionRequestSequence.current}`,
          kind,
          ...(direction ? { direction } : {}),
          ...(reviewKotlinTarget ? { reviewKotlinTarget } : {}),
          document: { path, text: document.text, version: document.version },
          position: { line: cursor.line - 1, character: cursor.column - 1 },
          includeDeclaration: kind !== "references",
          limit:
            kind === "definition" || kind === "typeDefinition"
              ? 1
              : kind === "typeHierarchy" || kind === "implementations"
                ? 200
                : 500,
        };
        const response = await queryJavaPositionAtCursor(navigation, request, editorStore);
        recordQueryTrace({
          phase: "response",
          line: request.position.line,
          character: request.position.character,
          status: response?.status ?? null,
          message:
            response?.status === "refused" || response?.status === "unavailable"
              ? response.message
              : null,
          returned: response?.status === "ready" ? response.returned : null,
          total: response?.status === "ready" ? response.total : null,
          items: response?.status === "ready" ? response.items.map((item) => item.label) : [],
        });
        return response;
      } catch (error) {
        recordQueryTrace({
          phase: "exception",
          errorName: error instanceof Error ? error.name : "unknown",
        });
        return null;
      }
    },
    [
      activeFilePath,
      activeLanguage,
      javaPositionNavigation.navigation,
      workspace.currentWorkspaceId,
    ],
  );
  const navigateJavaPosition = useCallback(
    (requestId: string, location: JavaNavigationLocation) =>
      javaPositionNavigation.navigation?.openLocation(requestId, location),
    [javaPositionNavigation.navigation],
  );
  const queryJavaReferencesAtCursor = useCallback(async (): Promise<JavaReferencesResponse> => {
    const semantics = javaLanguage.javaSemantics;
    const context = semantics?.context;
    const path = activeFilePath;
    const position = path ? editorViewModel.cursorPosition(path) : null;
    const requestId = `java-lsp-references-${Date.now().toString(36)}-${++javaPositionRequestSequence.current}`;
    if (
      !semantics ||
      !context ||
      activeLanguage !== "java" ||
      !path?.endsWith(".java") ||
      !position ||
      context.document.path !== path
    ) {
      return {
        ok: false,
        requestId,
        error: {
          kind: "unavailable",
          summary: "Open a synchronized Java source and place the cursor on a symbol.",
          retryable: true,
        },
      };
    }
    const request = {
      workspaceId: context.workspaceId,
      generation: context.generation,
      document: { ...context.document },
      position: { line: position.line - 1, character: position.column - 1 },
      requestId,
      cancellationId: `${requestId}-cancel`,
      includeDeclaration: true,
    };
    return semantics.references(request);
  }, [activeFilePath, activeLanguage, javaLanguage.javaSemantics]);
  const queryJavaDefinitionsAtCursor = useCallback(
    async (
      requestedPosition?: { line: number; column: number },
      kind: "definition" | "typeDefinition" = "definition",
    ): Promise<JavaDefinitionsResponse> => {
      const semantics = javaLanguage.javaSemantics;
      const context = semantics?.context;
      const query = kind === "typeDefinition" ? semantics?.typeDefinitions : semantics?.definitions;
      const path = activeFilePath;
      const cursor = requestedPosition ?? (path ? editorViewModel.cursorPosition(path) : null);
      const requestId = `java-lsp-${kind}-${Date.now().toString(36)}-${++javaPositionRequestSequence.current}`;
      const cancellationId = `${requestId}-cancel`;
      const previous = javaDefinitionsCancellationRef.current;
      javaDefinitionSourceGuard.current = null;
      javaDefinitionsCancellationRef.current = null;
      if (previous) void semantics?.cancel(previous);
      if (
        !query ||
        !semantics ||
        !context ||
        activeLanguage !== "java" ||
        !path?.endsWith(".java") ||
        !cursor ||
        context.document.path !== path
      ) {
        return {
          ok: false,
          requestId,
          error: {
            kind: "unavailable",
            summary: "Open a synchronized Java source and place the cursor on a symbol.",
            retryable: true,
          },
        };
      }
      const sourceWorkspace = getWorkspaceContext();
      const sourceText = editorStore.getState().contents[path];
      const sourceIsCurrent = (afterOpen: boolean) => {
        const current = getWorkspaceContext();
        const state = editorStore.getState();
        const position = editorViewModel.cursorPosition(path);
        return !current.isSwitching &&
          current.workspaceId === sourceWorkspace.workspaceId &&
          current.generation === sourceWorkspace.generation &&
          state.contents[path] === sourceText &&
          (afterOpen || (state.activeFilePath === path &&
            position?.line === cursor.line && position?.column === cursor.column));
      };
      javaDefinitionsCancellationRef.current = cancellationId;
      try {
        const response = await query.call(semantics, {
          workspaceId: context.workspaceId,
          generation: context.generation,
          document: { ...context.document },
          position: { line: cursor.line - 1, character: cursor.column - 1 },
          requestId,
          cancellationId,
        });
        if (javaDefinitionsCancellationRef.current !== cancellationId || !sourceIsCurrent(false)) {
          return {
            ok: false,
            requestId,
            error: { kind: "stale-version", summary: "Java editor source or cursor changed" },
          };
        }
        if (response.ok) javaDefinitionSourceGuard.current = sourceIsCurrent;
        return response;
      } finally {
        if (javaDefinitionsCancellationRef.current === cancellationId)
          javaDefinitionsCancellationRef.current = null;
      }
    },
    [activeFilePath, activeLanguage, getWorkspaceContext, javaLanguage.javaSemantics],
  );
  const queryJavaPanelDefinitions = useCallback(
    (kind?: "definition" | "typeDefinition") => queryJavaDefinitionsAtCursor(undefined, kind),
    [queryJavaDefinitionsAtCursor],
  );
  const cancelJavaDefinitions = useCallback(() => {
    const cancellationId = javaDefinitionsCancellationRef.current;
    javaDefinitionSourceGuard.current = null;
    javaDefinitionsCancellationRef.current = null;
    if (cancellationId) void javaLanguage.javaSemantics?.cancel(cancellationId);
  }, [javaLanguage.javaSemantics]);
  const queryJavaCallHierarchyAtCursor = useCallback(
    async (
      direction: JavaCallHierarchyRequest["direction"],
    ): Promise<JavaCallHierarchyResponse> => {
      const semantics = javaLanguage.javaSemantics;
      const context = semantics?.context;
      const path = activeFilePath;
      const cursor = path ? editorViewModel.cursorPosition(path) : null;
      const requestId = `java-lsp-call-hierarchy-${Date.now().toString(36)}-${++javaPositionRequestSequence.current}`;
      const cancellationId = `${requestId}-cancel`;
      const previous = javaCallHierarchyCancellationRef.current;
      javaCallHierarchyCancellationRef.current = null;
      if (previous) void semantics?.cancel(previous);
      if (
        !semantics?.callHierarchy ||
        !context ||
        activeLanguage !== "java" ||
        !path?.endsWith(".java") ||
        !cursor ||
        context.document.path !== path
      ) {
        return {
          ok: false,
          requestId,
          error: {
            kind: "unavailable",
            summary: "Open a synchronized Java source and place the cursor on a method.",
            retryable: true,
          },
        };
      }
      const cursorPosition = { line: cursor.line - 1, character: cursor.column - 1 };
      const request: JavaCallHierarchyRequest = {
        workspaceId: context.workspaceId,
        generation: context.generation,
        document: { ...context.document },
        position: cursorPosition,
        requestId,
        cancellationId,
        direction,
      };
      javaCallHierarchyCancellationRef.current = cancellationId;
      const response = await semantics.callHierarchy(request);
      if (javaCallHierarchyCancellationRef.current === cancellationId)
        javaCallHierarchyCancellationRef.current = null;
      const currentCursor = editorViewModel.cursorPosition(path);
      if (
        activeFilePath !== path ||
        activeLanguage !== "java" ||
        currentCursor?.line !== cursor.line ||
        currentCursor?.column !== cursor.column
      ) {
        return {
          ok: false,
          requestId,
          error: { kind: "stale-version", summary: "Java editor cursor changed" },
        };
      }
      return response;
    },
    [activeFilePath, activeLanguage, javaLanguage.javaSemantics],
  );
  const cancelJavaCallHierarchy = useCallback(() => {
    const cancellationId = javaCallHierarchyCancellationRef.current;
    javaCallHierarchyCancellationRef.current = null;
    if (cancellationId) void javaLanguage.javaSemantics?.cancel(cancellationId);
  }, [javaLanguage.javaSemantics]);
  const openJavaReferencesFromEditor = useCallback(
    (filePath: string, position: { line: number; column: number }) => {
      const currentWorkspace = workspaceStateRef.current;
      const context = currentWorkspace.getContext();
      if (
        context.isSwitching ||
        context.workspaceId !== currentWorkspace.currentWorkspaceId ||
        context.generation !== currentWorkspace.generation ||
        activeLanguage !== "java" ||
        activeFilePath !== filePath
      )
        return;
      editorViewModel.updateCursorPosition(filePath, position);
      panelStore.getState().setVisibility("leftSidebar", true);
      setActiveActivity("java-intelligence");
      setJavaReferencesQueryFocus((request) => request + 1);
    },
    [activeFilePath, activeLanguage],
  );
  const navigateJavaReference = useCallback(
    async (
      location: JavaReferenceLocation,
      isCurrent: (afterOpen: boolean) => boolean = () => true,
      select = false,
    ) => {
      const workspaceId = javaWorkspaceId;
      const generation = javaWorkspaceGeneration;
      const canReveal = (afterOpen: boolean) => {
        const current = getWorkspaceContext();
        return (
          current.workspaceId === workspaceId &&
          current.generation === generation &&
          !current.isSwitching &&
          isCurrent(afterOpen)
        );
      };
      return navigateToDocumentLocation(
        location.path,
        { kind: "range", range: location.range, select },
        canReveal,
      );
    },
    [getWorkspaceContext, javaWorkspaceGeneration, javaWorkspaceId, navigateToDocumentLocation],
  );
  const navigateJavaDefinition = useCallback(
    async (location: JavaReferenceLocation) => {
      const sourceIsCurrent = javaDefinitionSourceGuard.current;
      if (!sourceIsCurrent?.(false)) return false;
      return navigateJavaReference(location, sourceIsCurrent);
    },
    [navigateJavaReference],
  );
  const goToJavaDefinitionFromEditor = useCallback(
    async (filePath: string, position: { line: number; column: number }) => {
      if (filePath !== activeFilePath || activeLanguage !== "java") return;
      editorViewModel.updateCursorPosition(filePath, position);
      try {
        const response = await queryJavaDefinitionsAtCursor(position);
        if (!response.ok || response.result.locations.length === 0) return;
        await navigateJavaDefinition(response.result.locations[0]!);
      } catch {
        // Provider failures remain visible through the Java Intelligence query panel.
      }
    },
    [activeFilePath, activeLanguage, navigateJavaDefinition, queryJavaDefinitionsAtCursor],
  );
  const javaKotlinReviewSequence = useRef(0);
  const reviewKotlinFromJava = useCallback(async (
    kind: JavaKotlinReviewKind,
    sourcePath?: string,
    sourcePosition?: { line: number; column: number },
  ) => {
    const navigation = javaPositionNavigation.navigation;
    const path = activeFilePath;
    if (!navigation || !path?.endsWith(".java") || activeLanguage !== "java" ||
        (sourcePath !== undefined && sourcePath !== path)) return;
    if (sourcePosition) editorViewModel.updateCursorPosition(path, sourcePosition);
    const cursor = editorViewModel.cursorPosition(path);
    const lifetime = editorViewModel.bufferLifetime(path);
    if (!cursor || !lifetime) return;
    const id = ++javaKotlinReviewSequence.current;
    const targetKind = kind === "return-type" ? "function" : kind;
    const projectRevision = getKotlinProjectContextRevision();
    const compilerIsCurrent = kotlinReads.captureCompiler();
    const analysisIsCurrent = () => id === javaKotlinReviewSequence.current &&
      projectRevision === getKotlinProjectContextRevision() && compilerIsCurrent();
    const current = () => {
      const workspace = getWorkspaceContext();
      const position = editorViewModel.cursorPosition(path);
      return analysisIsCurrent() &&
        workspace.workspaceId === navigation.context.workspaceId && workspace.generation === navigation.context.generation &&
        !workspace.isSwitching && !workspace.isMetadataLoading && editorViewModel.activeFilePath === path &&
        editorViewModel.bufferLifetime(path) === lifetime &&
        position?.line === cursor.line && position.column === cursor.column;
    };
    try {
      const verifySaved = editorViewModel.reviewSavedBuffers();
      const result = await queryJavaPosition("definition", undefined, kind === "return-type" ? "returnType" : targetKind);
      if (!current()) return;
      verifySaved();
      const evidence = {
        property: "savedKotlinPropertyDefinition",
        function: "savedKotlinFunctionDefinition",
        type: "savedKotlinTypeDefinition",
      } as const;
      if (result?.status !== "ready" || result[evidence[targetKind]] !== true) {
        throw new Error({
          property: "Place the cursor on a verified Java accessor for a saved Kotlin property.",
          function: "Place the cursor on a verified Java call to a saved Kotlin function.",
          type: "Place the cursor on a verified Java type or constructor reference to a saved Kotlin class.",
        }[targetKind]);
      }
      const location = result.locations[0];
      const target = location && result.sourceFiles.find(file => file.path === location.path);
      if (!location || !target) return;
      const returnSnapshotIsCurrent = () => {
        const context = currentKotlinProjectContext.current;
        return context?.status === "available" && context.snapshotHash === result.snapshotHash;
      };
      if (kind === "return-type" && !returnSnapshotIsCurrent())
        throw new Error("The project changed after resolving the Java call. Synchronize and reopen the review.");
      const verifyOpening = editorViewModel.reviewSavedBuffers({ allowNewBuffers: true });
      if (!await navigation.openLocation(result.requestId, location)) return;
      verifyOpening();
      const workspace = getWorkspaceContext();
      if (!analysisIsCurrent() || editorViewModel.activeFilePath !== location.path ||
          workspace.isSwitching || workspace.isMetadataLoading ||
          workspace.workspaceId !== navigation.context.workspaceId || workspace.generation !== navigation.context.generation ||
          editorStore.getState().contents[location.path] !== target.text) return;
      const position = {
        line: location.range.start.line + 1,
        column: location.range.start.character + 1,
      };
      if (kind === "return-type") {
        if (!returnSnapshotIsCurrent()) return;
        requestKotlinEditReview(location.path, { operation: "changeSignature.changeReturnType", position }, target.text);
      } else {
        reviewKotlinRename(location.path, position);
      }
    } catch (cause) {
      if (current()) setKotlinEditNotice({ isCurrent: current, error: true,
        message: cause instanceof Error ? cause.message : String(cause) });
    }
  }, [activeFilePath, activeLanguage, getKotlinProjectContextRevision, getWorkspaceContext, javaPositionNavigation.navigation,
    kotlinReads, queryJavaPosition, requestKotlinEditReview, reviewKotlinRename]);
  const revealJavaTestMethod = useJavaTestMethodNavigation({
    semantics: javaSemantics,
    // The displayed document is temporarily absent while a navigation opens a tab.
    // The store's active path distinguishes that transition from a user tab change.
    activeFilePath: editorState.activeFilePath,
    getWorkspaceContext,
    source: (path) => {
      const snapshot = editorViewModel.captureEditorBuffers();
      const source = snapshot.documents.find((document) => document.path === path);
      return source ? { ...source, isCurrent: () => { snapshot.verify(); return true; } } : undefined;
    },
    reveal: async (path, range, isCurrent) => documentNavigation.revealCurrentLocation(
      path, { kind: "range", range },
      () => editorViewModel.activeFilePath === path && isCurrent(),
    ),
  });
  const { reviewForSourceNavigation: reviewJavaSourceContext, settings: javaSourceProjectSettings } = javaProjectContext;
  const kotlinTestSourceMethod = refactorKitStatus.capabilities?.methods?.find(
    method => method.name === "kotlin.testSource" && method.requiresProject &&
      !method.writesWorkspace && method.features?.savedJvmTestIdentity === true,
  );
  const kotlinTestSourceRuntimeKey = JSON.stringify([
    ...kotlinRuntime,
    kotlinTestSourceMethod && Object.keys(kotlinTestSourceMethod.features ?? {})
      .filter(feature => kotlinTestSourceMethod.features?.[feature] === true).sort(),
  ]);
  const kotlinTestSourceRuntime = useMemo(() => ({ key: kotlinTestSourceRuntimeKey }), [kotlinTestSourceRuntimeKey]);
  const currentKotlinTestSourceRuntime = useRef(kotlinTestSourceRuntime);
  currentKotlinTestSourceRuntime.current = kotlinTestSourceRuntime;
  const openJavaTestSource = useCallback<OpenJavaTestSource>(
    async (test, results, isSourceActionCurrent) => {
      const sequence = ++testSourceNavigationSequence.current;
      const compilerIsCurrent = kotlinReads.captureCompiler();
      const workspaceId = javaWorkspaceId;
      const generation = javaWorkspaceGeneration;
      const context = getWorkspaceContext();
      const status = javaLanguageStatus;
      if (!workspaceId) throw new Error("Open a Java workspace before opening a test source.");
      if (
        context.isSwitching ||
        context.workspaceId !== workspaceId ||
        context.generation !== generation
      ) {
        throw new Error(
          "The Java workspace changed; restart Java Language before opening a test source.",
        );
      }
      const testScope = resolveJavaTestReportScope(test, results);
      const testModule = testScope.modulePath;
      const canReveal = () => {
        const current = getWorkspaceContext();
        return isSourceActionCurrent() && testSourceNavigationSequence.current === sequence && !current.isSwitching &&
          !current.isMetadataLoading && current.workspaceId === workspaceId && current.generation === generation;
      };
      const kotlinIsCurrent = () => compilerIsCurrent() && currentKotlinTestSourceRuntime.current === kotlinTestSourceRuntime;
      const reportMethodDescriptor = test.methodSource?.methodDescriptor;
      const supportsReportDescriptor = !reportMethodDescriptor ||
        kotlinTestSourceMethod?.features?.savedJvmJupiterValueSourceTestIdentity === true;
      let kotlinReviewError: unknown;
      if (kotlinTestSourceMethod && supportsReportDescriptor && (results.buildTool === "gradle" || results.buildTool === "maven") &&
          /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+$/u.test(test.className)) {
        const reviewed = await (async () => {
          const verify = editorViewModel.reviewSavedBuffers({ allowNewBuffers: true });
          const review = await reviewJavaSourceContext(javaSourceProjectSettings);
          verify();
          return { ...review, verify };
        })().catch((error: unknown) => { kotlinReviewError = error; return undefined; });
        if (!canReveal() || !kotlinIsCurrent()) return;
        const owner = reviewed && resolveKotlinTestSourceOwner(reviewed.context, results.buildTool, testModule, test);
        if (owner && reviewed) {
          const { context: model, isCurrent: modelIsCurrent, verify } = reviewed;
          const current = () => {
            try {
              verify();
              return kotlinIsCurrent() && canReveal() && modelIsCurrent() && !javaWritesInProgressRef.current;
            } catch {
              return false;
            }
          };
          const methodName = kotlinTestMethodName(test);
          const methodDescriptor = methodName ? reportMethodDescriptor : undefined;
          const request = {
            workspaceId, workspaceGeneration: generation, requestId: `kotlin-test-source-${sequence}`,
            context: { ...javaSourceProjectSettings, snapshotHash: model.snapshotHash,
              contextHash: model.contextHash, contextSchemaVersion: model.schemaVersion,
              platformIdentities: model.sdk.map(sdk => sdk.identitySha256) },
            providerId: owner.module.providerId, moduleId: owner.module.id, sourceSetId: owner.sourceSet.id,
            className: test.className, methodName, methodDescriptor,
            ...(!methodName && test.classMethodCandidates ? { classMethodCandidates: test.classMethodCandidates } : {}),
          };
          const found = await runKotlinQuery(() => readKotlinTestSource(request), current)
            .catch((error: unknown) => {
              if (!current()) return undefined;
              if (!kotlinToolchainRecovery(error)) throw error;
              kotlinReviewError = error;
              return null;
            });
          if (found === undefined || !current()) return;
          if (found && found.requestId !== request.requestId) throw new Error("RefactorKit returned a different Kotlin test request.");
          if (found?.status === "ready") {
            const target = found.location;
            if (!isNormalizedWorkspaceRelativePath(target.path) || !target.path.endsWith(".kt"))
              throw new Error("RefactorKit returned an invalid Kotlin test source path.");
            const unchanged = () => {
              const editor = editorStore.getState();
              const tab = editor.tabs.find(tab => tab.filePath === target.path);
              return current() && (!tab || (!tab.isDirty && editor.contents[target.path] === target.savedText));
            };
            const matches = await matchesSavedNavigationFile(target.path, target.savedText);
            const launchDigest = results.kotlinSourceDigests?.[target.path];
            const failureLine = methodName && launchDigest && (test.state === "failed" || test.state === "error") &&
              test.detail && await matchesKotlinSavedDigest({ path: target.path, contentSha256: launchDigest },
                { filePath: target.path, content: target.savedText })
              ? resolveJavaTestFailureLine(test.detail, test.className, target.savedText, {
                  detailTruncated: test.detailTruncated,
                  sourceFileName: target.path.split("/").at(-1),
                  methodName,
                })
              : null;
            if (!current()) return;
            const opened = matches && unchanged() && await navigateToDocumentLocation(
              target.path,
              failureLine === null
                ? { kind: "range", range: target.range }
                : { kind: "point", point: { lineNumber: failureLine, column: 1 } },
              unchanged,
              undefined,
              target.savedText,
            );
            if (!opened && current())
              throw new Error("The Kotlin test source changed. Review the saved file and try again.");
            return;
          }
          if (found?.reason) kotlinReviewError = new Error(found.reason);
        }
        if (!canReveal()) return;
      }
      if (!status && kotlinReviewError instanceof Error) throw kotlinReviewError;
      if (!status) throw new Error("Java Language has no active session for this workspace.");
      if (status.workspaceId !== workspaceId) {
        throw new Error("The active Java Language session belongs to another workspace.");
      }
      if (!["ready", "indexing", "degraded"].includes(status.state)) {
        if (kotlinReviewError instanceof Error) throw kotlinReviewError;
        throw new Error(
          `Java Language is ${status.state}; wait for it to be ready before opening a test source.`,
        );
      }
      if (!status.capabilities.workspaceSymbols) {
        if (kotlinToolchainRecovery(kotlinReviewError)) throw kotlinReviewError;
        throw new Error(
          "The current Java language provider does not support workspace symbol search, which is required to locate this test source.",
        );
      }

      const normalizePath = (path: string | undefined) =>
        (path ?? "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "").replace(/^\.$/, "");
      const serviceProject = normalizePath(status.projectPath);
      if (
        serviceProject &&
        testModule !== serviceProject &&
        !testModule.startsWith(`${serviceProject}/`)
      ) {
        if (kotlinToolchainRecovery(kotlinReviewError)) throw kotlinReviewError;
        throw new Error("The current Java language session does not cover the test's module.");
      }

      let ownership: Awaited<ReturnType<typeof reviewJavaSourceContext>> | undefined;
      let runtimeOwner: JavaTestSourceOwner | undefined;
      let ownershipReason: string | undefined;
      let verifySaved: (() => void) | undefined;
      const ownedIsCurrent = () => {
        try { verifySaved?.(); return canReveal() && ownership?.isCurrent() === true; }
        catch { return false; }
      };
      if (test.methodSource?.testOrigin) {
        try {
          verifySaved = editorViewModel.reviewSavedBuffers({ allowNewBuffers: true });
          ownership = await reviewJavaSourceContext(javaSourceProjectSettings);
          verifySaved();
          if (!ownedIsCurrent()) throw new Error("The test source context changed during review.");
          const runtime = resolveJavaTestRuntimeOwner(ownership.context, results.projectPath, test.methodSource.testOrigin);
          if (runtime.kind !== "resolved") throw new Error(runtime.reason);
          runtimeOwner = runtime.owner;
        } catch (error) {
          ownershipReason = error instanceof Error ? error.message : "Test source ownership is unavailable.";
        }
      }
      const resolveType = async (className: string, owner?: JavaTestSourceOwner, allowInterface = false) => {
        const modulePath = owner?.module.root ?? testModule;
        const options = owner ? { allowInterface } : { allowInterface, nestedModulePaths: testScope.nestedModulePaths };
        if (serviceProject && modulePath !== serviceProject && !modulePath.startsWith(`${serviceProject}/`))
          throw new Error("The current Java language session does not cover the declaring module.");
        const binaryName = className.split(".").at(-1) ?? className;
        const typeNames = [...new Set([binaryName, binaryName.split("$")[0]!])];
        const symbols: JavaWorkspaceSymbol[] = [];
        let resolution = resolveJavaTestClassSymbol(symbols, className, modulePath, options);
        for (const query of typeNames) {
          const response = await searchJavaWorkspaceSymbols(query);
          if (!response.ok) throw new Error(response.error.summary);
          if (response.result.isTruncated) throw new Error(
            "Java workspace search was truncated; the test source cannot be resolved safely.",
          );
          symbols.push(...response.result.symbols.filter((symbol) => !owner || javaTestSourceBelongsToOwner(symbol.path, owner)));
          resolution = resolveJavaTestClassSymbol(symbols, className, modulePath, options);
          if (resolution.kind === "resolved") break;
        }
        return resolution;
      };
      const resolution = await resolveType(test.className, runtimeOwner).catch((error: unknown) => {
        if (!canReveal() || (kotlinReviewError && !kotlinIsCurrent())) return undefined;
        if (kotlinToolchainRecovery(kotlinReviewError)) throw kotlinReviewError;
        throw error;
      });
      if (!resolution || !canReveal()) return;
      if (resolution.kind !== "resolved") {
        if (kotlinReviewError instanceof Error) {
          if (!kotlinIsCurrent()) return;
          throw kotlinReviewError;
        }
        throw new Error(resolution.reason);
      }
      const navigationGuard = runtimeOwner ? ownedIsCurrent : canReveal;
      const openClass = (symbol: JavaWorkspaceSymbol, guard: () => boolean) =>
        editorViewModel.activeFilePath === symbol.path
          ? documentNavigation.revealCurrentLocation(symbol.path, { kind: "range", range: symbol.range }, guard)
          : navigateToDocumentLocation(symbol.path, { kind: "range", range: symbol.range }, guard);
      const opened = await openClass(resolution.symbol, navigationGuard);
      if (!opened) throw new Error("The test source could not be opened in the current workspace.");

      if (test.detail && (test.state === "failed" || test.state === "error")) {
        const sourceSnapshot = editorViewModel.captureEditorBuffers();
        const source = sourceSnapshot.documents.find((document) => document.path === resolution.symbol.path);
        const line = source
          ? resolveJavaTestFailureLine(test.detail, test.className, source.text, {
              detailTruncated: test.detailTruncated,
              sourceIsDirty: source.isDirty,
              sourceFileName: resolution.symbol.path.split(/[\\/]/).at(-1),
            })
          : null;
        if (line !== null) {
          // The opened buffer can be ready before its tab is displayed.
          const revealedFailure = await navigateToDocumentLocation(
            resolution.symbol.path,
            { kind: "point", point: { lineNumber: line, column: 1 } },
            () => { try { sourceSnapshot.verify(); return navigationGuard(); } catch { return false; } },
          );
          if (!revealedFailure)
            throw new Error(
              "The test failure location could not be opened in the current workspace.",
            );
          return;
        }
      }
      if (test.methodSource && status.capabilities.documentSymbols && navigationGuard()) {
        const sourceClass = test.methodSource.declaringClassName;
        let owner: JavaTestSourceOwner | undefined;
        if (test.methodSource.testOrigin) {
          if (!runtimeOwner || !ownership || !sourceClass || !test.methodSource.declaringOrigin)
            throw new Error(`Opened the test class. ${ownershipReason ?? "The compiled declaring source is unavailable or ambiguous."}`);
          const declaration = resolveJavaTestDeclaringOwner(ownership.context, runtimeOwner, test.methodSource.declaringOrigin);
          if (declaration.kind !== "resolved") throw new Error(`Opened the test class. ${declaration.reason}`);
          owner = declaration.owner;
        }
        const declaring = !sourceClass || (sourceClass === test.className && !owner)
          ? resolution : await resolveType(sourceClass, owner, sourceClass !== test.className);
        if (declaring.kind !== "resolved") throw new Error(`Opened the test class. ${declaring.reason}`);
        if (!navigationGuard()) return;
        if (declaring.symbol.path !== resolution.symbol.path) {
          const opened = await openClass(declaring.symbol, navigationGuard);
          if (!opened) return;
        }
        const method = await revealJavaTestMethod({ path: declaring.symbol.path,
          declaringClassName: sourceClass, methodName: test.methodSource.methodName,
          workspaceId, generation, isCurrent: navigationGuard });
        if (!method.revealed && navigationGuard()) throw new Error(
          `Opened the test class. ${method.reason ?? "The method declaration is unavailable."}`,
        );
      }
    },
    [
      javaWorkspaceGeneration,
      javaWorkspaceId,
      getWorkspaceContext,
      javaLanguageStatus,
      navigateToDocumentLocation,
      searchJavaWorkspaceSymbols,
      revealJavaTestMethod,
      documentNavigation,
      reviewJavaSourceContext,
      javaSourceProjectSettings,
      kotlinTestSourceMethod,
      kotlinTestSourceRuntime,
      runKotlinQuery,
      kotlinReads,
    ],
  );
  const openReportedJavaTestSource = useJavaTestSourceAction(openJavaTestSource, {
    workspaceId: javaWorkspaceId,
    generation: javaWorkspaceGeneration,
    languageGeneration: javaLanguageStatus?.generation ?? null,
  });
  const cancelLibraryDefinition = javaLibrary.cancelDefinition;
  const openLibraryAtCursor = javaLibrary.openAtCursor;
  const openDependencySource = useCallback(
    async (cursor: JavaNavigationRequest) => {
      const projectPath = javaProjectContext.settings.projectPath;
      const hasJavaDraft = editorViewModel
        .captureEditorBuffers()
        .documents.some(
          (document) =>
            document.isDirty &&
            document.path.endsWith(".java") &&
            (!projectPath || document.path.startsWith(`${projectPath}/`)),
        );
      const selection = hasJavaDraft
        ? await javaPositionNavigation.navigation?.query({
            ...cursor,
            kind: "definition",
            includeDeclaration: true,
            limit: 1,
          })
        : undefined;
      await openLibraryAtCursor(cursor, selection);
    },
    [
      javaProjectContext.settings.projectPath,
      javaPositionNavigation.navigation,
      openLibraryAtCursor,
    ],
  );
  const javaEditorNavigation = useMemo(
    () =>
      javaPositionNavigation.navigation
        ? {
            ...javaPositionNavigation.navigation,
            readSource: (filePath: string, isCurrent: () => boolean) =>
              readJavaNavigationSource(
                editorAdapter,
                () => {
                  const state = editorStore.getState();
                  return state.tabs.some((tab) => tab.filePath === filePath)
                    ? state.contents[filePath]
                    : undefined;
                },
                filePath,
                () => {
                  const current = getWorkspaceContext();
                  const expected = javaPositionNavigation.navigation?.context;
                  return (
                    !current.isSwitching &&
                    current.workspaceId === expected?.workspaceId &&
                    current.generation === expected?.generation &&
                    isCurrent()
                  );
                },
              ),
            openDependencySource,
            navigateToImplementation: (
              location: JavaNavigationLocation,
              canReveal: (afterOpen: boolean) => boolean,
            ) =>
              navigateToDocumentLocation(
                location.path,
                { kind: "range", range: location.range },
                canReveal,
              ),
            queryDependencyDefinition: javaLibrary.queryDefinition,
            openDependencyDefinition: javaLibrary.openDefinition,
            cancel: (requestId: string) => {
              javaPositionNavigation.navigation?.cancel(requestId);
              cancelLibraryDefinition(requestId);
            },
          }
        : undefined,
    [
      javaPositionNavigation.navigation,
      openDependencySource,
      getWorkspaceContext,
      navigateToDocumentLocation,
      javaLibrary.queryDefinition,
      javaLibrary.openDefinition,
      cancelLibraryDefinition,
    ],
  );
  const refactorKitSymbolNavigation = useRefactorKitSymbolNavigationController({
    refactorKit: refactorKitAdapter,
    status: refactorKitStatus.status,
    capabilities: refactorKitStatus.capabilities,
    javaSourceAnalysisAvailable:
      javaProjectContext.context?.semanticAnalysis?.availability !== "unqualified",
    isCheckingCapabilities: refactorKitStatus.isChecking,
    workspaceInfo,
    workspaceGeneration: workspace.generation,
    getWorkspaceContext: workspace.getContext,
    getRelevantBuffers: () => {
      const state = editorStore.getState();
      return state.openFiles
        .filter(({ filePath, language }) => {
          const normalizedLanguage = language.toLowerCase();
          return (
            normalizedLanguage === "typescript" ||
            normalizedLanguage === "javascript" ||
            /\.(?:[cm]?[jt]sx?)$/iu.test(filePath)
          );
        })
        .map(({ filePath, language }) => ({
          path: filePath,
          languageId:
            language.toLowerCase() === "javascript" || /\.(?:cjs|mjs|jsx|js)$/iu.test(filePath)
              ? ("javascript" as const)
              : ("typescript" as const),
          savedState: "saved" as const,
          dirty: state.tabs.find((tab) => tab.filePath === filePath)?.isDirty ?? false,
        }));
    },
    navigateToPoint: (filePath, point) =>
      documentNavigation.navigateToLocation(filePath, { kind: "point", point }),
  });
  const canReviewJavaProjectType = useCallback(
    (operation: JavaProjectModelTypeOperation, type: JavaProjectModelClass): boolean => {
      const projectPath = javaProjectContext.settings.projectPath;
      return Boolean(
        javaProjectContext.settings.sdkHome.trim() &&
        javaProjectContext.context?.status === "available" &&
        javaProjectContext.context.semanticAnalysis?.availability !== "unqualified" &&
        projectPath &&
        type.path.startsWith(`${projectPath}/`) &&
        javaContextRefactoringOffered(refactorKitStatus.capabilities, operation, "preview"),
      );
    },
    [
      javaProjectContext.context,
      javaProjectContext.settings.projectPath,
      javaProjectContext.settings.sdkHome,
      refactorKitStatus.capabilities,
    ],
  );
  const canReviewJavaProjectField = useCallback(
    (field: JavaProjectModelSymbol): boolean => {
      const projectPath = javaProjectContext.settings.projectPath
        .replace(/\\/g, "/")
        .replace(/^\.\//, "")
        .replace(/\/$/, "");
      const path = field.path.replace(/\\/g, "/");
      return Boolean(
        field.kind.toUpperCase() === "FIELD" &&
        field.qualifiedName.trim() &&
        javaProjectContext.settings.sdkHome.trim() &&
        javaProjectContext.context?.status === "available" &&
        javaProjectContext.context.semanticAnalysis?.availability !== "unqualified" &&
        projectPath &&
        path.startsWith(`${projectPath}/`) &&
        javaContextRefactoringOffered(
          refactorKitStatus.capabilities,
          "encapsulate-field",
          "preview",
        ),
      );
    },
    [
      javaProjectContext.context,
      javaProjectContext.settings.projectPath,
      javaProjectContext.settings.sdkHome,
      refactorKitStatus.capabilities,
    ],
  );
  const javaProjectPackageAnchor = useCallback(
    (pkg: JavaProjectModelPackage): string | null => {
      const projectPath = javaProjectContext.settings.projectPath
        .replace(/\\/g, "/")
        .replace(/^\.\//, "")
        .replace(/\/$/, "");
      if (!projectPath) return null;
      return (
        pkg.sourcePaths.find((sourcePath) => {
          const normalizedPath = sourcePath.replace(/\\/g, "/").replace(/^\.\//, "");
          return normalizedPath.startsWith(`${projectPath}/`);
        }) ?? null
      );
    },
    [javaProjectContext.settings.projectPath],
  );
  const canReviewJavaProjectPackage = useCallback(
    (pkg: JavaProjectModelPackage): boolean => {
      return Boolean(
        javaProjectContext.settings.sdkHome.trim() &&
        javaProjectContext.context?.status === "available" &&
        javaProjectContext.context.semanticAnalysis?.availability !== "unqualified" &&
        javaProjectPackageAnchor(pkg) &&
        javaContextRefactoringOffered(refactorKitStatus.capabilities, "move-package", "preview"),
      );
    },
    [
      javaProjectContext.context,
      javaProjectContext.settings.sdkHome,
      refactorKitStatus.capabilities,
      javaProjectPackageAnchor,
    ],
  );
  const openJavaRefactoring = javaRefactoring.open;
  const canReviewJavaSourceRootMove = useCallback(
    (sourceRoot: string): boolean => {
      const projectPath = javaProjectContext.settings.projectPath
        .replace(/\\/g, "/")
        .replace(/^\.\//, "")
        .replace(/\/$/, "");
      const safeRelative = (value: string, allowEmpty = false) =>
        (allowEmpty && value === "") ||
        (value.length > 0 &&
          value === value.trim() &&
          !value.includes("\\") &&
          !value.includes(":") &&
          !value.includes("\0") &&
          !value.startsWith("/") &&
          !/^[A-Za-z]:/.test(value) &&
          value.split("/").every((part) => part && part !== "." && part !== ".."));
      return Boolean(
        javaProjectContext.settings.sdkHome.trim() &&
        javaProjectContext.context?.status === "available" &&
        javaProjectContext.context.semanticAnalysis?.availability !== "unqualified" &&
        safeRelative(projectPath, true) &&
        safeRelative(sourceRoot) &&
        javaContextRefactoringOffered(
          refactorKitStatus.capabilities,
          "move-source-root",
          "preview",
        ),
      );
    },
    [
      javaProjectContext.context,
      javaProjectContext.settings.projectPath,
      javaProjectContext.settings.sdkHome,
      refactorKitStatus.capabilities,
    ],
  );
  const selectJavaProjectLocation = refactorKitSymbolNavigation.selectJavaReference;
  const openJavaProjectPackageRefactoring = useCallback(
    (pkg: JavaProjectModelPackage): void => {
      const currentWorkspace = getWorkspaceContext();
      if (
        javaWritesInProgressRef.current ||
        currentWorkspace.isSwitching ||
        currentWorkspace.isMetadataLoading ||
        !currentWorkspace.workspaceId ||
        !canReviewJavaProjectPackage(pkg)
      )
        return;
      const packageAnchor = javaProjectPackageAnchor(pkg);
      if (!packageAnchor) return;

      const projectPath = javaProjectContext.settings.projectPath
        .replace(/\\/g, "/")
        .replace(/^\.\//, "")
        .replace(/\/$/, "");
      const dirtyProjectJavaFile = editorStore
        .getState()
        .tabs.find(
          (tab) =>
            tab.isDirty &&
            tab.filePath.endsWith(".java") &&
            (!projectPath || tab.filePath.startsWith(`${projectPath}/`)),
        );
      if (dirtyProjectJavaFile) {
        setJavaProjectNavigationStatus(
          `Save ${dirtyProjectJavaFile.filePath} before reviewing a package move from the saved project model.`,
        );
        return;
      }

      openJavaRefactoring(
        "move-package",
        { kind: "package", path: packageAnchor, identity: pkg.name },
        undefined,
        { operation: "move-package", fromPackage: pkg.name, toPackage: "" },
      );
      setJavaProjectNavigationStatus(null);
    },
    [
      canReviewJavaProjectPackage,
      javaProjectContext.settings.projectPath,
      javaProjectPackageAnchor,
      openJavaRefactoring,
      getWorkspaceContext,
    ],
  );
  const javaProjectContextSchemaVersion = javaProjectContext.context?.schemaVersion;
  const openJavaProjectSourceRootMove = useCallback(
    (sourceRoot: string): void => {
      const initialWorkspace = getWorkspaceContext();
      if (
        javaWritesInProgressRef.current ||
        initialWorkspace.isSwitching ||
        initialWorkspace.isMetadataLoading ||
        !initialWorkspace.workspaceId ||
        !canReviewJavaSourceRootMove(sourceRoot)
      ) {
        return;
      }
      const projectPath = javaProjectContext.settings.projectPath
        .replace(/\\/g, "/")
        .replace(/^\.\//, "")
        .replace(/\/$/, "");
      if (!javaProjectContextSchemaVersion) {
        setJavaProjectNavigationStatus("Synchronize the Java project before moving a source root.");
        return;
      }
      const targetPath = javaSourceRootTargetPath(
        projectPath,
        sourceRoot,
        javaProjectContextSchemaVersion,
      );
      const dirtyProjectJavaFile = editorStore
        .getState()
        .tabs.find(
          (tab) =>
            tab.isDirty &&
            tab.filePath.endsWith(".java") &&
            (!projectPath || tab.filePath.startsWith(`${projectPath}/`)),
        );
      if (dirtyProjectJavaFile) {
        setJavaProjectNavigationStatus(
          `Save ${dirtyProjectJavaFile.filePath} before reviewing a source-root move from the saved project model.`,
        );
        return;
      }
      openJavaRefactoring(
        "move-source-root",
        { kind: "source-root", path: targetPath, identity: targetPath },
        undefined,
        { operation: "move-source-root", to: "" },
      );
    },
    [
      canReviewJavaSourceRootMove,
      getWorkspaceContext,
      javaProjectContextSchemaVersion,
      javaProjectContext.settings.projectPath,
      openJavaRefactoring,
    ],
  );
  const openJavaProjectTypeRefactoring = useCallback(
    async (operation: "move-class" | "safe-delete", type: JavaProjectModelClass): Promise<void> => {
      const initialWorkspace = workspace.getContext();
      if (
        javaWritesInProgressRef.current ||
        initialWorkspace.isSwitching ||
        initialWorkspace.isMetadataLoading ||
        !initialWorkspace.workspaceId ||
        !canReviewJavaProjectType(operation, type)
      ) {
        return;
      }

      const projectPath = javaProjectContext.settings.projectPath;
      const dirtyProjectJavaFile = editorStore
        .getState()
        .tabs.find(
          (tab) =>
            tab.isDirty &&
            tab.filePath.endsWith(".java") &&
            (!projectPath || tab.filePath.startsWith(`${projectPath}/`)),
        );
      if (dirtyProjectJavaFile) {
        setJavaProjectNavigationStatus(
          `Save ${dirtyProjectJavaFile.filePath} before reviewing a move or deletion from the saved project model.`,
        );
        return;
      }

      setJavaProjectNavigationStatus(`Opening ${type.path}:${type.line}…`);
      try {
        const opened = await selectJavaProjectLocation({
          filePath: type.path,
          point: { lineNumber: type.line, column: 1 },
        });
        const currentWorkspace = workspace.getContext();
        if (
          !opened ||
          currentWorkspace.isSwitching ||
          currentWorkspace.isMetadataLoading ||
          currentWorkspace.workspaceId !== initialWorkspace.workspaceId ||
          currentWorkspace.generation !== initialWorkspace.generation
        ) {
          setJavaProjectNavigationStatus(
            `Could not open Java source at ${type.path}:${type.line}.`,
          );
          return;
        }

        const newlyDirtyProjectJavaFile = editorStore
          .getState()
          .tabs.find(
            (tab) =>
              tab.isDirty &&
              tab.filePath.endsWith(".java") &&
              (!projectPath || tab.filePath.startsWith(`${projectPath}/`)),
          );
        if (newlyDirtyProjectJavaFile || javaWritesInProgressRef.current) {
          setJavaProjectNavigationStatus(
            newlyDirtyProjectJavaFile
              ? `Save ${newlyDirtyProjectJavaFile.filePath} before reviewing a move or deletion from the saved project model.`
              : "Wait for the current Java write to finish before reviewing another operation.",
          );
          return;
        }

        openJavaRefactoring(operation, {
          kind: "class",
          path: type.path,
          identity: type.qualifiedName,
        });
        setJavaProjectNavigationStatus(null);
      } catch {
        setJavaProjectNavigationStatus(`Could not open Java source at ${type.path}:${type.line}.`);
      }
    },
    [
      openJavaRefactoring,
      selectJavaProjectLocation,
      canReviewJavaProjectType,
      javaProjectContext.settings.projectPath,
      workspace,
    ],
  );
  const openJavaProjectFieldEncapsulation = useCallback(
    async (field: JavaProjectModelSymbol): Promise<void> => {
      const initialWorkspace = workspace.getContext();
      if (
        javaWritesInProgressRef.current ||
        initialWorkspace.isSwitching ||
        initialWorkspace.isMetadataLoading ||
        !initialWorkspace.workspaceId ||
        !canReviewJavaProjectField(field)
      )
        return;

      const projectPath = javaProjectContext.settings.projectPath
        .replace(/\\/g, "/")
        .replace(/^\.\//, "")
        .replace(/\/$/, "");
      const dirtyProjectJavaFile = () =>
        editorStore
          .getState()
          .tabs.find(
            (tab) =>
              tab.isDirty &&
              tab.filePath.endsWith(".java") &&
              (!projectPath || tab.filePath.startsWith(`${projectPath}/`)),
          );
      const dirtyFile = dirtyProjectJavaFile();
      if (dirtyFile) {
        setJavaProjectNavigationStatus(
          `Save ${dirtyFile.filePath} before reviewing field encapsulation from the saved project model.`,
        );
        return;
      }

      setJavaProjectNavigationStatus(`Opening ${field.path}:${field.line}…`);
      try {
        const opened = await selectJavaProjectLocation({
          filePath: field.path,
          point: { lineNumber: field.line, column: 1 },
        });
        const currentWorkspace = workspace.getContext();
        if (
          !opened ||
          currentWorkspace.isSwitching ||
          currentWorkspace.isMetadataLoading ||
          currentWorkspace.workspaceId !== initialWorkspace.workspaceId ||
          currentWorkspace.generation !== initialWorkspace.generation
        ) {
          setJavaProjectNavigationStatus(
            `Could not open Java field at ${field.path}:${field.line}.`,
          );
          return;
        }
        const newlyDirtyFile = dirtyProjectJavaFile();
        if (newlyDirtyFile || javaWritesInProgressRef.current) {
          setJavaProjectNavigationStatus(
            newlyDirtyFile
              ? `Save ${newlyDirtyFile.filePath} before reviewing field encapsulation.`
              : "Wait for the current Java write to finish before reviewing another operation.",
          );
          return;
        }

        openJavaRefactoring("encapsulate-field", {
          kind: "member",
          path: field.path,
          identity: field.qualifiedName,
        });
        setJavaProjectNavigationStatus(null);
      } catch {
        setJavaProjectNavigationStatus(`Could not open Java field at ${field.path}:${field.line}.`);
      }
    },
    [
      canReviewJavaProjectField,
      javaProjectContext.settings.projectPath,
      openJavaRefactoring,
      selectJavaProjectLocation,
      workspace,
    ],
  );
  const refactorKitDiagnostics = useRefactorKitDiagnosticsController({
    refactorKit: refactorKitAdapter,
    status: refactorKitStatus.status,
    capabilities: refactorKitStatus.capabilities,
    isCheckingCapabilities: refactorKitStatus.isChecking,
    workspaceInfo,
    workspaceGeneration: workspace.generation,
    acceptedSession: refactorKitSymbolNavigation.acceptedSession,
    retireDiagnosticsSession: refactorKitSymbolNavigation.retireDiagnosticsSession,
    getWorkspaceContext: workspace.getContext,
    getCurrentDocument: () => typeScriptDiagnosticsDocument,
  });
  const refactorKitDiagnosticsMatchActiveDocument =
    refactorKitDiagnostics.activeDiagnosticDocument?.path === activeFilePath;
  const javaCompilerDiagnosticsMatchActiveDocument = javaCompilerDiagnostics.activeDiagnosticDocument?.path === activeFilePath;
  const kotlinDiagnosticResult = kotlinDiagnostics.result;
  const unsynchronizedBuildPath = javaProjectContext.projectSyncRequirement?.path;
  const unsynchronizedBuildNotice = unsynchronizedBuildPath
    ? `Build input ${unsynchronizedBuildPath} changed on disk. Synchronize the project before checking Java compiler errors.`
    : undefined;
  const javaBuildBlockedPath = javaCompilerDiagnostics.buildInputNotice?.projectPath ??
    (unsynchronizedBuildPath ? (kotlinProjectPath === "." ? "" : kotlinProjectPath) : undefined);
  const activeJavaBuildBlocked = activeLanguage === "java" && javaBuildBlockedPath !== undefined &&
    (!javaBuildBlockedPath || activeFilePath?.startsWith(`${javaBuildBlockedPath}/`));
  const activeDiagnostics = activeJavaBuildBlocked ? [] :
    kotlinDiagnosticResult?.diagnostics ?? (refactorKitDiagnosticsMatchActiveDocument
    ? refactorKitDiagnostics.activeDiagnostics
    : javaCompilerDiagnosticsMatchActiveDocument
      ? [...javaCompilerDiagnostics.activeDiagnostics, ...javaActiveDiagnostics.filter(diagnostic => diagnostic.severity !== "error")]
      : javaActiveDiagnostics);
  const activeDiagnosticDocument = kotlinDiagnosticResult || activeJavaBuildBlocked ? undefined : refactorKitDiagnosticsMatchActiveDocument
    ? refactorKitDiagnostics.activeDiagnosticDocument
    : javaCompilerDiagnosticsMatchActiveDocument ? javaCompilerDiagnostics.activeDiagnosticDocument : javaActiveDiagnosticDocument;
  const activeDiagnosticOwner = kotlinDiagnosticResult ? "refactorkit-kotlin-compiler" : refactorKitDiagnosticsMatchActiveDocument
    ? refactorKitDiagnostics.activeDiagnosticOwner
    : javaCompilerDiagnosticsMatchActiveDocument ? javaCompilerDiagnostics.activeDiagnosticOwner : javaActiveDiagnosticOwner;
  const kotlinProblemItems = useMemo(() => kotlinDiagnostics.results.flatMap(result =>
    result.diagnostics.map((diagnostic, index) => ({
      ...diagnostic, id: `refactorkit-kotlin-compiler:${result.requestId}:${index}`,
      provider: diagnostic.source ?? "Kotlin compiler", filePath: result.path,
    }))), [kotlinDiagnostics.results]);

  const [showRecovery, setShowRecovery] = useState(false);
  const editorRecovery = useEditorRecoveryController({
    port: editorRecoveryAdapter,
    workspaceId: workspaceInfo?.id ?? null,
    generation: workspace.generation,
    ready: !workspace.isLoading,
    getContext: workspace.getContext,
    store: editorStore,
    editor: editorViewModel,
    documents: javaLanguage,
    openFile: (filePath) =>
      desktopEditorController.openFileProgrammatically({
        id: filePath,
        path: filePath,
        name: filePath.split("/").pop() ?? filePath,
        type: "file",
      }),
  });
  const refreshTreeAfterNewFileSave = useCallback(async () => {
    const before = getWorkspaceContext();
    await fileTreeViewModel.loadRoot(() => {
      const current = getWorkspaceContext();
      return (
        !current.isSwitching &&
        current.workspaceId === before.workspaceId &&
        current.generation === before.generation
      );
    });
  }, [getWorkspaceContext]);
  const editorCommands = useEditorCommandController({
    activeFilePath: editorState.activeFilePath,
    activeContent,
    activeReadOnly: !!libraryDocument,
    hasJavaContext: hasJavaContext && !libraryDocument,
    workspaceId: workspaceInfo?.id ?? null,
    workspaceGeneration: workspace.generation,
    getEditorState: editorStore.getState,
    editor: editorViewModel,
    desktopEditor: desktopEditorController,
    documents: javaLanguage,
    checkpointBeforeSave: editorRecovery.flush,
    afterNewFileSaved: refreshTreeAfterNewFileSave,
  });
  const getCloseGuardState = useCallback(() => ({
    ...editorStore.getState(), blockReason: gitTransitionBlockReasonRef.current ?? databaseTransitionGuard.reason(),
  }), [databaseTransitionGuard]);
  useEditorCloseGuard(getCloseGuardState, editorCommands.reportError);
  const diskComparison = useEditorDiskComparisonController({
    editor: editorViewModel,
    synchronizeDocument: javaLanguage.synchronizeEditorDocument,
    activeFilePath: editorState.activeFilePath,
    workspaceId: workspaceInfo?.id ?? null,
    workspaceGeneration: workspace.generation,
    reportError: editorCommands.reportError,
    checkpointBeforeDiscard: editorRecovery.flush,
  });
  const sourceBreakpoints = useJavaSourceBreakpoints({
    workspaceId: workspaceInfo?.id ?? null,
    generation: workspace.generation,
    rootPath: workspaceInfo?.rootPath ?? null,
    getContext: workspace.getContext,
    getEditorState: editorStore.getState,
    editor: editorViewModel,
    isExecuting: () => javaExecution.pending || javaExecution.running,
  });
  const kotlinEntryPointDiscovery = refactorKitStatus.capabilities?.methods?.find(method =>
    method.name === "kotlin.entryPoints" && method.requiresProject && !method.writesWorkspace &&
    ["evaluatedMainSourceSet", "compilerBacked", "exactUtf16Range", "semanticLease",
      "verifiedJvmLauncher", "cooperativeCancellation"].every(feature => method.features?.[feature] === true));
  const kotlinEntryPointRuntimeKey = JSON.stringify([
    ...kotlinRuntime,
    kotlinEntryPointDiscovery && Object.keys(kotlinEntryPointDiscovery.features ?? {})
      .filter(feature => kotlinEntryPointDiscovery.features?.[feature] === true).sort(),
  ]);
  const kotlinEntryPointRuntime = useMemo(() => ({ key: kotlinEntryPointRuntimeKey }), [kotlinEntryPointRuntimeKey]);
  const javaExecution = useJavaExecutionController({
    entryPointPort: javaEntryPointAdapter,
    discoverKotlinEntryPoints: kotlinEntryPointDiscovery ? (request, signal, isCurrent) =>
      runKotlinQuery(() => discoverKotlinEntryPoints(request, signal), () => !signal.aborted && isCurrent()) : undefined,
    verifyKotlinEntryPoint: async candidate => {
      const { path } = candidate.source;
      if (!isNormalizedWorkspaceRelativePath(path) ||
          !await matchesKotlinSavedDigest({ path, contentSha256: candidate.contentSha256 }, await loadSavedKotlinSource(path)))
        throw new Error("The Kotlin main changed on disk. Discover Kotlin mains again.");
    },
    kotlinCompilerRevision, kotlinEntryPointRuntime,
    sourceExecutionEnabled: Boolean(workspaceInfo && !workspace.isLoading),
    port: javaExecutionAdapter,
    workspaceId: workspaceInfo?.id ?? null,
    generation: workspace.generation,
    enabled: activeActivity === "java-execution" || commandPaletteOpen,
    prepare: () => editorCommands.saveAll({ deferJavaLanguageServiceSync: true }),
    getSourceBreakpoints: sourceBreakpoints.getInitial,
    reviewSavedBuffers: () => editorViewModel.reviewSavedBuffers(),
    captureCoverageSources: () => {
      const capture = editorViewModel.captureEditorBuffers({ allowNewBuffers: true });
      return {
        filePaths: capture.documents
          .filter((document) => !document.isNew && !document.isDirty)
          .map((document) => document.path),
        verify: capture.verify,
        isDocumentCurrent: capture.isDocumentCurrent,
      };
    },
    projectContext: {
      settings: javaProjectContext.settings,
      context: javaProjectContext.context,
      getSettings: () => javaProjectContext.settings,
      refresh: javaProjectContext.refreshForExecution,
      retire: javaProjectContext.retireContext,
      pauseMonitoring: javaProjectContext.pauseMonitoring,
    },
  });
  const executionSnapshot = javaExecution.snapshot;
  const buildReport = executionSnapshot && !workspace.isLoading && !workspace.switchingWorkspaceId &&
    executionSnapshot.workspaceId === workspaceInfo?.id && executionSnapshot.generation === workspace.generation &&
    !javaExecution.pending && !javaExecution.running ? executionSnapshot : null;
  const buildProblems = useMemo(() => {
    if (!buildReport?.compilerDiagnostics) return [];
    return buildReport.compilerDiagnostics.items.map((diagnostic, index) => {
      const point = { line: diagnostic.line - 1, character: 0 };
      const item: ProblemItem = {
        id: `java-run-compiler:${buildReport.sessionId}:${index}`,
        provider: "Java Run",
        filePath: diagnostic.path,
        severity: diagnostic.severity,
        message: diagnostic.message,
        range: { start: point, end: point },
        reportedLocation: { column: diagnostic.reportedColumn },
      };
      return { item, diagnostic };
    });
  }, [buildReport]);
  const openCompilerLocation = (diagnostic: JavaCompilerDiagnostic) => {
    const current = () => {
      const context = getWorkspaceContext();
      return !!buildReport && !context.isSwitching && !context.isMetadataLoading &&
        context.workspaceId === buildReport.workspaceId && context.generation === buildReport.generation &&
        javaExecution.isCompilerReportCurrent(buildReport) && !!buildReport.compilerDiagnostics?.items.includes(diagnostic);
    };
    return documentNavigation.navigateToLocation(diagnostic.path, {
      kind: "point", point: { lineNumber: diagnostic.line, column: 1 },
    }, current);
  };
  const problemItems = useMemo(
    () => [
      ...javaProblemItems.filter(item => {
        if (javaBuildBlockedPath !== undefined &&
            (!javaBuildBlockedPath || item.filePath.startsWith(`${javaBuildBlockedPath}/`))) return false;
        return !(javaCompilerDiagnostics.result && item.severity === "error"
          && (!javaCompilerDiagnostics.checkedProjectPath || item.filePath.startsWith(`${javaCompilerDiagnostics.checkedProjectPath}/`)));
      }),
      ...(javaBuildBlockedPath === undefined ? javaCompilerDiagnostics.problemItems : []),
      ...refactorKitDiagnostics.problemItems,
      ...kotlinProblemItems,
      ...buildProblems.map(({ item }) => item),
    ],
    [javaProblemItems, javaBuildBlockedPath, javaCompilerDiagnostics.result, javaCompilerDiagnostics.checkedProjectPath,
      javaCompilerDiagnostics.problemItems, refactorKitDiagnostics.problemItems, kotlinProblemItems, buildProblems],
  );
  const navigateProblem = async (item: ProblemItem): Promise<boolean> => {
    const workspace = getWorkspaceContext();
    if (!workspace.workspaceId || workspace.isSwitching || workspace.isMetadataLoading) return false;
    if (item.provider === "RefactorKit Java compiler") return item.id ? javaCompilerDiagnostics.openProblem(item.id) : false;
    if (item.reportedLocation) {
      const source = buildProblems.find(problem => problem.item === item);
      return source ? openCompilerLocation(source.diagnostic) : false;
    }
    if (item.id?.startsWith("refactorkit-kotlin-compiler:")) {
      const problem = kotlinProblemItems.find(problem => problem.id === item.id && problem.filePath === item.filePath);
      if (!problem) return false;
      const result = kotlinDiagnostics.results.find(result => result.path === problem.filePath);
      if (!result) return false;
      const signal = beginKotlinResultNavigation();
      const current = () => {
        const live = getWorkspaceContext();
        return !signal.aborted && !live.isSwitching && !live.isMetadataLoading && kotlinDiagnostics.isResultCurrent(result);
      };
      const expectedText = await kotlinDiagnostics.verifyResultText(result);
      if (expectedText === null || !current()) return false;
      const location = { kind: "range" as const, range: problem.range };
      return revealKotlinLocation(problem.filePath, location, current) ||
        openKotlinLocation(problem.filePath, location, current, signal, expectedText);
    }
    return documentNavigation.navigateToLocation(item.filePath, { kind: "range", range: item.range });
  };
  const problemNavigation = useProblemNavigation({
    scope: `${workspace.currentWorkspaceId ?? ""}:${workspace.generation}`,
    items: workspace.isLoading || workspace.switchingWorkspaceId ? [] : problemItems,
    getCursor: () => {
      const path = editorStore.getState().activeFilePath;
      if (!path) return;
      const cursor = editorViewModel.cursorPosition(path);
      return { path, position: cursor ? { line: cursor.line - 1, character: cursor.column - 1 } : undefined };
    },
    navigate: navigateProblem,
  });
  const kotlinTestExecution = javaExecutionAvailability(javaExecution);
  const debuggerSnapshot = javaExecution.snapshot;
  const debuggerState = debuggerSnapshot?.debuggerState;
  const framePath = debuggerState?.frameSource?.path;
  const frameLine = debuggerState?.frameSource?.line;
  const frameDigest = debuggerState?.frameSource?.contentSha256;
  const frameSessionId = debuggerSnapshot?.sessionId;
  const frameStopId = debuggerState?.stopId;
  const selectedFrameId = debuggerState?.selectedFrameId;
  const frameKey = JSON.stringify([frameSessionId, frameStopId, selectedFrameId]);
  const [frameSourceNotice, setFrameSourceNotice] = useState<{ key: string; message: string }>();
  const debuggerLibraryTab = useRef(libraryDocument?.uri);
  debuggerLibraryTab.current = libraryDocument?.uri;
  useEffect(() => {
    setFrameSourceNotice(undefined);
    if (!framePath || !frameLine || !frameDigest || !frameSessionId || !frameStopId || !selectedFrameId ||
        !isNormalizedWorkspaceRelativePath(framePath)) return;
    const workspaceBefore = getWorkspaceContext();
    const origin = editorStore.getState().activeFilePath;
    const cancellation = new AbortController();
    if (origin === framePath || debuggerLibraryTab.current) return;
    let openingFrame = false;
    const unsubscribe = editorStore.subscribe((state) => {
      if (state.activeFilePath !== origin && !(openingFrame && state.activeFilePath === framePath)) {
        cancellation.abort();
      }
    });
    const current = () => {
      const workspaceNow = getWorkspaceContext();
      return !cancellation.signal.aborted && !workspaceNow.isSwitching &&
        workspaceNow.workspaceId === workspaceBefore.workspaceId &&
        workspaceNow.generation === workspaceBefore.generation && !debuggerLibraryTab.current;
    };
    const report = (message: string) => {
      if (current()) setFrameSourceNotice({ key: frameKey, message });
    };
    void (async () => {
      try {
        const saved = await editorAdapter.readPreviewContent(framePath);
        if (!await matchesKotlinSavedDigest({ path: framePath, contentSha256: frameDigest }, saved)) {
          report("The selected frame’s source changed on disk since Debug started.");
          return;
        }
        const matchesEditor = () => {
          const state = editorStore.getState();
          return !state.tabs.some(tab => tab.filePath === framePath && tab.isDirty) &&
            (state.contents[framePath] === undefined || state.contents[framePath] === saved.content);
        };
        if (!current()) return;
        if (!matchesEditor()) {
          report("The selected frame’s open buffer differs from the saved source captured for Debug.");
          return;
        }
        openingFrame = true;
        const opened = await documentNavigationRef.current?.navigateToLocation(
          framePath,
          { kind: "point", point: { lineNumber: frameLine, column: 1 } },
          afterOpen => current() && matchesEditor() &&
            editorStore.getState().activeFilePath === (afterOpen ? framePath : origin),
          cancellation.signal,
          saved.content,
        );
        if (!opened && editorStore.getState().activeFilePath === origin) {
          report("The selected frame’s saved source could not be verified before opening.");
        }
      } catch {
        report("The selected frame’s saved source could not be verified.");
      } finally {
        unsubscribe();
      }
    })();
    return () => {
      unsubscribe();
      cancellation.abort();
    };
  }, [getWorkspaceContext, frameKey, framePath, frameLine, frameDigest, frameSessionId, frameStopId, selectedFrameId]);
  const kotlinFailsafeAtCursor = kotlinTestExecution.mavenIntegrationSourceSet &&
    !kotlinTestExecution.mavenFailsafeMetadataBlocked;
  const kotlinTestAtCursor = (kotlinTestExecution.selectedProjectSourceSet?.kind === "test" || kotlinFailsafeAtCursor) &&
    kotlinTestSourceMethod?.features?.savedJvmTestAtCursor === true;
  const kotlinTestLaunchSequence = useRef(0);
  const javaDebugEditor = useJavaDebugEditorController({
    port: javaExecutionAdapter,
    snapshot: javaExecution.snapshot,
    workspaceId: workspace.currentWorkspaceId,
    generation: workspace.generation,
    getContext: workspace.getContext,
    getEditorState: editorStore.getState,
    editor: editorViewModel,
    breakpoints: sourceBreakpoints,
  });
  const completedCoverage = useMemo(() => {
    const snapshot = javaExecution.snapshot;
    const captured = javaExecution.coverageProjectContext;
    if (
      !snapshot ||
      !snapshot.coverage ||
      !["coverage", "integration-coverage"].includes(snapshot.operation) ||
      ["starting", "running"].includes(snapshot.state) ||
      !captured ||
      captured.workspaceId !== snapshot.workspaceId ||
      captured.generation !== snapshot.generation ||
      captured.sessionId !== snapshot.sessionId
    )
      return null;
    return captured.sourceFilesCurrent ? { report: snapshot.coverage, captured } : null;
  }, [javaExecution.coverageProjectContext, javaExecution.snapshot]);
  const [coverageMissingPaths, setCoverageMissingPaths] = useState<{
    coverage: NonNullable<typeof completedCoverage>;
    paths: ReadonlySet<string>;
  }>();
  useEffect(() => {
    if (!completedCoverage) return;
    const { report, captured } = completedCoverage;
    const alternatives = new Map<string, string>();
    javaCoverageSourcePaths(report, captured.settings, captured.context, captured.sourcePaths, {
      onAmbiguousKotlinPath: (open, paths) => {
        for (const path of paths) alternatives.set(path, open);
      },
    });
    if (!alternatives.size) return;
    let active = true;
    void (async () => {
      const missing = new Set<string>();
      const scope = { workspaceId: captured.workspaceId, generation: captured.generation };
      for (const [path, open] of alternatives) {
        if (!active) return;
        const text = editorStore.getState().contents[open];
        if (typeof text !== "string" || captured.isDocumentCurrent?.(open) !== true) continue;
        try {
          const revision = await kotlinSavedContentSha256(text);
          if (!active) return;
          const result = await editorAdapter.inspectSourceRevision(scope, path, revision);
          if (result.status === "missing") missing.add(path);
        } catch {
          // Keep the candidate when its absence cannot be verified.
        }
      }
      if (active) setCoverageMissingPaths({ coverage: completedCoverage, paths: missing });
    })();
    return () => { active = false; };
  }, [completedCoverage]);
  const coverageSourcePaths = useMemo(() => {
    if (!completedCoverage) return new Map<string, string>();
    const { report, captured } = completedCoverage;
    const sources = javaCoverageSourcePaths(
      report,
      captured.settings,
      captured.context,
      captured.sourcePaths,
      coverageMissingPaths?.coverage === completedCoverage
        ? { missingKotlinPaths: coverageMissingPaths.paths }
        : undefined,
    );
    const dirty = new Set(editorState.tabs.filter((tab) => tab.isDirty).map((tab) => tab.filePath));
    return new Map(
      [...sources].filter(
        ([, path]) =>
          typeof editorState.contents[path] === "string" &&
          captured.isDocumentCurrent?.(path) === true &&
          !dirty.has(path) &&
          !externalDisk.issues.some((issue) => issue.filePath === path),
      ),
    );
  }, [
    completedCoverage,
    coverageMissingPaths,
    editorState.tabs,
    editorState.contents,
    externalDisk.issues,
  ]);
  const activeJavaCoverage = useMemo(() => {
    const snapshot = javaExecution.snapshot;
    if (
      !snapshot ||
      !snapshot.coverage ||
      !["coverage", "integration-coverage"].includes(snapshot.operation) ||
      ["starting", "running"].includes(snapshot.state) ||
      snapshot.workspaceId !== workspace.currentWorkspaceId ||
      snapshot.generation !== workspace.generation ||
      (activeLanguage !== "java" && activeLanguage !== "kotlin") ||
      libraryDocument
    )
      return undefined;
    const tab = editorState.tabs.find((item) => item.filePath === editorFilePath);
    if (!tab) return undefined;
    const measured = snapshot.coverage.files.find(
      (file) => coverageSourcePaths.get(file.id) === editorFilePath,
    );
    if (!measured) return undefined;
    return {
      context: {
        workspaceId: snapshot.workspaceId,
        generation: snapshot.generation,
        sessionId: snapshot.sessionId,
      },
      filePath: editorFilePath,
      lines: measured.lines,
      sourceCurrent:
        !tab.isDirty &&
        !(
          externalDisk.issue?.filePath === editorFilePath &&
          externalDisk.issue.status !== "unchanged"
        ),
    };
  }, [
    activeLanguage,
    coverageSourcePaths,
    editorFilePath,
    editorState.tabs,
    externalDisk.issue,
    javaExecution.snapshot,
    libraryDocument,
    workspace.currentWorkspaceId,
    workspace.generation,
  ]);
  const visibleKotlinUsages = activeActivity === "kotlin-usages" &&
    panelState.layout.visibility.leftSidebar.visible && kotlinSearch?.kind === "usages" &&
    !libraryDocument && !javaWritesInProgress && activeFilePath === editorFilePath &&
    !(externalDisk.issue?.filePath === editorFilePath && externalDisk.issue.status !== "unchanged") &&
    kotlinSearch.current() ? kotlinSearch : undefined;
  const activeKotlinUsages = useMemo(() => {
    if (!visibleKotlinUsages || !filteredUsageResult) return;
    const tab = editorState.tabs.find(item => item.filePath === editorFilePath && !item.isNew);
    if (!tab) return;
    const captured = visibleKotlinUsages.draftSource?.path === editorFilePath ? visibleKotlinUsages.draftSource
      : visibleKotlinUsages.draftCompanions?.find(document => document.path === editorFilePath);
    return kotlinUsageHighlights(filteredUsageResult, {
      path: editorFilePath, text: activeContent, dirty: tab.isDirty === true,
      draftVersion: captured && editorViewModel.bufferLifetime(editorFilePath) === captured.lifetime
        ? editorViewModel.bufferVersion(editorFilePath) + 1 : undefined,
    }, captured);
  }, [activeContent, editorFilePath, editorState.tabs, editorViewModel, filteredUsageResult, visibleKotlinUsages]);
  const shell = useDesktopShellController({
    getPanelActions: panelStore.getState,
    loadAiAgentCommands,
    hasJavaContext,
    hasDiagnosticNotice: Boolean(kotlinDiagnostics.unavailableReason || javaCompilerDiagnostics.buildInputNotice ||
      buildReport?.compilerDiagnostics?.truncated),
    problemItems,
  });
  const { activateBottomTab } = shell;
  const handleOpenSettings = useSettingsOpenCoordinator({
    open: settings.open,
    loadAiAgentConfiguration,
    loadAiAgentCommands,
    loadWorkspaceMetadata,
    refreshJavaLanguage: javaLanguage.refresh,
    refreshRefactorKitStatus: refactorKitStatus.refresh,
  });

  const [focusKotlinFormatter, setFocusKotlinFormatter] = useState(false);
  const openKotlinCompilerSettings = useCallback(() => {
    setFocusKotlinFormatter(false);
    settings.requestSection("java");
    handleOpenSettings();
  }, [settings.requestSection, handleOpenSettings]);
  const openKotlinFormatterSettings = useCallback(() => {
    setFocusKotlinFormatter(true);
    settings.requestSection("java");
    handleOpenSettings();
  }, [settings.requestSection, handleOpenSettings]);
  const openJavaProject = useCallback(() => {
    panelStore.getState().setVisibility("leftSidebar", true);
    setActiveActivity("java-project-model");
  }, [setActiveActivity]);
  const recoverKotlinSymbolSearch = useCallback((target: "compiler" | "jdk") => {
    if (target === "compiler") openKotlinCompilerSettings();
    else openJavaProject();
  }, [openKotlinCompilerSettings, openJavaProject]);
  const searchEverywhereKotlinSymbols = useMemo(
    () => kotlinWorkspaceSymbolsAvailable && kotlinWorkspaceSymbolContext
      ? { search: queryKotlinWorkspaceSymbols, open: openKotlinWorkspaceSymbol, recover: recoverKotlinSymbolSearch }
      : undefined,
    [kotlinWorkspaceSymbolsAvailable, kotlinWorkspaceSymbolContext, queryKotlinWorkspaceSymbols,
      openKotlinWorkspaceSymbol, recoverKotlinSymbolSearch],
  );
  const visibleAssistNotice = !libraryDocument && kotlinAssistNotice?.isCurrent() ? kotlinAssistNotice : undefined;
  const visibleKotlinEditNotice = !libraryDocument && kotlinEditNotice?.isCurrent() ? kotlinEditNotice : undefined;
  const kotlinEditPending = visibleKotlinEditNotice?.pending ? visibleKotlinEditNotice.message : undefined;
  const kotlinEditFeedback = visibleKotlinEditNotice?.pending ? undefined : visibleKotlinEditNotice;
  const assistNeedsCompiler = (visibleAssistNotice?.recovery === "compiler" || visibleAssistNotice?.recovery === "both") &&
    !kotlinDiagnostics.needsCompilerSettings;
  const assistNeedsJdk = (visibleAssistNotice?.recovery === "jdk" || visibleAssistNotice?.recovery === "both") &&
    !kotlinDiagnostics.needsProjectJdk;
  const assistNeedsFormatter = visibleAssistNotice?.recovery === "formatter";
  const kotlinDiagnosticStatus = (
    <>
      {kotlinCheckDiscoveryStatus === "waiting"
        ? <span role="status">Waiting for RefactorKit capability discovery…</span>
        : kotlinDiagnostics.message && <span role="status">{kotlinDiagnostics.message}</span>}
      {kotlinDiagnostics.needsCompilerSettings && (
        <button type="button" className="underline" onClick={openKotlinCompilerSettings}>Open Kotlin compiler settings</button>
      )}
      {(kotlinDiagnostics.needsProjectJdk ||
        (kotlinDiagnosticDocument?.path.endsWith(".kt") && javaProjectContext.projectSyncRequirement)) &&
        <button type="button" className="underline" onClick={openJavaProject}>Open Java Project</button>}
    </>
  );

  useLayoutEffect(() => {
    document.documentElement.dataset.ideBootstrap = "react-committed";
  }, []);

  useLayoutEffect(() => {
    workspaceCollaboratorsRef.current = {
      transitionBlockReason: () => gitTransitionBlockReasonRef.current ?? databaseTransitionGuard.reason(),
      editor: {
        hasUnsavedChanges: () => editorStore.getState().tabs.some((tab) => tab.isDirty),
        resetWorkspace: desktopEditorController.resetWorkspace,
        restoreWorkspace: desktopEditorController.restoreWorkspace,
      },
      java: {
        detach: javaLanguage.detach,
        attach: javaLanguage.attach,
        load: (workspaceId, workspaceGeneration) =>
          javaLanguage.load(workspaceId, workspaceGeneration),
      },
      refactorKitImport: {
        resetWorkspace: refactorKitImport.resetWorkspace,
      },
      javaRefactoring: {
        resetWorkspace: javaRefactoring.resetWorkspace,
      },
      javaProjectModel: {
        resetWorkspace: javaProjectModel.resetWorkspace,
      },
      refactorKitStatus: refactorKitStatus.workspaceCollaborator,
      semanticSymbols: refactorKitSymbolNavigation.workspaceCollaborator,
      xcom2ModuleActivation: xcom2ModuleActivation.workspaceCollaborator,
      xcom: xcom2SetupWorkspaceCollaborator,
      ai: aiAgentWorkspaceCollaborator,
      shell: {
        clearClosedPreviews: documentNavigation.clearClosedPreviews,
        resetTerminal: terminal.resetWorkspace,
        loadFileTree: () => fileTreeViewModel.loadRoot(),
      },
    };
  });

  // ── Derived values ──────────────────────────────────────────────────

  const xcom2ModuleConfigurationDiagnosticCode =
    xcom2ModuleActivation.projectSnapshot?.diagnostic?.code;
  const xcom2ModuleConfigurationDiagnosticPresentation = useMemo(
    () =>
      xcom2ModuleConfigurationDiagnosticCode
        ? mapXcom2ModuleConfigurationDiagnosticPresentation(xcom2ModuleConfigurationDiagnosticCode)
        : null,
    [xcom2ModuleConfigurationDiagnosticCode],
  );

  const xcom2ProjectActivityContributions = useMemo<
    readonly Readonly<PanelLayoutActivityContribution>[]
  >(() => {
    if (
      !xcom2ModuleActivation.projectSnapshot ||
      xcom2ModuleActivation.activeProjectDecisions.length === 0
    ) {
      return NO_ACTIVITY_CONTRIBUTIONS;
    }

    const contribution = Object.freeze({
      id: "xcom2-project",
      label: "XCOM 2 Project",
      title: "XCOM 2 Project",
      content: (
        <Xcom2ProjectRecognitionPanel
          snapshot={xcom2ModuleActivation.snapshot!}
          activeDecisions={xcom2ModuleActivation.activeModules}
          projectSnapshot={xcom2ModuleActivation.projectSnapshot}
          recognitionSnapshot={xcom2ModuleActivation.snapshot}
          activeProjectDecisions={xcom2ModuleActivation.activeProjectDecisions}
          diagnosticPresentation={xcom2ModuleConfigurationDiagnosticPresentation}
          buildRecipeContribution={xcom2ProjectBuildRecipe.contribution}
        />
      ),
    } satisfies PanelLayoutActivityContribution);
    return Object.freeze([contribution]);
  }, [
    xcom2ModuleActivation.activeModules,
    xcom2ModuleActivation.activeProjectDecisions,
    xcom2ModuleActivation.projectSnapshot,
    xcom2ModuleActivation.snapshot,
    xcom2ModuleConfigurationDiagnosticPresentation,
    xcom2ProjectBuildRecipe.contribution,
  ]);

  const openWorkspaceFileFromAgent = desktopEditorController.openFileProgrammatically;
  const javaNavigationQueryCapabilities = useMemo(() => {
    const features = javaPositionFeatures;
    const sourceAnalysisQualified =
      javaProjectContext.context?.semanticAnalysis?.availability !== "unqualified";
    const common = Boolean(
      sourceAnalysisQualified &&
      !javaProjectContext.projectSyncRequirement &&
      features?.snapshotBound &&
      features.typedRefusal &&
      features.bounded,
    );
    const projectPath = javaProjectContext.settings.projectPath;
    const projectPrefix = projectPath && projectPath !== "." ? `${projectPath}/` : "";
    const hasDirtyJavaBuffers = editorState.tabs.some(
      (tab) =>
        tab.isDirty &&
        tab.filePath.endsWith(".java") &&
        tab.filePath.startsWith(projectPrefix),
    );
    const hasDirtyKotlinBuffers = editorState.tabs.some(tab =>
      tab.isDirty && tab.filePath.endsWith(".kt") && tab.filePath.startsWith(projectPrefix));
    const hasOverlayAuthority = Boolean(
      javaProjectContext.settings.sdkHome.trim() &&
      javaProjectContext.context?.status === "available",
    );
    const supportsJavaOverlays = refactorKitStatus.capabilities?.methods?.some(method =>
      method.name === "project.context" && method.features?.immutableJavaEditorOverlays === true);
    const supportsDraftJvmUsages = supportsJavaOverlays && (javaMethodDraftReferences || (hasDirtyKotlinBuffers
      ? javaMixedJvmDraftReferences || javaMixedDownstreamDraft
      : features?.javaDraftJvmStaticCompanionFunctionReferences || features?.javaDraftDownstreamKotlinMethodReferences));
    const admitted = (savedFeature: string, positionFeature: string, overlayFeature: string) =>
      Boolean(
        common &&
        features?.[savedFeature] &&
        features[positionFeature] &&
        (!hasDirtyJavaBuffers || (hasOverlayAuthority && features[overlayFeature])),
      );
    return {
      references: Boolean(
        common && hasOverlayAuthority &&
        features?.javaSavedSnapshotReferences && features.referencesAtPosition &&
        (hasDirtyJavaBuffers || hasDirtyKotlinBuffers
          ? supportsDraftJvmUsages
          : features.mixedJvmSavedJvmStaticCompanionFunctionReferences ||
            features.javaSavedLocalJavaMethodReferences),
      ),
      typeDefinition: admitted(
        "javaSavedSnapshotTypeDefinition",
        "typeDefinitionAtPosition",
        "javaImmutableEditorOverlayTypeDefinition",
      ),
      typeHierarchy: admitted(
        "javaSavedSnapshotTypeHierarchy",
        "typeHierarchyAtPosition",
        "javaImmutableEditorOverlayTypeHierarchy",
      ),
      callHierarchy: admitted(
        "javaSavedSnapshotCallHierarchy",
        "callHierarchyAtPosition",
        "javaImmutableEditorOverlayCallHierarchy",
      ),
      implementations: admitted(
        "javaSavedSnapshotImplementations",
        "implementationsAtPosition",
        "javaImmutableEditorOverlayImplementations",
      ),
    };
  }, [
    editorState.tabs,
    javaMixedJvmDraftReferences,
    javaMixedDownstreamDraft,
    javaMethodDraftReferences,
    javaPositionFeatures,
    javaProjectContext.context,
    javaProjectContext.settings.projectPath,
    javaProjectContext.settings.sdkHome,
    javaProjectContext.projectSyncRequirement,
    refactorKitStatus.capabilities,
  ]);
  const isJavaPositionAvailable = Boolean(
    activeLanguage === "java" &&
    activeFilePath?.endsWith(".java") &&
    javaPositionNavigation.navigation &&
    editorViewModel.cursorPosition(activeFilePath),
  );
  const javaPositionNavigationScope = JSON.stringify([
    workspace.currentWorkspaceId,
    workspace.generation,
    activeFilePath,
    javaProjectContext.context?.contextHash,
    javaProjectContext.getContextRevision(),
    kotlinCompilerRevision,
    jvmBuildInputRevision.current,
    editorState.tabs
      .filter(tab => /\.(java|kt)$/.test(tab.filePath))
      .map(tab => [tab.filePath, editorViewModel.bufferVersion(tab.filePath), tab.isDirty]),
  ]);
  const isJavaLanguageServicePositionAvailable = Boolean(
    activeLanguage === "java" &&
    activeFilePath?.endsWith(".java") &&
    javaLanguage.javaSemantics?.context?.document.path === activeFilePath &&
    editorViewModel.cursorPosition(activeFilePath),
  );
  // JavaIntelligencePanel derives its availability badge from status.available /
  // error / isChecking. Feed it a status that honestly reflects the Java
  // navigation surface (capability-advertised + authorized) so the Definition /
  // References controls and the badge match javaAvailability. No evidence is
  // fabricated: available is true only when the Java navigation capability is
  // genuinely available for the authorized workspace.
  const activityContributions = useMemo<
    readonly Readonly<PanelLayoutActivityContribution>[]
  >(() => {
    const javaNavigationPanelStatus: RefactorKitStatus =
      refactorKitSymbolNavigation.javaAvailability === "available"
        ? (refactorKitStatus.status ?? { available: true })
        : refactorKitSymbolNavigation.javaAvailability === "error"
          ? { available: false, lastError: refactorKitSymbolNavigation.javaError ?? undefined }
          : {
              available: false,
              lastError: refactorKitSymbolNavigation.javaAvailabilityReason ?? undefined,
            };
    return Object.freeze([
      Object.freeze({
        id: "pi-agent",
        label: "Agent",
        title: "AI Workbench",
        content: (
          <AgentWorkbench
            launcher={agentHarnessLauncher}
            workspaceId={workspace.currentWorkspaceId}
            generation={workspace.generation}
            enabled={!workspace.isLoading && !workspaceSwitching && !workspaceMetadataLoading}
            isWorkspaceCurrent={() => {
              const context = getWorkspaceContext();
              return !context.isSwitching && !context.isMetadataLoading &&
                context.workspaceId === workspace.currentWorkspaceId && context.generation === workspace.generation;
            }}
            openTerminal={() => {
              panelStore.getState().setVisibility("bottomPanel", true);
              activateBottomTab("terminal");
            }}
          >
            <PiWorkspaceAgentActivity
              port={piWorkspaceAgentAdapter}
              createChangesReview={createDesktopChangesReview}
              workspace={workspaceInfo}
              workspaceGeneration={javaWorkspaceGeneration}
              onOpenWorkspaceFile={async (node) => {
                await openWorkspaceFileFromAgent(node, true);
              }}
              onOpenRange={(path, startLine, endLine) => {
                void (async () => {
                  const context = getWorkspaceContext();
                  if (context.isSwitching || context.isMetadataLoading || context.workspaceId !== workspaceInfo?.id || context.generation !== javaWorkspaceGeneration) return;
                  const outcome = await new TauriEditorOpenRangeAdapter(workspaceInfo.rootPath).openRange({
                    path,
                    startLine,
                    endLine,
                  });
                  if (outcome.kind === "unavailable") {
                    console.warn("[PiWorkspaceAgent] editor_open_range unavailable", {
                      path,
                      startLine,
                      endLine,
                      reason: outcome.reason,
                    });
                    return;
                  }
                  const current = getWorkspaceContext();
                  if (current.isSwitching || current.isMetadataLoading || current.workspaceId !== context.workspaceId || current.generation !== context.generation) return;
                  // Native validation resolves the source; renderer navigation opens it.
                  await documentNavigation.navigateToLocation(path, {
                    kind: "range",
                    range: {
                      start: { line: startLine - 1, character: 0 },
                      end: { line: endLine, character: 0 },
                    },
                  });
                })().catch(() => {
                  console.warn("[PiWorkspaceAgent] source range is unavailable; refresh Git Changes.");
                });
              }}
            />
          </AgentWorkbench>
        ),
      } satisfies PanelLayoutActivityContribution),
      ...xcom2ProjectActivityContributions,
      Object.freeze({
        id: "git-source-control",
        label: "Git",
        title: "Local Git changes, staging, commits and history",
        content: <GitWorkspacePanel controller={gitWorkspace} />,
      } satisfies PanelLayoutActivityContribution),
      Object.freeze({
        id: "java-structure",
        label: "Java Structure",
        title: "Types, fields and methods in the current Java file",
        content: <JavaStructurePanel
          active={activeActivity === "java-structure" && !workspaceMetadataLoading && !workspaceSwitching && !workspace.isLoading}
          workspaceId={workspace.currentWorkspaceId}
          generation={workspace.generation}
          document={readJavaStructureDocument()}
          semantics={libraryDocument ? undefined : javaSemantics}
          capable={javaLanguage.status?.capabilities.documentSymbols === true}
          isCurrent={() => {
            const context = getWorkspaceContext();
            return context.workspaceId === workspace.currentWorkspaceId && context.generation === workspace.generation &&
              !context.isSwitching && !context.isMetadataLoading;
          }}
          getCurrentDocument={readJavaStructureDocument}
          reveal={(path, range, isCurrent) => documentNavigation.revealCurrentLocation(path, { kind: "range", range }, isCurrent)}
        />,
      } satisfies PanelLayoutActivityContribution),
      ...(kotlinDocument ? [{
        id: "kotlin-structure",
        label: "Kotlin Structure",
        title: "Compiler-backed declarations in the current Kotlin file",
        content: <KotlinStructurePanel
          key={kotlinCompilerRevision}
          active={activeActivity === "kotlin-structure" && !workspaceMetadataLoading && !workspaceSwitching && !workspace.isLoading}
          searchRequested={!commandPaletteOpen && kotlinSymbolSearch?.current() === true && !kotlinSymbolSearch.status}
          searchStatus={kotlinSymbolSearch?.current() ? kotlinSymbolSearch.status : undefined}
          onSearchReady={() => setKotlinSymbolSearch(current => current === kotlinSymbolSearch ? undefined : current)}
          workspaceId={workspace.currentWorkspaceId}
          workspaceGeneration={workspace.generation}
          runtimeRevision={kotlinDocument.path.endsWith(".kts") ? scriptAssistanceRuntime.key : projectNavigationRuntime.key}
          settings={{
            projectPath: javaProjectContext.settings.projectPath,
            sdkHome: javaProjectContext.settings.sdkHome,
            mavenRepository: javaProjectContext.settings.mavenRepository,
            activeMavenProfiles: javaProjectContext.settings.activeMavenProfiles,
            inactiveMavenProfiles: javaProjectContext.settings.inactiveMavenProfiles,
            gradleContext: kotlinDocument.path.endsWith(".kt") ? kotlinGradleContext : undefined,
          }}
          document={kotlinDocument}
          getCurrentDocument={readKotlinOutlineDocument}
          getProjectContextRevision={getKotlinProjectContextRevision}
          loadSaved={loadSavedKotlinSource}
          openCompilerSettings={openKotlinCompilerSettings}
          openJavaProject={openJavaProject}
          beginReveal={beginKotlinResultNavigation}
          isWorkspaceCurrent={() => {
            const context = getWorkspaceContext();
            return context.workspaceId === workspace.currentWorkspaceId && context.generation === workspace.generation
              && !context.isSwitching && !context.isMetadataLoading;
          }}
          read={(request, isCurrent, signal) =>
            runKotlinQuery(() => readKotlinStructure(request, kotlinScriptCancellation ? signal : undefined), isCurrent)}
          readProjectDraft={kotlinProjectDraftOutlineAvailable ? (request, version, companions, isCurrent, signal, savedText) =>
            runKotlinQuery(() => readKotlinDraftOutline(
              { ...request, text: savedText }, { text: request.text, version, companions },
              kotlinCancellation ? signal : undefined,
            ), isCurrent) : undefined}
          savedScriptAvailable={kotlinScriptOutlineAvailable}
          readScriptDraft={kotlinScriptDraftOutlineAvailable ? (request, version, isCurrent, signal, savedText) =>
            runKotlinQuery(() => readKotlinScriptDraftOutline(
              { ...request, text: savedText }, { text: request.text, version },
              kotlinScriptCancellation ? signal : undefined,
            ), isCurrent) : undefined}
          reveal={(path, range, isCurrent) => documentNavigation.revealCurrentLocation(path, { kind: "range", range }, isCurrent)}
        />,
      } satisfies PanelLayoutActivityContribution] : []),
      ...(projectSymbolDiscoveryStatus || kotlinProjectSymbolDiscovery?.status === "waiting" ||
        (kotlinWorkspaceSymbolsAvailable && kotlinWorkspaceSymbolContext) ? [{
        id: "kotlin-project-symbols",
        label: "Kotlin Project Symbols",
        title: "Search saved symbols in evaluated Kotlin source sets",
        content: projectSymbolDiscoveryStatus || kotlinProjectSymbolDiscovery?.status === "waiting"
          ? <section className="space-y-2 p-3 text-sm" aria-label="Kotlin Project Symbols">
            {projectSymbolDiscoveryStatus === "waiting" && <p role="status">Waiting for RefactorKit capability discovery…</p>}
            {projectSymbolDiscoveryStatus === "unsupported" && <p role="alert">RefactorKit does not support Kotlin project symbol search.</p>}
          </section> : <KotlinWorkspaceSymbolsPanel
          key={kotlinSymbolScope.key}
          focusSearch={!commandPaletteOpen}
          search={queryKotlinWorkspaceSymbols}
          open={openKotlinWorkspaceSymbol}
          recover={recoverKotlinSymbolSearch}
        />,
      } satisfies PanelLayoutActivityContribution] : []),
      ...(kotlinSearch?.current() ? [{
        id: `kotlin-${kotlinSearch.kind}`,
        label: kotlinSearchTitle,
        title: kotlinSearchTitle,
        content: <section className="space-y-2 p-3 text-sm" aria-label={kotlinSearchTitle}>
          <p role="status">{kotlinSearch.message}</p>
          {kotlinSearch.kind === "usages" && availableUsageFilters.length > 1 && (
            <label className="flex flex-wrap items-center gap-2">
              Filter usages
              <select className="rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1"
                value={selectedUsageFilter} onChange={event => selectUsageFilter(event.target.value)}>
                {availableUsageFilters.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          )}
          {kotlinSearch.kind === "usages" && selectedUsageFilter !== "all" && (
            <p aria-live="polite">
              Showing {kotlinUsageLocations?.length} of {returnedUsageCount} returned usages.
            </p>
          )}
          {kotlinSearch.kind === "usages" && canStepKotlinUsages && (
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Kotlin usage navigation">
              <button type="button" className="rounded border px-2 py-1 hover:bg-[var(--highlight-bg)]"
                aria-label="Previous Kotlin usage" aria-keyshortcuts="Shift+F4" title="Previous usage (Shift+F4)"
                onClick={() => { void stepKotlinUsage(-1); }}>Previous</button>
              <button type="button" className="rounded border px-2 py-1 hover:bg-[var(--highlight-bg)]"
                aria-label="Next Kotlin usage" aria-keyshortcuts="F4" title="Next usage (F4)"
                onClick={() => { void stepKotlinUsage(1); }}>Next</button>
              <span aria-live="polite">
                {kotlinUsageIndex >= 0 ? `${kotlinUsageIndex + 1} of ${kotlinUsageLocations?.length}` : ""}
              </span>
            </div>
          )}
          {(kotlinSearch.recovery === "compiler" || kotlinSearch.recovery === "both") && (
            <button type="button" className="underline" onClick={openKotlinCompilerSettings}>Open Kotlin compiler settings</button>
          )}
          {(kotlinSearch.recovery === "jdk" || kotlinSearch.recovery === "both" || kotlinSearch.recovery === "project-sync") && (
            <button type="button" className="underline" onClick={openJavaProject}>Open Java Project</button>
          )}
          {(kotlinSearch.kind === "usages" ? filteredUsageResult : kotlinSearch.result)?.groups
            .filter(group => group.locations.length > 0).map(group =>
            <div key={group.title ?? "results"} role={group.title ? "group" : undefined} aria-label={group.title}>
              {group.title && <h3 className="font-medium">{group.title}</h3>}
              <ul>{group.locations.map(location => {
                const { line, character } = location.range.start;
                return <li key={`${location.path}:${line}:${character}`}>
                  {location.accessKind && <span className="block text-xs text-muted-foreground">
                    {{ read: "Read", write: "Write", "read-write": "Read and write", "callable-reference": "Callable reference",
                      "copy-argument": "Copy argument" }[location.accessKind]}
                  </span>}
                  <KotlinSearchResultLink location={location} current={kotlinUsageLocations?.[kotlinUsageIndex] === location}
                    onOpen={kotlinSearch.kind === "usages" && group.title !== "Declaration" ? selectKotlinUsage : openKotlinSearchResult} />
                  {location.callSites?.length ? <ul className="ml-3 border-l pl-2" aria-label={`Call sites for ${location.name}`}>
                    {location.callSites.map(site => (
                      <li key={`${site.path}:${site.range.start.line}:${site.range.start.character}`}>
                        <KotlinSearchResultLink location={site} onOpen={openKotlinSearchResult} />
                      </li>
                    ))}
                  </ul> : null}
                </li>;
              })}</ul>
            </div>)}
        </section>,
      } satisfies PanelLayoutActivityContribution] : []),
      Object.freeze({
        id: "java-execution",
        label: "Java Run",
        title: "Java build, tests, run and debugger",
        content: (
          <JavaExecutionPanel
            controller={javaExecution}
            onOpenJavaProject={openJavaProject}
            onOpenKotlinCompilerSettings={openKotlinCompilerSettings}
            kotlinCompilerRevision={kotlinCompilerRevision}
            sourceBreakpoints={sourceBreakpoints}
            coverageSourcePaths={coverageSourcePaths}
            onOpenCompilerSource={diagnostic => { void openCompilerLocation(diagnostic); }}
            onOpenCoverageSource={(path, line) => {
              const context = getWorkspaceContext();
              const captured = javaExecution.coverageProjectContext;
              if (!captured || context.isSwitching || context.isMetadataLoading ||
                context.workspaceId !== captured.workspaceId || context.generation !== captured.generation ||
                !captured.isDocumentCurrent?.(path)) return;
              void documentNavigation.navigateToLocation(path, {
                kind: "point",
                point: { lineNumber: line, column: 1 },
              });
            }}
            onOpenTestSource={openReportedJavaTestSource}
          />
        ),
      } satisfies PanelLayoutActivityContribution),
      Object.freeze({
        id: "java-intelligence",
        label: "Java Intelligence",
        title: "Java symbol navigation",
        content: (
          <JavaIntelligencePanel
            presentationMode="project"
            focusWorkspaceSymbolSearch={javaWorkspaceSymbolSearchFocus}
            focusJavaReferencesQuery={javaReferencesQueryFocus}
            languageServiceStatus={javaLanguage.status}
            isLanguageServiceRefreshing={javaLanguage.refreshing}
            onStartLanguageService={javaLanguage.start}
            onStopLanguageService={javaLanguage.stop}
            onRestartLanguageService={javaLanguage.restart}
            onRefreshLanguageService={javaLanguage.refresh}
            onSearchWorkspaceSymbols={javaLanguage.searchWorkspaceSymbols}
            onCancelWorkspaceSymbolSearch={javaLanguage.cancelWorkspaceSymbolSearch}
            onNavigateWorkspaceSymbol={(symbol) => {
              void documentNavigation.navigateToLocation(symbol.path, {
                kind: "range",
                range: symbol.range,
              });
            }}
            javaPositionCapabilities={javaNavigationQueryCapabilities}
            isJavaPositionAvailable={isJavaPositionAvailable}
            positionNavigationScope={javaPositionNavigationScope}
            isJavaLanguageServicePositionAvailable={isJavaLanguageServicePositionAvailable}
            onQueryJavaPosition={queryJavaPosition}
            onNavigateJavaPosition={navigateJavaPosition}
            onQueryJavaReferences={queryJavaReferencesAtCursor}
            onQueryJavaDefinitions={queryJavaPanelDefinitions}
            javaDefinitionScope={JSON.stringify([
              workspace.currentWorkspaceId,
              workspace.generation,
              javaLanguage.javaSemantics?.context?.generation,
              javaLanguage.javaSemantics?.context?.document,
              activeCursorPosition,
            ])}
            onCancelJavaDefinitions={cancelJavaDefinitions}
            onNavigateJavaDefinition={navigateJavaDefinition}
            onQueryJavaCallHierarchy={queryJavaCallHierarchyAtCursor}
            onCancelJavaCallHierarchy={cancelJavaCallHierarchy}
            onNavigateJavaReference={navigateJavaReference}
            onNavigateJavaCallHierarchy={navigateJavaReference}
            status={javaNavigationPanelStatus}
            capabilities={refactorKitStatus.capabilities}
            isChecking={refactorKitStatus.isChecking}
            error={refactorKitSymbolNavigation.javaError}
            symbol={refactorKitSymbolNavigation.javaSymbol}
            onSymbolChange={refactorKitSymbolNavigation.setJavaSymbol}
            isRunning={refactorKitSymbolNavigation.isJavaBusy}
            runningOperation={
              refactorKitSymbolNavigation.isJavaBusy
                ? refactorKitSymbolNavigation.javaLatestOperation
                : null
            }
            latestOperation={refactorKitSymbolNavigation.javaLatestOperation}
            result={refactorKitSymbolNavigation.javaResult}
            onDefinition={refactorKitSymbolNavigation.resolveJavaDefinition}
            onReferences={refactorKitSymbolNavigation.resolveJavaReferences}
            onNavigateLocation={(location) => {
              void refactorKitSymbolNavigation.selectJavaReference({
                filePath: location.path,
                point: { lineNumber: location.line, column: location.column ?? 1 },
              });
            }}
            onRefresh={refactorKitStatus.refresh}
          />
        ),
      } satisfies PanelLayoutActivityContribution),
      Object.freeze({
        id: "java-project-model",
        label: "Java Project",
        title: "Java project model from the RefactorKit engine",
        content: (
          <JavaProjectModelPanel
            controller={javaProjectModel}
            contextController={javaProjectContext}
            onOpenJavaRun={openJavaExecution}
            onOpenMavenVerification={openJavaExecution}
            onRecoverSavedSources={recoverSavedJavaSources}
            onOpenGradleTerminal={terminal.state.capabilities?.available ? (projectPath) => {
              const current = getWorkspaceContext();
              if (!javaWorkspaceId || current.isSwitching || current.isMetadataLoading ||
                  current.workspaceId !== javaWorkspaceId || current.generation !== javaWorkspaceGeneration) return;
              setTerminalDirectoryRequest({
                cwd: projectPath || ".",
                workspaceId: javaWorkspaceId,
                generation: javaWorkspaceGeneration,
              });
              panelStore.getState().setVisibility("bottomPanel", true);
              activateBottomTab("terminal");
            } : undefined}
            refactorKitPort={refactorKitAdapter}
            refactorKitCapabilities={refactorKitStatus.capabilities}
            beginJavaProjectWrite={beginJavaProjectWrite}
            reconcileJavaProjectChanges={reconcileMavenModuleRenameChanges}
            onMavenModuleRenameSourceChanged={onMavenModuleRenameSourceChanged}
            mavenModuleRenameTransaction={{
              transaction: mavenModuleRenameTransaction,
              setTransaction: setMavenModuleRenameTransaction,
            }}
            onCreateMavenModule={(parentPomPath) =>
              openJavaRefactoring("create-maven-module", {
                kind: "file",
                path: parentPomPath,
                identity: parentPomPath,
              })
            }
            onRenameGradleModule={(buildRoot, settingsPath, oldProjectPath) => openJavaRefactoring(
              "rename-gradle-module", { kind: "file", path: settingsPath, identity: settingsPath }, undefined,
              { operation: "rename-gradle-module", buildRoot, oldProjectPath, newProjectPath: "" },
            )}
            onCreateGradleModule={(buildRoot, settingsPath) =>
              openJavaRefactoring(
                "create-gradle-module",
                { kind: "file", path: settingsPath, identity: settingsPath },
                undefined,
                { operation: "create-gradle-module", buildRoot, projectPath: ":new-module" },
              )
            }
            workspaceId={javaWorkspaceId}
            generation={javaWorkspaceGeneration}
            workspaceRootPath={workspaceInfo?.rootPath ?? null}
            scaffoldPort={javaProjectScaffoldAdapter}
            declarationPort={javaProjectDeclarationAdapter}
            onDeclarationCreated={async (path, authority) => {
              const current = () => {
                const active = getWorkspaceContext();
                return active.workspaceId === authority.workspaceId &&
                  active.generation === authority.generation &&
                  !active.isSwitching && !active.isMetadataLoading;
              };
              if (!current()) throw new Error("The workspace changed after declaration creation.");
              javaProjectContext.retireContext(
                "Declaration created. Synchronize Java Project to validate the configuration with RefactorKit.",
              );
              await fileTreeViewModel.loadRoot(current);
              if (current()) await documentNavigation.navigateToLocation(path, {
                kind: "point", point: { lineNumber: 1, column: 1 },
              });
            }}
            pathPicker={javaProjectPathPickerAdapter}
            getWorkspaceContext={getWorkspaceContext}
            searchController={javaProjectTextSearch}
            searchFocusRequest={javaProjectTextSearchFocus}
            onSearchFocusRequestHandled={handleJavaProjectTextSearchFocusHandled}
            onProjectCreated={async (path, authority) => {
              const current = () => {
                const active = getWorkspaceContext();
                return active.workspaceId === authority.workspaceId &&
                  active.generation === authority.generation &&
                  !active.isSwitching && !active.isMetadataLoading;
              };
              if (!current())
                throw new Error("The workspace changed before the new project could be selected.");
              javaProjectTextSearch.clear();
              const settings = { ...javaProjectContext.settings, projectPath: path };
              javaProjectContext.setSettings(settings);
              await fileTreeViewModel.loadRoot(current);
              await javaProjectContext.synchronize({ ...authority, settings });
            }}
            gradleImportEnabled={gradleImportEnabled}
            onGradleImportAuthorizationChange={(enabled) =>
              setAuthorizedGradleImportScope(enabled ? gradleImportScope : null)
            }
            isWriting={javaWritesInProgress}
            onOpenTransactions={() => {
              if (!javaWritesInProgress) {
                javaRefactoring.cancel();
                void javaTransactionRecovery.refresh();
              }
            }}
            suggestedSdkHome={
              javaExecution.capabilities?.effectiveJdkHome ?? javaExecution.capabilities?.jdkHome
            }
            onNavigateLocation={(location) => {
              setJavaProjectNavigationStatus(`Opening ${location.path}:${location.line}…`);
              void refactorKitSymbolNavigation
                .selectJavaReference({
                  filePath: location.path,
                  point: { lineNumber: location.line, column: location.column ?? 1 },
                })
                .then((opened) => {
                  setJavaProjectNavigationStatus(
                    opened
                      ? null
                      : `Could not open Java source at ${location.path}:${location.line}.`,
                  );
                })
                .catch(() => {
                  setJavaProjectNavigationStatus(
                    `Could not open Java source at ${location.path}:${location.line}.`,
                  );
                });
            }}
            canRefactorType={canReviewJavaProjectType}
            onRefactorType={(operation, type) => {
              void openJavaProjectTypeRefactoring(operation, type);
            }}
            canEncapsulateField={canReviewJavaProjectField}
            onEncapsulateField={(field) => {
              void openJavaProjectFieldEncapsulation(field);
            }}
            canRefactorPackage={canReviewJavaProjectPackage}
            onRefactorPackage={openJavaProjectPackageRefactoring}
            canMoveSourceRoot={canReviewJavaSourceRootMove}
            onMoveSourceRoot={openJavaProjectSourceRootMove}
            onRevealGeneratedSourceRoot={revealGeneratedJavaSourceRoot}
            onOpenGradleBuildScript={({ path, contentSha256 }) => {
              const signal = beginKotlinResultNavigation();
              const revision = javaProjectContext.getContextRevision();
              const current = () => {
                const workspaceContext = getWorkspaceContext();
                return !signal.aborted && workspaceContext.workspaceId === workspace.currentWorkspaceId &&
                  workspaceContext.generation === workspace.generation &&
                  !workspaceContext.isSwitching && !workspaceContext.isMetadataLoading &&
                  javaProjectContext.getContextRevision() === revision &&
                  !javaProjectContext.getProjectSyncRequirement();
              };
              if (!current()) return;
              void (async () => {
                const saved = await loadSavedKotlinSource(path);
                const matches = await matchesKotlinSavedDigest({ path, contentSha256 }, saved);
                if (!current()) return;
                if (!matches) {
                  setJavaProjectNavigationStatus("The build script changed. Synchronize Java Project before opening it from the module.");
                  return;
                }
                const opened = await documentNavigation.navigateToLocation(path, {
                  kind: "point", point: { lineNumber: 1, column: 1 },
                }, current, signal, saved.content);
                if (current()) setJavaProjectNavigationStatus(opened ? null :
                  "Could not verify the build script before opening. Synchronize Java Project and try again.");
              })().catch(() => {
                if (current()) setJavaProjectNavigationStatus("Could not read the Gradle build script.");
              });
            }}
          />
        ),
      } satisfies PanelLayoutActivityContribution),
    ]);
  }, [
    activeActivity,
    activeFilePath,
    workspace.currentWorkspaceId,
    workspace.generation,
    gitWorkspace,
    workspaceMetadataLoading,
    workspaceSwitching,
    workspace.isLoading,
    libraryDocument,
    javaSemantics,
    readJavaStructureDocument,
    kotlinDocument,
    kotlinProjectSymbolDiscovery?.status,
    projectSymbolDiscoveryStatus,
    kotlinWorkspaceSymbolsAvailable,
    kotlinWorkspaceSymbolContext,
    kotlinSymbolScope,
    kotlinProjectContextRevision,
    queryKotlinWorkspaceSymbols,
    openKotlinWorkspaceSymbol,
    recoverKotlinSymbolSearch,
    kotlinSymbolSearch,
    commandPaletteOpen,
    beginKotlinResultNavigation,
    kotlinCompilerRevision,
    kotlinGradleContext,
    openKotlinCompilerSettings,
    openJavaProject,
    kotlinCancellation,
    kotlinScriptCancellation,
    kotlinProjectDraftOutlineAvailable,
    kotlinScriptOutlineAvailable,
    kotlinScriptDraftOutlineAvailable,
    projectNavigationRuntime,
    scriptAssistanceRuntime,
    readKotlinOutlineDocument,
    runKotlinQuery,
    kotlinSearch,
    kotlinSearchTitle,
    returnedUsageCount,
    filteredUsageResult,
    availableUsageFilters,
    selectedUsageFilter,
    selectUsageFilter,
    canStepKotlinUsages,
    kotlinUsageLocations,
    kotlinUsageIndex,
    selectKotlinUsage,
    stepKotlinUsage,
    openKotlinSearchResult,
    openWorkspaceFileFromAgent,
    coverageSourcePaths,
    getWorkspaceContext,
    gradleImportEnabled,
    gradleImportScope,
    terminal.state.capabilities?.available,
    terminal.controller,
    agentHarnessLauncher,
    activateBottomTab,
    workspaceInfo,
    javaWorkspaceId,
    javaWorkspaceGeneration,
    xcom2ProjectActivityContributions,
    refactorKitStatus.status,
    javaWorkspaceSymbolSearchFocus,
    javaProjectTextSearchFocus,
    handleJavaProjectTextSearchFocusHandled,
    javaReferencesQueryFocus,
    javaLanguage.refreshing,
    javaLanguage.restart,
    javaLanguage.start,
    javaLanguage.status,
    javaLanguage.stop,
    javaLanguage.refresh,
    javaLanguage.searchWorkspaceSymbols,
    javaLanguage.cancelWorkspaceSymbolSearch,
    javaNavigationQueryCapabilities,
    javaPositionNavigationScope,
    isJavaPositionAvailable,
    isJavaLanguageServicePositionAvailable,
    queryJavaPosition,
    navigateJavaPosition,
    queryJavaReferencesAtCursor,
    activeCursorPosition,
    queryJavaPanelDefinitions,
    navigateJavaDefinition,
    javaLanguage.javaSemantics?.context,
    cancelJavaDefinitions,
    queryJavaCallHierarchyAtCursor,
    cancelJavaCallHierarchy,
    navigateJavaReference,
    openReportedJavaTestSource,
    refactorKitStatus.capabilities,
    refactorKitStatus.isChecking,
    refactorKitStatus.refresh,
    javaProjectModel,
    javaProjectContext,
    recoverSavedJavaSources,
    javaProjectTextSearch,
    beginJavaProjectWrite,
    reconcileMavenModuleRenameChanges,
    mavenModuleRenameTransaction,
    onMavenModuleRenameSourceChanged,
    canReviewJavaProjectType,
    canReviewJavaProjectField,
    canReviewJavaProjectPackage,
    openJavaProjectPackageRefactoring,
    canReviewJavaSourceRootMove,
    openJavaProjectSourceRootMove,
    revealGeneratedJavaSourceRoot,
    openJavaRefactoring,
    openJavaProjectTypeRefactoring,
    openJavaProjectFieldEncapsulation,
    javaWritesInProgress,
    javaTransactionRecovery,
    javaRefactoring,
    documentNavigation,
    refactorKitSymbolNavigation,
    javaExecution,
    sourceBreakpoints,
  ]);

  useLayoutEffect(() => {
    if (activeActivity === "xcom2-project" && xcom2ProjectActivityContributions.length === 0) {
      setActiveActivity("explorer");
    }
  }, [activeActivity, xcom2ProjectActivityContributions]);

  /** Bottom panel tabs configuration. */
  const diagnosticUnavailableMessage = [
    javaCompilerDiagnostics.buildInputNotice?.message ?? unsynchronizedBuildNotice ??
      kotlinDiagnostics.unavailableReason ??
      (activeLanguage === "java" ? javaLanguage.diagnosticUnavailableMessage : undefined),
    buildReport?.compilerDiagnostics?.truncated
      ? "Java Run omitted some compiler locations because the build report reached its collection limit."
      : undefined,
  ].filter(Boolean).join(" ") || undefined;
  const bottomTabs: BottomPanelTab[] = [
    {
      id: "terminal",
      label: "Terminal",
      icon: <Icon type="terminal" size={14} />,
      title: "Integrated terminal",
      scope: "core",
      isActive: shell.activeBottomTab === "terminal",
    },
    {
      id: "http-client",
      label: "HTTP Client",
      title: "Send a bounded HTTP request and inspect its response",
      scope: "core",
      isActive: shell.activeBottomTab === "http-client",
    },
    {
      id: "database",
      label: "Database",
      title: "Connect to a JDBC database, inspect schema and run SQL",
      scope: "core",
      isActive: shell.activeBottomTab === "database",
    },
    ...(shell.shouldShowProblems
      ? [
          {
            id: "problems",
            label: diagnosticUnavailableMessage ? "Problems · incomplete" : "Problems",
            icon: <Icon type="circle-filled" size={10} />,
            title: diagnosticUnavailableMessage ?? "Problems in the current project",
            scope: "project" as const,
            isActive: shell.activeBottomTab === "problems",
            badge: {
              count: problemItems.length,
              severity: shell.problemSeverity,
              ariaLabel: `${problemItems.length} ${problemItems.length === 1 ? "problem" : "problems"}`,
            },
          },
        ]
      : []),
  ];
  const currentWorkspaceId = workspaceInfo?.id ?? workspaceRegistry?.currentWorkspaceId ?? null;
  const displayedLanguageServiceStatus = javaLanguage.status;
  const workspaceHeaderLabel = isWorkspaceLoading
    ? "Workspace: loading…"
    : workspaceInfo
      ? `Workspace: ${workspaceInfo.name}`
      : null;
  const executionCommands = workspaceInfo && !workspace.isLoading
    ? javaExecutionCommands(javaExecution, openJavaExecution) : [];
  useJavaExecutionShortcuts({
    commands: executionCommands,
    enabled: Boolean(workspaceInfo && !workspace.isLoading &&
      (activeActivity === "java-execution" ||
        activeFilePath?.endsWith(".java") ||
        activeFilePath?.endsWith(".kt") ||
        javaExecution.running)),
    openConfiguration: openJavaExecution,
  });
  const commandPaletteCommands: CommandPaletteCommand[] = [
    {
      id: "workbench.settings",
      label: "Open Settings",
      category: "Workbench",
      run: handleOpenSettings,
    },
  ];
  if (canStepKotlinUsages) commandPaletteCommands.push(
    { id: "kotlin.usages.next", label: "Next Kotlin Usage", category: "Kotlin", shortcut: "F4", run: () => stepKotlinUsage(1) },
    { id: "kotlin.usages.previous", label: "Previous Kotlin Usage", category: "Kotlin", shortcut: "Shift+F4", run: () => stepKotlinUsage(-1) },
  );
  const [kotlinBufferCommands, setKotlinBufferCommands] = useState<Partial<Record<"editing" | "launch" | "structure", {
    path: string;
    workspaceId: string | null;
    generation: number;
    commands: readonly CommandPaletteCommand[];
  }>>>({});
  const publishKotlinBufferCommands = useCallback((path: string, commands: readonly CommandPaletteCommand[],
    source: "editing" | "launch" | "structure" = "editing") => {
    const workspaceId = workspace.currentWorkspaceId;
    const generation = workspace.generation;
    setKotlinBufferCommands(current => {
      if (commands.length) return { ...current, [source]: { path, workspaceId, generation, commands } };
      const previous = current[source];
      return previous?.path === path && previous.workspaceId === workspaceId && previous.generation === generation
        ? { ...current, [source]: undefined }
        : current;
    });
  }, [workspace.currentWorkspaceId, workspace.generation]);
  if (!libraryDocument && !workspace.isLoading && !workspace.switchingWorkspaceId && !javaWritesInProgress &&
      kotlinDocument?.path === activeFilePath) {
    for (const binding of Object.values(kotlinBufferCommands)) {
      if (!binding || binding.path !== activeFilePath || binding.workspaceId !== workspace.currentWorkspaceId ||
          binding.generation !== workspace.generation) continue;
      commandPaletteCommands.push(...binding.commands.map(command => ({
        ...command,
        run: () => {
          const context = getWorkspaceContext();
          if (context.isSwitching || context.isMetadataLoading || javaWritesInProgressRef.current ||
              context.workspaceId !== binding.workspaceId || context.generation !== binding.generation ||
              editorStore.getState().activeFilePath !== binding.path) return;
          return command.run();
        },
      })));
    }
  }
  const kotlinSavedReviewActions = kotlinDocument?.path.endsWith(".kt") ? kotlinToolbarReviews.flatMap(operation => {
    const { path, lifetime } = kotlinDocument;
    const generation = workspace.generation;
    const workspaceId = workspace.currentWorkspaceId;
    const projectRevision = getKotlinProjectContextRevision();
    const requiresProject = operation.startsWith("changeSignature.");
    const fileOperation = operation === "organizeImports" || operation === "formatFile";
    const offered = canQueueKotlinReview || supportsKotlinReview(operation);
    if (requiresProject && !offered) return [];
    const available = Boolean(offered && workspaceId && !workspace.isLoading &&
      !workspace.switchingWorkspaceId && !javaWritesInProgress && !kotlinDocument.buildInputBlock &&
      (fileOperation || (!kotlinDocument.dirty && activeCursorPosition)) &&
      (!requiresProject || javaProjectContext.context?.status === "available"));
    return [{
      id: `kotlin.refactor.${operation}`,
      label: kotlinReviewLabels[operation].title,
      available,
      run: () => {
        const origin = getWorkspaceContext();
        if (!available || origin.workspaceId !== workspaceId || origin.generation !== generation ||
            origin.isSwitching || origin.isMetadataLoading || javaWritesInProgressRef.current ||
            getKotlinProjectContextRevision() !== projectRevision) return;
        const current = readKotlinStructureDocument();
        if (current?.path !== path || current.lifetime !== lifetime || current.buildInputBlock) return;
        if (fileOperation) return requestKotlinEditReview(path, { operation });
        const position = editorViewModel.cursorPosition(path);
        if (!current.dirty && position) return requestKotlinEditReview(path, { operation, position });
      },
    }];
  }) : [];
  for (const { id, label, available, run } of kotlinSavedReviewActions) {
    if (available) commandPaletteCommands.push({ id, label, category: "Kotlin", run });
  }
  if (documentNavigation.canGoBack) commandPaletteCommands.push({
    id: "workbench.navigate-back", label: "Navigate Back", category: "Workbench", shortcut: "Ctrl/Cmd+Alt+Left",
    run: async () => { await documentNavigation.goBack(); },
  });
  if (documentNavigation.canGoForward) commandPaletteCommands.push({
    id: "workbench.navigate-forward", label: "Navigate Forward", category: "Workbench", shortcut: "Ctrl/Cmd+Alt+Right",
    run: async () => { await documentNavigation.goForward(); },
  });
  if (problemItems.length && workspaceInfo && !workspace.isLoading) commandPaletteCommands.push(
    { id: "workbench.next-problem", label: "Go to Next Problem", category: "Workbench", shortcut: "F8",
      run: () => problemNavigation.step(1) },
    { id: "workbench.previous-problem", label: "Go to Previous Problem", category: "Workbench", shortcut: "Shift+F8",
      run: () => problemNavigation.step(-1) },
  );
  const kotlinPath = kotlinDocument?.path;
  const kotlinSourceFile = kotlinPath?.endsWith(".kt");
  const canQueueKotlinNavigation = !!kotlinDocument && canWaitForKotlinNavigation(kotlinDocument);
  const gradleDslSource = kotlinPath?.endsWith(".gradle.kts");
  const scriptSupportsNavigation = (kind: "definition" | KotlinSearchKind) => kotlinDocument &&
    (supportsScriptNavigation(kind, kotlinDocument.path, kotlinDocument.dirty) ||
      (canQueueKotlinNavigation && isStandaloneKotlinScript(kotlinDocument.path)));
  const kotlinNavigation = {
    definition: kotlinSourceFile || (gradleDslSource && gradleDslDefinitionAvailable) || scriptSupportsNavigation("definition")
      ? goToKotlinDefinitionFromEditor : undefined,
    typeDefinition: kotlinSourceFile && (canQueueKotlinNavigation ||
      (kotlinDocument?.dirty ? kotlinDraftTypeDefinition : kotlinSavedTypeDefinition))
      ? goToKotlinTypeDefinitionFromEditor : undefined,
    usages: kotlinSourceFile || (gradleDslSource && gradleDslDefinitionAvailable) || scriptSupportsNavigation("usages")
      ? findKotlinUsages : undefined,
    implementations: (kotlinSourceFile && (canQueueKotlinNavigation || kotlinProjectSearchAvailable.implementations)) ||
      scriptSupportsNavigation("implementations")
      ? findKotlinImplementations : undefined,
    types: (kotlinSourceFile && (canQueueKotlinNavigation || kotlinProjectSearchAvailable["type-hierarchy"])) ||
      scriptSupportsNavigation("type-hierarchy")
      ? showKotlinTypeHierarchy : undefined,
    calls: (kotlinSourceFile && (canQueueKotlinNavigation || kotlinProjectSearchAvailable["call-hierarchy"])) ||
      scriptSupportsNavigation("call-hierarchy")
      ? showKotlinCallHierarchy : undefined,
  };
  if (kotlinDocument && activeCursorPosition && workspace.currentWorkspaceId && !workspace.isLoading &&
      !workspace.switchingWorkspaceId && !javaWritesInProgress) {
    const { path, lifetime } = kotlinDocument;
    const generation = workspace.generation;
    const workspaceId = workspace.currentWorkspaceId;
    const navigation = [
      { id: "definition", label: "Go to Definition", shortcut: "F12", navigate: kotlinNavigation.definition },
      { id: "type-definition", label: "Go to Type Definition", navigate: kotlinNavigation.typeDefinition },
      { id: "usages", label: kotlinSearchLabels.usages.command, shortcut: "Shift+F12", navigate: kotlinNavigation.usages },
      { id: "implementations", label: kotlinSearchLabels.implementations.command, shortcut: "Ctrl/Cmd+F12", navigate: kotlinNavigation.implementations },
      { id: "type-hierarchy", label: kotlinSearchLabels["type-hierarchy"].command, shortcut: "Ctrl/Cmd+Shift+F12", navigate: kotlinNavigation.types },
      { id: "call-hierarchy", label: kotlinSearchLabels["call-hierarchy"].command, shortcut: "Ctrl/Cmd+Shift+F11", navigate: kotlinNavigation.calls },
    ];
    for (const { id, label, shortcut, navigate } of navigation) {
      if (!navigate) continue;
      commandPaletteCommands.push({
        id: `kotlin.${id}`, label, shortcut, category: "Kotlin",
        run: () => {
          const origin = getWorkspaceContext();
          if (origin.workspaceId !== workspaceId || origin.generation !== generation ||
              origin.isSwitching || origin.isMetadataLoading || javaWritesInProgressRef.current ||
              editorStore.getState().activeFilePath !== path || editorViewModel.bufferLifetime(path) !== lifetime) return;
          const position = editorViewModel.cursorPosition(path);
          if (position) return navigate(path, position);
        },
      });
    }
  }
  if (canSearchKotlinDocument && workspaceInfo && !workspace.isLoading) commandPaletteCommands.push({
    id: "kotlin.document-symbols", label: "Go to Kotlin Symbol in File", category: "Kotlin",
    shortcut: "Ctrl/Cmd+Shift+O", run: openKotlinSymbolSearch,
  });
  if (canCheckKotlin && !checkingKotlin && kotlinDiagnosticDocument && !workspace.isLoading) {
    commandPaletteCommands.push({
      id: "kotlin.check-diagnostics", label: kotlinCheckLabel, category: "Kotlin",
      run: requestKotlinCheck,
    });
  }
  if ((canWaitForKotlinWorkspaceSymbols || kotlinWorkspaceSymbolsAvailable) &&
    kotlinWorkspaceSymbolContext && workspaceInfo && !workspace.isLoading) commandPaletteCommands.push({
    id: "kotlin.project-symbols", label: "Go to Kotlin Symbol in Project", category: "Kotlin", run: openKotlinWorkspaceSymbols,
  });
  if (workspaceInfo) {
    commandPaletteCommands.push(
      {
        id: "git.open-source-control", label: "Open Git Source Control", category: "Git",
        run: () => { panelStore.getState().setVisibility("leftSidebar", true); setActiveActivity("git-source-control"); },
      },
      {
        id: "java.show-file-structure",
        label: "Show Java File Structure",
        category: "Java",
        run: () => { panelStore.getState().setVisibility("leftSidebar", true); setActiveActivity("java-structure"); },
      },
      {
        id: "workspace.go-to-file",
        label: "Go to File",
        category: "Workbench",
        shortcut: "Ctrl/Cmd+P",
        run: () => setWorkspaceFileQuickOpen(true),
      },
      {
        id: "workbench.search-everywhere",
        label: "Search Everywhere",
        category: "Workbench",
        description: "Search commands, files, Java symbols, and project text",
        shortcut: "Ctrl/Cmd+Shift+E",
        run: openSearchEverywhere,
      },
      {
        id: "java.intelligence.open",
        label: "Open Java Intelligence",
        category: "Java",
        run: () => {
          panelStore.getState().setVisibility("leftSidebar", true);
          setActiveActivity("java-intelligence");
        },
      },
      {
        id: "java.project-model.open",
        label: "Open Java Project Model",
        category: "Java",
        run: () => {
          panelStore.getState().setVisibility("leftSidebar", true);
          setActiveActivity("java-project-model");
        },
      },
      {
        id: "java.execution.open",
        label: "Open Java Run",
        category: "Java",
        run: openJavaExecution,
      },
      {
        id: "java.project-text-search",
        label: "Find in Java Project",
        category: "Java",
        shortcut: "Ctrl/Cmd+Shift+F",
        run: openJavaProjectTextSearch,
      },
    );
    commandPaletteCommands.push(...javaProjectContextCommands({
      ...getWorkspaceContext(),
      isWriting: javaWritesInProgress,
      controller: javaProjectContext,
    }, () => ({
      ...getWorkspaceContext(),
      isWriting: javaWritesInProgressRef.current,
      controller: javaProjectCommandControllerRef.current,
    }), () => {
      panelStore.getState().setVisibility("leftSidebar", true);
      setActiveActivity("java-project-model");
    }));
    commandPaletteCommands.push(...executionCommands);
    if (!workspace.isLoading) commandPaletteCommands.push(...workspaceTerminalCommands(terminal.controller, () => {
      panelStore.getState().setVisibility("bottomPanel", true);
      shell.activateBottomTab("terminal");
    }));
    if (javaLanguage.capabilities.workspaceSymbols) {
      commandPaletteCommands.push({
        id: "java.workspace-symbol-search",
        label: "Go to Java Symbol",
        category: "Java",
        shortcut: "Ctrl/Cmd+T",
        run: openJavaWorkspaceSymbolSearch,
      });
    }
  }
  const hasEditableJavaDocument = Boolean(
    !libraryDocument &&
    !isEditorOpening &&
    !javaWritesInProgress &&
    activeLanguage === "java" &&
    activeFilePath?.toLowerCase().endsWith(".java") &&
    readyActiveDocument,
  );
  const kotlinRenameContext = javaPositionNavigation.navigation?.context;
  const kotlinRenamePreviewFeatures = refactorKitStatus.capabilities?.methods?.find(method =>
    method.name === "refactor.preview")?.features;
  const canReviewJavaKotlin = hasEditableJavaDocument &&
    !javaProjectContext.projectSyncRequirement &&
    javaProjectContext.context?.status === "available";
  const canReviewJavaKotlinRename = canReviewJavaKotlin && supportsKotlinReview("renameSymbol");
  const canReviewJavaKotlinReturn = canReviewJavaKotlin && supportsKotlinReview("changeSignature.changeReturnType") &&
    kotlinRenamePreviewFeatures?.kotlinSavedPublicJvmReturnTypeJavaCallers === true;
  const javaKotlinRenameActions = useMemo<JavaEditorKotlinRenameActions | undefined>(() => {
    if ((!canReviewJavaKotlinRename && !canReviewJavaKotlinReturn) || !kotlinRenameContext || !kotlinRenamePreviewFeatures)
      return undefined;
    const items: JavaEditorKotlinRenameActions["items"][number][] = [];
    if (canReviewJavaKotlinRename && ((javaPositionFeatures?.javaSavedUpstreamKotlinPropertyDefinition === true &&
         kotlinRenamePreviewFeatures.kotlinSavedDownstreamPublicJvmPropertyCursorRename === true) ||
        (javaPositionFeatures?.javaSavedLocalKotlinPropertyDefinition === true &&
         kotlinRenamePreviewFeatures.kotlinSavedPublicJvmPropertyCursorRename === true))) {
      items.push({ kind: "property", label: "Review Kotlin Property Rename at Java Accessor" });
    }
    if (canReviewJavaKotlinRename && (((javaPositionFeatures?.javaSavedUpstreamKotlinFunctionDefinition === true ||
          javaPositionFeatures?.javaSavedLocalKotlinFunctionDefinition === true) &&
         kotlinRenamePreviewFeatures.kotlinSavedPublicJvmFunctionCursorRename === true) ||
        (javaPositionFeatures?.javaSavedLocalKotlinOverloadFunctionDefinition === true &&
         (kotlinRenamePreviewFeatures.kotlinSavedPublicJvmMemberFunctionCursorRename === true ||
          kotlinRenamePreviewFeatures.kotlinSavedPublicJvmExtensionFunctionCursorRename === true)))) {
      items.push({ kind: "function", label: "Review Kotlin Function Rename at Java Call" });
    }
    if (canReviewJavaKotlinRename && (javaPositionFeatures?.javaSavedUpstreamKotlinTypeDefinition === true ||
         javaPositionFeatures?.javaSavedLocalKotlinTypeDefinition === true) &&
        kotlinRenamePreviewFeatures.kotlinSavedPublicJvmTypeCursorRename === true) {
      items.push({ kind: "type", label: "Review Kotlin Type Rename at Java Reference" });
    }
    if (canReviewJavaKotlinReturn && (javaPositionFeatures?.javaSavedUpstreamKotlinFunctionDefinition === true ||
        javaPositionFeatures?.javaSavedTransitiveKotlinFunctionDefinition === true ||
        javaPositionFeatures?.javaSavedLocalKotlinFunctionDefinition === true ||
        javaPositionFeatures?.javaSavedLocalKotlinOverloadFunctionDefinition === true ||
        (javaPositionFeatures?.javaSavedKotlinNamedFunctionDefinition === true &&
          kotlinRenamePreviewFeatures.kotlinSavedPublicJvmNamedReturnType === true) ||
        (javaPositionFeatures?.javaSavedDownstreamKotlinNamedFunctionDefinition === true &&
          kotlinRenamePreviewFeatures.kotlinSavedDownstreamPublicJvmNamedReturnType === true))) {
      items.push({ kind: "return-type", label: "Review Kotlin Return Type at Java Call" });
    }
    return items.length ? { context: kotlinRenameContext, items, review: reviewKotlinFromJava } : undefined;
  }, [canReviewJavaKotlinRename, canReviewJavaKotlinReturn, javaPositionFeatures, kotlinRenameContext, kotlinRenamePreviewFeatures,
    reviewKotlinFromJava]);
  if (hasEditableJavaDocument || javaCompilerDiagnostics.automatic) {
    commandPaletteCommands.push({
      id: "java.toggle-automatic-compiler-errors",
      label: javaCompilerDiagnostics.automatic ? "Disable Automatic Java Compiler Checks" : "Enable Automatic Java Compiler Checks",
      category: "Java",
      run: () => javaCompilerDiagnostics.setAutomaticChecks(!javaCompilerDiagnostics.automatic),
    });
  }
  if (hasEditableJavaDocument && activeFilePath && readyActiveDocument) {
    commandPaletteCommands.push({
      id: "java.check-compiler-errors",
      label: javaCompilerDiagnostics.busy ? "Cancel Java Compiler Check" : "Check Java Compiler Errors",
      category: "Java",
      run: () => { if (javaCompilerDiagnostics.busy) javaCompilerDiagnostics.cancel(); else void javaCompilerDiagnostics.check(); },
    });
    const currentDocument = { path: readyActiveDocument.path, text: readyActiveDocument.text };
    const hasPosition = Boolean(activeCursorPosition);
    if (hasPosition && supportsJavaSignatureInspection) {
      commandPaletteCommands.push({
        id: "java.inspect-signature",
        label: "Show Resolved Java Signature",
        category: "Java",
        run: () => { void javaSignatureInspection.inspect(); },
      });
    }
    const packageMoveCommand = javaPackageMoveCommandForActiveFile({
      model: javaProjectModel.model,
      activeFilePath,
      projectPath: javaProjectContext.settings.projectPath,
      canReview: canReviewJavaProjectPackage,
      onReview: openJavaProjectPackageRefactoring,
    });
    if (packageMoveCommand) commandPaletteCommands.push(packageMoveCommand);
    commandPaletteCommands.push(
      ...javaClassMoveCommandsForActiveFile({
        model: javaProjectModel.model,
        activeFilePath,
        projectPath: javaProjectContext.settings.projectPath,
        canReview: (type) => canReviewJavaProjectType("move-class", type),
        onReview: (type) => {
          void openJavaProjectTypeRefactoring("move-class", type);
        },
      }),
    );
    if (hasPosition) {
      for (const { kind, label } of javaKotlinRenameActions?.items ?? []) {
        commandPaletteCommands.push({
          id: kind === "return-type" ? "java.review-kotlin-return-type" : `java.review-kotlin-${kind}-rename`,
          label,
          category: "Kotlin",
          run: () => { void reviewKotlinFromJava(kind); },
        });
      }
    }
    if (javaLanguage.status?.capabilities.definition && hasPosition) {
      commandPaletteCommands.push({
        id: "java.go-to-definition",
        label: "Go to Java Definition",
        category: "Java",
        shortcut: "Ctrl/Cmd+Alt+J",
        run: () => goToJavaDefinitionFromEditor(activeFilePath, activeCursorPosition!),
      });
    }
    if (javaLanguage.status?.capabilities.references && hasPosition) {
      commandPaletteCommands.push({
        id: "java.find-references",
        label: "Find Java References",
        category: "Java",
        shortcut: "Ctrl/Cmd+Alt+R",
        run: () => openJavaReferencesFromEditor(activeFilePath, activeCursorPosition!),
      });
    }
    commandPaletteCommands.push(...javaReviewPaletteCommands(
      javaFileActions, currentDocument, activeCursorPosition ?? undefined,
    ));
  }

  if (activeFilePath?.endsWith(".java") &&
      javaRefactoringAvailabilityForDialog.preview.includes("batch-cleanup")) {
    commandPaletteCommands.push({
      id: "java.refactor.batch-cleanup",
      label: "Review Java Cleanup",
      category: "Java · Refactor",
      run: () => javaRefactoring.open("batch-cleanup", {
        kind: "file", path: activeFilePath, identity: activeFilePath,
      }),
    });
  }

  // ── Render ──────────────────────────────────────────────────────────

  if (javaRefactoring.canReopenApplied) {
    commandPaletteCommands.push({
      id: "java.refactor.review-last-applied",
      label: "Review Last Applied Java Refactoring",
      category: "Java · Refactor",
      run: () => { javaRefactoring.reopenApplied(); },
    });
  }

  return (
    <div
      className="h-full w-full flex flex-col"
      style={{ background: "var(--surface-background)" }}
    >
      <header className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--border-default)] bg-[var(--surface-header)] px-3 text-sm text-[var(--text-primary)]">
        <div className="flex items-center gap-3">
          <span className="font-semibold tracking-wide">IDE</span>
          <button
            type="button"
            className="rounded-sm px-2 py-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--highlight-bg)] hover:text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
            title={
              projectFoundry
                ? undefined
                : "Project Foundry is unavailable in this desktop composition"
            }
            onClick={projectFoundryController.open}
          >
            New XCOM 2 Project
          </button>
          <button
            type="button"
            className="rounded-sm px-2 py-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--highlight-bg)] hover:text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
            onClick={handleOpenSettings}
          >
            Settings
          </button>
          <button type="button" aria-label="Navigate Back" aria-keyshortcuts="Control+Alt+ArrowLeft Meta+Alt+ArrowLeft"
            title="Navigate Back (Ctrl/Cmd+Alt+Left)" disabled={!documentNavigation.canGoBack}
            className="rounded-sm px-2 py-1 disabled:opacity-40" onClick={() => void documentNavigation.goBack()}>←</button>
          <button type="button" aria-label="Navigate Forward" aria-keyshortcuts="Control+Alt+ArrowRight Meta+Alt+ArrowRight"
            title="Navigate Forward (Ctrl/Cmd+Alt+Right)" disabled={!documentNavigation.canGoForward}
            className="rounded-sm px-2 py-1 disabled:opacity-40" onClick={() => void documentNavigation.goForward()}>→</button>
          {documentNavigation.historyError ? <span role="status" className="text-xs text-[var(--text-secondary)]">{documentNavigation.historyError}</span> : null}
          <button
            aria-keyshortcuts="Control+Shift+E Meta+Shift+E"
            className="rounded-sm px-2 py-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--highlight-bg)] hover:text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--border-focus)] disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!workspaceInfo || isWorkspaceLoading || Boolean(switchingWorkspaceId)}
            onClick={openSearchEverywhere}
            title="Search commands, files, Java symbols, and project text (Ctrl/Cmd+Shift+E)"
            type="button"
          >
            Search
          </button>
          <button
            aria-keyshortcuts="Control+Shift+P Meta+Shift+P"
            className="rounded-sm px-2 py-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--highlight-bg)] hover:text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
            onClick={() => setCommandPaletteOpen(true)}
            title="Search commands (Ctrl/Cmd+Shift+P)"
            type="button"
          >
            Commands
          </button>
          <button
            type="button"
            className="rounded-sm px-2 py-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--highlight-bg)] hover:text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
            disabled={!!libraryDocument}
            onClick={() => {
              javaRefactoring.open("rename-class", {
                kind: "class",
                path: editorViewModel.activeFilePath?.endsWith(".java")
                  ? editorViewModel.activeFilePath
                  : "",
                identity: "",
              });
            }}
          >
            Java Refactor
          </button>
        </div>
        <div
          className="flex min-w-0 items-center gap-3 text-xs text-[var(--text-muted)]"
          aria-live="polite"
        >
          {workspaceHeaderLabel ? (
            <span className="max-w-[18rem] truncate" title={workspaceInfo?.rootPath}>
              {workspaceHeaderLabel}
            </span>
          ) : null}
        </div>
      </header>
      <div className="min-h-0 flex-1">
        <PanelLayout
          layout={panelState.layout}
          statusBarRight={
            <>
              {kotlinEditPending && <span className="statusbar-item" role="status">{kotlinEditPending}</span>}
              {javaProjectNavigationStatus ? (
                <span
                  className="statusbar-item"
                  role="status"
                  aria-live="polite"
                  data-testid="java-project-navigation-status"
                >
                  {javaProjectNavigationStatus}
                </span>
              ) : null}
              {activeCursorPosition ? (
                <span
                  className="statusbar-item"
                  aria-label={`Line ${activeCursorPosition.line}, column ${activeCursorPosition.column}`}
                  data-testid="editor-cursor-position"
                  data-reveal-file-path={documentNavigation.lastEditorRevealRequest?.filePath ?? ""}
                  data-reveal-line={documentNavigation.lastEditorRevealRequest?.line ?? ""}
                  data-navigation-workspace-id={workspaceInfo?.id ?? ""}
                  data-navigation-context-workspace-id={workspace.getContext().workspaceId ?? ""}
                  data-navigation-generation={workspace.generation}
                  data-navigation-context-generation={workspace.getContext().generation}
                  data-navigation-switching={String(workspace.getContext().isSwitching)}
                  data-navigation-metadata-loading={String(
                    workspace.getContext().isMetadataLoading,
                  )}
                >
                  Ln {activeCursorPosition.line}, Col {activeCursorPosition.column}
                </span>
              ) : null}
            </>
          }
          explorerActivityLabel="Files"
          activityContributions={activityContributions}
          activeActivity={activeActivity}
          onActivityChange={setActiveActivity}
          searchActivityContent={
            <SemanticSymbolSearchPanel
              language={refactorKitSymbolNavigation.language}
              query={refactorKitSymbolNavigation.query}
              toolchainPaths={refactorKitSymbolNavigation.toolchainPaths}
              approvedForSession={refactorKitSymbolNavigation.approvedForSession}
              snapshotState={refactorKitSymbolNavigation.snapshotState}
              evidenceState={refactorKitSymbolNavigation.evidenceState}
              availability={refactorKitSymbolNavigation.availability}
              availabilityReason={refactorKitSymbolNavigation.availabilityReason}
              results={refactorKitSymbolNavigation.results}
              resultLimit={refactorKitSymbolNavigation.resultLimit}
              isBusy={refactorKitSymbolNavigation.isBusy}
              canSubmit={refactorKitSymbolNavigation.canSubmit}
              error={refactorKitSymbolNavigation.error}
              refusal={refactorKitSymbolNavigation.refusal}
              onLanguageChange={refactorKitSymbolNavigation.setLanguage}
              onQueryChange={refactorKitSymbolNavigation.setQuery}
              onToolchainPathChange={refactorKitSymbolNavigation.setToolchainPath}
              onApprovalChange={refactorKitSymbolNavigation.setApprovedForSession}
              onSubmit={refactorKitSymbolNavigation.submit}
              onCancel={refactorKitSymbolNavigation.cancel}
              onStop={refactorKitSymbolNavigation.stop}
              onResultSelect={refactorKitSymbolNavigation.selectResult}
            />
          }
          onResizeLeft={shell.resizeLeft}
          onResizeBottom={shell.resizeBottom}
          onToggleLeftSidebar={shell.toggleLeftSidebar}
          onToggleBottomPanel={shell.toggleBottomPanel}
          leftSidebar={
            <LeftSidebar
              title="Files"
              isVisible={panelState.layout.visibility.leftSidebar.visible}
              onToggle={shell.toggleLeftSidebar}
              workspaceContent={
                <WorkspaceExplorer
                  registry={workspaceRegistry}
                  currentWorkspaceId={currentWorkspaceId}
                  currentWorkspace={workspaceInfo}
                  onSwitchWorkspace={(workspaceId) => {
                    void handleSwitchWorkspace(workspaceId).catch(() => undefined);
                  }}
                  onRefresh={loadWorkspaceMetadata}
                  isLoading={isWorkspaceLoading}
                  isSwitching={switchingWorkspaceId !== null}
                  switchingWorkspaceId={switchingWorkspaceId}
                  error={workspaceError}
                />
              }
            >
              <FileTree
                key={JSON.stringify([workspace.currentWorkspaceId, workspace.generation])}
                nodes={fileTreeState.rootNodes}
                expandedPaths={fileTreeState.expandedPaths}
                selectedFilePath={fileTreeState.selectedFilePath}
                onSelect={(node) => {
                  if (node.type === "file") retireKotlinNavigation();
                  return desktopEditorController.selectTreeFile(node);
                }}
                onToggle={fileExplorer.toggleFolder}
                selectedDirectoryPath={refactorKitImport.selectedDirectoryPath}
                focusedDirectoryPath={refactorKitImport.focusedDirectoryPath}
                revealDirectoryPath={
                  directoryToReveal?.workspaceId === workspace.currentWorkspaceId &&
                  directoryToReveal.generation === workspace.generation ? directoryToReveal.path : null
                }
                onDirectoryRevealed={clearDirectoryReveal}
                onSelectDirectory={refactorKitImport.selectDirectory}
                onFocusDirectory={refactorKitImport.focusDirectory}
                onPasteJavaClass={(node) => {
                  void refactorKitImport.previewFromClipboard(node);
                }}
                onCreateFile={async (directory, name) => {
                  if (javaWritesInProgressRef.current) throw new Error("Wait for the workspace write to finish before creating files or folders.");
                  await desktopEditorController.createFile(directory.path, name);
                }}
                onCreateJavaType={async (directory, draft, sourceRoot) => {
                  if (javaWritesInProgressRef.current) throw new Error("Wait for the workspace write to finish before creating files or folders.");
                  const currentContext = javaTypeProjectContextForDirectory(
                    directory.path, javaProjectContext.settings.projectPath, javaProjectContext.context,
                  );
                  if (sourceRoot !== undefined && currentContext?.sourceRoot !== sourceRoot) {
                    throw new Error("The Java source root changed. Synchronize the project and try again.");
                  }
                  const filePath = await desktopEditorController.createFile(
                    sourceRoot ?? directory.path,
                    draft.kind === "module" ? "module-info.java" : draft.name + ".java",
                    sourceRoot !== undefined && draft.packageName ? draft.packageName.replaceAll(".", "/") : undefined,
                  );
                  const initialized = editorCommands.changeOpenDocumentContents([
                    { filePath, before: "", after: draft.source },
                  ]);
                  if (!initialized) {
                    throw new Error(
                      "The new Java type was created but its editor draft could not be initialized.",
                    );
                  }
                }}
                onCreateKotlinFile={async (directory, draft) => {
                  if (javaWritesInProgressRef.current) throw new Error("Wait for the workspace write to finish before creating files or folders.");
                  const filePath = await desktopEditorController.createFile(directory.path, draft.fileName);
                  if (draft.source && !editorCommands.changeOpenDocumentContents([{ filePath, before: "", after: draft.source }])) {
                    throw new Error("The new Kotlin file was created but its editor draft could not be initialized.");
                  }
                }}
                kotlinSourceRootForDirectory={directoryPath => getKotlinBuildInputBlock(directoryPath) ? null :
                  kotlinSourceRootForDirectory(directoryPath, selectedJavaProjectPath, javaProjectContext.context)
                }
                javaTypeProjectContextForDirectory={(directoryPath) =>
                  javaTypeProjectContextForDirectory(
                    directoryPath,
                    javaProjectContext.settings.projectPath,
                    javaProjectContext.context,
                  )
                }
                onCreateFolder={async (directory, name) => {
                  if (javaWritesInProgressRef.current) throw new Error("Wait for the workspace write to finish before creating files or folders.");
                  await desktopEditorController.createFolder(directory.path, name);
                }}
              />
            </LeftSidebar>
          }
          mainContent={
            <div className="h-full min-h-0 flex flex-col">
              {refactorKitImport.successMessage ? (
                <div
                  role="status"
                  aria-label="Java import status"
                  aria-live="polite"
                  className="border-b border-green-500/40 bg-green-950/40 px-3 py-2 text-sm text-green-100"
                >
                  {refactorKitImport.successMessage}
                </div>
              ) : null}
              {editorDiagnostic ? (
                <div
                  role="alert"
                  className="border-b border-red-500/40 bg-red-950/40 px-3 py-2 text-sm text-red-100"
                >
                  <strong>Problema apertura file:</strong> {editorDiagnostic.filePath} —{" "}
                  {editorDiagnostic.message}
                </div>
              ) : null}
              <section className={`document-split-pane document-split-pane--${documentViewMode}`}>
                <header className="document-split-pane__toolbar">
                  <button
                    type="button"
                    className="document-split-pane__toggle"
                    disabled={!!libraryDocument}
                    aria-label="Toggle document view mode"
                    onClick={() => setDocumentViewMode(nextDocumentViewMode(documentViewMode))}
                  >
                    {documentViewMode === "split"
                      ? "Editor + Preview"
                      : documentViewMode === "preview-only"
                        ? "Preview"
                        : "Editor"}
                  </button>
                  <button
                    type="button"
                    className="document-split-pane__toggle"
                    disabled={
                      !!libraryDocument || !editorState.activeFilePath || diskComparison.busy
                    }
                    onClick={() => {
                      void diskComparison.compare();
                    }}
                  >
                    Compare with disk
                  </button>
                  {activeLanguage === "java" && !libraryDocument && (
                    <button
                      type="button"
                      className="document-split-pane__toggle"
                      disabled={javaLibrary.busy || !activeFilePath}
                      onClick={() => {
                        const point = activeFilePath
                          ? editorViewModel.cursorPosition(activeFilePath)
                          : null;
                        if (!activeFilePath || !workspace.currentWorkspaceId || !point) return;
                        void openDependencySource({
                          workspaceId: workspace.currentWorkspaceId,
                          generation: workspace.generation,
                          requestId: `library-toolbar-${Date.now()}`,
                          kind: "definition",
                          document: { path: activeFilePath, text: activeContent, version: 1 },
                          position: { line: point.line - 1, character: point.column - 1 },
                          includeDeclaration: true,
                          limit: 1,
                        });
                      }}
                    >
                      {javaLibrary.busy ? "Opening source…" : "Open source"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="document-split-pane__toggle"
                    onClick={() => setShowRecovery((shown) => !shown)}
                  >
                    Recovery and history
                  </button>
                  <span
                    role="status"
                    aria-label="Recovery checkpoint status"
                    title={editorRecovery.error ?? undefined}
                    className="text-xs"
                  >
                    Recovery: {editorRecovery.status}
                  </span>
                </header>
                {activeGeneratedJavaSource && (
                  <div className="border-b border-[var(--border-default)] px-3 py-2 text-xs">
                    <span role="status" aria-label="Generated Java source">
                      Generated Java source. A build may overwrite edits to this file.
                    </span>
                    {activeGeneratedJavaRoot && activeFilePath && (
                      <button type="button" className="ml-3 underline" onClick={() =>
                        void revealWorkspaceGeneratedJavaRoot(activeGeneratedJavaRoot, activeFilePath)
                      }>
                        Reveal generated root
                      </button>
                    )}
                  </div>
                )}
                <EditorBackgroundDiskChanges
                  issues={externalDisk.issues}
                  activeFilePath={libraryDocument ? null : editorState.activeFilePath}
                  onSelect={(path) => {
                    javaLibrary.showWorkspace();
                    editorCommands.activateTab(path);
                  }}
                />
                {!libraryDocument &&
                  externalDisk.issue &&
                  externalDisk.issue.filePath === editorState.activeFilePath && (
                    <p
                      role="status"
                      aria-label="External file change"
                      className="px-3 py-2 text-sm"
                    >
                      {externalDisk.issue.status === "changed"
                        ? "This file changed on disk. Your buffer was not reloaded. Compare with disk before saving."
                        : externalDisk.issue.status === "missing"
                          ? "This file is missing on disk. Your buffer is retained; saving will not silently recreate it."
                          : "Disk change detection is unavailable for this file. Your buffer is retained; saves still check its revision."}
                    </p>
                  )}
                {showRecovery && (
                  <EditorRecoveryPanel
                    key={`${workspaceInfo?.id}-${workspace.generation}`}
                    controller={editorRecovery}
                    activeFilePath={libraryDocument ? null : editorState.activeFilePath}
                    onClose={() => setShowRecovery(false)}
                  />
                )}
                {diskComparison.comparison && (
                  <EditorDiskComparisonDialog
                    comparison={diskComparison.comparison}
                    busy={diskComparison.busy}
                    onCancel={diskComparison.cancel}
                    onUseDiskVersion={() => {
                      void diskComparison.useDiskVersion();
                    }}
                  />
                )}
                {editorCommands.error && (
                  <p role="alert" className="px-2 text-sm text-red-500">
                    {editorCommands.error}
                  </p>
                )}
                {kotlinDefinitionNotice && kotlinDocument?.path === kotlinDefinitionNotice.path &&
                  kotlinDocument.lifetime === kotlinDefinitionNotice.lifetime &&
                  kotlinDocument.version === kotlinDefinitionNotice.version &&
                  (kotlinDefinitionNotice.projectRevision === undefined ||
                    kotlinDefinitionNotice.projectRevision === kotlinProjectContextRevision) &&
                  kotlinDocument.buildInputBlock === kotlinDefinitionNotice.buildInputBlock &&
                  kotlinDocument.buildInputsRevision === kotlinDefinitionNotice.buildInputsRevision &&
                  (kotlinDefinitionNotice.javaDraftProjectPrefix === undefined ||
                    ((kotlinDefinitionNotice.typeDefinition || !kotlinDraftLocalJavaOverlayDefinition) &&
                      hasKotlinProjectDraft(kotlinDefinitionNotice.javaDraftProjectPrefix, ".java"))) &&
                  workspace.currentWorkspaceId === kotlinDefinitionNotice.workspaceId &&
                  workspace.generation === kotlinDefinitionNotice.generation && (
                    <p role="status" aria-label={kotlinDefinitionNotice.typeDefinition ? "Kotlin Go to Type Definition" : "Kotlin Go to Definition"}
                      className="px-3 py-2 text-xs text-[var(--text-secondary)]">
                      {kotlinDefinitionNotice.message}
                      {(kotlinDefinitionNotice.recovery === "compiler" || kotlinDefinitionNotice.recovery === "both") && (
                        <button type="button" className="ml-3 underline" onClick={openKotlinCompilerSettings}>Open Kotlin compiler settings</button>
                      )}
                      {(kotlinDefinitionNotice.recovery === "jdk" || kotlinDefinitionNotice.recovery === "both" ||
                        kotlinDefinitionNotice.recovery === "project-sync") && (
                        <button type="button" className="ml-3 underline" onClick={openJavaProject}>Open Java Project</button>
                      )}
                    </p>
                )}
                {visibleAssistNotice && (assistNeedsCompiler || assistNeedsJdk || assistNeedsFormatter) && (
                  <div className="flex flex-wrap items-center gap-3 px-3 py-2 text-xs text-[var(--text-secondary)]">
                    <span role="status">{visibleAssistNotice.message}</span>
                    {assistNeedsCompiler && <button type="button" className="underline" onClick={openKotlinCompilerSettings}>Open Kotlin compiler settings</button>}
                    {assistNeedsFormatter && <button type="button" className="underline" onClick={openKotlinFormatterSettings}>Open Kotlin formatter settings</button>}
                    {assistNeedsJdk && <button type="button" className="underline" onClick={openJavaProject}>Open Java Project</button>}
                  </div>
                )}
                {(savedScriptDiagnostics || draftScriptDiagnostics || canQueueKotlinCheck || kotlinCheckDiscoveryStatus) &&
                  kotlinDiagnosticDocument?.path.endsWith(".kts") && (
                  <div className="flex flex-wrap items-center gap-3 px-3 py-2 text-xs text-[var(--text-secondary)]">
                    <button type="button" className="underline disabled:opacity-50" disabled={!canCheckKotlin || checkingKotlin}
                      onClick={() => { void requestKotlinCheck(); }}>{kotlinCheckLabel}</button>
                    {kotlinDiagnosticStatus}
                  </div>
                )}
                {kotlinDocument?.path.endsWith(".kt") && (
                  <div className="flex flex-wrap items-center gap-3 px-3 py-2 text-xs text-[var(--text-secondary)]">
                    <button type="button" className="underline disabled:opacity-50" disabled={!canCheckKotlin || checkingKotlin}
                      onClick={() => { void requestKotlinCheck(); }}>{kotlinCheckLabel}</button>
                    {kotlinDiagnosticStatus}
                    {kotlinSavedReviewActions.map(({ id, label, available, run }) => (
                      <button key={id} type="button" className="underline disabled:opacity-50"
                        disabled={!available} onClick={run}>{label}</button>
                    ))}
                  </div>
                )}
                {!libraryDocument && (kotlinEditUndo?.isCurrent() || kotlinEditFeedback) && (
                  <div className="flex flex-wrap items-center gap-3 px-3 py-2 text-xs text-[var(--text-secondary)]">
                    {kotlinEditUndo?.isCurrent() && (
                      <button type="button" className="underline disabled:opacity-50"
                        disabled={javaWritesInProgress || editorState.tabs.some((tab) => tab.isDirty)}
                        onClick={() => { void kotlinEditUndo.undo(); }}>
                        {kotlinEditUndo.label}
                      </button>
                    )}
                    {kotlinEditFeedback && (
                      <span role={kotlinEditFeedback.error ? "alert" : "status"}>{kotlinEditFeedback.message}</span>
                    )}
                  </div>
                )}
                {!libraryDocument && activeLanguage === "java" && javaSignatureInspection.notice && (
                  <JavaSignatureNotice notice={javaSignatureInspection.notice} dismiss={javaSignatureInspection.dismiss} />
                )}
                {!libraryDocument && javaCompilerDiagnostics.automatic && (
                  <p role="status" aria-label="Automatic Java compiler checks" className="px-3 py-2 text-xs text-[var(--text-secondary)]">
                    Automatic Java compiler checks enabled.
                    <button type="button" className="ml-3 underline" onClick={() => javaCompilerDiagnostics.setAutomaticChecks(false)}>Pause automatic checks</button>
                  </p>
                )}
                {!libraryDocument && javaCompilerDiagnostics.message && (
                  <p role="status" aria-label="Java compiler check" className="px-3 py-2 text-xs text-[var(--text-secondary)]">
                    {javaCompilerDiagnostics.message}
                    {javaCompilerDiagnostics.busy && <button type="button" className="ml-3 underline" onClick={javaCompilerDiagnostics.cancel}>Cancel compiler check</button>}
                  </p>
                )}
                {!libraryDocument && javaPositionNavigation.message && (
                  <p role="status" className="px-3 py-2 text-xs text-[var(--text-secondary)]">
                    {javaPositionNavigation.message}
                    {javaPositionNavigation.needsKotlinCompilerSettings
                      ? <button type="button" className="ml-3 underline" onClick={openKotlinCompilerSettings}>Open Kotlin compiler settings</button>
                      : <button type="button" className="ml-3 underline" onClick={openJavaProject}>Open Java Project</button>}
                  </p>
                )}
                {javaLibrary.message && (
                  <p role="status" className="px-3 py-2 text-sm">
                    {javaLibrary.message}
                  </p>
                )}
                {libraryDocument && (
                  <p
                    role="status"
                    aria-label="Library source provenance"
                    className="px-3 py-2 text-sm"
                  >
                    {"resourceKind" in libraryDocument.association
                      ? `Read-only JDK ${libraryDocument.association.effectiveRelease} source · ${libraryDocument.association.platformModule}`
                      : `Read-only library source snapshot · ${libraryDocument.association.provenance.componentId}`}
                    {" · "}
                    {libraryDocument.association.sourceEntry}
                  </p>
                )}
                {javaDebugEditor.message && (
                  <p role="status" className="px-3 py-2 text-xs text-[var(--text-secondary)]">
                    {javaDebugEditor.message}
                  </p>
                )}
                {frameSourceNotice?.key === frameKey && (
                  <p role="status" aria-label="Debugger frame source status" className="px-3 py-2 text-xs text-[var(--text-secondary)]">
                    {frameSourceNotice.message}
                  </p>
                )}
                <div className="document-split-pane__body">
                  {documentViewMode !== "preview-only" ? (
                    <div className="document-split-pane__editor">
                      <Editor
                        content={libraryDocument?.content ?? activeContent}
                        language={libraryDocument ? libraryDocument.language ?? "java" : activeLanguage}
                        workspaceEditorPreferences={workspaceEditorPreferences.preferences}
                        kotlinUsageHighlights={activeKotlinUsages}
                        onChange={editorCommands.changeContent}
                        onWorkspaceDocumentChanges={editorCommands.changeOpenDocumentContents}
                        filePath={libraryDocument?.uri ?? editorFilePath}
                        modelUri={
                          !libraryDocument &&
                          activeLanguage === "java" &&
                          workspaceInfo?.rootPath &&
                          isNormalizedWorkspaceRelativePath(editorFilePath)
                            ? createWorkspaceFileUri(workspaceInfo.rootPath, editorFilePath)
                            : undefined
                        }
                        isLoading={!libraryDocument && isEditorOpening}
                        readOnly={!!libraryDocument || javaWritesInProgress}
                        tabs={[
                          ...editorState.tabs.map((tab) => ({
                            ...tab,
                            isActive: !libraryDocument && tab.isActive,
                          })),
                          ...javaLibrary.documents.map((document) => ({
                            filePath: document.uri,
                            isDirty: false,
                            isActive: document.uri === libraryDocument?.uri,
                          })),
                        ]}
                        tabLabels={Object.fromEntries(
                          javaLibrary.documents.map((document) => [
                            document.uri,
                            `${document.title} (read-only)`,
                          ]),
                        )}
                        onTabActivate={(path) => {
                          if (javaLibrary.documents.some((document) => document.uri === path))
                            javaLibrary.select(path, libraryCursorPositions.current.get(path));
                          else {
                            retireKotlinNavigation();
                            javaLibrary.showWorkspace();
                            editorCommands.activateTab(path);
                          }
                        }}
                        onTabClose={(path) => {
                          if (javaLibrary.documents.some((document) => document.uri === path))
                            javaLibrary.close(path);
                          else void editorCommands.closeTab(path);
                        }}
                        revealRequest={
                          libraryDocument
                            ? javaLibrary.revealRequest
                            : documentNavigation.editorRevealRequest
                        }
                        onRevealHandled={
                          libraryDocument ? undefined : documentNavigation.onRevealHandled
                        }
                        diagnostics={libraryDocument ? [] : activeDiagnostics}
                        documentIdentity={libraryDocument ? undefined : activeDiagnosticDocument}
                        diagnosticText={kotlinDiagnosticResult ? kotlinDocument?.text : undefined}
                        diagnosticOwner={libraryDocument ? undefined : activeDiagnosticOwner}
                        javaSemantics={libraryDocument ? undefined : javaSemantics}
                        javaTemplateProjectContext={
                          !libraryDocument && activeLanguage === "java"
                            ? (javaProjectContext.context ?? undefined)
                            : undefined
                        }
                        javaTemplateProjectPath={
                          !libraryDocument && activeLanguage === "java"
                            ? javaProjectContext.settings.projectPath
                            : undefined
                        }
                        kotlinTestTemplateFrameworks={kotlinTemplateFrameworks}
                        javaFileActions={
                          !libraryDocument && activeLanguage === "java"
                            ? javaFileActions
                            : undefined
                        }
                        javaKotlinRenameActions={javaKotlinRenameActions}
                        onFindJavaReferences={
                          !libraryDocument && activeLanguage === "java"
                            ? openJavaReferencesFromEditor
                            : undefined
                        }
                        onGoToJavaDefinition={
                          !libraryDocument &&
                          activeLanguage === "java" &&
                          javaLanguage.status?.capabilities.definition
                            ? goToJavaDefinitionFromEditor
                            : undefined
                        }
                        onGoToKotlinDefinition={kotlinNavigation.definition}
                        onGoToKotlinTypeDefinition={kotlinNavigation.typeDefinition}
                        onShowKotlinCallHierarchy={kotlinNavigation.calls}
                        onShowKotlinTypeHierarchy={kotlinNavigation.types}
                        onFindKotlinImplementations={kotlinNavigation.implementations}
                        onFindKotlinReferences={kotlinNavigation.usages}
                        onSearchKotlinDocumentSymbols={canSearchKotlinDocument ? openKotlinSymbolSearch : undefined}
                        onReviewKotlinRename={
                          !libraryDocument && !kotlinReviewBlocked && activeFilePath?.endsWith(".kt") &&
                            (supportsKotlinReview("renameSymbol") || canQueueKotlinReview)
                            ? reviewKotlinRename : undefined
                        }
                        onReviewKotlinExtractMethod={
                          kotlinVariableReviewReady && (supportsKotlinReview("extractMethod") || canQueueKotlinReview) ? reviewKotlinExtractMethod : undefined
                        }
                        onReviewKotlinExtractVariable={
                          kotlinVariableReviewReady && (supportsKotlinReview("extractVariable") || canQueueKotlinReview) ? reviewKotlinExtractVariable : undefined
                        }
                        onReviewKotlinInlineVariable={
                          kotlinVariableReviewReady && (supportsKotlinReview("inlineVariable") || canQueueKotlinReview) ? reviewKotlinInlineVariable : undefined
                        }
                        onReviewKotlinInlineMethod={
                          kotlinVariableReviewReady && (supportsKotlinReview("inlineMethod") || canQueueKotlinReview) ? reviewKotlinInlineMethod : undefined
                        }
                        kotlinDraftAssist={!libraryDocument && !javaWritesInProgress && (activeFilePath?.endsWith(".kt") ||
                          ((kotlinScriptAssistanceAvailable || kotlinScriptFormattingAvailable || scriptParameterHints ||
                            (kotlinScriptCancellation && (kotlinScriptOutlineAvailable || kotlinScriptDraftOutlineAvailable))) &&
                            activeFilePath?.endsWith(".kts"))) ? assistKotlinDraft : undefined}
                        kotlinDraftAssistRevision={kotlinDraftAssistRevision}
                        kotlinSemanticHighlightingScope={kotlinSemanticHighlightingScope}
                        kotlinParameterHintLines={!libraryDocument && !javaWritesInProgress && Boolean(javaProjectContext.settings.sdkHome) &&
                          Boolean(scriptParameterHints || (semanticProject && kotlinParameterHintLinesAvailable))}
                        kotlinDraftFormatting={!libraryDocument && !javaWritesInProgress && (
                          activeFilePath?.endsWith(".kts")
                            ? !activeFilePath.endsWith(".main.kts") && kotlinScriptFormattingAvailable && Boolean(javaProjectContext.settings.sdkHome)
                            : activeFilePath?.endsWith(".kt") === true && javaProjectContext.context?.status === "available" &&
                              kotlinDraftFeatures?.kotlinImmutableEditorOverlayFormat === true
                        )}
                        kotlinDraftSelectionFormatting={!libraryDocument && !javaWritesInProgress && (
                          activeFilePath?.endsWith(".kts")
                            ? !activeFilePath.endsWith(".main.kts") && kotlinScriptSelectionFormatting && Boolean(javaProjectContext.settings.sdkHome)
                            : activeFilePath?.endsWith(".kt") === true && javaProjectContext.context?.status === "available" &&
                              kotlinProjectSelectionFormatting
                        )}
                        kotlinDraftOrganizeImports={!libraryDocument && !javaWritesInProgress &&
                          activeFilePath?.endsWith(".kt") === true && javaProjectContext.context?.status === "available" &&
                          kotlinDraftOrganizeImportsAvailable}
                        kotlinDraftQuickFix={!libraryDocument && !javaWritesInProgress &&
                          kotlinDocument?.path.endsWith(".kt") === true && !kotlinDocument.buildInputBlock &&
                          kotlinDocument.savedBase !== undefined && Boolean(javaProjectContext.settings.sdkHome) &&
                          kotlinDraftMethod?.requiresProject === true && !kotlinDraftMethod.writesWorkspace &&
                          ["kotlinDraftAddMissingImport", "snapshotBound", "semanticLease"]
                            .every(feature => kotlinDraftFeatures?.[feature] === true)}
                        onKotlinBufferCommandsChange={publishKotlinBufferCommands}
                        onNavigateJavaDefinition={
                          !libraryDocument &&
                          activeLanguage === "java" &&
                          javaLanguage.status?.capabilities.definition
                            ? navigateJavaReference
                            : undefined
                        }
                        onCursorPositionChange={(path, position) => {
                          if (!libraryDocument)
                            editorViewModel.updateCursorPosition(path, position);
                          else if (path === libraryDocument.uri)
                            libraryCursorPositions.current.set(path, { lineNumber: position.line, column: position.column });
                        }}
                        javaNavigation={
                          !libraryDocument && activeLanguage === "java" && javaEditorNavigation
                            ? {
                                ...javaEditorNavigation,
                                typeDefinitionAvailable: javaNavigationQueryCapabilities.typeDefinition,
                              }
                            : undefined
                        }
                        javaDebugger={
                          !libraryDocument && (activeLanguage === "java" || (activeLanguage === "kotlin" && activeFilePath?.endsWith(".kt")))
                            ? javaDebugEditor.debugging
                            : undefined
                        }
                        javaLaunch={
                          !libraryDocument && workspaceInfo && !workspace.isLoading &&
                          (activeLanguage === "java" ||
                            (activeLanguage === "kotlin" && activeFilePath?.endsWith(".kt") &&
                              (kotlinEntryPointDiscovery || kotlinTestAtCursor)))
                            ? {
                                context: { workspaceId: workspaceInfo.id, generation: workspace.generation },
                                available: activeLanguage === "kotlin" ? javaExecution.entryPoints.kotlinSourceAvailable
                                  : javaExecution.entryPoints.sourceAvailable,
                                run: async (document, isCurrent, operation = "run", withSelection) => {
                                  const compilerIsCurrent = kotlinReads.captureCompiler();
                                  const documentIsCurrent = () => {
                                    const context = workspace.getContext();
                                    const state = editorStore.getState();
                                    return (!document.path.endsWith(".kt") || compilerIsCurrent()) &&
                                      !context.isSwitching && context.workspaceId === workspaceInfo.id &&
                                      context.generation === workspace.generation && state.activeFilePath === document.path &&
                                      state.contents[document.path] === document.text;
                                  };
                                  const current = () => isCurrent() && documentIsCurrent();
                                  if (!current()) return;
                                  const request = { path: document.path, isCurrent: current, operation, position: document.position };
                                  if (document.path.endsWith(".kt")) {
                                    const contentSha256 = await kotlinSavedContentSha256(document.text);
                                    if (!current()) return;
                                    openJavaExecution();
                                    await javaExecution.entryPoints.discoverKotlin({
                                      ...request, contentSha256,
                                      withSelection: withSelection && (launch =>
                                        withSelection(selectionIsCurrent => launch(() => selectionIsCurrent() && documentIsCurrent()))),
                                    });
                                  } else {
                                    openJavaExecution();
                                    await javaExecution.entryPoints.discover(request);
                                  }
                                },
                                testAtCursor: activeLanguage === "kotlin" && kotlinTestAtCursor ? {
                                  debugAvailable: javaExecution.capabilities?.debugTests === true &&
                                    (!kotlinFailsafeAtCursor || javaExecution.capabilities?.debugIntegrationTests === true),
                                  coverageAvailable: kotlinTestExecution.canStart(kotlinFailsafeAtCursor
                                    ? "integration-coverage" : "coverage"),
                                  run: async (document, isCurrent, operation = "run") => {
                                    const position = document.position;
                                    if (!position || !isCurrent()) return;
                                    const state = editorStore.getState();
                                    const tab = state.tabs.find(item => item.filePath === document.path);
                                    if (!tab || tab.isDirty || state.contents[document.path] !== document.text)
                                      throw new Error("Save the Kotlin test file before starting the selected test.");
                                    const compilerIsCurrent = kotlinReads.captureCompiler();
                                    const contentSha256 = await kotlinSavedContentSha256(document.text);
                                    const current = () => {
                                      const scope = workspace.getContext();
                                      const editor = editorStore.getState();
                                      const selected = editor.tabs.find(item => item.filePath === document.path);
                                      return isCurrent() && compilerIsCurrent() && currentKotlinTestSourceRuntime.current === kotlinTestSourceRuntime &&
                                        !scope.isSwitching && !scope.isMetadataLoading && scope.workspaceId === workspaceInfo.id &&
                                        scope.generation === workspace.generation &&
                                        editor.activeFilePath === document.path && !!selected && !selected.isDirty &&
                                        editor.contents[document.path] === document.text;
                                    };
                                    if (!current()) return;
                                    openJavaExecution();
                                    const launchOperation = kotlinFailsafeAtCursor ? ({
                                      run: "integration-test", debug: "debug-integration-test", coverage: "integration-coverage",
                                    } as const)[operation] : ({ run: "test", debug: "debug-test", coverage: "coverage" } as const)[operation];
                                    await javaExecution.start(launchOperation, false, {
                                      isCurrent: current,
                                      verifySaved: async () => {
                                        if (!await matchesSavedNavigationFile(document.path, document.text))
                                          throw new Error("The Kotlin test changed on disk. Reload it and select the test again.");
                                      },
                                      resolve: async selection => {
                                        const requestId = `kotlin-test-at-cursor-${++kotlinTestLaunchSequence.current}`;
                                        const result = await runKotlinQuery(() => readKotlinTestSource({
                                          workspaceId: workspaceInfo.id, workspaceGeneration: workspace.generation,
                                          requestId, ...selection,
                                          sourceSelection: { path: document.path, contentSha256, position },
                                        }), current);
                                        if (!result || result.requestId !== requestId || result.status !== "ready" ||
                                            !result.testIdentity || result.location.path !== document.path || result.location.savedText !== document.text)
                                          throw new Error("Select a verified JUnit test method in the saved Kotlin editor.");
                                        return `${result.testIdentity.className}#${result.testIdentity.methodName}`;
                                      },
                                    });
                                  },
                                } : undefined,
                              }
                            : undefined
                        }
                        javaCoverage={activeJavaCoverage}
                        onCreateNewFile={fileExplorer.createFile}
                        createFileTargetLabel={
                          refactorKitImport.selectedDirectoryPath ?? "Workspace root"
                        }
                      />
                    </div>
                  ) : null}
                  {documentViewMode !== "editor-only" &&
                  documentNavigation.preview.isVisible &&
                  documentNavigation.preview.filePath ? (
                    <div className="document-split-pane__preview">
                      <DocumentPreviewPanel
                        content={activeContent}
                        kind={documentNavigation.preview.kind}
                        filePath={documentNavigation.preview.filePath}
                        onClose={documentNavigation.closeDisplayedPreview}
                      />
                    </div>
                  ) : null}
                </div>
              </section>
            </div>
          }
          bottomContent={
            <BottomPanel tabs={bottomTabs} onTabActivate={shell.activateBottomTab}>
              {shell.activeBottomTab === "terminal" ? (
                <WorkspaceTerminalPanel
                  controller={terminal.controller}
                  state={terminal.state}
                  directoryRequest={
                    terminalDirectoryRequest?.workspaceId === workspace.currentWorkspaceId &&
                    terminalDirectoryRequest.generation === workspace.generation
                      ? terminalDirectoryRequest
                      : undefined
                  }
                />
              ) : shell.activeBottomTab === "http-client" ? (
                <HttpClientFeature
                  port={httpClientAdapter}
                  activeDocument={!libraryDocument && activeFilePath && /\.(http|rest)$/iu.test(activeFilePath)
                    ? { path: activeFilePath, text: activeContent } : null}
                  getActiveDocument={() => {
                    const current = editorStore.getState();
                    const path = current.activeFilePath;
                    return path && /\.(http|rest)$/iu.test(path)
                      ? { path, text: current.contents[path] ?? "" } : null;
                  }}
                  workspaceId={javaWorkspaceId}
                  generation={javaWorkspaceGeneration}
                />
              ) : shell.activeBottomTab !== "database" ? (
                <ProblemsPanel
                  items={problemItems}
                  notice={diagnosticUnavailableMessage}
                  emptyMessage={activeLanguage === "java" && javaCompilerDiagnostics.message && !javaCompilerDiagnostics.result
                    ? javaCompilerDiagnostics.message : "No problems detected in this project."}
                  onNavigateProblem={item => { void problemNavigation.navigate(item); }}
                />
              ) : null}
              <div className={shell.activeBottomTab === "database" ? "contents" : "hidden"}>
                <DatabaseWorkbench catalog={databaseProviderCatalog} views={{ jdbc: <JavaDatabaseFeature
                  port={javaDatabaseAdapter}
                  workspaceId={javaWorkspaceId}
                  generation={javaWorkspaceGeneration}
                  jdkHome={javaProjectContext.settings.sdkHome}
                  workspaceSwitching={workspaceSwitching}
                  onTransitionBlockReason={onDatabaseTransitionBlockReason}
                />, "local-key-value": <LocalKeyBrowser port={localKeyValueAdapter}
                  workspaceId={javaWorkspaceId} generation={javaWorkspaceGeneration}
                  workspaceSwitching={workspaceSwitching} /> }} />
              </div>
            </BottomPanel>
          }
        />
      </div>
      <CommandPalette
        commands={commandPaletteCommands}
        onClose={() => setCommandPaletteOpen(false)}
        onOpen={() => setCommandPaletteOpen(true)}
        open={commandPaletteOpen}
      />
      {kotlinEditReview?.isCurrent() && (
        <KotlinEditDialog
          key={kotlinEditReview.id}
          path={kotlinEditReview.path}
          title={kotlinEditReview.title}
          operation={kotlinEditReview.operation}
          publicJvmRename={refactorKitStatus.capabilities?.methods?.some(method =>
            method.name === "refactor.preview" && method.requiresProject && !method.writesWorkspace &&
            (method.features?.kotlinSavedPublicJvmFunctionCursorRename === true ||
              method.features?.kotlinSavedPublicJvmMemberFunctionCursorRename === true ||
              method.features?.kotlinSavedPublicJvmExtensionFunctionCursorRename === true ||
              method.features?.kotlinSavedPublicJvmTypeCursorRename === true ||
              method.features?.kotlinSavedPublicJvmPropertyCursorRename === true ||
              method.features?.kotlinSavedDownstreamPublicJvmPropertyCursorRename === true))}
          publicJvmReturnChange={refactorKitStatus.capabilities?.methods?.some(method =>
            method.name === "refactor.preview" && method.requiresProject && !method.writesWorkspace &&
            method.features?.kotlinSavedPublicJvmReturnTypeJavaCallers === true)}
          publicJvmCheckedReturnChange={refactorKitStatus.capabilities?.methods?.some(method =>
            method.name === "refactor.preview" && method.requiresProject && !method.writesWorkspace &&
            method.features?.kotlinSavedPublicJvmChangeLongToIntReturnType === true)}
          checkedReturnType={kotlinCheckedReturnTypeOffered(refactorKitStatus.capabilities?.methods)}
          loadParameters={kotlinEditReview.loadParameters}
          preview={kotlinEditReview.preview}
          apply={kotlinEditReview.apply}
          openCompilerSettings={openKotlinCompilerSettings}
          openFormatterSettings={openKotlinFormatterSettings}
          openJavaProject={openJavaProject}
          onClose={() => {
            kotlinEditSequence.current += 1;
            setKotlinEditReview(undefined);
          }}
        />
      )}
      <WorkspaceFileQuickOpenDialog
        enabled={Boolean(workspaceInfo && !isWorkspaceLoading && !switchingWorkspaceId)}
        onClose={() => setWorkspaceFileQuickOpen(false)}
        onOpen={() => setWorkspaceFileQuickOpen(true)}
        onOpenFile={openWorkspaceQuickOpenFile}
        open={workspaceFileQuickOpen}
        search={searchWorkspaceFiles}
        workspaceGeneration={workspace.generation}
      />
      <SearchEverywhereDialog
        commands={commandPaletteCommands}
        enabled={Boolean(workspaceInfo && !isWorkspaceLoading && !switchingWorkspaceId)}
        javaSymbolSearchAvailable={Boolean(javaLanguage.capabilities.workspaceSymbols)}
        kotlinSymbols={searchEverywhereKotlinSymbols}
        onClose={() => setSearchEverywhereOpen(false)}
        onNavigate={navigateSearchEverywhereResult}
        onOpen={openSearchEverywhere}
        onOpenFile={openWorkspaceQuickOpenFile}
        open={searchEverywhereOpen}
        searchFiles={searchWorkspaceFiles}
        searchJavaSymbols={searchJavaWorkspaceSymbols}
        searchProjectText={searchProjectTextEverywhere}
        workspaceGeneration={workspace.generation}
      />
      {projectFoundryController.isOpen ? (
        <Xcom2ProjectFoundryDialog
          sourceRepository={projectFoundryController.sourceRepository}
          destinationParent={projectFoundryController.destinationParent}
          modId={projectFoundryController.modId}
          finalProjectLocation={projectFoundryController.finalProjectLocation}
          viewState={projectFoundryController.viewState}
          creationState={projectFoundryController.creationState}
          onSelectSourceRepository={projectFoundryController.selectSourceRepository}
          onSelectDestinationParent={projectFoundryController.selectDestinationParent}
          onModIdChange={projectFoundryController.setModId}
          onPreview={projectFoundryController.preview}
          onCreateProject={projectFoundryController.apply}
          onCancel={projectFoundryController.cancel}
        />
      ) : null}
      {refactorKitImport.dialog ? (
        <ExternalJavaImportPreviewDialog
          status={refactorKitImport.dialog.status}
          selectedTargetDirectory={refactorKitImport.dialog.targetDirectory}
          plan={refactorKitImport.dialog.plan}
          result={refactorKitImport.dialog.result}
          unavailableReason={
            refactorKitImport.dialog.status === "unavailable"
              ? REFACTOR_KIT_IMPORT_UNAVAILABLE
              : undefined
          }
          errorMessage={refactorKitImport.dialog.message}
          onCancel={refactorKitImport.cancel}
          onApply={(plan) => {
            void refactorKitImport.applyDisplayedPlan(plan);
          }}
        />
      ) : null}
      {javaRefactoring.dialog ? (
        <JavaRefactoringPreviewDialog
          dialog={javaRefactoring.dialog}
          capabilities={refactorKitStatus.capabilities}
          projectContext={javaProjectContext.context}
          projectPath={javaProjectContext.settings.projectPath}
          searchJavaTypes={javaLanguage.searchWorkspaceSymbols}
          searchCleanupFiles={searchWorkspaceFiles}
          workspaceGeneration={workspace.generation}
          availableOperations={javaRefactoringAvailabilityForDialog.preview}
          applicableOperations={javaRefactoringAvailabilityForDialog.apply}
          applyAuthorityAvailable={Boolean(
            javaRefactoring.dialog.plan?.editorPreview
              ? javaRefactoring.dialog.plan.editorPreview.mutationMode === "durable-editor-owned" &&
                  javaEditorMutationOffered(
                    refactorKitStatus.capabilities,
                    javaRefactoring.dialog.operation,
                  )
              : javaRefactoring.dialog.selection?.projectContext
                ? javaContextRefactoringOffered(
                    refactorKitStatus.capabilities,
                    javaRefactoring.dialog.operation,
                    "apply",
                  )
                : refactorKitStatus.capabilities?.generalRefactoring?.supported &&
                  refactorKitStatus.capabilities.generalRefactoring.apply &&
                  refactorKitStatus.capabilities.generalRefactoring.operations.includes(
                    javaRefactoring.dialog.operation,
                  ) &&
                  javaRefactoringMutationAuthorized(
                    refactorKitStatus.capabilities,
                    javaRefactoring.dialog.operation,
                  ),
          )}
          rollbackAdvertised={Boolean(
            javaRefactoring.dialog.selection?.projectContext
              ? javaContextRefactoringOffered(
                  refactorKitStatus.capabilities,
                  javaRefactoring.dialog.operation,
                  "rollback",
                ) && javaRefactoring.dialog.result?.appliedSnapshotHash
              : refactorKitStatus.capabilities?.generalRefactoring?.rollback,
          )}
          onSetOperation={javaRefactoring.setOperation}
          onSetTarget={javaRefactoring.setTarget}
          onSetChangeIntent={javaRefactoring.setChangeIntent}
          onPreview={() => {
            void javaRefactoring.preview();
          }}
          onOpenReference={(plan, location) => {
            void javaRefactoring.openPreviewReference(plan, location, (reference, isCurrent) =>
              navigateJavaReference(reference, isCurrent, true),
            );
          }}
          onApply={(plan) => {
            void javaRefactoring.applyDisplayedPlan(plan);
          }}
          onRollback={(result) => {
            void javaRefactoring.rollback(result);
          }}
          onUndoEditor={() => {
            void javaRefactoring.undoEditorTransaction();
          }}
          onRecoverEditor={() => {
            void javaRefactoring.recoverEditorTransaction();
          }}
          onDiscard={javaRefactoring.discardDisplayedPlan}
          onCancel={javaRefactoring.cancel}
        />
      ) : null}
      {javaLspIntent ? (
        <JavaLspRefactoringDialog
          intent={javaLspIntent}
          authority={{
            workspaceId: workspace.currentWorkspaceId ?? javaFileActions?.context.workspaceId ?? "",
            generation: workspace.generation,
            projectPath: javaProjectContext.settings.projectPath,
            sdkHome: javaProjectContext.settings.sdkHome,
          }}
          port={javaLspRefactoringAdapter}
          editor={editorViewModel}
          getContext={() => ({
            ...workspace.getContext(),
            projectPath: javaProjectPathRef.current,
          })}
          onCancel={() => setJavaLspIntent(null)}
          onApplied={() => setJavaLspIntent(null)}
        />
      ) : null}
      {javaTransactionRecovery.state && (
        <JavaTransactionRecoveryDialog
          state={javaTransactionRecovery.state}
          onRefresh={() => {
            void javaTransactionRecovery.refresh();
          }}
          onReview={(entry) => {
            void javaTransactionRecovery.review(entry);
          }}
          onRestore={() => {
            void javaTransactionRecovery.restore();
          }}
          onClose={javaTransactionRecovery.close}
        />
      )}
      <SettingsPanel
        isOpen={settings.isOpen}
        requestedSection={settings.requestedSection}
        languageSettingsExtension={<>
          <RefactorKitRuntimeSettings read={readRefactorKitRuntimePreference} save={saveRefactorKitRuntimePreference} />
          <KotlinCompilerSettingsPanel read={readKotlinCompilerSettings}
          discover={discoverKotlinCompiler}
          projectMavenRepository={javaProjectContext.settings.mavenRepository}
          projectGradleUserHome={javaProjectContext.settings.gradle?.userHome}
          focusCompiler={settings.requestedSection === "java" && !focusKotlinFormatter}
          focusFormatter={settings.requestedSection === "java" && focusKotlinFormatter}
          save={saveKotlinCompilerSettings} onChanged={onKotlinCompilerChanged} />
        </>}
        aiAgentSettings={aiAgentSettings}
        aiAgentStatus={aiAgentStatus}
        workspaceInfo={workspaceInfo}
        workspaceEditorPreferences={workspaceEditorPreferences.preferences}
        workspaceEditorPreferencesError={workspaceEditorPreferences.error}
        workspaceRegistry={workspaceRegistry}
        workspaceError={workspaceError}
        xcom2ModuleConfigurationDiagnosticPresentation={
          xcom2ModuleConfigurationDiagnosticPresentation
        }
        isXcom2ModuleConfigurationChecking={xcom2ModuleActivation.isScanning}
        javaLanguageServiceStatus={displayedLanguageServiceStatus}
        isJavaLanguageServiceRefreshing={javaLanguage.refreshing}
        javaLanguageServerRuntimeJdkHome={javaLanguageServerRuntimePreference.serverJdkHome}
        javaLanguageServerRuntimePreferenceError={javaLanguageServerRuntimePreference.error}
        javaRefactorKitStatus={refactorKitStatus.status}
        javaRefactorKitCapabilities={refactorKitStatus.capabilities}
        isJavaRefactorKitChecking={refactorKitStatus.isChecking}
        javaRefactorKitError={refactorKitStatus.error}
        languageToolingDiagnostics={refactorKitDiagnostics.presentation}
        xcom2SetupSnapshot={xcom2SetupSnapshot}
        xcom2SetupPlan={xcom2SetupPlan}
        isXcom2SetupLoading={isXcom2SetupLoading}
        xcom2SetupError={xcom2SetupError}
        isXcom2SetupStale={isXcom2SetupStale}
        xcom2SetupTransaction={xcom2SetupTransaction}
        xcom2SetupTransactions={xcom2SetupTransactions}
        isXcom2SetupTransactionLoading={isXcom2SetupTransactionLoading}
        xcom2SetupTransactionError={xcom2SetupTransactionError}
        xcom2SetupTransactionProgressEvent={xcom2SetupTransactionProgressEvent}
        onClose={settings.close}
        onRefreshStatus={handleRefreshAiAgentStatus}
        onRefreshWorkspace={handleRefreshWorkspace}
        onSaveJavaLanguageServerRuntimeJdkHome={javaLanguageServerRuntimePreference.save}
        onChangeWorkspaceEditorPreferences={workspaceEditorPreferences.save}
        onSelectWorkspaceFormatterProfile={() =>
          workspaceInfo
            ? javaProjectPathPickerAdapter.selectWorkspaceXmlFile(workspaceInfo.rootPath)
            : Promise.resolve(null)
        }
        onListWorkspaceFormatterProfiles={async (path) => {
          const started = workspace.getContext();
          if (!started.workspaceId || started.isSwitching || started.isMetadataLoading)
            throw new Error("Select a workspace before reading formatter profiles.");
          const names = await javaProjectPathPickerAdapter.listFormatterProfiles(started.workspaceId, path);
          const current = workspace.getContext();
          if (current.workspaceId !== started.workspaceId || current.generation !== started.generation || current.isSwitching)
            throw new Error("The workspace changed while reading formatter profiles.");
          return names;
        }}
        onOpenWorkspaceFormatterProfile={async (path) => {
          const startedWorkspace = workspace.getContext();
          const configuredProfile = workspaceEditorPreferences.preferences.javaFormatterProfile;
          if (
            !workspaceInfo ||
            !configuredProfile ||
            configuredProfile.path !== path ||
            startedWorkspace.workspaceId !== workspaceInfo.id ||
            startedWorkspace.isSwitching ||
            startedWorkspace.isMetadataLoading
          )
            throw new Error(
              "The selected Java formatter profile is not available in the active workspace.",
            );
          const name = path.split("/").pop() ?? path;
          await desktopEditorController.openFileProgrammatically(
            { id: path, path, name, type: "file" },
            true,
          );
          const currentWorkspace = workspace.getContext();
          if (
            currentWorkspace.workspaceId !== startedWorkspace.workspaceId ||
            currentWorkspace.generation !== startedWorkspace.generation
          )
            throw new Error("The workspace changed while the Java formatter profile was opening.");
        }}
        onSwitchWorkspace={handleSwitchWorkspace}
        onStartJavaLanguageService={javaLanguage.start}
        onStopJavaLanguageService={javaLanguage.stop}
        onRestartJavaLanguageService={javaLanguage.restart}
        onRefreshJavaLanguageService={javaLanguage.refresh}
        onRefreshJavaRefactorKit={refactorKitStatus.refresh}
        onRequestLanguageToolingDiagnostics={refactorKitDiagnostics.request}
        onRefreshXcom2Setup={handleRefreshXcom2Setup}
        onPlanXcom2Setup={handlePlanXcom2Setup}
        onPrepareXcom2Setup={handlePrepareXcom2Setup}
        onApplyXcom2Setup={handleApplyXcom2Setup}
        onCancelXcom2Setup={handleCancelXcom2Setup}
        onRollbackXcom2Setup={handleRollbackXcom2Setup}
        onRecoverXcom2Setup={handleRecoverXcom2Setup}
        onRefreshXcom2SetupHistory={loadXcom2SetupTransactions}
        onSaveAiAgentSettings={handleSaveAiAgentSettings}
        onInstallPiAgent={handleInstallPiAgent}
      />
    </div>
  );
}
