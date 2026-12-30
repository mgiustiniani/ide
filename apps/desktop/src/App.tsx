import { openSavedBlameLocation } from "./features/git-workspace/openSavedBlameLocation";
import type { EditorPoint } from "@ide/contracts";
import { isNormalizedWorkspaceRelativePath } from "@ide/web-core/editor-open-coordinator";
import { useProblemNavigation } from "./features/document/useProblemNavigation";
// ---------------------------------------------------------------------------
// apps/desktop/src/App.tsx
// Desktop app shell for the IDE. Creates store instances, view models,
// and Tauri adapters; wires them together; renders PanelLayout with
// FileTree, Editor, and Terminal.
// ---------------------------------------------------------------------------

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  KotlinDraftAssist,
  ManagedLanguageEditorAssist,
  PanelLayoutActivity,
  PanelLayoutActivityContribution,
  ProblemItem,
} from "@ide/ui";
import {
  collectEnterpriseUnsavedOverlays,
  collectManagedUnsavedOverlays,
  listDirtyEnterpriseFiles,
} from "./features/refactorkit/managedLanguageOverlays";
import { applyDraftRefactoringPreviewToOpenBuffers } from "./features/refactorkit/applyDraftPreviewEdits";
import { EnterpriseJvmPanel } from "./features/enterprise-jvm/EnterpriseJvmPanel";
import type { HttpPresetRequest } from "./features/http-client/HttpClientPanel";

// ── Contracts ────────────────────────────────────────────────────────────
import {
  nextDocumentViewMode,
  javaMoveClassTargetModuleSelectionOffered,
  KotlinFormatterSettingsRequiredError,
  type JavaNavigationLocation,
  type JavaNavigationRequest,
  type JavaNavigationResult,
  type JavaReferenceLocation,
  type KotlinEditPreview,
  type KotlinDraftResult,
  type LanguageRange,
  type JavaRenameDocumentEdits,
  type JavaEditorWorkspaceEdit,
  type JavaWorkspaceSymbol,
  type RefactorKitAffectedFile,
  type JavaSavedSourceRecoveryRequest,
  type RefactorKitStatus,
  type JavaCompilerDiagnostic,
  type JavaProjectContextAuthority,
  type LanguageChangeSignatureParamInput,
  type ManagedRefactorLanguageId,
} from "@ide/contracts";

// ── Store creation ──────────────────────────────────────────────────────
import { createFileTreeStore } from "@ide/web-core/state";
import { createEditorStore } from "@ide/web-core/state";
import { mapXcom2ModuleConfigurationDiagnosticPresentation } from "@ide/web-core";

// ── View models ─────────────────────────────────────────────────────────
import { FileTreeViewModel } from "@ide/web-core/view-models";
import { EditorViewModel } from "@ide/web-core/view-models";

// ── Adapters ─────────────────────────────────────────────────────────────
// Tauri adapter factory (desktop-only bridge to Rust commands).
import { createTauriAdapters } from "./adapters";
import { TauriEditorOpenRangeAdapter,
  discoverKotlinCompiler, readKotlinCompilerSettings, readKotlinStyleRevisions, saveKotlinCompilerSettings,
  readRefactorKitRuntimePreference, saveRefactorKitRuntimePreference,
  readKotlinDefinition, readKotlinTypeDefinition, readKotlinDraftDefinition, readKotlinDraftTypeDefinition, readKotlinTestSource, readKotlinDiagnostics, readKotlinDraft, readKotlinDraftDiagnostics, readKotlinStructure, readKotlinScriptDraftOutline, readKotlinScriptParameterHints, readKotlinDraftOutline } from "@ide/tauri-adapters";
import { TauriJavaExecutionAdapter } from "@ide/tauri-adapters/java-execution-tauri";
import { TauriJavaNavigationAdapter } from "@ide/tauri-adapters/java-navigation-tauri";
import { TauriJavaEditorDiagnosticsAdapter } from "@ide/tauri-adapters/java-editor-diagnostics-tauri";
import { TauriJavaDependencySourceAdapter } from "@ide/tauri-adapters/java-dependency-source-tauri";
import { TauriJavaPlatformSourceAdapter } from "@ide/tauri-adapters/java-platform-source-tauri";
import { TauriJavaProjectDeclarationAdapter } from "@ide/tauri-adapters/java-project-declaration-tauri";
import { TauriJavaProjectContextAdapter } from "@ide/tauri-adapters/java-project-context-tauri";
import { TauriJavaEntryPointAdapter } from "@ide/tauri-adapters/java-entry-point-tauri";
import { TauriJavaSavedSymbolsAdapter } from "@ide/tauri-adapters/java-saved-symbols-tauri";
import { SavedJavaSymbolsDialog } from "./features/java/SavedJavaSymbolsDialog";
import { useSavedJavaSymbolSearch } from "./features/java/useSavedJavaSymbolSearch";
import { javaMoveClassSourceSelection } from "./features/refactorkit-java/javaMoveClassTargetModules";
import { TauriJavaProjectPathPickerAdapter } from "@ide/tauri-adapters/java-project-path-picker-tauri";
import { TauriJavaProjectScaffoldAdapter } from "@ide/tauri-adapters/java-project-scaffold-tauri";
import { TauriJavaProjectTextSearchAdapter } from "@ide/tauri-adapters/java-project-text-search-tauri";
import { useJavaNavigationController } from "./features/java/useJavaNavigationController";
import { useJavaLanguageServiceNavigation } from "./features/java/useJavaLanguageServiceNavigation";
import { resolveJavaNavigationCapabilities } from "./features/java/javaNavigationCapabilities";
import { javaPositionQueryFeatures, resolveJavaEditorAssistanceCapabilities } from "./features/java/javaPositionQueryCapabilities";
import { JavaSignatureNotice } from "./features/java/JavaSignatureNotice";
import { useJavaEditorAssistance } from "./features/java/useJavaEditorAssistance";
import { JavaStaticCompletionNotice } from "./features/java/JavaStaticCompletionNotice";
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
import { structureActivity } from "./features/document-structure/structureActivity";
import { managedLanguageStructureView } from "./features/document-structure/ManagedLanguageStructurePanel";
import { readWebStructureDocument } from "./features/document-structure/webStructureDocument";
import { javaStructureView, kotlinStructureView } from "./composition/desktopJvmStructure";
import { webStructureView } from "./composition/desktopWebStructure";
import { KotlinWorkspaceSymbolsPanel } from "./features/kotlin-structure/KotlinWorkspaceSymbolsPanel";
import { kotlinToolchainRecovery, type KotlinToolchainRecovery } from "./features/kotlin-structure/KotlinToolchainRecovery";
import { discoverKotlinEntryPoints, searchKotlinWorkspaceSymbols } from "@ide/tauri-adapters";
import type { KotlinWorkspaceSymbol } from "@ide/contracts";
import { kotlinUsageFilters, kotlinUsageHighlights, matchesKotlinUsageFilter, withKotlinSearchExcerpts,
  type KotlinSearchLocation, type KotlinSearchResults, type KotlinUsageFilter } from "./features/kotlin-structure/KotlinSearchResultLink";
import { kotlinSearchLabels, readDraftKotlinCursorSearch, readSavedKotlinCursorSearch,
  type KotlinSearchKind } from "./features/kotlin-structure/kotlinCursorSearch";
import { describeKotlinDrafts } from "./features/kotlin-structure/kotlinCursorSearchPresentation";
import { KotlinSearchPanel, type KotlinNavigationRecovery } from "./features/kotlin-structure/KotlinSearchPanel";
import { useKotlinUsageNavigation } from "./features/kotlin-structure/useKotlinUsageNavigation";
import { gradleKotlinProjectDefinition, gradleKotlinProjectUsages } from "./features/kotlin-structure/gradleKotlinBuildScript";
import { matchesJvmDraftBases, matchesSavedSource } from "./features/editor/savedSource";
import { kotlinSavedContentSha256, matchesKotlinSavedDigest } from "./features/kotlin-structure/kotlinSavedSource";
import { KotlinCompilerSettingsPanel } from "./features/kotlin-structure/KotlinCompilerSettingsPanel";
import { RefactorKitRuntimeSettings } from "./features/refactorkit/RefactorKitRuntimeSettings";
import { kotlinBuildDraftMessage, kotlinDraftOverlayDocuments, noKotlinDraftCompanions, readWhileKotlinEditorCurrent, sameKotlinDraftCompanions, type KotlinDraftBuffer } from "./features/kotlin-structure/kotlinDraftOverlay";
import { captureKotlinStyleInputs, kotlinStyleDraftMessage, recordKotlinStyleChanges } from "./features/kotlin-structure/kotlinStyleInputs";
import { isStandaloneKotlinScript, readKotlinDraftCompanions as captureKotlinCompanions,
  readKotlinEditorDocument } from "./features/kotlin-structure/kotlinEditorDocument";
import { useJvmBuildInputAuthority } from "./features/useJvmBuildInputAuthority";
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
import { useEditorCloseGuard, destroyCurrentDesktopWindow } from "./features/editor/useEditorCloseGuard";
import { WindowCloseConfirmDialog } from "./features/editor/WindowCloseConfirmDialog";
import { useEditorDiskComparisonController } from "./features/editor/useEditorDiskComparisonController";
import { EditorDiskComparisonDialog } from "./features/editor/EditorDiskComparisonDialog";
import { KotlinEditDialog } from "./features/kotlin/KotlinEditDialog";
import { kotlinReviewLabels } from "./features/kotlin/kotlinReviewLabels";
import type { KotlinEditTarget } from "./features/kotlin/kotlinSavedReview";
import { useKotlinSavedReviewController } from "./features/kotlin/useKotlinSavedReviewController";
import { kotlinSavedReviewProvider } from "./composition/kotlinSavedReviewProvider";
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
import { DesktopToolWindows } from "./features/shell/DesktopToolWindows";
import { desktopBottomTools } from "./composition/desktopBottomTools";
import {
  DesktopWorkbenchLayout,
  revealWorkbenchPanel,
  useDesktopPanelControls,
} from "./features/shell/DesktopWorkbenchLayout";
import { KeymapSettings } from "./features/keymap/KeymapSettings";
import { UpdatesSettings } from "./features/self-upgrade/UpdatesSettings";
import { LocalDiscoverySettings } from "./features/local-discovery/LocalDiscoverySettings";
import { useWorkspaceEditorSession } from "./features/editor/useWorkspaceEditorSession";
import {
  TauriDapDebuggerAdapter,
  TauriEditorSessionAdapter,
  TauriLocalDiscoveryAdapter,
  TauriPolyglotExecutionAdapter,
  TauriPolyglotProjectScaffoldAdapter,
  TauriSelfUpgradeAdapter,
} from "@ide/tauri-adapters";
import {
  preferredDapAdapterForFile,
  preferredPolyglotToolchainForFile,
  type PolyglotProjectScaffoldResult,
} from "@ide/contracts";
import { DapDebuggerPanel } from "./features/dap-debugger/DapDebuggerPanel";
import { useDapDebuggerController } from "./features/dap-debugger/useDapDebuggerController";
import { PolyglotExecutionPanel } from "./features/polyglot-execution/PolyglotExecutionPanel";
import { usePolyglotExecutionController } from "./features/polyglot-execution/usePolyglotExecutionController";
import { useKeymapPreference } from "./features/keymap/useKeymapPreference";
import { useWorkbenchShortcuts } from "./features/keymap/useWorkbenchShortcuts";
import { shortcutLabel } from "./features/keymap/workbenchKeymap";
import { DesktopWorkbenchHeader } from "./features/shell/DesktopWorkbenchHeader";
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
import { AgentWorkbenchFeature } from "./composition/AgentWorkbenchFeature";
import { desktopToolActivities } from "./features/shell/desktopToolActivities";
import { useDetachedAgentNavigation } from "./features/pi-workspace-agent/useDetachedAgentNavigation";
import { TauriDetachedAgentNavigationAdapter } from "@ide/tauri-adapters/detached-agent-navigation-tauri";
import {
  REFACTOR_KIT_IMPORT_UNAVAILABLE,
  useRefactorKitImportController,
} from "./features/refactorkit-import/useRefactorKitImportController";
import {
  JAVA_REFACTORING_STALE_CONTEXT,
  useJavaRefactoringController,
} from "./features/refactorkit-java/useJavaRefactoringController";
import { useJavaFileActions } from "./features/refactorkit-java/useJavaFileActions";
import { javaLspProjectRecoveryCommands } from "./features/refactorkit-java/javaFileActionAdmission";
import { JavaRefactoringReview } from "./features/refactorkit-java/JavaRefactoringReview";
import { JavaLspRefactoringDialog } from "./features/refactorkit-java/JavaLspRefactoringDialog";
import { useJavaLspReviewController } from "./features/refactorkit-java/useJavaLspReviewController";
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
import { WorkspaceSymbolSearchActivity } from "./features/refactorkit-symbol-navigation/WorkspaceSymbolSearchActivity";
import { useSavedCSymbolQueries } from "./features/refactorkit-symbol-navigation/useSavedCSymbolQueries";
import { captureSavedCCursor, cCursorCommands, hasUnsavedCInputs } from "./features/refactorkit-symbol-navigation/cEditorCursorNavigation";
import { supportsSavedCCursorNavigation, supportsSavedCRenamePreview, supportsSavedCSymbolOperation } from "@ide/contracts";
import { useSavedCRename } from "./features/refactorkit-c/useSavedCRename";
import { CRenameReviewDialog } from "./features/refactorkit-c/CRenameReviewDialog";
import {
  RefactorHubDialog,
  detectRefactorHubLanguage,
  type RefactorHubInitialAction,
} from "./features/refactorkit/RefactorHubDialog";
import {
  managedLanguageDisplayName,
  managedLanguageForFile,
  supportsManagedFormat,
  supportsManagedRename,
  useMultiLanguageDiagnosticsController,
} from "./features/refactorkit/useMultiLanguageDiagnosticsController";
import { LanguageLocationsDialog } from "./features/refactorkit/LanguageLocationsDialog";
import {
  supportsManagedNavigation,
  useMultiLanguageNavigationController,
} from "./features/refactorkit/useMultiLanguageNavigationController";
import { GoToLineDialog } from "./features/editor/GoToLineDialog";
import { useJavaProjectModelController } from "./features/refactorkit-java-project-model/useJavaProjectModelController";
import { JavaProjectModelPanel } from "./features/refactorkit-java-project-model/JavaProjectModelPanel";
import type { MavenModuleRenameTransaction } from "./features/refactorkit-java-project-model/MavenModuleRenamePreview";
import { javaPackageMoveCommandForActiveFile } from "./features/refactorkit-java-project-model/javaPackageMoveCommand";
import { javaClassMoveCommandsForActiveFile } from "./features/refactorkit-java-project-model/javaClassMoveCommands";
import { projectSyncNotice, useJavaProjectContextController } from "./features/refactorkit-java-project-model/useJavaProjectContextController";
import { javaProjectContextCommands } from "./features/refactorkit-java-project-model/javaProjectContextCommands";
import { useJavaProjectRefactoringActions } from "./features/refactorkit-java-project-model/useJavaProjectRefactoringActions";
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
import { SearchEverywhereDialog } from "./features/workspace/SearchEverywhereDialog";
import {
  javaSymbolSource,
  managedLanguageSymbolSource,
  projectTextSource,
  workspaceFileSource,
  type SearchEverywhereTarget,
} from "./features/workspace/workbenchSearchSources";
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
import { CommandPalette, Icon, InlineBanner, javaReviewPaletteCommands, type CommandPaletteCommand } from "@ide/ui";
import { LeftSidebar } from "@ide/ui";
import { FileTree } from "@ide/ui";
import { WorkspaceExplorer } from "@ide/ui";
import { RecentWorkspacesDialog } from "./features/workspace/RecentWorkspacesDialog";
import { useWorkspaceEntryController } from "./features/workspace/useWorkspaceEntryController";
import { WorkspaceWelcome } from "./features/workspace/WorkspaceWelcome";
import { WorkspaceProjectCreation } from "./features/workspace/WorkspaceProjectCreation";
import { RepositoryCloneDialog } from "./features/workspace/RepositoryCloneDialog";
import {
  Editor,
  type EditorCursorCommand,
  type EditorSelectionSpan,
  type JavaEditorKotlinRenameActions,
  type JavaKotlinReviewKind,
} from "@ide/ui";
import { DocumentPreviewPanel } from "@ide/ui";
import { TauriHttpClientAdapter } from "@ide/tauri-adapters/http-client-tauri";
import { createDatabaseTransitionGuard } from "./composition/DatabaseFeature";
import { SettingsPanel } from "@ide/ui";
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
const javaSavedSymbolsPort = new TauriJavaSavedSymbolsAdapter();
const javaProjectDeclarationAdapter = new TauriJavaProjectDeclarationAdapter();
const javaProjectContextAdapter = new TauriJavaProjectContextAdapter();
const javaProjectPathPickerAdapter = new TauriJavaProjectPathPickerAdapter();
const javaProjectScaffoldAdapter = new TauriJavaProjectScaffoldAdapter();
const javaProjectTextSearchAdapter = new TauriJavaProjectTextSearchAdapter();
const httpClientAdapter = new TauriHttpClientAdapter();
const editorRecoveryAdapter = new TauriEditorRecoveryAdapter();
const polyglotExecutionAdapter = new TauriPolyglotExecutionAdapter();
const polyglotProjectScaffoldAdapter = new TauriPolyglotProjectScaffoldAdapter();
const dapDebuggerAdapter = new TauriDapDebuggerAdapter();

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

const gradleUsagesBuildInputsChanged = "Gradle build inputs changed. Evaluate Gradle before finding project usages.";
type KotlinNavigationKind = "definition" | "typeDefinition" | KotlinSearchKind;

const kotlinJavaDraftNavigationMessage = (command: string) =>
  `RefactorKit does not support ${command} for Kotlin with unsaved Java files. Save or discard the open drafts, then retry.`;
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
type KotlinScriptNavigationKind = "definition" | "document-symbols" | KotlinSearchKind;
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
export function App({ projectFoundry }: AppProps = {}): JSX.Element {
  // Subscribe to stores.
  const fileTreeState = useFileTreeState();
  const editorState = useEditorState();
  const activeCursorPosition = editorStore((state) =>
    editorState.activeFilePath
      ? (state.cursorPositions?.[editorState.activeFilePath] ?? null)
      : null,
  );
  const {
    leftSidebarVisible, layoutSaveFailed, getPanelActions, rememberPanelSize, showPanel, resetPanelLayout, explorerSections,
  } = useDesktopPanelControls();
  const { onFilesExpandedChange: setFilesExpanded, onWorkspacesExpandedChange: setWorkspacesExpanded } = explorerSections;
  const [databaseTransitionGuard] = useState(createDatabaseTransitionGuard);
  const selfUpgradeAdapter = useMemo(() => new TauriSelfUpgradeAdapter(), []);
  const localDiscoveryAdapter = useMemo(() => new TauriLocalDiscoveryAdapter(), []);
  const editorSessionAdapter = useMemo(() => new TauriEditorSessionAdapter(), []);
  const gitTransitionBlockReasonRef = useRef<string | null>(null);
  const onGitTransitionBlockReason = useCallback((reason: string | null) => { gitTransitionBlockReasonRef.current = reason; }, []);
  const workspaceCollaboratorsRef = useRef<WorkspaceControllerCollaborators | null>(null);
  const [activeActivity, setActiveActivity] = useState<PanelLayoutActivity>("explorer");
  const [agentDock, setAgentDock] = useState<{ generation: number; open: boolean }>();
  const [showCSearch, setShowCSearch] = useState(false);
  const [directoryToReveal, setDirectoryToReveal] = useState<{
    path: string; workspaceId: string; generation: number;
  } | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [refactorHubOpen, setRefactorHubOpen] = useState(false);
  const [workspaceFileQuickOpen, setWorkspaceFileQuickOpen] = useState(false);
  const [searchEverywhereOpen, setSearchEverywhereOpen] = useState(false);
  const [javaWorkspaceSymbolSearchFocus, setJavaWorkspaceSymbolSearchFocus] = useState(0);
  const [javaProjectTextSearchFocus, setJavaProjectTextSearchFocus] = useState(0);
  const [javaReferencesQueryFocus, setJavaReferencesQueryFocus] = useState(0);
  const [javaProjectNavigationStatus, setJavaProjectNavigationStatus] = useState<string | null>(
    null,
  );
  const [javaProjectWriting, setJavaProjectWriting] = useState(false);
  const [gitSourceWriting, setGitSourceWriting] = useState(false);
  const gitSourceWritingRef = useRef(false);
  const [documentViewMode, setDocumentViewMode] = useState<
    "split" | "preview-only" | "editor-only"
  >("split");
  const javaPositionRequestSequence = useRef(0);
  const settings = useSettingsController();
  const projectFoundryController = useXcom2ProjectFoundryController(projectFoundry);

  const openJavaWorkspaceSymbolSearch = useCallback(() => {
    revealWorkbenchPanel("leftSidebar");
    setActiveActivity("java-intelligence");
    setJavaWorkspaceSymbolSearchFocus((request) => request + 1);
  }, []);
  const openJavaProjectTextSearch = useCallback(() => {
    revealWorkbenchPanel("leftSidebar");
    setActiveActivity("java-project-model");
    setJavaProjectTextSearchFocus((request) => request + 1);
  }, []);
  const openJavaExecution = () => {
    revealWorkbenchPanel("leftSidebar");
    setActiveActivity("java-execution");
  };
  const openSearchEverywhere = useCallback(() => setSearchEverywhereOpen(true), []);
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
    isDiscoveringCapabilities: refactorKitStatus.isChecking,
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
    async (path: string, generation: number, signal?: AbortSignal) => {
      if (signal?.aborted) return;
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
        signal,
      );
      if (signal?.aborted) return;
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
  const javaGradleSettings = javaProjectContext.settings.gradle;
  const applyJavaProjectLanguageSettings = javaProjectContext.applyLanguageSettings;
  const currentWorkspaceRuntimeContext = getWorkspaceContext();
  const workspaceMetadataLoading = currentWorkspaceRuntimeContext.isMetadataLoading;
  const workspaceSwitching = currentWorkspaceRuntimeContext.isSwitching;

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

  const reconcileSavedRefactoring = useCallback(
    (changes: readonly RefactorKitAffectedFile[], isCurrent: () => boolean,
      refreshProjectModel?: () => Promise<void>, openPathsToRefresh?: readonly string[]) =>
      reconcileRefactoringEditor({
        editor: editorViewModel,
        navigation: { reconcileBufferRenames, fileClosed: desktopEditorController.fileClosed },
        getDiskContext: () => {
          const { workspaceId, generation, isSwitching, isMetadataLoading } = getWorkspaceContext();
          return workspaceId && !isSwitching && !isMetadataLoading ? { workspaceId, generation } : undefined;
        },
        documents: javaLanguage,
        fileTree: fileTreeViewModel,
        refreshProjectModel,
      }, changes, isCurrent, openPathsToRefresh),
    [desktopEditorController.fileClosed, getWorkspaceContext, javaLanguage, reconcileBufferRenames],
  );
  const refactorKitImport = useRefactorKitImportController({
    clipboard: clipboardAdapter,
    refactorKit: refactorKitAdapter,
    fileTree: fileTreeViewModel,
    workspaceId: workspace.currentWorkspaceId,
    getWorkspaceGeneration: workspace.getGeneration,
    openResultFile: (node, isCurrent) =>
      desktopEditorController.openFileProgrammatically(node, false, undefined, undefined, isCurrent),
    beginWorkspaceWrite: () => editorViewModel.beginExternalWrite(),
    reconcileRollback: (changes, isCurrent) => reconcileSavedRefactoring(changes, isCurrent, async () => {
      if (javaProjectModel.model) await javaProjectModel.refresh();
    }),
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
    reconcileChanges: (changes, isCurrent) => reconcileSavedRefactoring(changes, isCurrent, async () => {
      if (javaProjectModel.model) await javaProjectModel.refresh();
    }),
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
    registeredWorkspaces: workspaceRegistry?.workspaces ?? [],
    openWorkspaceById: handleSwitchWorkspace,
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
          const warning = await reconcileSavedRefactoring(
            paths.map(path => ({ path, change: "edit" as const, primary: false })),
            isCurrent,
          );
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

  const javaLspReview = useJavaLspReviewController({
    workspaceId: workspace.currentWorkspaceId,
    generation: workspace.generation,
    sdkHome: javaProjectContext.settings.sdkHome,
    isActivatingWorkspace: workspaceSwitching || workspaceMetadataLoading,
    getWorkspaceContext,
    projectRef: javaProjectCommandControllerRef,
    isWriting: javaWritesInProgressRef,
    port: javaLspRefactoringAdapter,
    editor: editorViewModel,
  });
  const javaLspCapabilities = javaLspReview.capabilities;
  const javaLspIntent = javaLspReview.review;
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
    reviewLsp: javaLspReview.open,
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
      reconcileSavedRefactoring(
        changes,
        isCurrent,
        async () => {
          if (currentJavaProjectModel) await refreshJavaProjectModel();
        },
        openPathsToRefresh,
      ),
    [currentJavaProjectModel, reconcileSavedRefactoring, refreshJavaProjectModel],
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
  const [terminalDirectoryRequest, setTerminalDirectoryRequest] = useState<{
    cwd: string;
    workspaceId: string;
    generation: number;
  }>();
  const fileExplorer = useFileExplorerController({
    fileTree: fileTreeViewModel,
    editor: desktopEditorController,
    getSelectedDirectoryPath: refactorKitImport.getSelectedDirectoryPath,
    getWorkspaceContext,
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
      setFilesExpanded(true);
      revealWorkbenchPanel("leftSidebar");
      setActiveActivity("explorer");
    } catch {
      if (isCurrent()) {
        setJavaProjectNavigationStatus(`Could not reveal generated source root ${path}.`);
      }
    }
  }, [getWorkspaceContext, javaProjectContext.context, setFilesExpanded]);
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
    path: string, prefix: string, allowCompanions: boolean, suffixes?: readonly string[],
  ) => captureKotlinCompanions(editorStore.getState(), editorViewModel, path, prefix, allowCompanions, suffixes), []);
  const { revision: jvmBuildInputRevision, hasBuildDrafts, captureProjectBuildInputs } =
    useJvmBuildInputAuthority(editorStore, kotlinProjectPath, javaProjectContext.context);
  const kotlinStyleInputRevisions = useRef(new Map<string, number>());
  useLayoutEffect(() => editorStore.subscribe((state, previous) => {
    recordKotlinStyleChanges(kotlinStyleInputRevisions.current, previous, state);
  }), []);
  const getProjectSyncRequirement = javaProjectContext.getProjectSyncRequirement;
  const getKotlinBuildInputBlock = useCallback((path: string) => {
    if (path.endsWith(".kts")) return;
    if (hasBuildDrafts()) return kotlinBuildDraftMessage;
    const change = projectSyncNotice(getProjectSyncRequirement());
    if (change) {
      return `${change} Synchronize the project in Java Project before using Kotlin project analysis.`;
    }
  }, [getProjectSyncRequirement, hasBuildDrafts]);
  const kotlinProjectPrefix = kotlinProjectPath === "." || !kotlinProjectPath ? "" : `${kotlinProjectPath}/`;
  const readKotlinStructureDocument = useCallback((includeJava = false, gradleSyntax = false, openPath?: string) => {
    if (libraryDocument && !openPath) return null;
    return readKotlinEditorDocument(editorStore.getState(), editorViewModel, {
      path: openPath, projectPrefix: kotlinProjectPrefix, allowCompanions: kotlinMultiDraftAvailable, includeJava,
      gradleSyntax, buildInputsRevision: jvmBuildInputRevision.current, getBuildInputBlock: getKotlinBuildInputBlock,
    });
  }, [getKotlinBuildInputBlock, jvmBuildInputRevision, kotlinMultiDraftAvailable, kotlinProjectPrefix, libraryDocument]);
  const readKotlinOutlineDocument = useCallback(
    () => readKotlinStructureDocument(mixedDraftOutline),
    [readKotlinStructureDocument, mixedDraftOutline],
  );
  const kotlinDocument = readKotlinOutlineDocument();
  const hasKotlinOutline = Boolean(kotlinDocument);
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
  const {
    kotlinEditReview, kotlinEditUndo, kotlinEditNotice, setKotlinEditNotice,
    reviewKotlinEdit, retireKotlinEditReview, getKotlinEditRevision,
  } = useKotlinSavedReviewController({
    editorStore, editorViewModel, readSavedSource: loadSavedKotlinSource,
    kotlinReads, javaWritesInProgressRef, beginJavaProjectWrite, retireJavaProjectContext, reconcileJavaProjectChanges,
    kotlinReviewRuntime, currentKotlinReviewRuntime, kotlinDefinitionSettings, currentKotlinProjectContext,
    kotlinStyleInputRevisions, runKotlinQuery, getWorkspaceContext, getKotlinProjectContextRevision,
    readKotlinStructureDocument, provider: kotlinSavedReviewProvider,
  });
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
  }, [getKotlinBuildInputBlock, getWorkspaceContext, getKotlinProjectContextRevision, javaProjectContext.settings, jvmBuildInputRevision,
    setKotlinEditNotice, kotlinReads, kotlinMultiDraftAvailable,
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
    retireKotlinEditReview();
    setKotlinCompilerRevision(kotlinReads.compilerChanged());
  }, [kotlinReads, retireKotlinNavigation, retireKotlinEditReview]);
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
    const reviewSequence = getKotlinEditRevision();
    const prefix = settings.projectPath === "." || !settings.projectPath ? "" : `${settings.projectPath}/`;
    const position = "position" in edit ? edit.position : undefined;
    if (position) editorViewModel.updateCursorPosition(path, position);
    const current = captureKotlinNavigationSource(source, position, prefix, () => {
      const workspace = getWorkspaceContext();
      return !selection?.aborted && workspace.workspaceId === origin.workspaceId && workspace.generation === origin.generation &&
        !workspace.isSwitching && !workspace.isMetadataLoading && compilerCurrent() &&
        currentKotlinProjectContext.current === context && kotlinDefinitionSettings.current === settings &&
        getKotlinProjectContextRevision() === projectRevision && getKotlinEditRevision() === reviewSequence;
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
    getKotlinProjectContextRevision, captureKotlinNavigationSource, waitForKotlinNavigation, getKotlinEditRevision, setKotlinEditNotice]);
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
    revealWorkbenchPanel("leftSidebar");
    setActiveActivity("structure");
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
    if (activeActivity === "structure" && hasKotlinOutline) return;
    const pending = waitingKotlinNavigation.current;
    if (pending?.target.kind === "document-symbols") pending.settle(null);
    setKotlinSymbolSearch(undefined);
  }, [activeActivity, hasKotlinOutline]);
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
      if (source.dirty || hasBuildDrafts()) {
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
    supportsScriptNavigation, gradleDslDefinitionAvailable, captureKotlinNavigationRuntime, hasBuildDrafts, jvmBuildInputRevision,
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
    revealWorkbenchPanel("leftSidebar");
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
      : mixedStructuralDrafts ? `Finding ${kotlinSearchLabels[kind].subject} with ${describeKotlinDrafts(hasJavaDrafts, hasKotlinDrafts)}…`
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
        const outcome = await readDraftKotlinCursorSearch(draftSearch ?? "references", base, draft, readCurrent, {
          script, scriptScope, javaDraftUsages, mixedDraftUsages, hasJavaDrafts, hasKotlinDrafts,
        });
        if (outcome && current()) update(outcome.message, outcome.result);
        return;
      }
      const outcome = await readSavedKotlinCursorSearch(kind, request, cursor, readCurrent, scriptScope, script);
      if (outcome && current()) update(outcome.message, outcome.result);
    } catch (error) {
      if (current()) update(error instanceof Error ? error.message : `Kotlin analysis for ${kotlinSearchLabels[kind].subject} is unavailable.`,
        undefined, kotlinToolchainRecovery(error));
    }
  }, [getWorkspaceContext, getKotlinProjectContextRevision, kotlinDraftCallHierarchy, kotlinDraftImplementations, kotlinDraftReferences, kotlinDraftTypeHierarchy,
    kotlinDraftJavaStructuralNavigation,
    kotlinReferencesWithJavaDrafts, kotlinReferencesWithMixedDrafts, kotlinJavaOverlayReferences, kotlinMixedDownstreamReferences,
    kotlinDraftFeatures, kotlinCancellation, kotlinScriptCancellation,
    getKotlinBuildInputBlock, jvmBuildInputRevision, readKotlinDraftCompanions, readKotlinStructureDocument, runKotlinQuery,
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
    revealWorkbenchPanel("leftSidebar");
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
  }, [getKotlinProjectContextRevision, getWorkspaceContext, gradleDslDefinitionAvailable, hasBuildDrafts, javaProjectContext.context,
    javaProjectContext.getProjectSyncRequirement, jvmBuildInputRevision, readKotlinStructureDocument, searchKotlin]);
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
  const canStepKotlinUsages = activeActivity === "kotlin-usages" && leftSidebarVisible &&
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
        !hasBuildDrafts();
    };
  }, [getWorkspaceContext, kotlinReads, getKotlinProjectContextRevision, kotlinProjectContextRevision, getProjectSyncRequirement,
    hasBuildDrafts, jvmBuildInputRevision, kotlinWorkspaceSymbolContext, kotlinSymbolBuildRevision]);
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
    revealWorkbenchPanel("leftSidebar");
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
  const javaWorkspaceId = workspace.currentWorkspaceId;
  const javaWorkspaceGeneration = workspace.generation;
  const javaLanguageStatus = javaLanguage.status;
  const searchJavaWorkspaceSymbols = javaLanguage.searchWorkspaceSymbols;
  const navigateToDocumentLocation = documentNavigation.navigateToLocation;
  const cCursorAvailable = supportsSavedCCursorNavigation(refactorKitStatus.capabilities);
  const showSavedCSearch = () => {
    setShowCSearch(true);
    revealWorkbenchPanel("leftSidebar");
    setActiveActivity("search");
  };
  const savedC = useSavedCSymbolQueries({
    port: refactorKitAdapter,
    capabilities: refactorKitStatus.capabilities,
    active: showCSearch && supportsSavedCSymbolOperation(refactorKitStatus.capabilities, "search") &&
      (cCursorAvailable || (activeActivity === "search" && leftSidebarVisible)),
    workspaceInfo,
    workspaceGeneration: workspace.generation,
    getWorkspaceContext: workspace.getContext,
    hasUnsavedInputs: () => hasUnsavedCInputs(editorStore),
    openLocation: ({ path, start, end }, content, isCurrent) =>
      navigateToDocumentLocation(path, { kind: "range", range: { start, end } }, isCurrent, undefined, content),
    showCursorFeedback: showSavedCSearch,
  });
  const cRename = useSavedCRename({
    port: refactorKitAdapter,
    workspaceId: workspace.currentWorkspaceId,
    workspaceGeneration: workspace.generation,
    getWorkspaceContext,
    captureApproval: savedC.captureApproval,
    beginWorkspaceWrite: () => editorViewModel.beginExternalWrite(),
    reconcile: (changes, isCurrent) => reconcileSavedRefactoring(changes, isCurrent),
  });
  const cRenameAvailable = savedC.approved && !savedC.unsaved &&
    supportsSavedCRenamePreview(refactorKitStatus.capabilities);
  const savedCCursorCommands = useMemo<readonly EditorCursorCommand[]>(() => [
    ...(savedC.canNavigateAtCursor ? cCursorCommands(editorStore, savedC.submit) : []),
    ...(cRenameAvailable ? [{
      id: "c.rename", label: "Rename C Symbol", kind: "rename" as const,
      run: (path: string, cursor: { line: number; column: number }) => {
        const source = captureSavedCCursor(editorStore, path, cursor);
        if (source) cRename.open(source);
      },
    }] : []),
  ], [savedC.canNavigateAtCursor, savedC.submit, cRenameAvailable, cRename.open]);
  const navigateSearchEverywhereResult = useCallback(
    async (path: string, target: SearchEverywhereTarget, generation: number, signal: AbortSignal) => {
      if (signal.aborted) return;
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
      const navigated = await navigateToDocumentLocation(path, location, canReveal, signal);
      if (!navigated && !signal.aborted)
        throw new Error("The selected result could not be opened in this workspace.");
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
  const javaNavigationMethods = refactorKitStatus.capabilities?.methods;
  const javaPositionFeatures = javaPositionQueryFeatures(javaNavigationMethods);
  const javaAssistanceCapabilities = useMemo(() => resolveJavaEditorAssistanceCapabilities(javaNavigationMethods), [javaNavigationMethods]);
  const javaEditorAssistance = useJavaEditorAssistance({
    canShowSignature: javaAssistanceCapabilities.signature && !libraryDocument && activeLanguage === "java",
    canCompleteStaticMethod: javaAssistanceCapabilities.staticCompletion && !libraryDocument && activeLanguage === "java",
    port: javaNavigationAdapter,
    runtimeIdentity: JSON.stringify([
      refactorKitStatus.status?.available, refactorKitStatus.status?.path, refactorKitStatus.status?.version,
      refactorKitStatus.capabilities?.provider, refactorKitStatus.capabilities?.providerVersion,
      refactorKitStatus.capabilities?.apiVersion,
    ]),
    editor: editorViewModel,
    getActivePath: () => editorStore.getState().activeFilePath,
    getWorkspace: workspace.getContext,
    getProject: () => ({ settings: javaProjectContext.settings, context: javaProjectContext.context }),
    getProjectRevision: javaProjectContext.getContextRevision,
    projectBlock: (purpose: string) => {
      if (javaWritesInProgressRef.current) return "Wait for the workspace write to finish.";
      if (hasBuildDrafts())
        return `Save build inputs and synchronize the Java project before ${purpose}.`;
      return projectSyncNotice(javaProjectContext.getProjectSyncRequirement());
    },
    captureBuildInputs: captureProjectBuildInputs,
    subscribeEditor: editorStore.subscribe,
    retireContext: javaProjectContext.retireContext,
    revealCaret: (path, point) => { documentNavigation.revealCurrentLocation(path, { kind: "point", point }); },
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
      revealWorkbenchPanel("leftSidebar");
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
  const {
    definitions: queryJavaDefinitionsAtCursor, panelDefinitions: queryJavaPanelDefinitions,
    references: queryJavaReferencesAtCursor, callHierarchy: queryJavaCallHierarchyAtCursor,
    cancelDefinitions: cancelJavaDefinitions, cancelReferences: cancelJavaReferences,
    cancelCallHierarchy: cancelJavaCallHierarchy, navigateDefinition: navigateJavaDefinition,
    navigateReference: navigateJdtReference, navigateCallHierarchy: navigateJdtCallHierarchy,
  } = useJavaLanguageServiceNavigation({
    semantics: javaLanguage.javaSemantics, getWorkspaceContext, getEditorState: editorStore.getState,
    navigate: navigateJavaReference,
  });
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
    navigateToPoint: (filePath, point, isCurrent) =>
      navigateToDocumentLocation(filePath, { kind: "point", point }, isCurrent),
  });
  const openJavaRefactoring = javaRefactoring.open;
  const javaProjectRefactoring = useJavaProjectRefactoringActions({
    workspaceId: workspace.currentWorkspaceId,
    generation: workspace.generation,
    getWorkspaceContext,
    project: javaProjectContext,
    capabilities: refactorKitStatus.capabilities,
    model: currentJavaProjectModel,
    refactoring: javaRefactoring,
    isWriting: () => javaWritesInProgressRef.current,
    getTabs: () => editorStore.getState().tabs,
    navigate: (path, point, isCurrent) =>
      navigateToDocumentLocation(path, { kind: "point", point }, isCurrent),
    setStatus: setJavaProjectNavigationStatus,
  });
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
  const multiLanguageDiagnostics = useMultiLanguageDiagnosticsController({
    checkDiagnostics: refactorKitAdapter.checkLanguageDiagnostics
      ? (languageId, file, standard) => refactorKitAdapter.checkLanguageDiagnostics!(languageId, file, standard)
      : undefined,
    workspaceId: workspace.currentWorkspaceId,
    workspaceGeneration: workspace.generation,
    getWorkspaceContext,
  });
  const activeTabIsDirty = Boolean(
    activeFilePath && editorState.tabs.some((tab) => tab.filePath === activeFilePath && tab.isDirty),
  );
  useEffect(() => {
    if (activeFilePath && activeTabIsDirty) {
      multiLanguageDiagnostics.clearFile(activeFilePath);
    }
  }, [activeFilePath, activeTabIsDirty, multiLanguageDiagnostics]);
  const activeManagedLanguage = !libraryDocument ? managedLanguageForFile(activeFilePath) : null;
  const activeManagedDiagnostics = activeManagedLanguage
    ? multiLanguageDiagnostics.diagnosticsForFile(activeFilePath)
    : [];
  const activeDiagnostics = activeJavaBuildBlocked ? [] :
    kotlinDiagnosticResult?.diagnostics ?? (refactorKitDiagnosticsMatchActiveDocument
    ? refactorKitDiagnostics.activeDiagnostics
    : javaCompilerDiagnosticsMatchActiveDocument
      ? [...javaCompilerDiagnostics.activeDiagnostics, ...javaActiveDiagnostics.filter(diagnostic => diagnostic.severity !== "error")]
      : activeManagedLanguage && activeManagedDiagnostics.length > 0
        ? activeManagedDiagnostics
        : javaActiveDiagnostics);
  const activeDiagnosticDocument = kotlinDiagnosticResult || activeJavaBuildBlocked ? undefined : refactorKitDiagnosticsMatchActiveDocument
    ? refactorKitDiagnostics.activeDiagnosticDocument
    : javaCompilerDiagnosticsMatchActiveDocument ? javaCompilerDiagnostics.activeDiagnosticDocument
    : activeManagedLanguage && activeManagedDiagnostics.length > 0 ? undefined : javaActiveDiagnosticDocument;
  const activeDiagnosticOwner = kotlinDiagnosticResult ? "refactorkit-kotlin-compiler" : refactorKitDiagnosticsMatchActiveDocument
    ? refactorKitDiagnostics.activeDiagnosticOwner
    : javaCompilerDiagnosticsMatchActiveDocument ? javaCompilerDiagnostics.activeDiagnosticOwner
    : activeManagedLanguage && activeManagedDiagnostics.length > 0 ? `refactorkit-${activeManagedLanguage}` : javaActiveDiagnosticOwner;
  const kotlinProblemItems = useMemo(() => kotlinDiagnostics.results.flatMap(result =>
    result.diagnostics.map((diagnostic, index) => ({
      ...diagnostic, id: `refactorkit-kotlin-compiler:${result.requestId}:${index}`,
      provider: diagnostic.source ?? "Kotlin compiler", filePath: result.path,
    }))), [kotlinDiagnostics.results]);

  const [showRecovery, setShowRecovery] = useState(false);
  const [goToLineOpen, setGoToLineOpen] = useState(false);
  const [refactorHubInitialAction, setRefactorHubInitialAction] =
    useState<RefactorHubInitialAction>(null);
  const [managedEditorSelection, setManagedEditorSelection] = useState<{
    readonly filePath: string;
    readonly span: EditorSelectionSpan;
  } | null>(null);
  const appliedLanguageTransactionsRef = useRef(new Map<string, readonly string[]>());
  const activeSelectionForManagedFile = useMemo(() => {
    if (
      !activeFilePath ||
      !managedEditorSelection ||
      managedEditorSelection.filePath !== activeFilePath ||
      managedEditorSelection.span.isEmpty
    ) {
      return null;
    }
    return managedEditorSelection.span;
  }, [activeFilePath, managedEditorSelection]);

  useEffect(() => {
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "g") {
        if (activeFilePath) {
          event.preventDefault();
          setGoToLineOpen(true);
        }
      }
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [activeFilePath]);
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
  const handleAfterFileSaved = useCallback(
    (savedPath: string) => {
      if (workspaceEditorPreferences.preferences.checkManagedDiagnosticsOnSave === false) return;
      const savedLang = managedLanguageForFile(savedPath);
      if (!savedLang) return;
      void multiLanguageDiagnostics.checkFile(savedLang, savedPath).catch(() => undefined);
    },
    [multiLanguageDiagnostics, workspaceEditorPreferences.preferences.checkManagedDiagnosticsOnSave],
  );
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
    afterFileSaved: handleAfterFileSaved,
  });
  const [pendingCloseBlockReason, setPendingCloseBlockReason] = useState<string | null>(null);
  const getCloseGuardState = useCallback(() => ({
    ...editorStore.getState(), blockReason: gitTransitionBlockReasonRef.current ?? databaseTransitionGuard.reason(),
  }), [databaseTransitionGuard]);
  useEditorCloseGuard(getCloseGuardState, editorCommands.reportError, setPendingCloseBlockReason);
  const diskComparisonTrigger = useRef<HTMLButtonElement>(null);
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
    getWorkspaceGeneration: workspace.getGeneration,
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
  const polyglotExecution = usePolyglotExecutionController({
    port: polyglotExecutionAdapter,
    workspaceId: workspaceInfo?.id ?? null,
    generation: workspace.generation,
    activeFilePath,
    enabled: activeActivity === "polyglot-execution" || commandPaletteOpen,
    prepareSaveAll: () => editorCommands.saveAll(),
    getWorkspaceContext,
  });
  const openPolyglotExecution = useCallback(() => {
    revealWorkbenchPanel("leftSidebar");
    setActiveActivity("polyglot-execution");
  }, [setActiveActivity]);
  const openDapDebugger = useCallback(() => {
    revealWorkbenchPanel("leftSidebar");
    setActiveActivity("dap-debugger");
  }, [setActiveActivity]);
  const openEnterpriseJvm = useCallback(() => {
    revealWorkbenchPanel("leftSidebar");
    setActiveActivity("enterprise-jvm");
  }, [setActiveActivity]);
  const applyManagedDraftPreview = useCallback(
    async (preview: Parameters<typeof applyDraftRefactoringPreviewToOpenBuffers>[0]) =>
      applyDraftRefactoringPreviewToOpenBuffers(
        preview,
        editorStore.getState(),
        editorCommands.changeOpenDocumentContents,
      ),
    [editorCommands.changeOpenDocumentContents],
  );
  const httpClientPresetNonceRef = useRef(0);
  const [httpClientPresetRequest, setHttpClientPresetRequest] = useState<{
    readonly workspaceId: string | null;
    readonly generation: number;
    readonly preset: HttpPresetRequest;
  } | null>(null);
  const dapDebugger = useDapDebuggerController({
    port: dapDebuggerAdapter,
    workspaceId: workspaceInfo?.id ?? null,
    generation: workspace.generation,
    activeFilePath,
    activeCursorLine: activeCursorPosition?.line ?? null,
    enabled: activeActivity === "dap-debugger" || commandPaletteOpen,
    prepareSaveAll: () => editorCommands.saveAll(),
    onRevealSourceLocation: (filePath, line, column = 1) => {
      const snap = getWorkspaceContext();
      void documentNavigation.navigateToLocation(
        filePath,
        {
          kind: "point",
          point: { lineNumber: Math.max(1, line), column: Math.max(1, column) },
        },
        () => {
          const now = getWorkspaceContext();
          return (
            !now.isSwitching &&
            now.workspaceId === snap.workspaceId &&
            now.generation === snap.generation
          );
        },
      );
    },
    getWorkspaceContext,
  });
  useEffect(() => {
    const onDapKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (
        event.key === "F9" &&
        !event.shiftKey &&
        activeFilePath &&
        activeCursorPosition &&
        preferredDapAdapterForFile(activeFilePath) !== null
      ) {
        event.preventDefault();
        dapDebugger.toggleBreakpoint(activeFilePath, activeCursorPosition.line);
        return;
      }
      if (!dapDebugger.isSessionActive) return;
      if (event.key === "F5" && event.shiftKey) {
        event.preventDefault();
        void dapDebugger.stop();
      } else if (event.key === "F5" && !event.shiftKey) {
        event.preventDefault();
        void dapDebugger.control("continue");
      } else if (event.key === "F10" && !event.shiftKey) {
        event.preventDefault();
        void dapDebugger.control("stepOver");
      } else if (event.key === "F11" && !event.shiftKey) {
        event.preventDefault();
        void dapDebugger.control("stepIn");
      } else if (event.key === "F11" && event.shiftKey) {
        event.preventDefault();
        void dapDebugger.control("stepOut");
      }
    };
    window.addEventListener("keydown", onDapKeyDown);
    return () => window.removeEventListener("keydown", onDapKeyDown);
  }, [activeCursorPosition, activeFilePath, dapDebugger]);
  const adoptCreatedPolyglotProject = useCallback(
    async (result: PolyglotProjectScaffoldResult) => {
      const isCurrent = () => {
        const active = getWorkspaceContext();
        return (
          active.workspaceId === result.workspaceId &&
          active.generation === result.generation &&
          !active.isSwitching &&
          !active.isMetadataLoading
        );
      };
      if (!isCurrent()) {
        throw new Error("The workspace changed before the new project could be opened.");
      }
      await fileTreeViewModel.loadRoot(isCurrent);
      if (!isCurrent()) return;
      polyglotExecution.selectToolchain(result.toolchain);
      polyglotExecution.setWorkingDirectory(result.projectPath);
      void polyglotExecution.refreshCapabilities();
      await documentNavigation.navigateToLocation(
        result.entryFile,
        { kind: "point", point: { lineNumber: 1, column: 1 } },
        isCurrent,
      );
      openPolyglotExecution();
    },
    [documentNavigation, getWorkspaceContext, openPolyglotExecution, polyglotExecution],
  );
  useEffect(() => {
    const onPolyglotKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return;
      const targetToolchain = preferredPolyglotToolchainForFile(activeFilePath);
      if (!targetToolchain && activeActivity !== "polyglot-execution") return;
      const key = event.key.toLowerCase();
      if (key === "b" || key === "t" || key === "x") {
        event.preventDefault();
        openPolyglotExecution();
        const action = key === "b" ? "build" : key === "t" ? "test" : "run";
        void polyglotExecution.execute(action, targetToolchain ?? undefined);
      }
    };
    window.addEventListener("keydown", onPolyglotKeyDown);
    return () => window.removeEventListener("keydown", onPolyglotKeyDown);
  }, [activeActivity, activeFilePath, openPolyglotExecution, polyglotExecution]);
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
      ...multiLanguageDiagnostics.problemItems,
      ...polyglotExecution.problemItems,
      ...buildProblems.map(({ item }) => item),
    ],
    [javaProblemItems, javaBuildBlockedPath, javaCompilerDiagnostics.result, javaCompilerDiagnostics.checkedProjectPath,
      javaCompilerDiagnostics.problemItems, refactorKitDiagnostics.problemItems, kotlinProblemItems, multiLanguageDiagnostics.problemItems, polyglotExecution.problemItems, buildProblems],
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
    leftSidebarVisible && kotlinSearch?.kind === "usages" &&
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
  const toolWorkspace = { workspaceId: workspace.currentWorkspaceId, generation: workspace.generation };
  const diagnosticUnavailableMessage = [
    javaCompilerDiagnostics.buildInputNotice?.message ?? unsynchronizedBuildNotice ??
      kotlinDiagnostics.unavailableReason ??
      (activeLanguage === "java" ? javaLanguage.diagnosticUnavailableMessage : undefined),
    buildReport?.compilerDiagnostics?.truncated
      ? "Java Run omitted some compiler locations because the build report reached its collection limit."
      : undefined,
  ].filter(Boolean).join(" ") || undefined;
  const waitingForJavaDiagnostics = activeLanguage === "java" && readyActiveDocument &&
    javaLanguage.capabilities.diagnostics && !javaActiveDiagnosticDocument;
  const bottomTools = desktopBottomTools({
    terminal: {
      controller: terminal.controller,
      state: terminal.state,
      directoryRequest: terminalDirectoryRequest?.workspaceId === toolWorkspace.workspaceId &&
        terminalDirectoryRequest.generation === toolWorkspace.generation ? terminalDirectoryRequest : undefined,
    },
    http: {
      ...toolWorkspace,
      port: httpClientAdapter,
      activeDocument: !libraryDocument && activeFilePath && /\.(http|rest)$/iu.test(activeFilePath)
        ? { path: activeFilePath, text: activeContent } : null,
      getActiveDocument: () => {
        const current = editorStore.getState();
        const path = current.activeFilePath;
        return path && /\.(http|rest)$/iu.test(path) ? { path, text: current.contents[path] ?? "" } : null;
      },
      presetRequest:
        httpClientPresetRequest &&
        httpClientPresetRequest.workspaceId === toolWorkspace.workspaceId &&
        httpClientPresetRequest.generation === toolWorkspace.generation
          ? httpClientPresetRequest.preset
          : null,
    },
    database: {
      ...toolWorkspace,
      authorityRevision: workspace.workspaceInfo?.id === toolWorkspace.workspaceId ? workspace.workspaceInfo.authorityRevision : undefined,
      jdkHome: javaProjectContext.settings.sdkHome,
      workspaceSwitching,
      guard: databaseTransitionGuard,
    },
    problems: {
      projectContextAvailable: hasJavaContext,
      items: problemItems,
      notice: diagnosticUnavailableMessage,
      pendingMessage: waitingForJavaDiagnostics ? "Waiting for JDT LS diagnostics for this file." : undefined,
      emptyMessage: activeLanguage === "java" && javaCompilerDiagnostics.message && !javaCompilerDiagnostics.result
        ? javaCompilerDiagnostics.message
        : "No problems have been reported.",
      onNavigateProblem: item => { void problemNavigation.navigate(item); },
    },
  });
  const shell = useDesktopShellController({
    getPanelActions,
    availableToolIds: bottomTools.filter(({ tab }) => !tab.disabled).map(({ tab }) => tab.id),
  });
  const { activateBottomTab } = shell;
  const multiLanguageNavigation = useMultiLanguageNavigationController({
    queryDefinition: (req) => refactorKitAdapter.queryLanguageDefinition(req),
    queryTypeDefinition: (req) => refactorKitAdapter.queryLanguageTypeDefinition(req),
    queryImplementation: (req) => refactorKitAdapter.queryLanguageImplementation(req),
    queryReferences: (req) => refactorKitAdapter.queryLanguageReferences(req),
    queryCallHierarchy: (req) => refactorKitAdapter.queryLanguageCallHierarchy(req),
    navigateToLocation: (filePath, location, isCurrent) =>
      documentNavigation.navigateToLocation(filePath, location, isCurrent),
    isFileDirty: (filePath) =>
      editorStore.getState().tabs.some((tab) => tab.filePath === filePath && tab.isDirty),
    getUnsavedOverlays: (languageId, filePath) =>
      collectManagedUnsavedOverlays(editorStore.getState(), languageId, filePath),
    workspaceId: workspaceInfo?.id ?? null,
    workspaceGeneration: workspace.generation,
    getWorkspaceContext,
  });
  const managedLanguageEditorAssist = useMemo<ManagedLanguageEditorAssist | undefined>(() => {
    if (
      libraryDocument ||
      javaWritesInProgress ||
      !workspaceInfo ||
      workspace.isLoading ||
      workspaceSwitching ||
      !activeFilePath ||
      !activeManagedLanguage ||
      !supportsManagedNavigation(activeManagedLanguage)
    ) {
      return undefined;
    }
    const languageId = activeManagedLanguage;
    return {
      languageId,
      workspaceId: workspaceInfo.id,
      workspaceGeneration: workspace.generation,
      hover: (req) => {
        const overlays = collectManagedUnsavedOverlays(
          editorStore.getState(),
          languageId,
          req.file,
          req.unsavedContent,
        );
        return refactorKitAdapter.queryLanguageHover({
          languageId,
          file: req.file,
          line: req.line,
          character: req.character,
          ...overlays,
        });
      },
      completion: (req) => {
        const overlays = collectManagedUnsavedOverlays(
          editorStore.getState(),
          languageId,
          req.file,
          req.unsavedContent,
        );
        return refactorKitAdapter.queryLanguageCompletion({
          languageId,
          file: req.file,
          line: req.line,
          character: req.character,
          ...(req.triggerCharacter ? { triggerCharacter: req.triggerCharacter } : {}),
          ...overlays,
        });
      },
      signatureHelp: (req) => {
        const overlays = collectManagedUnsavedOverlays(
          editorStore.getState(),
          languageId,
          req.file,
          req.unsavedContent,
        );
        return refactorKitAdapter.queryLanguageSignatureHelp({
          languageId,
          file: req.file,
          line: req.line,
          character: req.character,
          ...(req.triggerCharacter ? { triggerCharacter: req.triggerCharacter } : {}),
          ...overlays,
        });
      },
      codeActions: (req) => {
        const overlays = collectManagedUnsavedOverlays(
          editorStore.getState(),
          languageId,
          req.file,
          req.unsavedContent,
        );
        return refactorKitAdapter.queryLanguageCodeActions({
          languageId,
          file: req.file,
          startLine: req.startLine,
          startCharacter: req.startCharacter,
          endLine: req.endLine,
          endCharacter: req.endCharacter,
          diagnostics: req.diagnostics,
          ...overlays,
        });
      },
      readOpenDocument: (targetPath) => {
        const state = editorStore.getState();
        const tab = state.tabs.find((t) => t.filePath === targetPath);
        if (!tab || editorViewModel.bufferLifetime(targetPath) === undefined) return null;
        const text = state.contents[targetPath];
        return typeof text === "string" ? text : null;
      },
    };
  }, [
    activeFilePath,
    activeManagedLanguage,
    javaWritesInProgress,
    libraryDocument,
    workspace.generation,
    workspace.isLoading,
    workspaceInfo,
    workspaceSwitching,
  ]);
  const managedEditorCursorCommands = useMemo<readonly EditorCursorCommand[]>(() => {
    if (!activeFilePath || !activeManagedLanguage || libraryDocument) return [];
    const displayName = managedLanguageDisplayName(activeManagedLanguage);
    const cmds: EditorCursorCommand[] = [];
    const isPlainCWithSavedNav = activeFilePath.endsWith(".c") && savedCCursorCommands.length > 0;
    if (!isPlainCWithSavedNav && supportsManagedNavigation(activeManagedLanguage)) {
      cmds.push(
        {
          id: `ide.refactorkit.${activeManagedLanguage}.definition`,
          label: `Go to ${displayName} Definition`,
          kind: "definition",
          run: (path, point) =>
            multiLanguageNavigation.goToDefinition(activeManagedLanguage, path, {
              lineNumber: point.line,
              column: point.column,
            }),
        },
        {
          id: `ide.refactorkit.${activeManagedLanguage}.typeDefinition`,
          label: `Go to ${displayName} Type Definition`,
          kind: "typeDefinition",
          run: (path, point) =>
            multiLanguageNavigation.goToTypeDefinition(activeManagedLanguage, path, {
              lineNumber: point.line,
              column: point.column,
            }),
        },
        {
          id: `ide.refactorkit.${activeManagedLanguage}.implementation`,
          label: `Go to ${displayName} Implementation`,
          kind: "implementation",
          run: (path, point) =>
            multiLanguageNavigation.goToImplementation(activeManagedLanguage, path, {
              lineNumber: point.line,
              column: point.column,
            }),
        },
        {
          id: `ide.refactorkit.${activeManagedLanguage}.references`,
          label: `Find ${displayName} References`,
          kind: "references",
          run: (path, point) =>
            multiLanguageNavigation.findReferences(activeManagedLanguage, path, {
              lineNumber: point.line,
              column: point.column,
            }),
        },
        {
          id: `ide.refactorkit.${activeManagedLanguage}.callHierarchy`,
          label: `Show ${displayName} Call Hierarchy`,
          kind: "callHierarchy",
          run: (path, point) =>
            multiLanguageNavigation.showCallHierarchy(activeManagedLanguage, path, {
              lineNumber: point.line,
              column: point.column,
            }),
        },
      );
    }
    if (!isPlainCWithSavedNav && supportsManagedRename(activeManagedLanguage)) {
      cmds.push({
        id: `ide.refactorkit.${activeManagedLanguage}.rename`,
        label: `Rename ${displayName} Symbol…`,
        kind: "rename",
        run: () => {
          setRefactorHubInitialAction("rename");
          setRefactorHubOpen(true);
        },
      });
    }
    cmds.push(
      {
        id: `ide.refactorkit.${activeManagedLanguage}.organizeImports`,
        label: `Organize ${displayName} Imports (Preview)…`,
        kind: "organizeImports",
        run: () => {
          setRefactorHubInitialAction("organizeImports");
          setRefactorHubOpen(true);
        },
      },
      {
        id: `ide.refactorkit.${activeManagedLanguage}.extractVariable`,
        label: `Extract ${displayName} Variable (Preview)…`,
        kind: "extractVariable",
        run: (path, _point, selection) => {
          if (selection && !selection.isEmpty) {
            setManagedEditorSelection({ filePath: path, span: selection });
          }
          setRefactorHubInitialAction("extractVariable");
          setRefactorHubOpen(true);
        },
      },
      {
        id: `ide.refactorkit.${activeManagedLanguage}.extractFunction`,
        label: `Extract ${displayName} Function (Preview)…`,
        kind: "extractFunction",
        run: (path, _point, selection) => {
          if (selection && !selection.isEmpty) {
            setManagedEditorSelection({ filePath: path, span: selection });
          }
          setRefactorHubInitialAction("extractFunction");
          setRefactorHubOpen(true);
        },
      },
      {
        id: `ide.refactorkit.${activeManagedLanguage}.inline`,
        label: `Inline ${displayName} Symbol (Preview)…`,
        kind: "inline",
        run: () => {
          setRefactorHubInitialAction("inline");
          setRefactorHubOpen(true);
        },
      },
      {
        id: `ide.refactorkit.${activeManagedLanguage}.safeDelete`,
        label: `Safe Delete ${displayName} Declaration (Preview)…`,
        kind: "safeDelete",
        run: () => {
          setRefactorHubInitialAction("safeDelete");
          setRefactorHubOpen(true);
        },
      },
    );
    if (
      activeManagedLanguage !== "html" &&
      activeManagedLanguage !== "css" &&
      activeManagedLanguage !== "yaml" &&
      activeManagedLanguage !== "properties"
    ) {
      cmds.push({
        id: `ide.refactorkit.${activeManagedLanguage}.changeSignature`,
        label: `Change ${displayName} Signature (Preview)…`,
        kind: "changeSignature",
        run: () => {
          setRefactorHubInitialAction("changeSignature");
          setRefactorHubOpen(true);
        },
      });
    }
    if (supportsManagedFormat(activeManagedLanguage)) {
      cmds.push({
        id: `ide.refactorkit.${activeManagedLanguage}.format`,
        label: `Format ${displayName} File (Preview)…`,
        kind: "format",
        run: () => {
          setRefactorHubInitialAction("format");
          setRefactorHubOpen(true);
        },
      });
    }
    cmds.push({
      id: `ide.refactorkit.${activeManagedLanguage}.diagnostics`,
      label: `Check ${displayName} Diagnostics`,
      kind: "diagnostics",
      run: async () => {
        const res = await multiLanguageDiagnostics
          .checkFile(activeManagedLanguage, activeFilePath)
          .catch(() => null);
        if (res && res.diagnostics.length > 0) {
          revealWorkbenchPanel("bottomPanel");
          activateBottomTab("problems");
        }
      },
    });
    return isPlainCWithSavedNav ? [...savedCCursorCommands, ...cmds] : cmds;
  }, [
    activateBottomTab,
    activeFilePath,
    activeManagedLanguage,
    libraryDocument,
    multiLanguageDiagnostics,
    multiLanguageNavigation,
    savedCCursorCommands,
  ]);
  const handleOpenSettings = useSettingsOpenCoordinator({
    open: settings.open,
    loadAiAgentConfiguration,
    loadAiAgentCommands,
    loadWorkspaceMetadata,
    refreshJavaLanguage: javaLanguage.refresh,
    refreshRefactorKitStatus: refactorKitStatus.refresh,
  });
  const keymap = useKeymapPreference();
  const workbenchReady = Boolean(workspaceInfo && !isWorkspaceLoading && !switchingWorkspaceId);
  const activeAgentDock = agentDock?.generation === workspace.generation && workspaceInfo ? agentDock : undefined;
  const agentDockOpen = activeAgentDock?.open === true;
  const workspaceEntry = useWorkspaceEntryController(workspace, workspaceAdapter.repositoryClone, () => {
    setWorkspacesExpanded(true);
    revealWorkbenchPanel("leftSidebar");
    setActiveActivity("explorer");
  });
  const openGoToFile = () => {
    if (workbenchReady) setWorkspaceFileQuickOpen(true);
  };
  const showFiles = () => {
    setFilesExpanded(true);
    showPanel("leftSidebar");
    setActiveActivity("explorer");
  };
  useWorkbenchShortcuts({
    preference: keymap.preference,
    targets: {
      "workbench.commands": {
        run: () => setCommandPaletteOpen(!commandPaletteOpen),
        dialog: "[data-command-palette]",
      },
      "workbench.settings": { run: handleOpenSettings },
      ...(workbenchReady ? {
        "workspace.go-to-file": {
          run: () => setWorkspaceFileQuickOpen(!workspaceFileQuickOpen),
          dialog: "[data-workspace-file-quick-open]",
        },
        "workbench.search-everywhere": {
          run: () => setSearchEverywhereOpen(!searchEverywhereOpen),
          dialog: "[data-search-everywhere]",
        },
        "workbench.show-files": { run: showFiles },
        "workbench.navigate-back": { run: () => {
          if (documentNavigation.canGoBack) void documentNavigation.goBack();
        } },
        "workbench.navigate-forward": { run: () => {
          if (documentNavigation.canGoForward) void documentNavigation.goForward();
        } },
      } : {}),
    },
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
    revealWorkbenchPanel("leftSidebar");
    setActiveActivity("java-project-model");
  }, [setActiveActivity]);
  const adoptCreatedJavaProject = useCallback(async (path: string, authority: JavaProjectContextAuthority) => {
    const current = () => {
      const active = getWorkspaceContext();
      return active.workspaceId === authority.workspaceId && active.generation === authority.generation &&
        !active.isSwitching && !active.isMetadataLoading;
    };
    if (!current()) throw new Error("The workspace changed before the new project could be selected.");
    javaProjectTextSearch.clear();
    const settings = { ...javaProjectContext.settings, projectPath: path };
    javaProjectContext.setSettings(settings);
    await fileTreeViewModel.loadRoot(current);
    if (!current()) return;
    openJavaProject();
    await javaProjectContext.synchronize({ ...authority, settings });
  }, [getWorkspaceContext, javaProjectContext, javaProjectTextSearch, openJavaProject]);
  const recoverKotlinSymbolSearch = useCallback((target: "compiler" | "jdk") => {
    if (target === "compiler") openKotlinCompilerSettings();
    else openJavaProject();
  }, [openKotlinCompilerSettings, openJavaProject]);
  const savedJavaSymbols = useSavedJavaSymbolSearch({
    capabilities: refactorKitStatus.capabilities,
    context: javaProjectContext.context,
    settings: javaProjectContext.settings,
    workspaceId: workspace.currentWorkspaceId,
    generation: workspace.generation,
    ready: workbenchReady,
    buildRevision: jvmBuildInputRevision.current,
    getWorkspace: getWorkspaceContext,
    inputsCurrent: () => !hasBuildDrafts() && !getProjectSyncRequirement() && !javaWritesInProgressRef.current,
    readSaved: path => editorAdapter.readPreviewContent(path),
    bufferMatches: (path, savedText) => {
      const editor = editorStore.getState();
      const tab = editor.tabs.find(item => item.filePath === path);
      return !tab || (!tab.isDirty && editor.contents[path] === savedText);
    },
    navigate: (path, range, current, signal, savedText) => documentNavigation.navigateToLocation(
      path, { kind: "range", range, select: true }, current, signal, savedText,
    ),
    port: javaSavedSymbolsPort,
  });
  const openPreferredJavaSymbolSearch = () => {
    if (savedJavaSymbols.available) savedJavaSymbols.open();
    else openJavaWorkspaceSymbolSearch();
  };
  useJavaWorkspaceSymbolSearchShortcut(openPreferredJavaSymbolSearch);
  const managedWorkspaceSymbolLanguage = useMemo<ManagedRefactorLanguageId | null>(() => {
    if (activeManagedLanguage && supportsManagedNavigation(activeManagedLanguage)) {
      return activeManagedLanguage;
    }
    const caps = polyglotExecution.capabilities;
    const rec = caps?.recommendedToolchain;
    if (!caps || !rec) return null;
    const tc = caps.toolchains.find((item) => item.id === rec);
    if (!tc || !tc.available || tc.detectedManifests.length === 0) return null;
    switch (rec) {
      case "rust":
        return "rust";
      case "python":
        return "python";
      case "go":
        return "go";
      case "dotnet":
        return "csharp";
      case "cmake":
        return "cpp";
      case "nodejs":
        return "typescript";
    }
  }, [activeManagedLanguage, polyglotExecution.capabilities]);
  const queryManagedWorkspaceSymbols = useCallback(
    (req: Parameters<typeof refactorKitAdapter.queryLanguageWorkspaceSymbols>[0]) => {
      const overlays = collectManagedUnsavedOverlays(
        editorStore.getState(),
        req.languageId,
        "",
      );
      return refactorKitAdapter.queryLanguageWorkspaceSymbols({
        ...req,
        ...(overlays.unsavedOverlays ? { unsavedOverlays: overlays.unsavedOverlays } : {}),
      });
    },
    [],
  );
  const queryManagedDocumentSymbols = useCallback(
    (req: Parameters<typeof refactorKitAdapter.queryLanguageDocumentSymbols>[0]) =>
      refactorKitAdapter.queryLanguageDocumentSymbols(req),
    [],
  );
  const javaSymbolSession = javaLanguage.capabilities.workspaceSymbols ? javaLanguageStatus?.generation ?? 0 : null;
  const workbenchSearchSources = useMemo(() => [
    workspaceFileSource(searchWorkspaceFiles, openWorkspaceQuickOpenFile),
    ...(javaSymbolSession === null ? [] : [javaSymbolSource(searchJavaWorkspaceSymbols, navigateSearchEverywhereResult)]),
    ...(managedWorkspaceSymbolLanguage && refactorKitStatus.status?.available
      ? [
          managedLanguageSymbolSource(
            managedWorkspaceSymbolLanguage,
            managedLanguageDisplayName(managedWorkspaceSymbolLanguage),
            queryManagedWorkspaceSymbols,
            navigateSearchEverywhereResult,
          ),
        ]
      : []),
    ...(hasJavaContext &&
    refactorKitStatus.status?.available &&
    managedWorkspaceSymbolLanguage !== "yaml" &&
    managedWorkspaceSymbolLanguage !== "properties"
      ? [
          managedLanguageSymbolSource(
            "properties",
            "Spring / Jakarta & Config",
            queryManagedWorkspaceSymbols,
            navigateSearchEverywhereResult,
          ),
        ]
      : []),
    projectTextSource(searchProjectTextEverywhere, navigateSearchEverywhereResult),
  ], [
    javaSymbolSession,
    managedWorkspaceSymbolLanguage,
    navigateSearchEverywhereResult,
    openWorkspaceQuickOpenFile,
    queryManagedWorkspaceSymbols,
    refactorKitStatus.status?.available,
    searchJavaWorkspaceSymbols,
    searchProjectTextEverywhere,
    searchWorkspaceFiles,
  ]);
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

  const getPersistedOpenFilePaths = useCallback(
    () => editorStore.getState().openFiles.map((file) => file.filePath),
    [],
  );
  const openPersistedFile = useCallback(
    (path: string, canOpen: () => boolean) =>
      desktopEditorController.openFileProgrammatically(
        { id: path, name: path.split("/").at(-1) ?? path, path, type: "file" },
        false,
        undefined,
        undefined,
        canOpen,
      ),
    [desktopEditorController.openFileProgrammatically],
  );
  useWorkspaceEditorSession({
    port: editorSessionAdapter,
    workspaceId: workspaceInfo?.id ?? null,
    workspaceGeneration: workspace.generation,
    ready: workbenchReady,
    isSwitching: workspaceSwitching,
    openFiles: editorState.openFiles,
    activeFilePath: editorState.activeFilePath,
    getOpenFilePaths: getPersistedOpenFilePaths,
    openFile: openPersistedFile,
    activateTab: desktopEditorController.activateTab,
  });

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
        loadFileTree: () => {
          const origin = getWorkspaceContext();
          return fileTreeViewModel.loadRoot(() => {
            const current = getWorkspaceContext();
            return current.workspaceId === origin.workspaceId && current.generation === origin.generation;
          });
        },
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

  const openWorkbenchTerminal = useCallback(() => {
    revealWorkbenchPanel("bottomPanel");
    activateBottomTab("terminal");
  }, [activateBottomTab]);
  const javaNavigationQueryCapabilities = useMemo(() => resolveJavaNavigationCapabilities({
    methods: javaNavigationMethods,
    tabs: editorState.tabs,
    projectPath: javaProjectContext.settings.projectPath,
    sdkHome: javaProjectContext.settings.sdkHome,
    context: javaProjectContext.context,
    needsSync: Boolean(javaProjectContext.projectSyncRequirement),
  }), [
    editorState.tabs,
    javaNavigationMethods,
    javaProjectContext.context,
    javaProjectContext.settings.projectPath,
    javaProjectContext.settings.sdkHome,
    javaProjectContext.projectSyncRequirement,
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
  const getWebStructureDocument = useCallback(() => libraryDocument ? null :
    readWebStructureDocument(editorStore.getState(), editorViewModel), [libraryDocument]);
  const webStructureDocument = getWebStructureDocument();
  const activeManagedStructureLanguage =
    !libraryDocument &&
    !kotlinDocument &&
    !webStructureDocument &&
    activeFilePath &&
    activeManagedLanguage &&
    supportsManagedNavigation(activeManagedLanguage)
      ? activeManagedLanguage
      : null;
  const activeManagedFileDirty = Boolean(
    activeFilePath && editorState.tabs.some((tab) => tab.filePath === activeFilePath && tab.isDirty),
  );
  const activeManagedDraftContent =
    activeManagedStructureLanguage && activeManagedFileDirty ? activeContent : undefined;
  const activeManagedCompanionOverlays = useMemo(
    () =>
      activeManagedStructureLanguage && activeFilePath
        ? collectManagedUnsavedOverlays(
            editorState,
            activeManagedStructureLanguage,
            activeFilePath,
          ).unsavedOverlays
        : undefined,
    [activeFilePath, activeManagedStructureLanguage, editorState],
  );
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
    const structureActive = activeActivity === "structure" &&
      !workspaceMetadataLoading && !workspaceSwitching && !workspace.isLoading;
    return Object.freeze([
      ...xcom2ProjectActivityContributions,
      Object.freeze({
        id: "git-source-control",
        label: "Git",
        title: "Local Git changes, staging, commits and history",
        badge: gitWorkspace.snapshot?.files.length || undefined,
        content: <GitWorkspacePanel controller={gitWorkspace} />,
      } satisfies PanelLayoutActivityContribution),
      Object.freeze(structureActivity({
        active: structureActive,
        languageId: kotlinDocument
          ? "kotlin"
          : webStructureDocument?.languageId ??
            (libraryDocument
              ? "java"
              : activeManagedStructureLanguage
                ? `managed:${activeManagedStructureLanguage}`
                : activeLanguage),
        workspaceId: workspace.currentWorkspaceId,
        generation: workspace.generation,
        getWorkspaceContext,
        reveal: (path, range, current) =>
          documentNavigation.revealCurrentLocation(path, { kind: "range", range }, current),
      }, [
        javaStructureView({
          document: readJavaStructureDocument(),
          semantics: libraryDocument ? undefined : javaSemantics,
          capable: javaLanguage.status?.capabilities.documentSymbols === true,
          getCurrentDocument: readJavaStructureDocument,
        }),
        ...(activeManagedStructureLanguage && activeFilePath
          ? [
              managedLanguageStructureView({
                languageId: activeManagedStructureLanguage,
                displayName: managedLanguageDisplayName(activeManagedStructureLanguage),
                filePath: activeFilePath,
                fileDirty: activeManagedFileDirty,
                unsavedContent: activeManagedDraftContent,
                unsavedOverlays: activeManagedCompanionOverlays,
                queryDocumentSymbols: queryManagedDocumentSymbols,
              }),
            ]
          : []),
        ...(kotlinDocument ? [kotlinStructureView({
          document: kotlinDocument,
          searchRequested: !commandPaletteOpen && kotlinSymbolSearch?.current() === true && !kotlinSymbolSearch.status,
          searchStatus: kotlinSymbolSearch?.current() ? kotlinSymbolSearch.status : undefined,
          onSearchReady: () => setKotlinSymbolSearch(current => current === kotlinSymbolSearch ? undefined : current),
          runtimeRevision: kotlinDocument.path.endsWith(".kts") ? scriptAssistanceRuntime.key : projectNavigationRuntime.key,
          settings: {
            projectPath: javaProjectContext.settings.projectPath,
            sdkHome: javaProjectContext.settings.sdkHome,
            mavenRepository: javaProjectContext.settings.mavenRepository,
            activeMavenProfiles: javaProjectContext.settings.activeMavenProfiles,
            inactiveMavenProfiles: javaProjectContext.settings.inactiveMavenProfiles,
            gradleContext: kotlinDocument.path.endsWith(".kt") ? kotlinGradleContext : undefined,
          },
          getCurrentDocument: readKotlinOutlineDocument,
          getProjectContextRevision: getKotlinProjectContextRevision,
          loadSaved: loadSavedKotlinSource,
          openCompilerSettings: openKotlinCompilerSettings,
          openJavaProject,
          beginReveal: beginKotlinResultNavigation,
          savedScriptAvailable: kotlinScriptOutlineAvailable,
        }, {
          compilerRevision: kotlinCompilerRevision,
          reads: runKotlinQuery,
          scriptCancellation: kotlinScriptCancellation,
          draftCancellation: kotlinCancellation,
          projectDraft: kotlinProjectDraftOutlineAvailable,
          scriptDraft: kotlinScriptDraftOutlineAvailable,
        })] : []),
        ...(webStructureDocument ? [webStructureView(
          webStructureDocument, refactorKitStatus.capabilities, refactorKitSymbolNavigation,
          getWebStructureDocument, (path) => editorAdapter.readPreviewContent(path), () => {
            refactorKitSymbolNavigation.setLanguage(webStructureDocument.languageId);
            revealWorkbenchPanel("leftSidebar");
            setShowCSearch(false);
            setActiveActivity("search");
          },
        )] : []),
      ])),
      Object.freeze({
        id: "java-intelligence",
        group: desktopToolActivities.navigation,
        label: "Java",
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
            javaCursorScope={JSON.stringify([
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
            onCancelJavaReferences={cancelJavaReferences}
            onNavigateJavaReference={navigateJdtReference}
            onNavigateJavaCallHierarchy={navigateJdtCallHierarchy}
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
      ...(projectSymbolDiscoveryStatus || kotlinProjectSymbolDiscovery?.status === "waiting" ||
        (kotlinWorkspaceSymbolsAvailable && kotlinWorkspaceSymbolContext) ? [{
        id: "kotlin-project-symbols",
        group: desktopToolActivities.navigation,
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
        group: desktopToolActivities.navigation,
        label: kotlinSearchTitle,
        title: kotlinSearchTitle,
        content: <KotlinSearchPanel
          title={kotlinSearchTitle}
          message={kotlinSearch.message}
          result={kotlinSearch.kind === "usages" ? filteredUsageResult : kotlinSearch.result}
          recovery={kotlinSearch.recovery}
          usage={kotlinSearch.kind === "usages" ? {
            filters: availableUsageFilters,
            filter: selectedUsageFilter,
            count: kotlinUsageLocations?.length ?? 0,
            returnedCount: returnedUsageCount,
            canStep: canStepKotlinUsages,
            current: kotlinUsageLocations?.[kotlinUsageIndex],
            currentIndex: kotlinUsageIndex,
            selectFilter: selectUsageFilter,
            select: selectKotlinUsage,
            step: stepKotlinUsage,
          } : undefined}
          open={openKotlinSearchResult}
          openCompilerSettings={openKotlinCompilerSettings}
          openJavaProject={openJavaProject}
        />,
      } satisfies PanelLayoutActivityContribution] : []),
      Object.freeze({
        id: "java-execution",
        group: desktopToolActivities.run,
        label: "JVM execution",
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
        id: "polyglot-execution",
        group: desktopToolActivities.run,
        label: "Polyglot build & test",
        title: "Cargo, Python/pytest, Go, .NET, and CMake/CTest execution",
        content: (
          <PolyglotExecutionPanel
            controller={polyglotExecution}
            activeFilePath={activeFilePath}
            onNavigateLocation={(loc) => {
              const snap = getWorkspaceContext();
              void documentNavigation.navigateToLocation(
                loc.file,
                {
                  kind: "point",
                  point: { lineNumber: Math.max(1, loc.line), column: Math.max(1, loc.column) },
                },
                () => {
                  const now = getWorkspaceContext();
                  return (
                    !now.isSwitching &&
                    now.workspaceId === snap.workspaceId &&
                    now.generation === snap.generation
                  );
                },
              );
            }}
          />
        ),
      } satisfies PanelLayoutActivityContribution),
      Object.freeze({
        id: "dap-debugger",
        group: desktopToolActivities.run,
        label: "DAP debugger",
        title: "Multi-language Debug Adapter Protocol debugger",
        content: (
          <DapDebuggerPanel
            controller={dapDebugger}
            activeFilePath={activeFilePath}
            activeCursorLine={activeCursorPosition?.line ?? null}
            onOpenLocation={(filePath, line) => {
              const snap = getWorkspaceContext();
              void documentNavigation.navigateToLocation(
                filePath,
                { kind: "point", point: { lineNumber: Math.max(1, line), column: 1 } },
                () => {
                  const now = getWorkspaceContext();
                  return (
                    !now.isSwitching &&
                    now.workspaceId === snap.workspaceId &&
                    now.generation === snap.generation
                  );
                },
              );
            }}
          />
        ),
      } satisfies PanelLayoutActivityContribution),
      Object.freeze({
        id: "java-project-model",
        group: desktopToolActivities.project,
        label: "JVM project model",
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
              revealWorkbenchPanel("bottomPanel");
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
            onProjectCreated={adoptCreatedJavaProject}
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
            onNavigateLocation={javaProjectRefactoring.navigate}
            canRefactorType={(operation, type) => javaProjectRefactoring.canReview({ operation, type })}
            onRefactorType={(operation, type) => { void javaProjectRefactoring.review({ operation, type }); }}
            canEncapsulateField={(field) => javaProjectRefactoring.canReview({ operation: "encapsulate-field", field })}
            onEncapsulateField={(field) => { void javaProjectRefactoring.review({ operation: "encapsulate-field", field }); }}
            canRefactorPackage={(pkg) => javaProjectRefactoring.canReview({ operation: "move-package", pkg })}
            onRefactorPackage={(pkg) => { void javaProjectRefactoring.review({ operation: "move-package", pkg }); }}
            canMoveSourceRoot={(sourceRoot) => javaProjectRefactoring.canReview({ operation: "move-source-root", sourceRoot })}
            onMoveSourceRoot={(sourceRoot) => { void javaProjectRefactoring.review({ operation: "move-source-root", sourceRoot }); }}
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
      Object.freeze({
        id: "enterprise-jvm",
        group: desktopToolActivities.project,
        label: "Spring / Jakarta",
        title: "Spring Boot, Jakarta EE, Micronaut, and Quarkus DI graph, HTTP endpoints, and configuration",
        content: (
          <EnterpriseJvmPanel
            workspaceId={workspaceInfo?.id ?? null}
            workspaceGeneration={workspace.generation}
            workspaceReady={Boolean(workspaceInfo && !workspace.isLoading && !workspaceSwitching)}
            dirtyEnterpriseFiles={listDirtyEnterpriseFiles(editorState)}
            onInspect={() =>
              refactorKitAdapter.inspectEnterpriseWorkspace({
                unsavedOverlays: collectEnterpriseUnsavedOverlays(editorStore.getState()),
              })
            }
            onOpenLocation={(filePath, line, character) => {
              const snap = getWorkspaceContext();
              void documentNavigation.navigateToLocation(
                filePath,
                {
                  kind: "point",
                  point: {
                    lineNumber: Math.max(1, line + 1),
                    column: Math.max(1, character + 1),
                  },
                },
                () => {
                  const now = getWorkspaceContext();
                  return (
                    !now.isSwitching &&
                    now.workspaceId === snap.workspaceId &&
                    now.generation === snap.generation
                  );
                },
              );
            }}
            onTryEndpointInHttpClient={(draft) => {
              const snap = getWorkspaceContext();
              if (!snap.workspaceId || snap.isSwitching || snap.isMetadataLoading) return;
              const nonce = ++httpClientPresetNonceRef.current;
              setHttpClientPresetRequest({
                workspaceId: snap.workspaceId,
                generation: snap.generation,
                preset: { nonce, draft },
              });
              revealWorkbenchPanel("bottomPanel");
              activateBottomTab("http-client");
            }}
            onPreviewConfigRename={(key, newKey) =>
              refactorKitAdapter.previewEnterpriseConfigRename({ key, newKey })
            }
            onApplyPlan={async (planId) => {
              const snap = getWorkspaceContext();
              const isCurrent = () => {
                const now = getWorkspaceContext();
                return now.workspaceId === snap.workspaceId && now.generation === snap.generation;
              };
              const res = await refactorKitAdapter.applyLanguageRefactoringPlan(planId);
              const paths =
                res.changedFiles?.map((item) => item.path) ??
                (res.affectedFiles ? [...res.affectedFiles] : []);
              if (res.transactionId && paths.length > 0) {
                appliedLanguageTransactionsRef.current.set(res.transactionId, paths);
              }
              if (paths.length > 0) {
                await reconcileSavedRefactoring(
                  paths.map((path) => ({
                    path,
                    change: "edit" as const,
                    primary: path === activeFilePath,
                  })),
                  isCurrent,
                );
              }
              return res;
            }}
            onDiscardPlan={(planId) => refactorKitAdapter.discardLanguageRefactoringPlan(planId)}
            onRollbackTransaction={async (transactionId) => {
              const snap = getWorkspaceContext();
              const isCurrent = () => {
                const now = getWorkspaceContext();
                return now.workspaceId === snap.workspaceId && now.generation === snap.generation;
              };
              const res =
                await refactorKitAdapter.rollbackLanguageRefactoringTransaction(transactionId);
              const tracked = appliedLanguageTransactionsRef.current.get(transactionId);
              appliedLanguageTransactionsRef.current.delete(transactionId);
              const paths =
                res.changedFiles?.map((item) => item.path) ??
                (tracked && tracked.length > 0 ? tracked : []);
              if (paths.length > 0) {
                await reconcileSavedRefactoring(
                  paths.map((path) => ({
                    path,
                    change: "edit" as const,
                    primary: path === activeFilePath,
                  })),
                  isCurrent,
                );
              }
              return res;
            }}
          />
        ),
      } satisfies PanelLayoutActivityContribution),
    ]);
  }, [
    activeActivity,
    activeLanguage,
    activeFilePath,
    activeManagedCompanionOverlays,
    activeManagedDraftContent,
    activeManagedFileDirty,
    activeManagedStructureLanguage,
    queryManagedDocumentSymbols,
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
    webStructureDocument,
    getWebStructureDocument,
    refactorKitSymbolNavigation,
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
    openFileProgrammatically,
    openWorkbenchTerminal,
    coverageSourcePaths,
    getWorkspaceContext,
    gradleImportEnabled,
    gradleImportScope,
    terminal.state.capabilities?.available,
    terminal.controller,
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
    cancelJavaReferences,
    navigateJdtReference,
    navigateJdtCallHierarchy,
    openReportedJavaTestSource,
    refactorKitStatus.capabilities,
    refactorKitStatus.isChecking,
    refactorKitStatus.refresh,
    javaProjectModel,
    javaProjectContext,
    recoverSavedJavaSources,
    adoptCreatedJavaProject,
    javaProjectTextSearch,
    beginJavaProjectWrite,
    reconcileMavenModuleRenameChanges,
    mavenModuleRenameTransaction,
    onMavenModuleRenameSourceChanged,
    javaProjectRefactoring,
    revealGeneratedJavaSourceRoot,
    openJavaRefactoring,
    javaWritesInProgress,
    javaTransactionRecovery,
    javaRefactoring,
    documentNavigation,
    refactorKitSymbolNavigation,
    javaExecution,
    polyglotExecution,
    dapDebugger,
    sourceBreakpoints,
  ]);

  useLayoutEffect(() => {
    if (activeActivity === "xcom2-project" && xcom2ProjectActivityContributions.length === 0) {
      setActiveActivity("explorer");
    }
  }, [activeActivity, xcom2ProjectActivityContributions]);

  const displayedLanguageServiceStatus = javaLanguage.status;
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
      shortcut: shortcutLabel(keymap.preference, "workbench.settings"),
      run: handleOpenSettings,
    },
    {
      id: "workbench.reset-panel-layout",
      label: "Reset Panel Layout",
      category: "Workbench",
      run: resetPanelLayout,
    },
    ...workspaceEntry.commands,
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
    id: "workbench.navigate-back", label: "Navigate Back", category: "Workbench",
    shortcut: shortcutLabel(keymap.preference, "workbench.navigate-back"),
    run: async () => { await documentNavigation.goBack(); },
  });
  if (documentNavigation.canGoForward) commandPaletteCommands.push({
    id: "workbench.navigate-forward", label: "Navigate Forward", category: "Workbench",
    shortcut: shortcutLabel(keymap.preference, "workbench.navigate-forward"),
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
  if (savedCCursorCommands.length && activeFilePath?.endsWith(".c") && !libraryDocument && !javaWritesInProgress) {
    const path = activeFilePath;
    for (const command of savedCCursorCommands) {
      commandPaletteCommands.push({
        id: command.id, label: command.label, category: "C",
        shortcut: command.kind === "definition" ? "F12" : command.kind === "references" ? "Shift+F12" : "F2",
        run: () => {
          const point = editorViewModel.cursorPosition(path);
          if (point) return command.run(path, point);
        },
      });
    }
  }
  if (cCursorAvailable && activeFilePath?.endsWith(".c") && !libraryDocument && !savedC.approved) {
    commandPaletteCommands.push({
      id: "c.configure-cursor-navigation", label: "Configure C Navigation", category: "C", run: showSavedCSearch,
    });
  }
  if (cRename.canOpenUndo && !javaWritesInProgress) {
    commandPaletteCommands.push({
      id: "c.undo-last-rename", label: "Undo Last C Rename", category: "C", run: cRename.openUndo,
    });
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
  const javaProjectCommands = workspaceInfo ? javaProjectContextCommands({
    ...getWorkspaceContext(),
    isWriting: javaWritesInProgress,
    controller: javaProjectContext,
  }, () => ({
    ...getWorkspaceContext(),
    isWriting: javaWritesInProgressRef.current,
    controller: javaProjectCommandControllerRef.current,
  }), openJavaProject) : [];
  if (workspaceInfo) {
    commandPaletteCommands.push(
      {
        id: "git.open-source-control", label: "Open Git Source Control", category: "Git",
        run: () => { revealWorkbenchPanel("leftSidebar"); setActiveActivity("git-source-control"); },
      },
      {
        id: "java.show-file-structure",
        label: "Show Java File Structure",
        category: "Java",
        run: () => { revealWorkbenchPanel("leftSidebar"); setActiveActivity("structure"); },
      },
      {
        id: "workspace.go-to-file",
        label: "Go to File",
        category: "Workbench",
        shortcut: shortcutLabel(keymap.preference, "workspace.go-to-file"),
        run: openGoToFile,
      },
      {
        id: "workbench.search-everywhere",
        label: "Search Everywhere",
        category: "Workbench",
        description: "Search commands, files, Java symbols, and project text",
        shortcut: shortcutLabel(keymap.preference, "workbench.search-everywhere"),
        run: openSearchEverywhere,
      },
      {
        id: "workbench.show-files",
        label: "Show Files",
        category: "Workbench",
        shortcut: shortcutLabel(keymap.preference, "workbench.show-files"),
        run: () => { if (workbenchReady) showFiles(); },
      },
      {
        id: "java.intelligence.open",
        label: "Open Java Intelligence",
        category: "Java",
        run: () => {
          revealWorkbenchPanel("leftSidebar");
          setActiveActivity("java-intelligence");
        },
      },
      {
        id: "java.project-model.open",
        label: "Open Java Project Model",
        category: "Java",
        run: () => {
          revealWorkbenchPanel("leftSidebar");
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
        id: "polyglot.execution.open",
        label: "Open Polyglot Build, Test & Run",
        category: "Run",
        run: openPolyglotExecution,
      },
      {
        id: "dap.debugger.open",
        label: "Open Polyglot DAP Debugger",
        category: "Run",
        run: openDapDebugger,
      },
      {
        id: "enterprise.jvm.open",
        label: "Open Spring / Jakarta Enterprise Inspector",
        category: "Project",
        run: openEnterpriseJvm,
      },
      ...(activeFilePath &&
      activeCursorPosition &&
      preferredDapAdapterForFile(activeFilePath) !== null
        ? [
            {
              id: "dap.debugger.toggle-breakpoint",
              label: "DAP: Toggle Breakpoint at Cursor",
              category: "Run",
              shortcut: "F9",
              run: () => {
                dapDebugger.toggleBreakpoint(activeFilePath, activeCursorPosition.line);
              },
            },
          ]
        : []),
      ...(dapDebugger.isSessionActive
        ? [
            {
              id: "dap.debugger.continue",
              label: "DAP: Continue",
              category: "Run",
              shortcut: "F5",
              run: () => {
                void dapDebugger.control("continue");
              },
            },
            {
              id: "dap.debugger.step-over",
              label: "DAP: Step Over",
              category: "Run",
              shortcut: "F10",
              run: () => {
                void dapDebugger.control("stepOver");
              },
            },
            {
              id: "dap.debugger.step-in",
              label: "DAP: Step Into",
              category: "Run",
              shortcut: "F11",
              run: () => {
                void dapDebugger.control("stepIn");
              },
            },
            {
              id: "dap.debugger.step-out",
              label: "DAP: Step Out",
              category: "Run",
              shortcut: "Shift+F11",
              run: () => {
                void dapDebugger.control("stepOut");
              },
            },
            {
              id: "dap.debugger.stop",
              label: "DAP: Stop Debugging",
              category: "Run",
              shortcut: "Shift+F5",
              run: () => {
                void dapDebugger.stop();
              },
            },
          ]
        : []),
      {
        id: "polyglot.execution.build",
        label: `Polyglot Build (${polyglotExecution.selectedToolchain})`,
        category: "Run",
        shortcut: "Alt+Shift+B",
        run: () => {
          openPolyglotExecution();
          void polyglotExecution.execute(
            "build",
            preferredPolyglotToolchainForFile(activeFilePath) ?? undefined,
          );
        },
      },
      {
        id: "polyglot.execution.test",
        label: `Polyglot Test (${polyglotExecution.selectedToolchain})`,
        category: "Run",
        shortcut: "Alt+Shift+T",
        run: () => {
          openPolyglotExecution();
          void polyglotExecution.execute(
            "test",
            preferredPolyglotToolchainForFile(activeFilePath) ?? undefined,
          );
        },
      },
      {
        id: "polyglot.execution.run",
        label: `Polyglot Run (${polyglotExecution.selectedToolchain})`,
        category: "Run",
        shortcut: "Alt+Shift+X",
        run: () => {
          openPolyglotExecution();
          void polyglotExecution.execute(
            "run",
            preferredPolyglotToolchainForFile(activeFilePath) ?? undefined,
          );
        },
      },
      ...(polyglotExecution.isRunning
        ? [
            {
              id: "polyglot.execution.stop",
              label: "Stop Active Polyglot Execution",
              category: "Run",
              run: () => {
                void polyglotExecution.stop();
              },
            },
          ]
        : []),
      {
        id: "java.project-text-search",
        label: "Find in Java Project",
        category: "Java",
        shortcut: "Ctrl/Cmd+Shift+F",
        run: openJavaProjectTextSearch,
      },
    );
    commandPaletteCommands.push(...javaProjectCommands);
    commandPaletteCommands.push(...executionCommands);
    if (!workspace.isLoading) commandPaletteCommands.push(...workspaceTerminalCommands(terminal.controller, (intent) => {
      if (intent === "show") showPanel("bottomPanel");
      else revealWorkbenchPanel("bottomPanel");
      shell.activateBottomTab("terminal");
    }));
    if (savedJavaSymbols.available || javaLanguage.capabilities.workspaceSymbols) {
      commandPaletteCommands.push({
        id: "java.workspace-symbol-search",
        label: "Go to Java Symbol",
        category: "Java",
        shortcut: "Ctrl/Cmd+T",
        run: openPreferredJavaSymbolSearch,
      });
    }
    if (savedJavaSymbols.available && javaLanguage.capabilities.workspaceSymbols) {
      commandPaletteCommands.push({
        id: "java.language-server-symbol-search",
        label: "Go to Java Symbol with JDT LS",
        category: "Java",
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
    if (hasPosition && javaAssistanceCapabilities.signature) {
      commandPaletteCommands.push({
        id: "java.inspect-signature",
        label: "Show Resolved Java Signature",
        category: "Java",
        run: javaEditorAssistance.showSignature,
      });
    }
    if (hasPosition && javaAssistanceCapabilities.staticCompletion) {
      commandPaletteCommands.push({
        id: "java.complete-static-method",
        label: "Complete Java Static Method",
        category: "Java",
        run: javaEditorAssistance.completeStaticMethod,
      });
    }
    const packageMoveCommand = javaPackageMoveCommandForActiveFile({
      model: javaProjectModel.model,
      activeFilePath,
      projectPath: javaProjectContext.settings.projectPath,
      canReview: (pkg) => javaProjectRefactoring.canReview({ operation: "move-package", pkg }),
      onReview: (pkg) => { void javaProjectRefactoring.review({ operation: "move-package", pkg }); },
    });
    if (packageMoveCommand) commandPaletteCommands.push(packageMoveCommand);
    commandPaletteCommands.push(
      ...javaClassMoveCommandsForActiveFile({
        model: javaProjectModel.model,
        activeFilePath,
        projectPath: javaProjectContext.settings.projectPath,
        canReview: (type) => javaProjectRefactoring.canReview({ operation: "move-class", type }),
        onReview: (type) => { void javaProjectRefactoring.review({ operation: "move-class", type }); },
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
    commandPaletteCommands.push(...javaLspProjectRecoveryCommands({
      lspCapabilities: javaLspCapabilities,
      projectContextAvailable: javaProjectContextStatus === "available",
    }, javaProjectCommands.find(command => command.id === "java.project-context.synchronize")));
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
  if (!libraryDocument) {
    commandPaletteCommands.push({
      id: "workbench.refactor-hub",
      label: "Refactor…",
      category: "Refactor",
      description: "Open refactoring actions for the active language and RefactorKit status",
      run: () => setRefactorHubOpen(true),
    });
  }
  if (activeFilePath) {
    commandPaletteCommands.push({
      id: "editor.go-to-line",
      label: "Go to Line:Column…",
      category: "Navigate",
      shortcut: "Ctrl+G",
      run: () => setGoToLineOpen(true),
    });
  }
  if (activeFilePath && activeManagedLanguage && !libraryDocument) {
    const displayName = managedLanguageDisplayName(activeManagedLanguage);
    const isPlainCWithSavedNav = activeFilePath.endsWith(".c") && savedCCursorCommands.length > 0;
    if (supportsManagedNavigation(activeManagedLanguage)) {
      commandPaletteCommands.push({
        id: `refactorkit.${activeManagedLanguage}.document-symbols`,
        label: `Go to ${displayName} Symbol in File`,
        category: `${displayName} · RefactorKit`,
        shortcut: "Ctrl/Cmd+Shift+O",
        run: () => {
          revealWorkbenchPanel("leftSidebar");
          setActiveActivity("structure");
        },
      });
    }
    if (!isPlainCWithSavedNav && activeCursorPosition && supportsManagedNavigation(activeManagedLanguage)) {
      const point = { lineNumber: activeCursorPosition.line, column: activeCursorPosition.column };
      commandPaletteCommands.push(
        {
          id: `refactorkit.${activeManagedLanguage}.definition`,
          label: `Go to ${displayName} Definition`,
          category: `${displayName} · RefactorKit`,
          shortcut: "F12",
          run: () => {
            void multiLanguageNavigation.goToDefinition(activeManagedLanguage, activeFilePath, point);
          },
        },
        {
          id: `refactorkit.${activeManagedLanguage}.type-definition`,
          label: `Go to ${displayName} Type Definition`,
          category: `${displayName} · RefactorKit`,
          shortcut: "Ctrl/Cmd+Shift+F12",
          run: () => {
            void multiLanguageNavigation.goToTypeDefinition(
              activeManagedLanguage,
              activeFilePath,
              point,
            );
          },
        },
        {
          id: `refactorkit.${activeManagedLanguage}.implementation`,
          label: `Go to ${displayName} Implementation`,
          category: `${displayName} · RefactorKit`,
          shortcut: "Ctrl/Cmd+F12",
          run: () => {
            void multiLanguageNavigation.goToImplementation(
              activeManagedLanguage,
              activeFilePath,
              point,
            );
          },
        },
        {
          id: `refactorkit.${activeManagedLanguage}.references`,
          label: `Find ${displayName} References`,
          category: `${displayName} · RefactorKit`,
          shortcut: "Shift+F12",
          run: () => {
            void multiLanguageNavigation.findReferences(activeManagedLanguage, activeFilePath, point);
          },
        },
        {
          id: `refactorkit.${activeManagedLanguage}.call-hierarchy`,
          label: `Show ${displayName} Call Hierarchy`,
          category: `${displayName} · RefactorKit`,
          shortcut: "Ctrl/Cmd+Alt+H",
          run: () => {
            void multiLanguageNavigation.showCallHierarchy(
              activeManagedLanguage,
              activeFilePath,
              point,
            );
          },
        },
      );
    }
    commandPaletteCommands.push(
      {
        id: `refactorkit.${activeManagedLanguage}.check-diagnostics`,
        label: `Check ${displayName} Diagnostics`,
        category: `${displayName} · RefactorKit`,
        shortcut: "Alt+Shift+D",
        run: () => {
          void multiLanguageDiagnostics.checkFile(activeManagedLanguage, activeFilePath).then((res) => {
            if (res.diagnostics.length > 0) {
              revealWorkbenchPanel("bottomPanel");
              activateBottomTab("problems");
            }
          }).catch(() => undefined);
        },
      },
      {
        id: `refactorkit.${activeManagedLanguage}.organize-imports-preview`,
        label: `Organize ${displayName} Imports (Preview)…`,
        category: `${displayName} · RefactorKit`,
        shortcut: "Alt+Shift+O",
        run: () => {
          setRefactorHubInitialAction("organizeImports");
          setRefactorHubOpen(true);
        },
      },
      {
        id: `refactorkit.${activeManagedLanguage}.extract-variable-preview`,
        label: `Extract ${displayName} Variable (Preview)…`,
        category: `${displayName} · RefactorKit`,
        shortcut: "Ctrl/Cmd+Alt+V",
        run: () => {
          setRefactorHubInitialAction("extractVariable");
          setRefactorHubOpen(true);
        },
      },
      {
        id: `refactorkit.${activeManagedLanguage}.extract-function-preview`,
        label: `Extract ${displayName} Function (Preview)…`,
        category: `${displayName} · RefactorKit`,
        shortcut: "Ctrl/Cmd+Alt+M",
        run: () => {
          setRefactorHubInitialAction("extractFunction");
          setRefactorHubOpen(true);
        },
      },
    );
    if (supportsManagedFormat(activeManagedLanguage)) {
      commandPaletteCommands.push({
        id: `refactorkit.${activeManagedLanguage}.format-preview`,
        label: `Format ${displayName} File (Preview)…`,
        category: `${displayName} · RefactorKit`,
        shortcut: "Alt+Shift+F",
        run: () => {
          setRefactorHubInitialAction("format");
          setRefactorHubOpen(true);
        },
      });
    }
    if (supportsManagedRename(activeManagedLanguage)) {
      commandPaletteCommands.push({
        id: `refactorkit.${activeManagedLanguage}.rename-preview`,
        label: `Rename ${displayName} Symbol…`,
        category: `${displayName} · RefactorKit`,
        shortcut: "F2",
        run: () => {
          setRefactorHubInitialAction("rename");
          setRefactorHubOpen(true);
        },
      });
    }
  }
  if (workspaceInfo) {
    const onSaveEnabled =
      workspaceEditorPreferences.preferences.checkManagedDiagnosticsOnSave !== false;
    commandPaletteCommands.push({
      id: "refactorkit.toggle-diagnostics-on-save",
      label: onSaveEnabled
        ? "Disable Automatic Multi-Language Diagnostics on Save"
        : "Enable Automatic Multi-Language Diagnostics on Save",
      category: "Refactor",
      run: () => {
        workspaceEditorPreferences.save({
          ...workspaceEditorPreferences.preferences,
          checkManagedDiagnosticsOnSave: !onSaveEnabled,
        });
      },
    });
  }

  const activeBackgroundTask = workspaceSwitching
    ? "Switching workspace…"
    : isWorkspaceLoading || workspaceMetadataLoading
      ? "Loading workspace…"
      : dapDebugger.taskLabel
        ? dapDebugger.taskLabel
        : polyglotExecution.taskLabel
          ? polyglotExecution.taskLabel
        : multiLanguageNavigation.taskLabel
          ? multiLanguageNavigation.taskLabel
          : multiLanguageDiagnostics.isChecking
            ? `Checking ${activeManagedLanguage ? managedLanguageDisplayName(activeManagedLanguage) : "file"} diagnostics…`
            : javaLanguage.refreshing
              ? "Refreshing Java LSP…"
              : refactorKitStatus.isChecking
                ? "Checking RefactorKit…"
                : null;

  return (
    <div
      className="h-full w-full flex flex-col"
      style={{ background: "var(--surface-background)" }}
    >
      <DesktopWorkbenchHeader
        workspace={workspaceInfo}
        loading={isWorkspaceLoading}
        ready={workbenchReady}
        keymap={keymap.preference}
        gitBranch={gitWorkspace.snapshot?.branch ?? null}
        folderSupported={Boolean(workspace.openFolder)}
        openWorkspaces={workspaceEntry.openWorkspaces}
        openFolder={workspaceEntry.actions.openFolder}
        openNewProject={workspaceEntry.actions.newProject}
        onSaveAll={() => { void editorCommands.saveAll(); }}
        xcomAvailable={Boolean(projectFoundry)}
        openXcom={projectFoundryController.open}
        openSettings={handleOpenSettings}
        openSearch={openSearchEverywhere}
        openCommands={() => setCommandPaletteOpen(true)}
        history={documentNavigation}
        openRefactoring={libraryDocument ? undefined : () => setRefactorHubOpen(true)}
        openGit={() => { revealWorkbenchPanel("leftSidebar"); setActiveActivity("git-source-control"); }}
        openStructure={() => { revealWorkbenchPanel("leftSidebar"); setActiveActivity("structure"); }}
        openExecution={() => {
          revealWorkbenchPanel("leftSidebar");
          if (
            polyglotExecution.isRunning ||
            preferredPolyglotToolchainForFile(activeFilePath) !== null
          ) {
            setActiveActivity("polyglot-execution");
          } else {
            setActiveActivity("java-execution");
          }
        }}
        onToggleLeftSidebar={shell.toggleLeftSidebar}
        onToggleBottomPanel={shell.toggleBottomPanel}
      />
      <div className="min-h-0 flex-1">
        <DesktopWorkbenchLayout
          statusBarLeft={
            <>
              {gitWorkspace.snapshot?.branch ? (
                <button
                  type="button"
                  className="statusbar-item"
                  title="Open Git Source Control"
                  onClick={() => {
                    revealWorkbenchPanel("leftSidebar");
                    setActiveActivity("git-source-control");
                  }}
                >
                  <Icon type="git-branch" size={12} className="mr-1" />
                  <span>{gitWorkspace.snapshot.branch}</span>
                  {gitWorkspace.snapshot.files.length > 0 ? (
                    <span className="ml-1 opacity-75">({gitWorkspace.snapshot.files.length})</span>
                  ) : null}
                </button>
              ) : null}
              <button
                type="button"
                className="statusbar-item"
                title="Open Problems"
                onClick={() => {
                  revealWorkbenchPanel("bottomPanel");
                  activateBottomTab("problems");
                }}
              >
                {(() => {
                  const errors = problemItems.filter((item) => item.severity === "error").length;
                  const warnings = problemItems.filter((item) => item.severity === "warning").length;
                  return `${errors} E · ${warnings} W`;
                })()}
              </button>
              {!libraryDocument ? (
                <button
                  type="button"
                  className="statusbar-item"
                  title="Open Refactor Hub and RefactorKit status"
                  onClick={() => setRefactorHubOpen(true)}
                >
                  <Icon type="wrench" size={11} className="mr-1" />
                  {refactorKitStatus.isChecking
                    ? "RefactorKit: checking…"
                    : refactorKitStatus.status?.available
                      ? `RefactorKit ${refactorKitStatus.status.version ?? refactorKitStatus.capabilities?.providerVersion ?? "ready"}`
                      : "RefactorKit: unavailable"}
                </button>
              ) : null}
              {activeBackgroundTask ? (
                <span
                  className="statusbar-item flex items-center gap-1"
                  role="status"
                  aria-live="polite"
                  data-testid="statusbar-background-task"
                >
                  <Icon type="spinner" size={11} className="animate-spin" />
                  <span>{activeBackgroundTask}</span>
                </span>
              ) : null}
            </>
          }
          statusBarRight={
            <>
              {layoutSaveFailed && (
                <span className="statusbar-item" role="status">Panel layout could not be saved.</span>
              )}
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
              <button
                type="button"
                className="statusbar-item"
                role="status"
                aria-label="Recovery checkpoint status"
                title={editorRecovery.error ?? "Toggle recovery and local history"}
                onClick={() => setShowRecovery((shown) => !shown)}
              >
                Recovery: {editorRecovery.status}
              </button>
              {activeFilePath && activeLanguage ? (
                <button
                  type="button"
                  className="statusbar-item uppercase"
                  title="Open Refactor & Language Tools"
                  onClick={() => setRefactorHubOpen(true)}
                >
                  {activeLanguage}
                </button>
              ) : null}
              {activeCursorPosition ? (
                <button
                  type="button"
                  className="statusbar-item"
                  title="Go to Line:Column… (Ctrl+G)"
                  onClick={() => setGoToLineOpen(true)}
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
                </button>
              ) : null}
            </>
          }
          explorerActivityLabel="Files"
          activityContributions={activityContributions}
          activeActivity={activeActivity}
          onActivityChange={setActiveActivity}
          rightSidebarAriaLabel="Agent tool window"
          rightSidebarOpen={agentDockOpen}
          rightSidebarToggle={{
            label: "Agent",
            title: "AI Workbench",
            disabled: !agentDockOpen && !workbenchReady,
            onToggle: () => setAgentDock({ generation: workspace.generation, open: !agentDockOpen }),
          }}
          rightSidebarContent={activeAgentDock ? (
            <AgentWorkbenchFeature
              dockOpen={agentDockOpen}
              terminal={terminal.controller}
              pi={piWorkspaceAgentAdapter}
              workspace={workspaceInfo}
              scope={{
                workspaceId: workspace.currentWorkspaceId,
                generation: workspace.generation,
                isSwitching: workspaceSwitching,
                isMetadataLoading: workspace.isLoading || workspaceMetadataLoading,
              }}
              getWorkspaceContext={getWorkspaceContext}
              openTerminal={openWorkbenchTerminal}
              openFile={openFileProgrammatically}
              navigate={documentNavigation.navigateToLocation}
            />
          ) : null}
          searchActivityContent={
            <WorkspaceSymbolSearchActivity
              state={savedC}
              showC={showCSearch}
              setShowC={setShowCSearch}
              capabilities={refactorKitStatus.capabilities}
            >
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
            </WorkspaceSymbolSearchActivity>
          }
          onResizeLeft={shell.resizeLeft}
          onResizeRight={shell.resizeRight}
          onResizeBottom={shell.resizeBottom}
          onResizeCommit={rememberPanelSize}
          onToggleLeftSidebar={shell.toggleLeftSidebar}
          onToggleBottomPanel={shell.toggleBottomPanel}
          leftSidebar={
            <LeftSidebar
              title="Files"
              isVisible={leftSidebarVisible}
              {...explorerSections}
              workspaceContent={
                <WorkspaceExplorer
                  registry={workspaceRegistry}
                  currentWorkspaceId={workspaceEntry.activeId}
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
                loadingPaths={fileExplorer.loadingPaths}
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
                onRefactorFile={(node) => {
                  retireKotlinNavigation();
                  void desktopEditorController.selectTreeFile(node);
                  setRefactorHubOpen(true);
                }}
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
                workspaceRootPath={workspaceInfo?.rootPath ?? null}
                onRenameNode={async (targetNode, newName) => {
                  if (javaWritesInProgressRef.current) {
                    throw new Error("Wait for the workspace write to finish before renaming files or folders.");
                  }
                  const matchesTarget = (filePath: string) =>
                    filePath === targetNode.path || filePath.startsWith(`${targetNode.path}/`);
                  const dirtyTab = editorState.tabs.find((tab) => matchesTarget(tab.filePath) && tab.isDirty);
                  if (dirtyTab) {
                    throw new Error(
                      `Save or discard unsaved changes in ${dirtyTab.filePath} before renaming.`,
                    );
                  }
                  const started = getWorkspaceContext();
                  if (!started.workspaceId || started.isSwitching || started.isMetadataLoading) {
                    throw new Error("No active workspace is ready for renaming.");
                  }
                  const isCurrent = () => {
                    const now = getWorkspaceContext();
                    return (
                      now.workspaceId === started.workspaceId &&
                      now.generation === started.generation &&
                      !now.isSwitching &&
                      !now.isMetadataLoading
                    );
                  };
                  const parentIdx = targetNode.path.lastIndexOf("/");
                  const parentPrefix = parentIdx > 0 ? `${targetNode.path.slice(0, parentIdx)}/` : "";
                  const destinationBase = `${parentPrefix}${newName}`;
                  const affectedOpenTabs = editorState.tabs
                    .filter((tab) => matchesTarget(tab.filePath))
                    .map((tab) => ({
                      previousPath: tab.filePath,
                      path:
                        tab.filePath === targetNode.path
                          ? destinationBase
                          : `${destinationBase}${tab.filePath.slice(targetNode.path.length)}`,
                      change: "move" as const,
                      primary: tab.filePath === editorState.activeFilePath,
                    }));
                  const endWrite = editorViewModel.beginExternalWrite();
                  try {
                    await fileTreeViewModel.rename(targetNode.path, newName);
                  } finally {
                    endWrite();
                  }
                  if (affectedOpenTabs.length > 0) {
                    await reconcileSavedRefactoring(affectedOpenTabs, isCurrent);
                  } else if (fileTreeState.selectedFilePath === targetNode.path) {
                    fileTreeViewModel.selectFile(destinationBase);
                  }
                }}
                onDeleteNode={async (targetNode) => {
                  if (javaWritesInProgressRef.current) {
                    throw new Error("Wait for the workspace write to finish before deleting files or folders.");
                  }
                  const matchesTarget = (filePath: string) =>
                    filePath === targetNode.path || filePath.startsWith(`${targetNode.path}/`);
                  const dirtyTab = editorState.tabs.find((tab) => matchesTarget(tab.filePath) && tab.isDirty);
                  if (dirtyTab) {
                    throw new Error(
                      `Save or discard unsaved changes in ${dirtyTab.filePath} before deleting.`,
                    );
                  }
                  const started = getWorkspaceContext();
                  if (!started.workspaceId || started.isSwitching || started.isMetadataLoading) {
                    throw new Error("No active workspace is ready for deletion.");
                  }
                  const isCurrent = () => {
                    const now = getWorkspaceContext();
                    return (
                      now.workspaceId === started.workspaceId &&
                      now.generation === started.generation &&
                      !now.isSwitching &&
                      !now.isMetadataLoading
                    );
                  };
                  const affectedOpenTabs = editorState.tabs
                    .filter((tab) => matchesTarget(tab.filePath))
                    .map((tab) => ({
                      path: tab.filePath,
                      change: "delete" as const,
                      primary: tab.filePath === editorState.activeFilePath,
                    }));
                  const endWrite = editorViewModel.beginExternalWrite();
                  try {
                    await fileTreeViewModel.delete(targetNode.path);
                  } finally {
                    endWrite();
                  }
                  if (affectedOpenTabs.length > 0) {
                    await reconcileSavedRefactoring(affectedOpenTabs, isCurrent);
                  }
                }}
              />
            </LeftSidebar>
          }
          mainContent={
            <div className="h-full min-h-0 flex flex-col">
              {refactorKitImport.successMessage || refactorKitImport.canReviewUndo || refactorKitImport.undoUncertain || refactorKitImport.applyUncertain ? (
                <div
                  role="status"
                  aria-label="Java import status"
                  aria-live="polite"
                  className={refactorKitImport.undoUncertain || refactorKitImport.applyUncertain
                    ? "border-b border-amber-500/40 bg-amber-950/40 px-3 py-2 text-sm text-amber-100"
                    : "border-b border-green-500/40 bg-green-950/40 px-3 py-2 text-sm text-green-100"}
                >
                  {refactorKitImport.applyUncertain ? (
                    <span>The import outcome could not be confirmed. Refresh the workspace and compare open buffers with disk.</span>
                  ) : null}
                  {refactorKitImport.undoUncertain ? (
                    <span>An import undo could not be confirmed. Refresh the workspace and compare open buffers with disk.</span>
                  ) : null}
                  {!refactorKitImport.applyUncertain && !refactorKitImport.undoUncertain
                    ? refactorKitImport.undoInProgress ? "Undoing Java import…" : refactorKitImport.successMessage
                    : null}
                  {refactorKitImport.canReviewUndo && !refactorKitImport.dialog ? (
                    <button type="button" className="ml-3 underline" disabled={refactorKitImport.undoInProgress}
                      onClick={refactorKitImport.reviewUndo}>
                      Review Undo Import
                    </button>
                  ) : null}
                  {refactorKitImport.undoUncertain ? (
                    <button type="button" className="ml-3 underline" onClick={refactorKitImport.dismissUndoWarning}>
                      Dismiss Undo warning
                    </button>
                  ) : null}
                  {refactorKitImport.applyUncertain ? (
                    <button type="button" className="ml-3 underline" onClick={refactorKitImport.dismissApplyWarning}>
                      Dismiss Apply warning
                    </button>
                  ) : null}
                </div>
              ) : null}
              {editorDiagnostic ? (
                <InlineBanner tone="error">
                  <strong>Problema apertura file:</strong> {editorDiagnostic.filePath} —{" "}
                  {editorDiagnostic.message}
                </InlineBanner>
              ) : null}
              <section className={`document-split-pane document-split-pane--${documentViewMode}`}>
                <header className="document-split-pane__toolbar">
                  <nav className="document-split-pane__breadcrumbs" aria-label="Active file path">
                    {activeFilePath ? (
                      activeFilePath.split("/").map((segment, index, parts) => (
                        <span key={`${index}-${segment}`} className="inline-flex items-center gap-1 min-w-0">
                          {index > 0 ? <span className="document-split-pane__crumb-sep" aria-hidden="true">›</span> : null}
                          <span className={index === parts.length - 1 ? "document-split-pane__crumb-current truncate" : "truncate"}>
                            {segment}
                          </span>
                        </span>
                      ))
                    ) : (
                      <span className="opacity-60">No file open</span>
                    )}
                  </nav>
                  <div className="document-split-pane__actions">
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
                      ref={diskComparisonTrigger}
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
                  </div>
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
                    editorError={editorCommands.error}
                    onClose={() => setShowRecovery(false)}
                  />
                )}
                {diskComparison.comparison && (
                  <EditorDiskComparisonDialog
                    comparison={diskComparison.comparison}
                    busy={diskComparison.busy}
                    error={editorCommands.error}
                    returnFocusRef={diskComparisonTrigger}
                    onCancel={diskComparison.cancel}
                    onUseDiskVersion={() => {
                      void diskComparison.useDiskVersion();
                    }}
                  />
                )}
                {editorCommands.error && !diskComparison.comparison && !(showRecovery && editorRecovery.review) && (
                  <InlineBanner tone="error">{editorCommands.error}</InlineBanner>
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
                {!libraryDocument && activeLanguage === "java" && javaEditorAssistance.signatureNotice && (
                  <JavaSignatureNotice
                    notice={javaEditorAssistance.signatureNotice}
                    dismiss={javaEditorAssistance.dismissSignature}
                    openJavaProject={javaEditorAssistance.signatureNeedsJavaProject ? openJavaProject : undefined}
                  />
                )}
                {!libraryDocument && activeLanguage === "java" && javaEditorAssistance.completionNotice && (
                  <JavaStaticCompletionNotice
                    notice={javaEditorAssistance.completionNotice}
                    dismiss={javaEditorAssistance.dismissCompletion}
                    select={javaEditorAssistance.acceptCompletion}
                    openJavaProject={javaEditorAssistance.completionNeedsJavaProject ? openJavaProject : undefined}
                  />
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
                        onSelectionChange={
                          libraryDocument
                            ? undefined
                            : (path, span) => {
                                setManagedEditorSelection(span ? { filePath: path, span } : null);
                              }
                        }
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
                        onOpenRefactorHub={
                          libraryDocument ? undefined : () => setRefactorHubOpen(true)
                        }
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
                        cursorNavigationCommands={
                          !libraryDocument && !javaWritesInProgress
                            ? managedEditorCursorCommands.length > 0
                              ? managedEditorCursorCommands
                              : savedCCursorCommands.length && activeFilePath?.endsWith(".c")
                                ? savedCCursorCommands
                                : undefined
                            : undefined
                        }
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
                        managedLanguageAssist={managedLanguageEditorAssist}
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
                                implementationsAvailable: javaNavigationQueryCapabilities.implementations,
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
                        emptyContent={
                          <WorkspaceWelcome workspace={workbenchReady ? workspaceInfo : null}
                            recent={workbenchReady ? workspaceEntry.recent : []}
                            transitioning={isWorkspaceLoading || Boolean(switchingWorkspaceId)}
                            choosingFolder={workspace.isChoosingFolder}
                            actions={workspaceEntry.actions}
                            openRecent={workspaceEntry.openRecentFromWelcome}
                            showRecent={workspaceEntry.openRecent}
                            goToFile={workbenchReady ? openGoToFile : undefined}
                            createFile={workbenchReady ? fileExplorer.createFile : undefined}
                            fileLocation={refactorKitImport.selectedDirectoryPath ?? "Workspace root"} />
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
                        resolveInclude={async (relativePath) => {
                          const origin = getWorkspaceContext();
                          if (!origin.workspaceId) return null;
                          try {
                            const included = await editorAdapter.readPreviewContent(relativePath);
                            const current = getWorkspaceContext();
                            if (
                              current.workspaceId !== origin.workspaceId ||
                              current.generation !== origin.generation
                            ) {
                              return null;
                            }
                            return included.content;
                          } catch {
                            return null;
                          }
                        }}
                        resolveImage={async (relativePath) => {
                          const origin = getWorkspaceContext();
                          if (!origin.workspaceId || !editorAdapter.readPreviewImage) return null;
                          try {
                            const dataUrl = await editorAdapter.readPreviewImage(relativePath);
                            const current = getWorkspaceContext();
                            if (
                              current.workspaceId !== origin.workspaceId ||
                              current.generation !== origin.generation
                            ) {
                              return null;
                            }
                            return dataUrl;
                          } catch {
                            return null;
                          }
                        }}
                      />
                    </div>
                  ) : null}
                </div>
              </section>
            </div>
          }
          bottomContent={visible => (
            <DesktopToolWindows tools={bottomTools} activeId={shell.activeBottomTab}
              activate={shell.activateBottomTab} visible={visible} />
          )}
        />
      </div>
      <CommandPalette
        commands={commandPaletteCommands}
        onClose={() => setCommandPaletteOpen(false)}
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
          onClose={retireKotlinEditReview}
        />
      )}
      {(workspaceEntry.dialog?.view === "workspaces" || workspaceEntry.dialog?.view === "recent") && (
        <RecentWorkspacesDialog
          workspaces={workspaceEntry.recent}
          workspaceName={workspaceInfo?.name}
          actions={workspaceEntry.dialog.view === "workspaces" ? workspaceEntry.actions : undefined}
          onSwitch={workspaceEntry.switchRecent}
          onClose={workspaceEntry.close}
        />
      )}
      {workspaceEntry.dialog?.view === "new-project" && workspaceInfo && (
        <WorkspaceProjectCreation workspaceId={workspaceInfo.id} generation={workspaceEntry.dialog.generation}
          workspaceName={workspaceInfo.name}
          javaScaffold={javaProjectScaffoldAdapter}
          polyglotScaffold={polyglotProjectScaffoldAdapter}
          getWorkspaceContext={getWorkspaceContext}
          adoptJavaProject={adoptCreatedJavaProject}
          adoptPolyglotProject={adoptCreatedPolyglotProject}
          canStartJava={!javaProjectContext.isBusy && !javaWritesInProgress && !javaProjectTextSearch.isBusy}
          openXcom={projectFoundry ? projectFoundryController.open : undefined}
          close={workspaceEntry.close} />
      )}
      {workspaceEntry.dialog?.view === "clone" && workspaceAdapter.repositoryClone &&
        workspaceAdapter.folders && workspace.openFolderSelection && (
        <RepositoryCloneDialog port={workspaceAdapter.repositoryClone} discard={workspaceAdapter.folders.discard}
          activate={workspace.openFolderSelection} close={workspaceEntry.close} />
      )}
      <WorkspaceFileQuickOpenDialog
        enabled={workbenchReady}
        onClose={() => setWorkspaceFileQuickOpen(false)}
        onOpenFile={openWorkspaceQuickOpenFile}
        open={workspaceFileQuickOpen}
        search={searchWorkspaceFiles}
        workspaceGeneration={workspace.generation}
      />
      <SearchEverywhereDialog
        commands={commandPaletteCommands}
        enabled={workbenchReady}
        kotlinSymbols={searchEverywhereKotlinSymbols}
        onSearchSavedJavaSymbols={savedJavaSymbols.available ? savedJavaSymbols.open : undefined}
        onClose={() => setSearchEverywhereOpen(false)}
        open={searchEverywhereOpen}
        sources={workbenchSearchSources}
        workspaceGeneration={workspace.generation}
      />
      {savedJavaSymbols.dialog && (
        <SavedJavaSymbolsDialog {...savedJavaSymbols.dialog} generation={workspace.generation}
          search={savedJavaSymbols.search} openSymbol={savedJavaSymbols.openSymbol} onClose={savedJavaSymbols.close} />
      )}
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
              ? refactorKitImport.dialog.message ?? REFACTOR_KIT_IMPORT_UNAVAILABLE
              : undefined
          }
          errorMessage={refactorKitImport.dialog.message}
          onCancel={refactorKitImport.cancel}
          onApply={(plan) => {
            void refactorKitImport.applyDisplayedPlan(plan);
          }}
          onRollback={() => {
            void refactorKitImport.rollbackDisplayedTransaction();
          }}
        />
      ) : null}
      <JavaRefactoringReview
        controller={javaRefactoring}
        capabilities={refactorKitStatus.capabilities}
        projectContext={javaProjectContext.context}
        projectPath={javaProjectContext.settings.projectPath}
        searchJavaTypes={javaLanguage.searchWorkspaceSymbols}
        searchCleanupFiles={searchWorkspaceFiles}
        workspaceGeneration={workspace.generation}
        availableOperations={javaRefactoringAvailabilityForDialog.preview}
        applicableOperations={javaRefactoringAvailabilityForDialog.apply}
        navigateReference={(reference, isCurrent) => navigateJavaReference(reference, isCurrent, true)}
      />
      <CRenameReviewDialog controller={cRename} />
      {refactorHubOpen && (
        <RefactorHubDialog
          activeFilePath={activeFilePath}
          activeLanguage={detectRefactorHubLanguage(activeFilePath)}
          engine={{
            available: refactorKitStatus.status?.available === true,
            checking: refactorKitStatus.isChecking,
            version: refactorKitStatus.status?.version ?? refactorKitStatus.capabilities?.providerVersion ?? null,
            apiVersion: refactorKitStatus.capabilities?.apiVersion ?? null,
            error: refactorKitStatus.error,
          }}
          java={{
            previewCount: javaRefactoringAvailabilityForDialog.preview.length,
            applyCount: javaRefactoringAvailabilityForDialog.apply.length,
            canOpenDialog: !libraryDocument,
            onOpenDialog: () => {
              const path = editorViewModel.activeFilePath;
              javaRefactoring.open("rename-class", {
                kind: "class",
                path: path?.endsWith(".java") ? path : "",
                identity: "",
              });
            },
            canCleanupFile: Boolean(
              activeFilePath?.endsWith(".java") &&
              javaRefactoringAvailabilityForDialog.preview.includes("batch-cleanup"),
            ),
            onCleanupFile: () => {
              if (!activeFilePath?.endsWith(".java")) return;
              javaRefactoring.open("batch-cleanup", {
                kind: "file",
                path: activeFilePath,
                identity: activeFilePath,
              });
            },
            canReopenApplied: javaRefactoring.canReopenApplied,
            onReopenApplied: () => javaRefactoring.reopenApplied(),
            onOpenProjectModel: () => {
              revealWorkbenchPanel("leftSidebar");
              setActiveActivity("java-project-model");
            },
            modernize: (() => {
              const activeJavaFile =
                activeFilePath && !libraryDocument && activeFilePath.endsWith(".java")
                  ? activeFilePath
                  : null;
              const activeJavaDirty = Boolean(
                activeJavaFile &&
                  editorState.tabs.some((tab) => tab.filePath === activeJavaFile && tab.isDirty),
              );
              const captureCurrent = () => {
                const snap = getWorkspaceContext();
                return () => {
                  const now = getWorkspaceContext();
                  return now.workspaceId === snap.workspaceId && now.generation === snap.generation;
                };
              };
              return {
                activeJavaFile,
                activeFileDirty: activeJavaDirty,
                onInspectProcessors: refactorKitAdapter.inspectJavaAnnotationProcessors
                  ? () =>
                      refactorKitAdapter.inspectJavaAnnotationProcessors!({
                        unsavedOverlays: collectEnterpriseUnsavedOverlays(editorStore.getState()),
                      })
                  : undefined,
                onPreviewModernize: refactorKitAdapter.previewJavaModernize
                  ? ({ targetJdk, scope, recipes }) => {
                      const state = editorStore.getState();
                      const fileTarget = scope === "file" && activeJavaFile ? activeJavaFile : undefined;
                      const fileTabDirty = Boolean(
                        fileTarget &&
                          state.tabs.some((tab) => tab.filePath === fileTarget && tab.isDirty),
                      );
                      const unsavedContent =
                        fileTarget && fileTabDirty ? state.contents[fileTarget] : undefined;
                      return refactorKitAdapter.previewJavaModernize!({
                        ...(fileTarget ? { file: fileTarget } : {}),
                        targetJdk,
                        recipes,
                        ...(typeof unsavedContent === "string" ? { unsavedContent } : {}),
                      });
                    }
                  : undefined,
                onApplyDraftPreview: applyManagedDraftPreview,
                onApplyPlan: refactorKitAdapter.applyLanguageRefactoringPlan
                  ? async (planId) => {
                      const isCurrent = captureCurrent();
                      const res = await refactorKitAdapter.applyLanguageRefactoringPlan!(planId);
                      const paths =
                        res.changedFiles?.map((item) => item.path) ??
                        (res.affectedFiles ? [...res.affectedFiles] : []);
                      if (res.transactionId && paths.length > 0) {
                        appliedLanguageTransactionsRef.current.set(res.transactionId, paths);
                      }
                      if (paths.length > 0) {
                        await reconcileSavedRefactoring(
                          paths.map((path) => ({
                            path,
                            change: "edit" as const,
                            primary: path === activeFilePath,
                          })),
                          isCurrent,
                        );
                      }
                      return res;
                    }
                  : undefined,
                onDiscardPlan: refactorKitAdapter.discardLanguageRefactoringPlan
                  ? (planId) => refactorKitAdapter.discardLanguageRefactoringPlan!(planId)
                  : undefined,
                onRollbackTransaction: refactorKitAdapter.rollbackLanguageRefactoringTransaction
                  ? async (transactionId) => {
                      const isCurrent = captureCurrent();
                      const res =
                        await refactorKitAdapter.rollbackLanguageRefactoringTransaction!(
                          transactionId,
                        );
                      const tracked = appliedLanguageTransactionsRef.current.get(transactionId);
                      appliedLanguageTransactionsRef.current.delete(transactionId);
                      const paths =
                        res.changedFiles?.map((item) => item.path) ??
                        (tracked && tracked.length > 0 ? tracked : []);
                      if (paths.length > 0) {
                        await reconcileSavedRefactoring(
                          paths.map((path) => ({
                            path,
                            change: "edit" as const,
                            primary: path === activeFilePath,
                          })),
                          isCurrent,
                        );
                      }
                      return res;
                    }
                  : undefined,
              };
            })(),
          }}
          kotlin={{
            actions: kotlinSavedReviewActions.map(({ id, label, available, run }) => ({
              id,
              label,
              available,
              detail: available
                ? "Ready to preview with RefactorKit."
                : "Requires a saved .kt file, active cursor (for symbol actions), and project context when needed.",
              onRun: run,
            })),
            statusNote: kotlinDocument?.path.endsWith(".kt")
              ? kotlinDiagnosticStatus ?? "Actions below reflect current RefactorKit capabilities for this Kotlin file."
              : "Open a saved .kt file to review Kotlin refactoring actions.",
          }}
          c={(() => {
            const isCOrCpp = Boolean(
              activeFilePath &&
                (activeFilePath.endsWith(".C") ||
                  /\.(?:c|h|cc|cpp|cxx|c\+\+|hh|hpp|hxx|h\+\+|ipp|tpp|ixx|cppm|ccm|cxxm)$/i.test(
                    activeFilePath,
                  )),
            );
            const activeTabDirty = Boolean(
              activeFilePath &&
                editorState.tabs.some((tab) => tab.filePath === activeFilePath && tab.isDirty),
            );
            const cursorLine = activeCursorPosition ? Math.max(0, activeCursorPosition.line - 1) : null;
            const cursorColumn = activeCursorPosition ? Math.max(0, activeCursorPosition.column - 1) : null;
            const captureCurrent = () => {
              const snap = getWorkspaceContext();
              return () => {
                const now = getWorkspaceContext();
                return now.workspaceId === snap.workspaceId && now.generation === snap.generation;
              };
            };
            return {
              previewAdvertised: supportsSavedCRenamePreview(refactorKitStatus.capabilities),
              toolchainApproved: savedC.approved,
              fileIsCSource: Boolean(activeFilePath?.endsWith(".c")),
              fileDirty: activeTabDirty,
              canRenameAtCursor: Boolean(
                cRenameAvailable &&
                  activeFilePath?.endsWith(".c") &&
                  !libraryDocument &&
                  !javaWritesInProgress &&
                  activeCursorPosition,
              ),
              onRenameAtCursor: () => {
                if (!activeFilePath) return;
                const point = editorViewModel.cursorPosition(activeFilePath);
                if (!point) return;
                const source = captureSavedCCursor(editorStore, activeFilePath, point);
                if (source) cRename.open(source);
              },
              canUndoLastRename: Boolean(cRename.canOpenUndo && !javaWritesInProgress),
              onUndoLastRename: () => cRename.openUndo(),
              canConfigureToolchain: supportsSavedCSymbolOperation(refactorKitStatus.capabilities, "search"),
              onConfigureToolchain: showSavedCSearch,
              fileIsCOrCpp: isCOrCpp,
              cursorLine,
              cursorColumn,
              selectionRange: isCOrCpp ? activeSelectionForManagedFile : null,
              onInspectCppCapabilities: refactorKitAdapter.getCppLanguageCapabilities
                ? () => refactorKitAdapter.getCppLanguageCapabilities!()
                : undefined,
              onCheckCppDiagnostics: (standard) =>
                multiLanguageDiagnostics.checkFile(
                  "cpp",
                  isCOrCpp ? activeFilePath ?? undefined : undefined,
                  standard,
                ),
              onPreviewCppFormat:
                isCOrCpp && activeFilePath && !libraryDocument && refactorKitAdapter.previewCppFormat
                  ? (standard) =>
                      refactorKitAdapter.previewCppFormat!({
                        file: activeFilePath,
                        standard,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "cpp", activeFilePath),
                      })
                  : undefined,
              onPreviewCppOrganizeImports:
                isCOrCpp &&
                activeFilePath &&
                !libraryDocument &&
                refactorKitAdapter.previewLanguageOrganizeImports
                  ? (standard) =>
                      refactorKitAdapter.previewLanguageOrganizeImports!({
                        languageId: "cpp",
                        file: activeFilePath,
                        standard,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "cpp", activeFilePath),
                      })
                  : undefined,
              onPreviewCppRename:
                isCOrCpp &&
                activeFilePath &&
                !libraryDocument &&
                cursorLine !== null &&
                cursorColumn !== null &&
                refactorKitAdapter.previewLanguageRename
                  ? (newName, standard) =>
                      refactorKitAdapter.previewLanguageRename!({
                        languageId: "cpp",
                        file: activeFilePath,
                        line: cursorLine,
                        character: cursorColumn,
                        newName,
                        standard,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "cpp", activeFilePath),
                      })
                  : undefined,
              onPreviewCppExtract:
                isCOrCpp &&
                activeFilePath &&
                !libraryDocument &&
                activeSelectionForManagedFile &&
                refactorKitAdapter.previewLanguageExtract
                  ? (kind, newName, standard) =>
                      refactorKitAdapter.previewLanguageExtract!({
                        languageId: "cpp",
                        file: activeFilePath,
                        startLine: activeSelectionForManagedFile.startLine,
                        startCharacter: activeSelectionForManagedFile.startCharacter,
                        endLine: activeSelectionForManagedFile.endLine,
                        endCharacter: activeSelectionForManagedFile.endCharacter,
                        kind,
                        ...(newName ? { newName } : {}),
                        standard,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "cpp", activeFilePath),
                      })
                  : undefined,
              onPreviewCppInline:
                isCOrCpp &&
                activeFilePath &&
                !libraryDocument &&
                cursorLine !== null &&
                cursorColumn !== null &&
                refactorKitAdapter.previewLanguageInline
                  ? (standard) =>
                      refactorKitAdapter.previewLanguageInline!({
                        languageId: "cpp",
                        file: activeFilePath,
                        line: cursorLine,
                        character: cursorColumn,
                        standard,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "cpp", activeFilePath),
                      })
                  : undefined,
              onPreviewCppSafeDelete:
                isCOrCpp &&
                activeFilePath &&
                !libraryDocument &&
                cursorLine !== null &&
                cursorColumn !== null &&
                refactorKitAdapter.previewLanguageSafeDelete
                  ? (standard) =>
                      refactorKitAdapter.previewLanguageSafeDelete!({
                        languageId: "cpp",
                        file: activeFilePath,
                        line: cursorLine,
                        character: cursorColumn,
                        standard,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "cpp", activeFilePath),
                      })
                  : undefined,
              onInspectCppSignature:
                isCOrCpp &&
                activeFilePath &&
                !libraryDocument &&
                cursorLine !== null &&
                cursorColumn !== null &&
                refactorKitAdapter.inspectLanguageSignature
                  ? (standard) =>
                      refactorKitAdapter.inspectLanguageSignature!({
                        languageId: "cpp",
                        file: activeFilePath,
                        line: cursorLine,
                        character: cursorColumn,
                        standard,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "cpp", activeFilePath),
                      })
                  : undefined,
              onPreviewCppChangeSignature:
                isCOrCpp &&
                activeFilePath &&
                !libraryDocument &&
                cursorLine !== null &&
                cursorColumn !== null &&
                refactorKitAdapter.previewLanguageChangeSignature
                  ? (parameters, standard) =>
                      refactorKitAdapter.previewLanguageChangeSignature!({
                        languageId: "cpp",
                        file: activeFilePath,
                        line: cursorLine,
                        character: cursorColumn,
                        parameters,
                        standard,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "cpp", activeFilePath),
                      })
                  : undefined,
              onApplyCppDraftPreview: applyManagedDraftPreview,
              onApplyCppPlan: refactorKitAdapter.applyLanguageRefactoringPlan
                ? async (planId) => {
                    const isCurrent = captureCurrent();
                    const res = await refactorKitAdapter.applyLanguageRefactoringPlan!(planId);
                    if (res.transactionId && res.affectedFiles?.length) {
                      appliedLanguageTransactionsRef.current.set(
                        res.transactionId,
                        res.affectedFiles,
                      );
                    }
                    if (res.affectedFiles?.length) {
                      await reconcileSavedRefactoring(
                        res.affectedFiles.map((path) => ({
                          path,
                          change: "edit" as const,
                          primary: path === activeFilePath,
                        })),
                        isCurrent,
                      );
                    }
                    return res;
                  }
                : undefined,
              onDiscardCppPlan: refactorKitAdapter.discardLanguageRefactoringPlan
                ? (planId) => refactorKitAdapter.discardLanguageRefactoringPlan!(planId)
                : undefined,
              onRollbackCppTransaction: refactorKitAdapter.rollbackLanguageRefactoringTransaction
                ? async (transactionId) => {
                    const isCurrent = captureCurrent();
                    const res = await refactorKitAdapter.rollbackLanguageRefactoringTransaction!(transactionId);
                    const tracked = appliedLanguageTransactionsRef.current.get(transactionId);
                    appliedLanguageTransactionsRef.current.delete(transactionId);
                    const filesToReconcile =
                      tracked && tracked.length > 0
                        ? tracked
                        : activeFilePath
                          ? [activeFilePath]
                          : [];
                    if (filesToReconcile.length > 0) {
                      await reconcileSavedRefactoring(
                        filesToReconcile.map((path) => ({
                          path,
                          change: "edit" as const,
                          primary: path === activeFilePath,
                        })),
                        isCurrent,
                      );
                    }
                    return res;
                  }
                : undefined,
            };
          })()}
          typescript={(() => {
            const isTsOrJs = Boolean(
              activeFilePath && /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i.test(activeFilePath),
            );
            const activeTsLang =
              activeFilePath && /\.(?:js|jsx|mjs|cjs)$/i.test(activeFilePath)
                ? "javascript"
                : "typescript";
            const activeTabDirty = Boolean(
              activeFilePath &&
                editorState.tabs.some((tab) => tab.filePath === activeFilePath && tab.isDirty),
            );
            const cursorLine = activeCursorPosition
              ? Math.max(0, activeCursorPosition.line - 1)
              : null;
            const cursorColumn = activeCursorPosition
              ? Math.max(0, activeCursorPosition.column - 1)
              : null;
            const captureCurrent = () => {
              const snap = getWorkspaceContext();
              return () => {
                const now = getWorkspaceContext();
                return now.workspaceId === snap.workspaceId && now.generation === snap.generation;
              };
            };
            const accepted = refactorKitSymbolNavigation.acceptedSession;
            const matchingSession =
              accepted && accepted.languageId === activeTsLang ? accepted : null;
            const canPreviewOrganizeImports = Boolean(
              isTsOrJs &&
                activeFilePath &&
                !libraryDocument &&
                !activeTabDirty &&
                matchingSession &&
                refactorKitAdapter.previewTypeScriptRefactoring,
            );
            const organizeImportsDisabledReason = !isTsOrJs
              ? "Open a saved TypeScript or JavaScript file first."
              : activeTabDirty
                ? "Save the active file before previewing organizeImports."
                : !matchingSession
                  ? `Start a ${activeTsLang} semantic session in Search first.`
                  : "The active RefactorKit adapter does not expose previewTypeScriptRefactoring.";
            return {
              onOpenSymbolSearch: () => {
                setShowCSearch(false);
                revealWorkbenchPanel("leftSidebar");
                setActiveActivity("search");
              },
              canCheckDiagnostics: Boolean(
                isTsOrJs && !libraryDocument && !workspace.isLoading,
              ),
              onCheckDiagnostics: () => {
                void refactorKitDiagnostics.request();
              },
              onListRefactorings:
                isTsOrJs && refactorKitAdapter.listTypeScriptRefactorings
                  ? () => refactorKitAdapter.listTypeScriptRefactorings!(activeTsLang)
                  : undefined,
              onPreviewOrganizeImports:
                canPreviewOrganizeImports && activeFilePath && matchingSession
                  ? (mode) =>
                      refactorKitAdapter.previewTypeScriptRefactoring!({
                        languageId: activeTsLang,
                        operation: "organizeImports",
                        arguments: { file: activeFilePath, mode },
                        expectedSnapshotHash: matchingSession.startSnapshotHash.replace(
                          /^sha256:/,
                          "",
                        ),
                        semanticLease: matchingSession.semanticLease,
                      })
                  : undefined,
              onPreviewSourceFileRelocation:
                canPreviewOrganizeImports && activeFilePath && matchingSession
                  ? (targetFile) =>
                      refactorKitAdapter.previewTypeScriptRefactoring!({
                        languageId: activeTsLang,
                        operation: "sourceFileRelocation",
                        arguments: { file: activeFilePath, targetFile },
                        expectedSnapshotHash: matchingSession.startSnapshotHash.replace(
                          /^sha256:/,
                          "",
                        ),
                        semanticLease: matchingSession.semanticLease,
                      })
                  : undefined,
              organizeImportsDisabledReason,
              managed: {
                fileIsTypeScriptOrJs: isTsOrJs,
                fileDirty: activeTabDirty,
                cursorLine,
                cursorColumn,
                selectionRange: isTsOrJs ? activeSelectionForManagedFile : null,
                onInspectCapabilities: refactorKitAdapter.getLanguageCapabilities
                  ? () => refactorKitAdapter.getLanguageCapabilities!("typescript")
                  : undefined,
                onCheckDiagnostics: () =>
                  multiLanguageDiagnostics.checkFile(
                    "typescript",
                    isTsOrJs ? activeFilePath ?? undefined : undefined,
                  ),
                onPreviewOrganizeImports:
                  isTsOrJs &&
                  activeFilePath &&
                  !libraryDocument &&
                  refactorKitAdapter.previewLanguageOrganizeImports
                    ? (mode) =>
                        refactorKitAdapter.previewLanguageOrganizeImports!({
                          languageId: "typescript",
                          file: activeFilePath,
                          mode,
                          ...collectManagedUnsavedOverlays(
                            editorStore.getState(),
                            "typescript",
                            activeFilePath,
                          ),
                        })
                    : undefined,
                onPreviewRename:
                  isTsOrJs &&
                  activeFilePath &&
                  !libraryDocument &&
                  cursorLine !== null &&
                  cursorColumn !== null &&
                  refactorKitAdapter.previewLanguageRename
                    ? (newName) =>
                        refactorKitAdapter.previewLanguageRename!({
                          languageId: "typescript",
                          file: activeFilePath,
                          line: cursorLine,
                          character: cursorColumn,
                          newName,
                          ...collectManagedUnsavedOverlays(
                            editorStore.getState(),
                            "typescript",
                            activeFilePath,
                          ),
                        })
                    : undefined,
                onPreviewExtract:
                  isTsOrJs &&
                  activeFilePath &&
                  !libraryDocument &&
                  activeSelectionForManagedFile &&
                  refactorKitAdapter.previewLanguageExtract
                    ? (kind, newName) =>
                        refactorKitAdapter.previewLanguageExtract!({
                          languageId: "typescript",
                          file: activeFilePath,
                          startLine: activeSelectionForManagedFile.startLine,
                          startCharacter: activeSelectionForManagedFile.startCharacter,
                          endLine: activeSelectionForManagedFile.endLine,
                          endCharacter: activeSelectionForManagedFile.endCharacter,
                          kind,
                          ...(newName ? { newName } : {}),
                          ...collectManagedUnsavedOverlays(
                            editorStore.getState(),
                            "typescript",
                            activeFilePath,
                          ),
                        })
                    : undefined,
                onPreviewRelocateFile:
                  isTsOrJs &&
                  activeFilePath &&
                  !libraryDocument &&
                  !activeTabDirty &&
                  refactorKitAdapter.previewLanguageRelocateFile
                    ? (targetFile) =>
                        refactorKitAdapter.previewLanguageRelocateFile!({
                          languageId: "typescript",
                          file: activeFilePath,
                          targetFile,
                        })
                    : undefined,
                onPreviewInline:
                  isTsOrJs &&
                  activeFilePath &&
                  !libraryDocument &&
                  cursorLine !== null &&
                  cursorColumn !== null &&
                  refactorKitAdapter.previewLanguageInline
                    ? () =>
                        refactorKitAdapter.previewLanguageInline!({
                          languageId: "typescript",
                          file: activeFilePath,
                          line: cursorLine,
                          character: cursorColumn,
                          ...collectManagedUnsavedOverlays(
                            editorStore.getState(),
                            "typescript",
                            activeFilePath,
                          ),
                        })
                    : undefined,
                onPreviewSafeDelete:
                  isTsOrJs &&
                  activeFilePath &&
                  !libraryDocument &&
                  cursorLine !== null &&
                  cursorColumn !== null &&
                  refactorKitAdapter.previewLanguageSafeDelete
                    ? () =>
                        refactorKitAdapter.previewLanguageSafeDelete!({
                          languageId: "typescript",
                          file: activeFilePath,
                          line: cursorLine,
                          character: cursorColumn,
                          ...collectManagedUnsavedOverlays(
                            editorStore.getState(),
                            "typescript",
                            activeFilePath,
                          ),
                        })
                    : undefined,
                onInspectSignature:
                  isTsOrJs &&
                  activeFilePath &&
                  !libraryDocument &&
                  cursorLine !== null &&
                  cursorColumn !== null &&
                  refactorKitAdapter.inspectLanguageSignature
                    ? () =>
                        refactorKitAdapter.inspectLanguageSignature!({
                          languageId: "typescript",
                          file: activeFilePath,
                          line: cursorLine,
                          character: cursorColumn,
                          ...collectManagedUnsavedOverlays(
                            editorStore.getState(),
                            "typescript",
                            activeFilePath,
                          ),
                        })
                    : undefined,
                onPreviewChangeSignature:
                  isTsOrJs &&
                  activeFilePath &&
                  !libraryDocument &&
                  cursorLine !== null &&
                  cursorColumn !== null &&
                  refactorKitAdapter.previewLanguageChangeSignature
                    ? (parameters: readonly LanguageChangeSignatureParamInput[]) =>
                        refactorKitAdapter.previewLanguageChangeSignature!({
                          languageId: "typescript",
                          file: activeFilePath,
                          line: cursorLine,
                          character: cursorColumn,
                          parameters,
                          ...collectManagedUnsavedOverlays(
                            editorStore.getState(),
                            "typescript",
                            activeFilePath,
                          ),
                        })
                    : undefined,
                onApplyDraftPreview: applyManagedDraftPreview,
                onApplyPlan: refactorKitAdapter.applyLanguageRefactoringPlan
                  ? async (planId) => {
                      const isCurrent = captureCurrent();
                      const res = await refactorKitAdapter.applyLanguageRefactoringPlan!(planId);
                      if (res.transactionId && res.affectedFiles?.length) {
                        appliedLanguageTransactionsRef.current.set(
                          res.transactionId,
                          res.affectedFiles,
                        );
                      }
                      const changes =
                        res.changedFiles && res.changedFiles.length > 0
                          ? res.changedFiles
                          : (res.affectedFiles ?? []).map((path) => ({
                              path,
                              change: "edit" as const,
                              primary: path === activeFilePath,
                            }));
                      if (changes.length > 0) {
                        await reconcileSavedRefactoring(changes, isCurrent);
                      }
                      return res;
                    }
                  : undefined,
                onDiscardPlan: refactorKitAdapter.discardLanguageRefactoringPlan
                  ? (planId) => refactorKitAdapter.discardLanguageRefactoringPlan!(planId)
                  : undefined,
                onRollbackTransaction: refactorKitAdapter.rollbackLanguageRefactoringTransaction
                  ? async (transactionId) => {
                      const isCurrent = captureCurrent();
                      const res = await refactorKitAdapter.rollbackLanguageRefactoringTransaction!(
                        transactionId,
                      );
                      const tracked = appliedLanguageTransactionsRef.current.get(transactionId);
                      appliedLanguageTransactionsRef.current.delete(transactionId);
                      const changes =
                        res.changedFiles && res.changedFiles.length > 0
                          ? res.changedFiles
                          : (
                              tracked && tracked.length > 0
                                ? tracked
                                : activeFilePath
                                  ? [activeFilePath]
                                  : []
                            ).map((path) => ({
                              path,
                              change: "edit" as const,
                              primary: path === activeFilePath,
                            }));
                      if (changes.length > 0) {
                        await reconcileSavedRefactoring(changes, isCurrent);
                      }
                      return res;
                    }
                  : undefined,
              },
            };
          })()}
          rust={(() => {
            const isRust = Boolean(activeFilePath && /\.rs$/i.test(activeFilePath));
            const activeTabDirty = Boolean(
              activeFilePath &&
                editorState.tabs.some((tab) => tab.filePath === activeFilePath && tab.isDirty),
            );
            const cursorLine = activeCursorPosition ? Math.max(0, activeCursorPosition.line - 1) : null;
            const cursorColumn = activeCursorPosition ? Math.max(0, activeCursorPosition.column - 1) : null;
            const captureCurrent = () => {
              const snap = getWorkspaceContext();
              return () => {
                const now = getWorkspaceContext();
                return now.workspaceId === snap.workspaceId && now.generation === snap.generation;
              };
            };
            return {
              fileIsRustSource: isRust,
              fileDirty: activeTabDirty,
              cursorLine,
              cursorColumn,
              selectionRange: isRust ? activeSelectionForManagedFile : null,
              onInspectCapabilities: refactorKitAdapter.getRustLanguageCapabilities
                ? () => refactorKitAdapter.getRustLanguageCapabilities!()
                : undefined,
              onCheckDiagnostics: () =>
                multiLanguageDiagnostics.checkFile("rust", isRust ? activeFilePath ?? undefined : undefined),
              onPreviewFormat:
                isRust && activeFilePath && !libraryDocument && refactorKitAdapter.previewRustFormat
                  ? () =>
                      refactorKitAdapter.previewRustFormat!({
                        file: activeFilePath,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "rust", activeFilePath),
                      })
                  : undefined,
              onPreviewOrganizeImports:
                isRust &&
                activeFilePath &&
                !libraryDocument &&
                refactorKitAdapter.previewLanguageOrganizeImports
                  ? () =>
                      refactorKitAdapter.previewLanguageOrganizeImports!({
                        languageId: "rust",
                        file: activeFilePath,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "rust", activeFilePath),
                      })
                  : undefined,
              onPreviewRename:
                isRust &&
                activeFilePath &&
                !libraryDocument &&
                cursorLine !== null &&
                cursorColumn !== null &&
                refactorKitAdapter.previewLanguageRename
                  ? (newName) =>
                      refactorKitAdapter.previewLanguageRename!({
                        languageId: "rust",
                        file: activeFilePath,
                        line: cursorLine,
                        character: cursorColumn,
                        newName,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "rust", activeFilePath),
                      })
                  : undefined,
              onPreviewExtract:
                isRust &&
                activeFilePath &&
                !libraryDocument &&
                activeSelectionForManagedFile &&
                refactorKitAdapter.previewLanguageExtract
                  ? (kind, newName) =>
                      refactorKitAdapter.previewLanguageExtract!({
                        languageId: "rust",
                        file: activeFilePath,
                        startLine: activeSelectionForManagedFile.startLine,
                        startCharacter: activeSelectionForManagedFile.startCharacter,
                        endLine: activeSelectionForManagedFile.endLine,
                        endCharacter: activeSelectionForManagedFile.endCharacter,
                        kind,
                        ...(newName ? { newName } : {}),
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "rust", activeFilePath),
                      })
                  : undefined,
              onPreviewInline:
                isRust &&
                activeFilePath &&
                !libraryDocument &&
                cursorLine !== null &&
                cursorColumn !== null &&
                refactorKitAdapter.previewLanguageInline
                  ? () =>
                      refactorKitAdapter.previewLanguageInline!({
                        languageId: "rust",
                        file: activeFilePath,
                        line: cursorLine,
                        character: cursorColumn,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "rust", activeFilePath),
                      })
                  : undefined,
              onPreviewSafeDelete:
                isRust &&
                activeFilePath &&
                !libraryDocument &&
                cursorLine !== null &&
                cursorColumn !== null &&
                refactorKitAdapter.previewLanguageSafeDelete
                  ? () =>
                      refactorKitAdapter.previewLanguageSafeDelete!({
                        languageId: "rust",
                        file: activeFilePath,
                        line: cursorLine,
                        character: cursorColumn,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "rust", activeFilePath),
                      })
                  : undefined,
              onInspectSignature:
                isRust &&
                activeFilePath &&
                !libraryDocument &&
                cursorLine !== null &&
                cursorColumn !== null &&
                refactorKitAdapter.inspectLanguageSignature
                  ? () =>
                      refactorKitAdapter.inspectLanguageSignature!({
                        languageId: "rust",
                        file: activeFilePath,
                        line: cursorLine,
                        character: cursorColumn,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "rust", activeFilePath),
                      })
                  : undefined,
              onPreviewChangeSignature:
                isRust &&
                activeFilePath &&
                !libraryDocument &&
                cursorLine !== null &&
                cursorColumn !== null &&
                refactorKitAdapter.previewLanguageChangeSignature
                  ? (parameters) =>
                      refactorKitAdapter.previewLanguageChangeSignature!({
                        languageId: "rust",
                        file: activeFilePath,
                        line: cursorLine,
                        character: cursorColumn,
                        parameters,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "rust", activeFilePath),
                      })
                  : undefined,
              onApplyDraftPreview: applyManagedDraftPreview,
              onApplyPlan: refactorKitAdapter.applyLanguageRefactoringPlan
                ? async (planId) => {
                    const isCurrent = captureCurrent();
                    const res = await refactorKitAdapter.applyLanguageRefactoringPlan!(planId);
                    if (res.transactionId && res.affectedFiles?.length) {
                      appliedLanguageTransactionsRef.current.set(
                        res.transactionId,
                        res.affectedFiles,
                      );
                    }
                    if (res.affectedFiles?.length) {
                      await reconcileSavedRefactoring(
                        res.affectedFiles.map((path) => ({
                          path,
                          change: "edit" as const,
                          primary: path === activeFilePath,
                        })),
                        isCurrent,
                      );
                    }
                    return res;
                  }
                : undefined,
              onDiscardPlan: refactorKitAdapter.discardLanguageRefactoringPlan
                ? (planId) => refactorKitAdapter.discardLanguageRefactoringPlan!(planId)
                : undefined,
              onRollbackTransaction: refactorKitAdapter.rollbackLanguageRefactoringTransaction
                ? async (transactionId) => {
                    const isCurrent = captureCurrent();
                    const res = await refactorKitAdapter.rollbackLanguageRefactoringTransaction!(transactionId);
                    const tracked = appliedLanguageTransactionsRef.current.get(transactionId);
                    appliedLanguageTransactionsRef.current.delete(transactionId);
                    const filesToReconcile =
                      tracked && tracked.length > 0
                        ? tracked
                        : activeFilePath
                          ? [activeFilePath]
                          : [];
                    if (filesToReconcile.length > 0) {
                      await reconcileSavedRefactoring(
                        filesToReconcile.map((path) => ({
                          path,
                          change: "edit" as const,
                          primary: path === activeFilePath,
                        })),
                        isCurrent,
                      );
                    }
                    return res;
                  }
                : undefined,
            };
          })()}
          python={(() => {
            const isPython = Boolean(activeFilePath && /\.(?:py|pyi)$/i.test(activeFilePath));
            const activeTabDirty = Boolean(
              activeFilePath &&
                editorState.tabs.some((tab) => tab.filePath === activeFilePath && tab.isDirty),
            );
            const cursorLine = activeCursorPosition ? Math.max(0, activeCursorPosition.line - 1) : null;
            const cursorColumn = activeCursorPosition ? Math.max(0, activeCursorPosition.column - 1) : null;
            const captureCurrent = () => {
              const snap = getWorkspaceContext();
              return () => {
                const now = getWorkspaceContext();
                return now.workspaceId === snap.workspaceId && now.generation === snap.generation;
              };
            };
            return {
              fileIsPythonSource: isPython,
              fileDirty: activeTabDirty,
              cursorLine,
              cursorColumn,
              selectionRange: isPython ? activeSelectionForManagedFile : null,
              onInspectCapabilities: refactorKitAdapter.getPythonLanguageCapabilities
                ? () => refactorKitAdapter.getPythonLanguageCapabilities!()
                : undefined,
              onCheckDiagnostics: () =>
                multiLanguageDiagnostics.checkFile("python", isPython ? activeFilePath ?? undefined : undefined),
              onPreviewFormat:
                isPython && activeFilePath && !libraryDocument && refactorKitAdapter.previewLanguageFormat
                  ? () =>
                      refactorKitAdapter.previewLanguageFormat!({
                        languageId: "python",
                        file: activeFilePath,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "python", activeFilePath),
                      })
                  : undefined,
              onPreviewOrganizeImports:
                isPython &&
                activeFilePath &&
                !libraryDocument &&
                refactorKitAdapter.previewLanguageOrganizeImports
                  ? () =>
                      refactorKitAdapter.previewLanguageOrganizeImports!({
                        languageId: "python",
                        file: activeFilePath,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "python", activeFilePath),
                      })
                  : undefined,
              onPreviewRename:
                isPython &&
                activeFilePath &&
                !libraryDocument &&
                cursorLine !== null &&
                cursorColumn !== null &&
                refactorKitAdapter.previewLanguageRename
                  ? (newName) =>
                      refactorKitAdapter.previewLanguageRename!({
                        languageId: "python",
                        file: activeFilePath,
                        line: cursorLine,
                        character: cursorColumn,
                        newName,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "python", activeFilePath),
                      })
                  : undefined,
              onPreviewExtract:
                isPython &&
                activeFilePath &&
                !libraryDocument &&
                activeSelectionForManagedFile &&
                refactorKitAdapter.previewLanguageExtract
                  ? (kind, newName) =>
                      refactorKitAdapter.previewLanguageExtract!({
                        languageId: "python",
                        file: activeFilePath,
                        startLine: activeSelectionForManagedFile.startLine,
                        startCharacter: activeSelectionForManagedFile.startCharacter,
                        endLine: activeSelectionForManagedFile.endLine,
                        endCharacter: activeSelectionForManagedFile.endCharacter,
                        kind,
                        ...(newName ? { newName } : {}),
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "python", activeFilePath),
                      })
                  : undefined,
              onPreviewInline:
                isPython &&
                activeFilePath &&
                !libraryDocument &&
                cursorLine !== null &&
                cursorColumn !== null &&
                refactorKitAdapter.previewLanguageInline
                  ? () =>
                      refactorKitAdapter.previewLanguageInline!({
                        languageId: "python",
                        file: activeFilePath,
                        line: cursorLine,
                        character: cursorColumn,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "python", activeFilePath),
                      })
                  : undefined,
              onPreviewSafeDelete:
                isPython &&
                activeFilePath &&
                !libraryDocument &&
                cursorLine !== null &&
                cursorColumn !== null &&
                refactorKitAdapter.previewLanguageSafeDelete
                  ? () =>
                      refactorKitAdapter.previewLanguageSafeDelete!({
                        languageId: "python",
                        file: activeFilePath,
                        line: cursorLine,
                        character: cursorColumn,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "python", activeFilePath),
                      })
                  : undefined,
              onInspectSignature:
                isPython &&
                activeFilePath &&
                !libraryDocument &&
                cursorLine !== null &&
                cursorColumn !== null &&
                refactorKitAdapter.inspectLanguageSignature
                  ? () =>
                      refactorKitAdapter.inspectLanguageSignature!({
                        languageId: "python",
                        file: activeFilePath,
                        line: cursorLine,
                        character: cursorColumn,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "python", activeFilePath),
                      })
                  : undefined,
              onPreviewChangeSignature:
                isPython &&
                activeFilePath &&
                !libraryDocument &&
                cursorLine !== null &&
                cursorColumn !== null &&
                refactorKitAdapter.previewLanguageChangeSignature
                  ? (parameters) =>
                      refactorKitAdapter.previewLanguageChangeSignature!({
                        languageId: "python",
                        file: activeFilePath,
                        line: cursorLine,
                        character: cursorColumn,
                        parameters,
                        ...collectManagedUnsavedOverlays(editorStore.getState(), "python", activeFilePath),
                      })
                  : undefined,
              onApplyDraftPreview: applyManagedDraftPreview,
              onApplyPlan: refactorKitAdapter.applyLanguageRefactoringPlan
                ? async (planId) => {
                    const isCurrent = captureCurrent();
                    const res = await refactorKitAdapter.applyLanguageRefactoringPlan!(planId);
                    if (res.transactionId && res.affectedFiles?.length) {
                      appliedLanguageTransactionsRef.current.set(
                        res.transactionId,
                        res.affectedFiles,
                      );
                    }
                    if (res.affectedFiles?.length) {
                      await reconcileSavedRefactoring(
                        res.affectedFiles.map((path) => ({
                          path,
                          change: "edit" as const,
                          primary: path === activeFilePath,
                        })),
                        isCurrent,
                      );
                    }
                    return res;
                  }
                : undefined,
              onDiscardPlan: refactorKitAdapter.discardLanguageRefactoringPlan
                ? (planId) => refactorKitAdapter.discardLanguageRefactoringPlan!(planId)
                : undefined,
              onRollbackTransaction: refactorKitAdapter.rollbackLanguageRefactoringTransaction
                ? async (transactionId) => {
                    const isCurrent = captureCurrent();
                    const res = await refactorKitAdapter.rollbackLanguageRefactoringTransaction!(transactionId);
                    const tracked = appliedLanguageTransactionsRef.current.get(transactionId);
                    appliedLanguageTransactionsRef.current.delete(transactionId);
                    const filesToReconcile =
                      tracked && tracked.length > 0
                        ? tracked
                        : activeFilePath
                          ? [activeFilePath]
                          : [];
                    if (filesToReconcile.length > 0) {
                      await reconcileSavedRefactoring(
                        filesToReconcile.map((path) => ({
                          path,
                          change: "edit" as const,
                          primary: path === activeFilePath,
                        })),
                        isCurrent,
                      );
                    }
                    return res;
                  }
                : undefined,
            };
          })()}
          managedLanguages={(() => {
            const activeTabDirty = Boolean(
              activeFilePath &&
                editorState.tabs.some((tab) => tab.filePath === activeFilePath && tab.isDirty),
            );
            const cursorLine = activeCursorPosition ? Math.max(0, activeCursorPosition.line - 1) : null;
            const cursorColumn = activeCursorPosition ? Math.max(0, activeCursorPosition.column - 1) : null;
            const captureCurrent = () => {
              const snap = getWorkspaceContext();
              return () => {
                const now = getWorkspaceContext();
                return now.workspaceId === snap.workspaceId && now.generation === snap.generation;
              };
            };
            const makeBridge = (
              langId:
                | "yaml"
                | "properties"
                | "html"
                | "css"
                | "go"
                | "scala"
                | "objc"
                | "swift"
                | "groovy"
                | "csharp"
                | "clojure",
              pattern: RegExp,
              supportsFormat: boolean,
              supportsRename: boolean,
            ) => {
              const matches = Boolean(activeFilePath && pattern.test(activeFilePath));
              return {
                fileMatchesLanguage: matches,
                fileDirty: activeTabDirty,
                cursorLine,
                cursorColumn,
                selectionRange: matches ? activeSelectionForManagedFile : null,
                onInspectCapabilities: refactorKitAdapter.getLanguageCapabilities
                  ? () => refactorKitAdapter.getLanguageCapabilities!(langId)
                  : undefined,
                onCheckDiagnostics: () =>
                  multiLanguageDiagnostics.checkFile(langId, matches ? activeFilePath ?? undefined : undefined),
                onPreviewFormat:
                  supportsFormat &&
                  matches &&
                  activeFilePath &&
                  !libraryDocument &&
                  refactorKitAdapter.previewLanguageFormat
                    ? () =>
                        refactorKitAdapter.previewLanguageFormat!({
                          languageId: langId,
                          file: activeFilePath,
                          ...collectManagedUnsavedOverlays(editorStore.getState(), langId, activeFilePath),
                        })
                    : undefined,
                onPreviewOrganizeImports:
                  matches &&
                  activeFilePath &&
                  !libraryDocument &&
                  refactorKitAdapter.previewLanguageOrganizeImports
                    ? () =>
                        refactorKitAdapter.previewLanguageOrganizeImports!({
                          languageId: langId,
                          file: activeFilePath,
                          ...collectManagedUnsavedOverlays(editorStore.getState(), langId, activeFilePath),
                        })
                    : undefined,
                onPreviewRename:
                  supportsRename &&
                  matches &&
                  activeFilePath &&
                  !libraryDocument &&
                  cursorLine !== null &&
                  cursorColumn !== null &&
                  refactorKitAdapter.previewLanguageRename
                    ? (newName: string) =>
                        refactorKitAdapter.previewLanguageRename!({
                          languageId: langId,
                          file: activeFilePath,
                          line: cursorLine,
                          character: cursorColumn,
                          newName,
                          ...collectManagedUnsavedOverlays(editorStore.getState(), langId, activeFilePath),
                        })
                    : undefined,
                onPreviewExtract:
                  matches &&
                  activeFilePath &&
                  !libraryDocument &&
                  activeSelectionForManagedFile &&
                  refactorKitAdapter.previewLanguageExtract
                    ? (kind: "variable" | "function", newName?: string) =>
                        refactorKitAdapter.previewLanguageExtract!({
                          languageId: langId,
                          file: activeFilePath,
                          startLine: activeSelectionForManagedFile.startLine,
                          startCharacter: activeSelectionForManagedFile.startCharacter,
                          endLine: activeSelectionForManagedFile.endLine,
                          endCharacter: activeSelectionForManagedFile.endCharacter,
                          kind,
                          ...(newName ? { newName } : {}),
                          ...collectManagedUnsavedOverlays(editorStore.getState(), langId, activeFilePath),
                        })
                    : undefined,
                onPreviewInline:
                  matches &&
                  activeFilePath &&
                  !libraryDocument &&
                  cursorLine !== null &&
                  cursorColumn !== null &&
                  refactorKitAdapter.previewLanguageInline
                    ? () =>
                        refactorKitAdapter.previewLanguageInline!({
                          languageId: langId,
                          file: activeFilePath,
                          line: cursorLine,
                          character: cursorColumn,
                          ...collectManagedUnsavedOverlays(editorStore.getState(), langId, activeFilePath),
                        })
                    : undefined,
                onPreviewSafeDelete:
                  matches &&
                  activeFilePath &&
                  !libraryDocument &&
                  cursorLine !== null &&
                  cursorColumn !== null &&
                  refactorKitAdapter.previewLanguageSafeDelete
                    ? () =>
                        refactorKitAdapter.previewLanguageSafeDelete!({
                          languageId: langId,
                          file: activeFilePath,
                          line: cursorLine,
                          character: cursorColumn,
                          ...collectManagedUnsavedOverlays(editorStore.getState(), langId, activeFilePath),
                        })
                    : undefined,
                onInspectSignature:
                  langId !== "html" &&
                  langId !== "css" &&
                  langId !== "yaml" &&
                  langId !== "properties" &&
                  matches &&
                  activeFilePath &&
                  !libraryDocument &&
                  cursorLine !== null &&
                  cursorColumn !== null &&
                  refactorKitAdapter.inspectLanguageSignature
                    ? () =>
                        refactorKitAdapter.inspectLanguageSignature!({
                          languageId: langId,
                          file: activeFilePath,
                          line: cursorLine,
                          character: cursorColumn,
                          ...collectManagedUnsavedOverlays(editorStore.getState(), langId, activeFilePath),
                        })
                    : undefined,
                onPreviewChangeSignature:
                  langId !== "html" &&
                  langId !== "css" &&
                  langId !== "yaml" &&
                  langId !== "properties" &&
                  matches &&
                  activeFilePath &&
                  !libraryDocument &&
                  cursorLine !== null &&
                  cursorColumn !== null &&
                  refactorKitAdapter.previewLanguageChangeSignature
                    ? (parameters: readonly LanguageChangeSignatureParamInput[]) =>
                        refactorKitAdapter.previewLanguageChangeSignature!({
                          languageId: langId,
                          file: activeFilePath,
                          line: cursorLine,
                          character: cursorColumn,
                          parameters,
                          ...collectManagedUnsavedOverlays(editorStore.getState(), langId, activeFilePath),
                        })
                    : undefined,
                onApplyDraftPreview: applyManagedDraftPreview,
                onApplyPlan: refactorKitAdapter.applyLanguageRefactoringPlan
                  ? async (planId: string) => {
                      const isCurrent = captureCurrent();
                      const res = await refactorKitAdapter.applyLanguageRefactoringPlan!(planId);
                      if (res.transactionId && res.affectedFiles?.length) {
                        appliedLanguageTransactionsRef.current.set(
                          res.transactionId,
                          res.affectedFiles,
                        );
                      }
                      if (res.affectedFiles?.length) {
                        await reconcileSavedRefactoring(
                          res.affectedFiles.map((path) => ({
                            path,
                            change: "edit" as const,
                            primary: path === activeFilePath,
                          })),
                          isCurrent,
                        );
                      }
                      return res;
                    }
                  : undefined,
                onDiscardPlan: refactorKitAdapter.discardLanguageRefactoringPlan
                  ? (planId: string) => refactorKitAdapter.discardLanguageRefactoringPlan!(planId)
                  : undefined,
                onRollbackTransaction: refactorKitAdapter.rollbackLanguageRefactoringTransaction
                  ? async (transactionId: string) => {
                      const isCurrent = captureCurrent();
                      const res = await refactorKitAdapter.rollbackLanguageRefactoringTransaction!(transactionId);
                      const tracked = appliedLanguageTransactionsRef.current.get(transactionId);
                      appliedLanguageTransactionsRef.current.delete(transactionId);
                      const filesToReconcile =
                        tracked && tracked.length > 0
                          ? tracked
                          : activeFilePath
                            ? [activeFilePath]
                            : [];
                      if (filesToReconcile.length > 0) {
                        await reconcileSavedRefactoring(
                          filesToReconcile.map((path) => ({
                            path,
                            change: "edit" as const,
                            primary: path === activeFilePath,
                          })),
                          isCurrent,
                        );
                      }
                      return res;
                    }
                  : undefined,
              };
            };
            return {
              yaml: makeBridge("yaml", /\.(?:yml|yaml)$/i, true, true),
              properties: makeBridge("properties", /\.properties$/i, true, true),
              html: makeBridge("html", /\.(?:html|htm)$/i, true, true),
              css: makeBridge("css", /\.(?:css|scss)$/i, true, true),
              go: makeBridge("go", /\.go$/i, true, true),
              scala: makeBridge("scala", /\.(?:scala|sc)$/i, false, true),
              objc: makeBridge("objc", /\.(?:m|mm)$/i, true, true),
              swift: makeBridge("swift", /\.swift$/i, false, true),
              groovy: makeBridge("groovy", /\.(?:groovy|gradle)$/i, false, true),
              csharp: makeBridge("csharp", /\.(?:cs|csx)$/i, false, true),
              clojure: makeBridge("clojure", /\.(?:clj|cljs|cljc|edn)$/i, false, true),
            };
          })()}
          initialAction={refactorHubInitialAction}
          onInitialActionHandled={() => setRefactorHubInitialAction(null)}
          onOpenSettings={handleOpenSettings}
          onOpenCommandPalette={() => setCommandPaletteOpen(true)}
          onClose={() => {
            setRefactorHubInitialAction(null);
            setRefactorHubOpen(false);
          }}
        />
      )}
      {multiLanguageNavigation.dialog ? (
        <LanguageLocationsDialog
          state={multiLanguageNavigation.dialog}
          onSelectLocation={multiLanguageNavigation.selectLocation}
          onClose={multiLanguageNavigation.closeDialog}
        />
      ) : null}
      {goToLineOpen && activeFilePath ? (
        <GoToLineDialog
          filePath={activeFilePath}
          currentLine={activeCursorPosition?.line ?? 1}
          currentColumn={activeCursorPosition?.column ?? 1}
          onGoTo={(line, column) => {
            const snap = getWorkspaceContext();
            void documentNavigation.navigateToLocation(
              activeFilePath,
              { kind: "point", point: { lineNumber: line, column } },
              () => {
                const now = getWorkspaceContext();
                return now.workspaceId === snap.workspaceId && now.generation === snap.generation;
              },
            );
          }}
          onClose={() => setGoToLineOpen(false)}
        />
      ) : null}
      {pendingCloseBlockReason ? (
        <WindowCloseConfirmDialog
          reason={pendingCloseBlockReason}
          dirtyFiles={editorState.tabs.filter((tab) => tab.isDirty).map((tab) => tab.filePath)}
          hasNonEditorBlock={Boolean(
            gitTransitionBlockReasonRef.current ?? databaseTransitionGuard.reason(),
          )}
          onSaveAllAndClose={async () => {
            await editorCommands.saveAll();
            setPendingCloseBlockReason(null);
            await destroyCurrentDesktopWindow();
          }}
          onDiscardAndClose={async () => {
            setPendingCloseBlockReason(null);
            await destroyCurrentDesktopWindow();
          }}
          onCancel={() => setPendingCloseBlockReason(null)}
        />
      ) : null}
      {javaLspIntent ? (
        <JavaLspRefactoringDialog
          key={javaLspIntent.id}
          intent={javaLspIntent.intent}
          authority={javaLspIntent.authority}
          port={javaLspRefactoringAdapter}
          editor={editorViewModel}
          verifyTarget={javaLspIntent.verifyTarget}
          getContext={javaLspReview.getContext}
          onCancel={() => javaLspReview.close(javaLspIntent.id)}
          onApplied={() => javaLspReview.close(javaLspIntent.id)}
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
        keymapSettings={<KeymapSettings {...keymap} />}
        updatesSettings={<UpdatesSettings port={selfUpgradeAdapter} />}
        localDiscoverySettings={<LocalDiscoverySettings port={localDiscoveryAdapter} />}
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
