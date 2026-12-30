import { registerJavaLaunch } from "./javaLaunch";
import MonacoEditor, { type OnMount } from "@monaco-editor/react";
import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import React, {
  Component,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useColorScheme } from "../../appearance";
import { createPortal } from "react-dom";
import type {
  JavaCodeActionGenerationSelection,
  JavaCodeActionMemberSelection,
} from "@ide/contracts";
import { configureLocalMonaco } from "../../monaco/bootstrap";
import { monacoWorkbenchThemeName } from "../../monaco/workbenchTheme";
import type { LanguageDiagnostic } from "../diagnostics";
import type { EditorProps, JavaEditorSemantics, JavaEditorNavigation } from "./Editor";
import {
  registerJavaImplementationNavigation,
  registerJavaNavigationProviders,
} from "./javaNavigation";
import { registerJavaDebugger } from "./javaDebugger";
import { registerJavaCoverage } from "./javaCoverage";
import { registerJavaFileActions, registerJavaKotlinRenameActions } from "./javaFileActions";
import {
  registerKotlinCallHierarchyAction, registerKotlinDocumentSymbolsAction,
  registerKotlinImplementationsAction, registerKotlinTypeHierarchyAction, registerReferencesAction,
} from "./referencesAction";
import {
  kotlinReviewActions, registerKotlinExtractionAction, registerKotlinInlineMethodAction,
  registerKotlinInlineVariableAction, registerKotlinRenameAction,
} from "./kotlinReviewActions";
import { registerEditorModelActions } from "./editorModelActions";
import { registerKotlinDraftProviders } from "./kotlinDraftAssist";
import { registerManagedLanguageAssistProviders } from "./managedLanguageAssist";
import { registerJavaDefinitionAction } from "./javaDefinitionAction";
import { registerEditorCursorActions } from "./editorCursorActions";
import { registerJavaSemanticProviders, registerJavaOnTypeFormattingProvider } from "./javaSemantics";
import { registerJavaTemplates } from "./javaTemplates";
import { registerKotlinTemplates } from "./kotlinTemplates";
import { getMonacoLanguage, getMonacoModelPath } from "./monacoLanguage";
import { scheduleRevealFrame } from "./scheduleRevealFrame";

export { getMonacoLanguage, getMonacoModelPath } from "./monacoLanguage";

configureLocalMonaco();

type MonacoCodeEditorProps = Pick<
  EditorProps,
  | "content"
  | "diagnosticOwner"
  | "diagnosticText"
  | "diagnostics"
  | "documentIdentity"
  | "filePath"
  | "modelUri"
  | "javaSemantics"
  | "javaTemplateProjectContext"
  | "javaTemplateProjectPath"
  | "kotlinTestTemplateFrameworks"
  | "javaNavigation"
  | "javaDebugger"
  | "javaLaunch"
  | "javaCoverage"
  | "kotlinUsageHighlights"
  | "javaFileActions"
  | "javaKotlinRenameActions"
  | "onOpenRefactorHub"
  | "language"
  | "onChange"
  | "onWorkspaceDocumentChanges"
  | "onCursorPositionChange"
  | "onSelectionChange"
  | "onFindJavaReferences"
  | "onShowKotlinCallHierarchy"
  | "onShowKotlinTypeHierarchy"
  | "onFindKotlinImplementations"
  | "onFindKotlinReferences"
  | "onSearchKotlinDocumentSymbols"
  | "onReviewKotlinRename"
  | "onReviewKotlinExtractMethod"
  | "onReviewKotlinExtractVariable"
  | "onReviewKotlinInlineVariable"
  | "onReviewKotlinInlineMethod"
  | "kotlinDraftAssist"
  | "managedLanguageAssist"
  | "kotlinDraftAssistRevision"
  | "kotlinDraftFormatting"
  | "kotlinDraftSelectionFormatting"
  | "kotlinDraftOrganizeImports"
  | "kotlinDraftQuickFix"
  | "onKotlinBufferCommandsChange"
  | "kotlinSemanticHighlightingScope"
  | "kotlinParameterHintLines"
  | "onGoToJavaDefinition"
  | "onGoToKotlinDefinition"
  | "onGoToKotlinTypeDefinition"
  | "cursorNavigationCommands"
  | "onNavigateJavaDefinition"
  | "onRevealHandled"
  | "revealRequest"
  | "readOnly"
  | "workspaceEditorPreferences"
> & {
  attempt: number;
  initialSize: { width: number; height: number };
  isRenderable: boolean;
  onFailure: (reason: string) => void;
  onReadyChange: (ready: boolean) => void;
};

type ErrorBoundaryProps = {
  children: React.ReactNode;
  onError: (error: Error) => void;
  resetKey: number;
};

type ErrorBoundaryState = { error: Error | null };

class MonacoErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error): void {
    this.props.onError(error);
  }

  componentDidUpdate(previousProps: ErrorBoundaryProps): void {
    if (previousProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render(): React.ReactNode {
    return this.state.error ? null : this.props.children;
  }
}

function describeFailure(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : "";
  return message ? `Monaco failed: ${message}` : "Monaco failed to start.";
}

type MemberSelectionDialogProps = {
  selection: JavaCodeActionMemberSelection;
  onCancel: () => void;
  onConfirm: (selection: JavaCodeActionGenerationSelection) => void;
};

function MemberSelectionDialog({
  selection,
  onCancel,
  onConfirm,
}: MemberSelectionDialogProps): JSX.Element {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(selection.groups.map((group) => [group.id, group.selectedKeys])),
  );
  const selectedKeys = (id: string) => selected[id] ?? [];
  const requiredGroup =
    selection.kind === "constructors"
      ? "constructors"
      : selection.kind === "hashCodeEquals"
        ? "fields"
        : selection.kind === "overrideMethods"
          ? "overridableMethods"
          : "delegateMethods";
  const canGenerate = selectedKeys(requiredGroup).length > 0;

  useEffect(() => {
    dialogRef.current?.querySelector<HTMLInputElement>("input")?.focus();
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded border border-[var(--border-default)] bg-[var(--surface-overlay)] shadow-2xl"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          } else if (event.key === "Tab") {
            const focusable = Array.from(
              dialogRef.current?.querySelectorAll<HTMLElement>(
                'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
              ) ?? [],
            );
            if (focusable.length === 0) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <header className="border-b border-[var(--border-default)] px-5 py-4">
          <h2 id={titleId} className="text-base font-semibold text-[var(--text-primary)]">
            {selection.kind === "overrideMethods"
              ? "Select methods to override or implement"
              : selection.kind === "delegateMethods"
                ? "Select methods to delegate"
                : "Select members to generate"}
          </h2>
          <p id={descriptionId} className="mt-1 text-sm text-[var(--text-secondary)]">
            {selection.kind === "overrideMethods"
              ? "Choose inherited methods to add to the current Java type."
              : selection.kind === "delegateMethods"
                ? "Choose methods to forward through the listed fields."
                : "Choose the fields and constructors to include in the generated code."}
          </p>
        </header>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {selection.groups.map((group) => (
            <fieldset key={group.id} className="space-y-2">
              <legend className="mb-2 text-sm font-medium text-[var(--text-primary)]">
                {group.label}
              </legend>
              {group.members.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)]">No eligible members.</p>
              ) : (
                group.members.map((member) => (
                  <label
                    key={member.selectionKey}
                    className="flex cursor-pointer items-start gap-3 rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-sm"
                  >
                    <input
                      aria-label={`${member.name}${member.detail ? ` ${member.detail}` : ""}`}
                      checked={selectedKeys(group.id).includes(member.selectionKey)}
                      className="mt-0.5"
                      type="checkbox"
                      onChange={(event) =>
                        setSelected((current) => ({
                          ...current,
                          [group.id]: event.target.checked
                            ? [...(current[group.id] ?? []), member.selectionKey]
                            : (current[group.id] ?? []).filter(
                                (key) => key !== member.selectionKey,
                              ),
                        }))
                      }
                    />
                    <span className="min-w-0">
                      <span className="block break-words text-[var(--text-primary)]">
                        {member.name}
                      </span>
                      {member.detail && (
                        <span className="block break-words text-xs text-[var(--text-muted)]">
                          {member.detail}
                        </span>
                      )}
                    </span>
                  </label>
                ))
              )}
            </fieldset>
          ))}
        </div>
        <footer className="flex justify-end gap-2 border-t border-[var(--border-default)] px-5 py-4">
          <button
            className="rounded border border-[var(--border-default)] px-3 py-2 text-sm text-[var(--text-primary)]"
            type="button"
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            className="rounded bg-[var(--accent-blue)] px-3 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!canGenerate}
            type="button"
            onClick={() =>
              onConfirm({
                kind: selection.kind,
                selectedFieldBindingKeys: [...selectedKeys("fields")],
                selectedConstructorBindingKeys: [...selectedKeys("constructors")],
                selectedOverridableMethodKeys: [...selectedKeys("overridableMethods")],
                selectedDelegateMethodKeys: [...selectedKeys("delegateMethods")],
              })
            }
          >
            Generate
          </button>
        </footer>
      </div>
    </div>
  );
}

const MONACO_MARKER_SEVERITY = {
  hint: 1,
  info: 2,
  warning: 4,
  information: 2,
  error: 8,
} as const;

type MarkerModel = Pick<Monaco.editor.ITextModel, "getLineCount" | "getLineMaxColumn">;

function safeInteger(value: number): number {
  return Number.isFinite(value) ? Math.trunc(value) : 0;
}

function clampMarkerPosition(
  model: MarkerModel,
  line: number,
  character: number,
): { lineNumber: number; column: number } {
  const lineNumber = Math.min(
    Math.max(safeInteger(line) + 1, 1),
    Math.max(1, model.getLineCount()),
  );
  const column = Math.min(
    Math.max(safeInteger(character) + 1, 1),
    Math.max(1, model.getLineMaxColumn(lineNumber)),
  );
  return { lineNumber, column };
}

/** Converts a zero-based, end-exclusive provider diagnostic to a clamped Monaco marker. */
export function toMonacoMarker(
  model: MarkerModel,
  diagnostic: LanguageDiagnostic,
): Monaco.editor.IMarkerData {
  const start = clampMarkerPosition(
    model,
    diagnostic.range.start.line,
    diagnostic.range.start.character,
  );
  let end = clampMarkerPosition(model, diagnostic.range.end.line, diagnostic.range.end.character);
  if (
    end.lineNumber < start.lineNumber ||
    (end.lineNumber === start.lineNumber && end.column < start.column)
  ) {
    end = start;
  }
  return {
    startLineNumber: start.lineNumber,
    startColumn: start.column,
    endLineNumber: end.lineNumber,
    endColumn: end.column,
    severity: MONACO_MARKER_SEVERITY[diagnostic.severity],
    message: diagnostic.message,
    ...(diagnostic.source ? { source: diagnostic.source } : {}),
    ...(diagnostic.code !== undefined ? { code: String(diagnostic.code) } : {}),
  };
}

export function MonacoCodeEditor({
  attempt,
  content,
  filePath,
  modelUri,
  initialSize,
  isRenderable,
  language,
  readOnly = false,
  javaSemantics,
  javaTemplateProjectContext,
  javaTemplateProjectPath,
  kotlinTestTemplateFrameworks,
  javaNavigation,
  javaDebugger,
  javaLaunch,
  javaCoverage,
  kotlinUsageHighlights,
  javaFileActions,
  javaKotlinRenameActions,
  onOpenRefactorHub,
  onChange,
  onWorkspaceDocumentChanges,
  onCursorPositionChange,
  onFindJavaReferences,
  onShowKotlinCallHierarchy,
  onShowKotlinTypeHierarchy,
  onFindKotlinImplementations,
  onFindKotlinReferences,
  onSelectionChange,
  onSearchKotlinDocumentSymbols,
  onReviewKotlinRename,
  onReviewKotlinExtractMethod,
  onReviewKotlinExtractVariable,
  onReviewKotlinInlineVariable,
  onReviewKotlinInlineMethod,
  kotlinDraftAssist,
  managedLanguageAssist,
  kotlinDraftAssistRevision,
  kotlinDraftFormatting,
  kotlinDraftSelectionFormatting,
  kotlinDraftOrganizeImports,
  kotlinDraftQuickFix,
  onKotlinBufferCommandsChange,
  kotlinSemanticHighlightingScope,
  kotlinParameterHintLines,
  onGoToJavaDefinition,
  onGoToKotlinDefinition,
  onGoToKotlinTypeDefinition,
  cursorNavigationCommands,
  onNavigateJavaDefinition,
  onRevealHandled,
  onFailure,
  onReadyChange,
  revealRequest,
  diagnostics = [],
  documentIdentity,
  diagnosticOwner = "language-diagnostics",
  diagnosticText,
  workspaceEditorPreferences,
}: MonacoCodeEditorProps): JSX.Element {
  const theme = monacoWorkbenchThemeName(useColorScheme());
  const hostRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const syncingExternalContentRef = useRef(false);
  const synchronizedLinesRef = useRef<{ model: Monaco.editor.ITextModel; count: number } | null>(null);
  const cursorCallbackRef = useRef(onCursorPositionChange);
  cursorCallbackRef.current = onCursorPositionChange;
  const selectionCallbackRef = useRef(onSelectionChange);
  selectionCallbackRef.current = onSelectionChange;
  const monacoRef = useRef<typeof Monaco | null>(null);
  const markerRegistrationRef = useRef<{
    model: Monaco.editor.ITextModel;
    owner: string;
    api: typeof Monaco;
  } | null>(null);
  const semanticsRef = useRef<JavaEditorSemantics | undefined>(javaSemantics);
  const kotlinDraftAssistRef = useRef(kotlinDraftAssist);
  kotlinDraftAssistRef.current = kotlinDraftAssist;
  const managedLanguageAssistRef = useRef(managedLanguageAssist);
  managedLanguageAssistRef.current = managedLanguageAssist;
  const hasManagedLanguageAssist = managedLanguageAssist !== undefined;
  const managedAssistLanguageId = managedLanguageAssist?.languageId;
  const managedAssistWorkspaceId = managedLanguageAssist?.workspaceId;
  const managedAssistGeneration = managedLanguageAssist?.workspaceGeneration;
  const kotlinDraftProvidersRef = useRef<ReturnType<typeof registerKotlinDraftProviders>>();
  const showKotlinArgumentHints = workspaceEditorPreferences?.showKotlinArgumentHints !== false;
  const showKotlinTypeHints = workspaceEditorPreferences?.showKotlinTypeHints !== false;
  const kotlinInlayHintVisibility = useRef({ showKotlinArgumentHints, showKotlinTypeHints });
  const lastKotlinDraftAssistRevision = useRef(kotlinDraftAssistRevision);
  const hasKotlinDraftAssist = kotlinDraftAssist !== undefined;
  const canReviewKotlinRename = onReviewKotlinRename !== undefined;
  const canReviewKotlinExtractVariable = onReviewKotlinExtractVariable !== undefined;
  const canReviewKotlinExtractMethod = onReviewKotlinExtractMethod !== undefined;
  const canReviewKotlinInlineVariable = onReviewKotlinInlineVariable !== undefined;
  const canReviewKotlinInlineMethod = onReviewKotlinInlineMethod !== undefined;
  const navigationRef = useRef<JavaEditorNavigation | undefined>(javaNavigation);
  const navigateJavaDefinitionRef = useRef(onNavigateJavaDefinition);
  navigateJavaDefinitionRef.current = onNavigateJavaDefinition;
  const modelViewStateRef = useRef<{
    filePath: string;
    modelPath: string;
    state: NonNullable<ReturnType<Monaco.editor.IStandaloneCodeEditor["saveViewState"]>>;
  } | null>(null);
  navigationRef.current = javaNavigation;
  const debuggerRef = useRef(javaDebugger);
  const hasJavaLaunch = Boolean(javaLaunch);
  const hasKotlinTestLaunch = Boolean(javaLaunch?.testAtCursor);
  const hasKotlinTestDebug = javaLaunch?.testAtCursor?.debugAvailable === true;
  const hasKotlinTestCoverage = javaLaunch?.testAtCursor?.coverageAvailable === true;
  const javaLaunchWorkspaceId = javaLaunch?.context.workspaceId;
  const javaLaunchGeneration = javaLaunch?.context.generation;
  const launchRef = useRef(javaLaunch);
  launchRef.current = javaLaunch;
  const invalidatedCoverageRef = useRef(new Set<string>());
  const sourceRefreshRef = useRef<(() => void) | undefined>(undefined);
  debuggerRef.current = javaDebugger;
  const fileActionsRef = useRef(javaFileActions);
  fileActionsRef.current = javaFileActions;
  const openRefactorHubRef = useRef(onOpenRefactorHub);
  openRefactorHubRef.current = onOpenRefactorHub;
  const javaKotlinRenameActionsRef = useRef(javaKotlinRenameActions);
  javaKotlinRenameActionsRef.current = javaKotlinRenameActions;
  const [fileActionStatus, setFileActionStatus] = useState<string | null>(null);
  const [javaNavigationStatus, setJavaNavigationStatus] = useState<string | null>(null);
  const [layoutReady, setLayoutReady] = useState(false);
  const [pendingMemberSelection, setPendingMemberSelection] = useState<{
    id: number;
    selection: JavaCodeActionMemberSelection;
  } | null>(null);
  const memberSelectionDialogIdRef = useRef(0);
  const memberSelectionWasOpenRef = useRef(false);
  const memberSelectionResolverRef = useRef<
    ((selection: JavaCodeActionGenerationSelection | null) => void) | null
  >(null);
  const selectCodeActionMembers = useCallback(
    (selection: JavaCodeActionMemberSelection) =>
      new Promise<JavaCodeActionGenerationSelection | null>((resolve) => {
        memberSelectionResolverRef.current?.(null);
        memberSelectionResolverRef.current = resolve;
        memberSelectionDialogIdRef.current += 1;
        setPendingMemberSelection({ id: memberSelectionDialogIdRef.current, selection });
      }),
    [],
  );
  const finishMemberSelection = useCallback(
    (selection: JavaCodeActionGenerationSelection | null) => {
      const resolve = memberSelectionResolverRef.current;
      memberSelectionResolverRef.current = null;
      setPendingMemberSelection(null);
      resolve?.(selection);
    },
    [],
  );
  const handledRevealRef = useRef<{ filePath: string; requestId: string | number } | null>(null);
  const layoutFrameRef = useRef<number | null>(null);
  const renderableRef = useRef(isRenderable);
  const readyRef = useRef(false);
  const [mounted, setMounted] = useState(false);
  const [debugSourceStatus, setDebugSourceStatus] = useState<"loading" | "ready" | "unavailable">(
    "loading",
  );
  useEffect(
    () => () => {
      memberSelectionResolverRef.current?.(null);
      memberSelectionResolverRef.current = null;
    },
    [],
  );
  renderableRef.current = isRenderable;
  semanticsRef.current = javaSemantics;
  const semanticContext = javaSemantics?.context;
  const revealFilePath = revealRequest?.filePath;
  const revealLine = revealRequest?.line;
  const revealColumn = revealRequest?.column;
  const revealRequestId = revealRequest?.requestId;
  const revealSelection = revealRequest?.selection;
  const hasDiagnosticDocumentIdentity = Boolean(documentIdentity);
  const diagnosticDocumentPath = documentIdentity?.path;
  const modelPath = useMemo(
    () => modelUri ?? (
      semanticContext?.document.path === filePath
        ? semanticContext.document.uri
        : getMonacoModelPath(filePath)),
    [filePath, modelUri, semanticContext?.document.path, semanticContext?.document.uri],
  );
  const canonicalModelPath = useCallback(
    () => monacoRef.current?.Uri.parse(modelPath).toString() ?? modelPath,
    [modelPath],
  );
  useEffect(() => {
    const host = hostRef.current;
    if (!host?.ownerDocument.body.hasAttribute("data-native-java-navigation-diagnostics")) return;
    host.setAttribute("data-editor-layout-ready", String(layoutReady));
    host.setAttribute("data-editor-mounted", String(mounted));
    host.setAttribute("data-editor-renderable", String(isRenderable));
    host.setAttribute("data-editor-size", `${initialSize.width}x${initialSize.height}`);
    host.setAttribute("data-editor-file-path", filePath);
    host.setAttribute("data-editor-model-path", modelPath);
    host.setAttribute("data-editor-document-identity-path", documentIdentity?.path ?? "");
    host.setAttribute("data-editor-semantic-document-path", semanticContext?.document.path ?? "");
    host.setAttribute("data-editor-semantic-document-uri", semanticContext?.document.uri ?? "");
    host.setAttribute("data-reveal-file-path", revealFilePath ?? "");
  }, [
    documentIdentity?.path,
    filePath,
    initialSize.height,
    initialSize.width,
    isRenderable,
    layoutReady,
    modelPath,
    mounted,
    revealFilePath,
    semanticContext?.document.path,
    semanticContext?.document.uri,
  ]);
  useEffect(() => {
    const editor = editorRef.current;
    if (!mounted || !editor) return;
    const expectedModelPath = canonicalModelPath();
    const synchronizeModel = (): void => {
      const model = editor.getModel();
      if (
        !model ||
        typeof model.getValue !== "function" ||
        model.uri.toString() !== expectedModelPath
      )
        return;

      if (model.getValue() !== content) {
        // The wrapper seeds new models; subsequent host edits pass through this synchronization.
        syncingExternalContentRef.current = true;
        try {
          const edits = [
            { range: model.getFullModelRange(), text: content, forceMoveMarkers: true },
          ];
          // Keep the accepted buffer update separate from the user's preceding typing.
          model.pushStackElement();
          if (!editor.executeEdits("editor-buffer-sync", edits)) {
            // Model edits preserve undo when a workspace write keeps the editor read-only.
            model.pushEditOperations(editor.getSelections() ?? [], edits, () => null);
          }
          model.pushStackElement();
        } finally {
          syncingExternalContentRef.current = false;
        }
      }

      const count = model.getLineCount();
      const previous = synchronizedLinesRef.current;
      synchronizedLinesRef.current = { model, count };
      if (previous?.model === model && count < previous.count) {
        // Monaco allows scrolling past the end. When text disappears, keep the remaining lines in view.
        const lastLineBottom = editor.getBottomForLineNumber(count);
        const limit = Math.max(0, lastLineBottom - editor.getLayoutInfo().height);
        if (editor.getScrollTop() > limit) editor.setScrollTop(limit);
      }
    };
    synchronizeModel();
    const modelChange = editor.onDidChangeModel(synchronizeModel);
    return () => modelChange.dispose();
  }, [canonicalModelPath, content, modelPath, mounted]);
  useEffect(() => {
    if (pendingMemberSelection) {
      memberSelectionWasOpenRef.current = true;
      return;
    }
    if (!memberSelectionWasOpenRef.current) return;
    memberSelectionWasOpenRef.current = false;
    const editor = editorRef.current;
    if (editor?.getModel()?.uri.toString() === canonicalModelPath()) editor.focus();
  }, [canonicalModelPath, pendingMemberSelection]);
  const monacoLanguage = useMemo(() => getMonacoLanguage(language, filePath), [filePath, language]);
  const hasKotlinMainLaunch = monacoLanguage === "kotlin" && javaLaunch?.available === true;

  const layoutEditor = useCallback(
    (preferredSize?: { width: number; height: number }): void => {
      const host = hostRef.current;
      const editor = editorRef.current;
      if (!host || !editor || !renderableRef.current) return;

      const rect = host.getBoundingClientRect();
      const width = Math.max(0, rect.width || host.clientWidth || preferredSize?.width || 0);
      const height = Math.max(0, rect.height || host.clientHeight || preferredSize?.height || 0);
      if (width <= 0 || height <= 0) return;

      try {
        editor.layout({ width, height });
        if (!readyRef.current) {
          readyRef.current = true;
          setMounted(true);
          setLayoutReady(true);
          onReadyChange(true);
        }
      } catch (error) {
        onFailure(describeFailure(error));
      }
    },
    [onFailure, onReadyChange],
  );

  const scheduleLayout = useCallback(
    (preferredSize?: { width: number; height: number }): void => {
      if (layoutFrameRef.current !== null) cancelAnimationFrame(layoutFrameRef.current);
      layoutFrameRef.current = requestAnimationFrame(() => {
        layoutFrameRef.current = null;
        layoutEditor(preferredSize);
      });
    },
    [layoutEditor],
  );

  useLayoutEffect(() => {
    // The parent guards readiness by active file. A reused Monaco instance must
    // acknowledge layout again for a new model/readiness callback, not just mount.
    readyRef.current = false;
    setLayoutReady(false);
    const host = hostRef.current;
    if (!host) return;

    const measure = (): void => {
      const rect = host.getBoundingClientRect();
      const width = Math.max(
        0,
        rect.width || host.clientWidth || (isRenderable ? initialSize.width : 0),
      );
      const height = Math.max(
        0,
        rect.height || host.clientHeight || (isRenderable ? initialSize.height : 0),
      );
      if (isRenderable && width > 0 && height > 0) scheduleLayout({ width, height });
    };

    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(host);
    if (!observer) window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      if (!observer) window.removeEventListener("resize", measure);
      if (layoutFrameRef.current !== null) cancelAnimationFrame(layoutFrameRef.current);
      layoutFrameRef.current = null;
    };
  }, [attempt, modelPath, initialSize.height, initialSize.width, isRenderable, scheduleLayout]);

  useEffect(() => {
    const editor = editorRef.current;
    const expectedModelPath = canonicalModelPath();
    const revealHost = hostRef.current;
    const debugReveal = revealHost?.ownerDocument.body.hasAttribute(
      "data-native-java-navigation-diagnostics",
    );
    const recordRevealState = (state: string) => {
      if (debugReveal) revealHost?.setAttribute("data-reveal-debug-state", state);
    };
    const recordRevealModel = (model: Monaco.editor.ITextModel | null) => {
      if (!debugReveal) return;
      revealHost?.setAttribute("data-reveal-attached-model-path", model?.uri.toString() ?? "");
      revealHost?.setAttribute(
        "data-reveal-attached-model-content-match",
        String(Boolean(model && model.getValue() === content)),
      );
    };
    if (!mounted) recordRevealState("editor-not-mounted");
    else if (!layoutReady) recordRevealState("layout-not-ready");
    else if (!editor) recordRevealState("editor-missing");
    else if (revealFilePath !== filePath) recordRevealState("request-file-mismatch");
    else if (revealLine === undefined || revealRequestId === undefined)
      recordRevealState("request-incomplete");
    if (
      !mounted ||
      !layoutReady ||
      !editor ||
      revealFilePath !== filePath ||
      revealLine === undefined ||
      revealRequestId === undefined
    )
      return;
    recordRevealState("eligible");
    recordRevealModel(editor.getModel());
    const requestId = revealRequestId;
    const handled = handledRevealRef.current;
    if (handled?.filePath === filePath && Object.is(handled.requestId, requestId)) return;

    let modelChange: Monaco.IDisposable | undefined;
    let modelContentChange: Monaco.IDisposable | undefined;
    let observedModel: Monaco.editor.ITextModel | null = null;
    let cancelRevealFrame: (() => void) | undefined;
    let revealAttempts = 0;
    let stableFrames = 0;
    let revealApplied = false;
    let cursorChange: Monaco.IDisposable | undefined;
    const position = (model: Monaco.editor.ITextModel) =>
      model.validatePosition({
        lineNumber: revealLine,
        column: revealColumn ?? 1,
      });
    const observeCurrentModel = (): Monaco.editor.ITextModel | null => {
      const model = editor.getModel();
      if (!model || model.uri.toString() !== expectedModelPath) return null;
      if (observedModel !== model) {
        modelContentChange?.dispose();
        observedModel = model;
        modelContentChange = model.onDidChangeContent(() => {
          if (model.getValue() === content) scheduleReveal();
        });
      }
      return model;
    };
    const modelIsReady = (
      model: Monaco.editor.ITextModel | null,
    ): model is Monaco.editor.ITextModel =>
      Boolean(
        layoutReady &&
        model &&
        model.uri.toString() === expectedModelPath &&
        model.getValue() === content,
      );
    const applyReveal = (): boolean => {
      const model = observeCurrentModel();
      // A file switch updates React props before Monaco has necessarily attached
      // that file's settled buffer. Do not reveal against an old file or text.
      if (!modelIsReady(model)) return false;

      const target = position(model);
      // Focus first so WebKit and Monaco restore the active editor before the
      // requested selection replaces its saved caret.
      editor.focus();
      if (revealSelection)
        editor.setSelection({
          startLineNumber: revealSelection.start.line + 1,
          startColumn: revealSelection.start.character + 1,
          endLineNumber: revealSelection.end.line + 1,
          endColumn: revealSelection.end.character + 1,
        });
      else editor.setPosition(target);
      editor.revealPositionInCenter(target);
      const host = hostRef.current;
      host?.setAttribute("data-reveal-requested-line", String(target.lineNumber));
      return true;
    };
    const positionMatches = (): boolean => {
      const model = observeCurrentModel();
      if (!modelIsReady(model)) return false;
      if (revealSelection) {
        const selection = editor.getSelection();
        return Boolean(
          selection &&
          selection.startLineNumber === revealSelection.start.line + 1 &&
          selection.startColumn === revealSelection.start.character + 1 &&
          selection.endLineNumber === revealSelection.end.line + 1 &&
          selection.endColumn === revealSelection.end.character + 1,
        );
      }
      const current = editor.getPosition();
      const target = position(model);
      return Boolean(
        current && current.lineNumber === target.lineNumber && current.column === target.column,
      );
    };

    const finishReveal = () => {
      cancelRevealFrame?.();
      cancelRevealFrame = undefined;
      const host = hostRef.current;
      const currentPosition = editor!.getPosition();
      if (host) {
        host.setAttribute("data-reveal-handled-request-id", String(requestId));
        if (currentPosition)
          host.setAttribute("data-editor-cursor-line", String(currentPosition.lineNumber));
      }
      recordRevealState("handled");
      handledRevealRef.current = { filePath, requestId };
      onRevealHandled?.(requestId);
      modelChange?.dispose();
      modelChange = undefined;
      modelContentChange?.dispose();
      modelContentChange = undefined;
      cursorChange?.dispose();
      cursorChange = undefined;
    };
    const failReveal = () => {
      cancelRevealFrame?.();
      cancelRevealFrame = undefined;
      hostRef.current?.setAttribute("data-reveal-failed-request-id", String(requestId));
      recordRevealState("failed");
      modelChange?.dispose();
      modelChange = undefined;
      modelContentChange?.dispose();
      modelContentChange = undefined;
      cursorChange?.dispose();
      cursorChange = undefined;
    };
    const verifyReveal = () => {
      cancelRevealFrame?.();
      cancelRevealFrame = scheduleRevealFrame(() => {
        cancelRevealFrame = undefined;
        if (positionMatches()) {
          stableFrames += 1;
          if (stableFrames >= 12) finishReveal();
          else verifyReveal();
          return;
        }
        stableFrames = 0;
        revealAttempts += 1;
        if (revealAttempts < 5) scheduleReveal();
        else failReveal();
      });
    };
    function scheduleReveal() {
      // @monaco-editor/react restores a document's saved caret after changing
      // models. Wait for the controlled buffer to match before applying and
      // confirming the location; content synchronization and saved-view restoration
      // can follow attachment. Keep checking until the position remains stable.
      cancelRevealFrame?.();
      cancelRevealFrame = scheduleRevealFrame(() => {
        cancelRevealFrame = undefined;
        const model = observeCurrentModel();
        if (!modelIsReady(model)) {
          const attached = editor?.getModel();
          recordRevealModel(attached ?? null);
          recordRevealState(
            !attached
              ? "model-missing"
              : attached.uri.toString() !== expectedModelPath
                ? "model-path-mismatch"
                : "model-content-mismatch",
          );
          return;
        }
        recordRevealModel(model);
        if (!applyReveal()) {
          recordRevealState("apply-rejected");
          return;
        }
        recordRevealState("applied");
        revealApplied = true;
        stableFrames = 0;
        verifyReveal();
      });
    }

    cursorChange = editor.onDidChangeCursorPosition((event) => {
      if (event.source === "keyboard" || event.source === "mouse") {
        if (revealApplied) finishReveal();
        return;
      }
      if (revealApplied && !positionMatches()) {
        stableFrames = 0;
        revealAttempts += 1;
        if (revealAttempts < 5) scheduleReveal();
        else failReveal();
      }
    });
    modelChange = editor.onDidChangeModel(() => {
      const model = observeCurrentModel();
      if (modelIsReady(model)) scheduleReveal();
    });
    const model = observeCurrentModel();
    if (modelIsReady(model)) scheduleReveal();
    return () => {
      cancelRevealFrame?.();
      modelChange?.dispose();
      modelContentChange?.dispose();
      cursorChange?.dispose();
    };
  }, [
    filePath,
    content,
    canonicalModelPath,
    layoutReady,
    mounted,
    modelPath,
    revealColumn,
    revealFilePath,
    revealLine,
    revealRequestId,
    revealSelection,
    onRevealHandled,
  ]);

  useEffect(() => {
    const previous = markerRegistrationRef.current;
    if (previous) {
      previous.api.editor.setModelMarkers(previous.model, previous.owner, []);
      markerRegistrationRef.current = null;
    }

    const editor = editorRef.current;
    const api = monacoRef.current;
    const model = editor?.getModel();
    const diagnosticsMatchActiveFile =
      !hasDiagnosticDocumentIdentity || diagnosticDocumentPath === filePath;
    if (!mounted || !api || !model || !diagnosticsMatchActiveFile ||
        (diagnosticText !== undefined && model.getValue() !== diagnosticText)) return;

    const owner = diagnosticOwner.trim() || "language-diagnostics";
    api.editor.setModelMarkers(
      model,
      owner,
      diagnostics.map((diagnostic) => toMonacoMarker(model, diagnostic)),
    );
    markerRegistrationRef.current = { model, owner, api };

    const clear = () => {
      if (
        markerRegistrationRef.current?.model === model &&
        markerRegistrationRef.current.owner === owner
      ) {
        api.editor.setModelMarkers(model, owner, []);
        markerRegistrationRef.current = null;
      }
    };
    const onChange = diagnosticText === undefined ? undefined : model.onDidChangeContent(clear);
    return () => {
      onChange?.dispose();
      clear();
    };
  }, [
    diagnosticDocumentPath,
    diagnosticOwner,
    diagnosticText,
    diagnostics,
    filePath,
    hasDiagnosticDocumentIdentity,
    modelPath,
    mounted,
  ]);

  useLayoutEffect(() => {
    const editor = editorRef.current;
    const api = monacoRef.current;
    if (!mounted || !editor || !api ||
      (monacoLanguage !== "java" && monacoLanguage !== "kotlin") ||
      (monacoLanguage === "kotlin" && readOnly)) return;
    let registration: Monaco.IDisposable | undefined;
    const register = () => {
      registration?.dispose();
      registration = undefined;
      const model = editor.getModel();
      if (!model || model.isDisposed()) return;
      if (monacoLanguage === "kotlin") {
        if (model.uri.toString() === api.Uri.parse(modelPath).toString())
          registration = registerKotlinTemplates({ api, model, filePath, testFrameworks: kotlinTestTemplateFrameworks });
        return;
      }
      registration = registerJavaTemplates({
        api,
        model,
        filePath,
        projectContext: javaTemplateProjectContext,
        projectPath: javaTemplateProjectPath,
      });
    };
    const change = editor.onDidChangeModel(register);
    register();
    return () => {
      change.dispose();
      registration?.dispose();
      if (monacoLanguage === "kotlin") editor.trigger("kotlin-templates", "hideSuggestWidget", undefined);
    };
  }, [
    filePath,
    javaTemplateProjectContext,
    javaTemplateProjectPath,
    kotlinTestTemplateFrameworks,
    modelPath,
    monacoLanguage,
    mounted,
    readOnly,
  ]);

  useEffect(() => {
    const editor = editorRef.current;
    const api = monacoRef.current;
    const model = editor?.getModel();
    if (
      !mounted ||
      !editor ||
      !api ||
      !model ||
      monacoLanguage !== "java" ||
      !javaSemantics?.context
    )
      return;

    return registerJavaSemanticProviders({
      api,
      editor,
      model,
      filePath,
      semantics: javaSemantics,
      getCurrentSemantics: () => semanticsRef.current,
      selectCodeActionMembers,
      onWorkspaceDocumentChanges,
    }).dispose;
  }, [
    filePath,
    javaSemantics,
    javaSemantics?.context?.document.path,
    javaSemantics?.context?.document.uri,
    javaSemantics?.context?.document.version,
    javaSemantics?.context?.generation,
    javaSemantics?.context?.workspaceId,
    modelPath,
    monacoLanguage,
    mounted,
    selectCodeActionMembers,
    onWorkspaceDocumentChanges,
  ]);

  useEffect(
    () => () => {
      const markers = markerRegistrationRef.current;
      if (markers) markers.api.editor.setModelMarkers(markers.model, markers.owner, []);
      markerRegistrationRef.current = null;
      editorRef.current = null;
      monacoRef.current = null;
      if (layoutFrameRef.current !== null) cancelAnimationFrame(layoutFrameRef.current);
      layoutFrameRef.current = null;
      readyRef.current = false;
    },
    [],
  );

  const onTypeBinding = useRef<{
    filePath: string;
    modelPath: string;
    scope: NonNullable<JavaEditorSemantics["context"]>;
    triggers: readonly string[];
  } | null>(null);
  if (javaSemantics?.context) {
    onTypeBinding.current = javaSemantics.onTypeFormattingTriggers?.length ? {
      filePath, modelPath, scope: javaSemantics.context,
      triggers: javaSemantics.onTypeFormattingTriggers,
    } : null;
  }
  const typingBinding = onTypeBinding.current;
  const canFormatOnType = Boolean(typingBinding && typingBinding.filePath === filePath &&
    typingBinding.modelPath === modelPath && (!documentIdentity?.workspaceId ||
      typingBinding.scope.workspaceId === documentIdentity.workspaceId));
  const onTypeTriggers = JSON.stringify(canFormatOnType ? typingBinding!.triggers : []);
  const onTypeWorkspace = canFormatOnType ? typingBinding!.scope.workspaceId : undefined;
  const onTypeGeneration = canFormatOnType ? typingBinding!.scope.generation : undefined;
  useEffect(() => {
    const editor = editorRef.current, api = monacoRef.current, model = editor?.getModel();
    const current = onTypeBinding.current;
    if (!mounted || !editor || !api || !model || readOnly || monacoLanguage !== "java" ||
      workspaceEditorPreferences?.formatJavaOnType !== true || !current ||
      current.filePath !== filePath || current.modelPath !== modelPath ||
      (documentIdentity?.workspaceId && current.scope.workspaceId !== documentIdentity.workspaceId)) return;
    return registerJavaOnTypeFormattingProvider({ api, editor, model, filePath,
      scope: current.scope, triggerCharacters: current.triggers,
      getCurrentSemantics: () => semanticsRef.current,
    }).dispose;
  }, [mounted, modelPath, monacoLanguage, filePath, readOnly, workspaceEditorPreferences?.formatJavaOnType,
    onTypeTriggers, onTypeWorkspace, onTypeGeneration, documentIdentity?.workspaceId]);
  const navigationWorkspace = javaNavigation?.context.workspaceId;
  const navigationGeneration = javaNavigation?.context.generation;
  const hasDependencySource = Boolean(javaNavigation?.openDependencySource);
  const hasTypeDefinition = javaNavigation?.typeDefinitionAvailable === true || Boolean(javaSemantics?.typeDefinitions);
  const hasImplementations = javaNavigation?.implementationsAvailable === true || Boolean(javaSemantics);
  const javaNavigationRegistration = useRef<ReturnType<typeof registerJavaNavigationProviders> | undefined>(undefined);
  useEffect(() => {
    setJavaNavigationStatus(null);
    const api = monacoRef.current;
    const editor = editorRef.current;
    const navigation = navigationRef.current;
    if (!mounted || !api || !editor || !navigation || monacoLanguage !== "java") return;
    const register = () => {
      javaNavigationRegistration.current?.dispose();
      javaNavigationRegistration.current = undefined;
      const model = editor.getModel();
      if (!model || model.uri.toString() !== api.Uri.parse(modelPath).toString()) return;
      javaNavigationRegistration.current = registerJavaNavigationProviders({
        api,
        editor,
        model,
        filePath,
        navigation,
        getCurrentNavigation: () => navigationRef.current,
        getCurrentSemantics: () => semanticsRef.current,
        onNavigationStatus: setJavaNavigationStatus,
        getNavigateJavaDefinition: () => navigateJavaDefinitionRef.current,
      });
    };
    const change = editor.onDidChangeModel(register);
    register();
    return () => {
      change.dispose();
      javaNavigationRegistration.current?.dispose();
      javaNavigationRegistration.current = undefined;
    };
  }, [mounted, filePath, navigationWorkspace, navigationGeneration, hasDependencySource,
    hasTypeDefinition, monacoLanguage, modelPath]);

  useEffect(() => {
    const api = monacoRef.current;
    const editor = editorRef.current;
    const navigation = navigationRef.current;
    if (!hasImplementations || !mounted || !api || !editor || !navigation || monacoLanguage !== "java") return;
    let registration: Monaco.IDisposable | undefined;
    const register = () => {
      registration?.dispose();
      registration = undefined;
      const model = editor.getModel();
      if (!model || model.uri.toString() !== api.Uri.parse(modelPath).toString()) return;
      registration = registerJavaImplementationNavigation({
        api,
        model,
        filePath,
        navigation,
        getCurrentNavigation: () => navigationRef.current,
        getCurrentSemantics: () => semanticsRef.current,
        queryRefactorKit: (candidate, point, token) =>
          javaNavigationRegistration.current?.queryImplementations(candidate, point, token) ?? Promise.resolve(null),
        onNavigationStatus: setJavaNavigationStatus,
      });
    };
    const change = editor.onDidChangeModel(register);
    register();
    return () => {
      change.dispose();
      registration?.dispose();
    };
  }, [mounted, filePath, navigationWorkspace, navigationGeneration, hasImplementations, monacoLanguage, modelPath]);

  useEffect(() => {
    const api = monacoRef.current;
    const editor = editorRef.current;
    if (!mounted || !api || !editor || !hasJavaLaunch || readOnly ||
      (monacoLanguage !== "java" && monacoLanguage !== "kotlin")) return;
    let registration: Monaco.IDisposable | undefined;
    const register = () => {
      registration?.dispose();
      registration = undefined;
      const launch = launchRef.current;
      const model = editor.getModel();
      if (!launch || !model || model.uri.toString() !== api.Uri.parse(modelPath).toString()) return;
      registration = registerJavaLaunch({
        editor, model, filePath, launch, languageId: monacoLanguage,
        getCurrentLaunch: () => launchRef.current, onStatus: setFileActionStatus,
        onCommandsChange: monacoLanguage === "kotlin"
          ? (path, commands) => onKotlinBufferCommandsChange?.(path, commands, "launch")
          : undefined,
      });
    };
    const modelChanged = editor.onDidChangeModel(register);
    register();
    return () => {
      modelChanged.dispose();
      registration?.dispose();
    };
  }, [mounted, filePath, hasJavaLaunch, hasKotlinMainLaunch, hasKotlinTestLaunch, hasKotlinTestDebug, hasKotlinTestCoverage,
    javaLaunchWorkspaceId, javaLaunchGeneration, monacoLanguage, modelPath, readOnly, onKotlinBufferCommandsChange]);

  useLayoutEffect(() => {
    const api = monacoRef.current;
    const editor = editorRef.current;
    if (!mounted || !api || !editor || monacoLanguage !== "kotlin" || readOnly || !onKotlinBufferCommandsChange) return;
    const expectedUri = api.Uri.parse(modelPath).toString();
    const actions = [
      ["editor.action.commentLine", "Toggle Kotlin Line Comment"],
      ["editor.action.blockComment", "Toggle Kotlin Block Comment"],
      ["editor.fold", "Fold Kotlin Block"],
      ["editor.unfold", "Unfold Kotlin Block"],
      ["editor.action.smartSelect.expand", "Expand Kotlin Selection"],
      ["editor.action.smartSelect.shrink", "Shrink Kotlin Selection"],
      ["editor.action.jumpToBracket", "Go to Matching Kotlin Bracket"],
    ] as const;
    let activeModel: Monaco.editor.ITextModel | null = null;
    const publish = () => {
      const model = editor.getModel();
      activeModel = model;
      const commands = model?.uri.toString() === expectedUri ? actions.flatMap(([id, label]) => {
        const action = editor.getAction(id);
        return action ? [{
          id, label, category: "Kotlin",
          run: () => {
            if (activeModel !== model || model.isDisposed() || editor.getModel() !== model ||
                editor.getRawOptions().readOnly) return;
            editor.focus();
            if (action.isSupported()) return action.run();
          },
        }] : [];
      }) : [];
      onKotlinBufferCommandsChange(filePath, commands, "structure");
    };
    const modelChanged = editor.onDidChangeModel(publish);
    publish();
    return () => {
      activeModel = null;
      modelChanged.dispose();
      onKotlinBufferCommandsChange(filePath, [], "structure");
    };
  }, [mounted, monacoLanguage, readOnly, filePath, modelPath, onKotlinBufferCommandsChange]);

  useEffect(() => {
    const api = monacoRef.current,
      editor = editorRef.current;
    if (!mounted || !api || !editor || !javaDebugger || (monacoLanguage !== "java" && monacoLanguage !== "kotlin")) return;
    let registration: Monaco.IDisposable | undefined;
    const register = () => {
      registration?.dispose();
      registration = undefined;
      sourceRefreshRef.current = undefined;
      const model = editor.getModel();
      if (model && model.uri.toString() === api.Uri.parse(modelPath).toString()) {
        const sourceRegistration = registerJavaDebugger({
          api,
          editor,
          model,
          filePath,
          debugger: javaDebugger,
          getCurrentDebugger: () => debuggerRef.current,
          onStatus: setDebugSourceStatus,
        });
        registration = sourceRegistration;
        sourceRefreshRef.current = sourceRegistration.refresh;
      }
    };
    const change = editor.onDidChangeModel(register);
    register();
    return () => {
      change.dispose();
      registration?.dispose();
      sourceRefreshRef.current = undefined;
    };
  }, [mounted, filePath, javaDebugger, monacoLanguage, modelPath]);

  useEffect(() => {
    const api = monacoRef.current,
      editor = editorRef.current;
    if (!mounted || !api || !editor || !javaCoverage ||
        (monacoLanguage !== "java" && monacoLanguage !== "kotlin")) return;
    let registration: Monaco.IDisposable | undefined;
    const register = () => {
      registration?.dispose();
      registration = undefined;
      const model = editor.getModel();
      if (
        javaCoverage.filePath === filePath &&
        model &&
        model.uri.toString() === api.Uri.parse(modelPath).toString()
      )
        registration = registerJavaCoverage({
          api,
          editor,
          model,
          filePath,
          coverage: javaCoverage,
          invalidated: invalidatedCoverageRef.current,
        });
    };
    const change = editor.onDidChangeModel(register);
    register();
    return () => {
      change.dispose();
      registration?.dispose();
    };
  }, [mounted, filePath, javaCoverage, monacoLanguage, modelPath]);

  useLayoutEffect(() => {
    const api = monacoRef.current;
    const editor = editorRef.current;
    if (!mounted || !api || !editor || !kotlinUsageHighlights) return;
    const decorations = editor.createDecorationsCollection();
    const expectedUri = api.Uri.parse(modelPath).toString();
    const refresh = () => {
      const model = editor.getModel();
      if (!model || model.uri.toString() !== expectedUri || model.getValue() !== kotlinUsageHighlights.text) {
        decorations.clear();
        return;
      }
      decorations.set(kotlinUsageHighlights.ranges.map(({ start, end }) => ({
        range: new api.Range(start.line + 1, start.character + 1, end.line + 1, end.character + 1),
        options: {
          inlineClassName: "kotlin-verified-usage",
          stickiness: api.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      })));
    };
    const modelChanged = editor.onDidChangeModel(refresh);
    const contentChanged = editor.onDidChangeModelContent(() => decorations.clear());
    refresh();
    return () => {
      modelChanged.dispose();
      contentChanged.dispose();
      decorations.clear();
    };
  }, [mounted, modelPath, kotlinUsageHighlights]);

  const hasRefactorHub = Boolean(onOpenRefactorHub);
  useEffect(() => {
    const api = monacoRef.current,
      editor = editorRef.current;
    if (!mounted || !api || !editor || !hasRefactorHub) return;
    const registration = editor.addAction({
      id: "ide.workbench.openRefactorHub",
      label: "Refactor…",
      keybindings: [api.KeyMod.CtrlCmd | api.KeyMod.Alt | api.KeyMod.Shift | api.KeyCode.KeyT],
      keybindingContext: "editorTextFocus",
      contextMenuGroupId: "1_modification",
      contextMenuOrder: 1,
      run() {
        openRefactorHubRef.current?.();
      },
    });
    return () => registration.dispose();
  }, [mounted, hasRefactorHub]);

  useEffect(() => {
    setFileActionStatus(null);
    const api = monacoRef.current,
      editor = editorRef.current;
    if (!mounted || !api || !editor || (!javaFileActions && !javaKotlinRenameActions) || monacoLanguage !== "java") return;
    return registerEditorModelActions(editor, api.Uri.parse(modelPath).toString(), model => {
      const registrations: Monaco.IDisposable[] = [];
      if (javaFileActions) registrations.push(registerJavaFileActions({
        api,
        editor,
        model,
        filePath,
        actions: javaFileActions,
        getCurrentActions: () => fileActionsRef.current,
        onStatus: setFileActionStatus,
      }));
      if (javaKotlinRenameActions) registrations.push(registerJavaKotlinRenameActions({
        editor,
        model,
        filePath,
        actions: javaKotlinRenameActions,
        getCurrentActions: () => javaKotlinRenameActionsRef.current,
        onStatus: setFileActionStatus,
      }));
      return registrations;
    });
  }, [mounted, filePath, javaFileActions, javaKotlinRenameActions, monacoLanguage, modelPath]);

  useLayoutEffect(() => {
    kotlinInlayHintVisibility.current = { showKotlinArgumentHints, showKotlinTypeHints };
    kotlinDraftProvidersRef.current?.setInlayHintVisibility(showKotlinArgumentHints, showKotlinTypeHints);
  }, [showKotlinArgumentHints, showKotlinTypeHints]);

  useLayoutEffect(() => {
    const api = monacoRef.current;
    const editor = editorRef.current;
    if (!mounted || !api || !editor || monacoLanguage !== "kotlin") return;
    if (lastKotlinDraftAssistRevision.current !== kotlinDraftAssistRevision) {
      lastKotlinDraftAssistRevision.current = kotlinDraftAssistRevision;
      editor.trigger("kotlin-draft-assist", "hideSuggestWidget", undefined);
      editor.trigger("kotlin-draft-assist", "closeParameterHints", undefined);
      // The pinned Monaco hover contribution has no dismiss command.
      editor.getContribution<Monaco.editor.IEditorContribution & { _hideWidgets?(): void }>(
        "editor.contrib.contentHover",
      )?._hideWidgets?.();
    }
    if (!hasKotlinDraftAssist) return;
    const reviewCommands = [
      ...(canReviewKotlinRename ? [kotlinReviewActions.rename] : []),
      ...(canReviewKotlinExtractVariable ? [kotlinReviewActions.extractVariable] : []),
      ...(canReviewKotlinExtractMethod ? [kotlinReviewActions.extractMethod] : []),
      ...(canReviewKotlinInlineVariable ? [kotlinReviewActions.inlineVariable] : []),
      ...(canReviewKotlinInlineMethod ? [kotlinReviewActions.inlineMethod] : []),
    ];
    const register = () => {
      kotlinDraftProvidersRef.current?.dispose();
      kotlinDraftProvidersRef.current = undefined;
      const model = editor.getModel();
      if (model && model.uri.toString() === api.Uri.parse(modelPath).toString()) {
        kotlinDraftProvidersRef.current = registerKotlinDraftProviders({
          api, editor, model, path: filePath, getAssist: () => kotlinDraftAssistRef.current,
          formatting: kotlinDraftFormatting,
          selectionFormatting: kotlinDraftSelectionFormatting,
          organizeImports: kotlinDraftOrganizeImports,
          quickFix: kotlinDraftQuickFix,
          semanticHighlighting: kotlinSemanticHighlightingScope !== undefined,
          parameterHintLines: kotlinParameterHintLines,
          reviewCommands,
          onCommandsChange: onKotlinBufferCommandsChange,
        });
        const visibility = kotlinInlayHintVisibility.current;
        kotlinDraftProvidersRef.current.setInlayHintVisibility(
          visibility.showKotlinArgumentHints, visibility.showKotlinTypeHints,
        );
      }
    };
    const change = editor.onDidChangeModel(register);
    register();
    return () => {
      change.dispose();
      kotlinDraftProvidersRef.current?.dispose();
      kotlinDraftProvidersRef.current = undefined;
    };
  }, [mounted, monacoLanguage, hasKotlinDraftAssist, kotlinDraftAssistRevision, kotlinDraftFormatting, kotlinDraftSelectionFormatting,
    kotlinDraftOrganizeImports, kotlinDraftQuickFix, kotlinSemanticHighlightingScope, kotlinParameterHintLines, modelPath, filePath, onKotlinBufferCommandsChange,
    canReviewKotlinRename, canReviewKotlinExtractVariable, canReviewKotlinExtractMethod,
    canReviewKotlinInlineVariable, canReviewKotlinInlineMethod]);

  useEffect(() => {
    const api = monacoRef.current,
      editor = editorRef.current;
    if (monacoLanguage !== "java" && monacoLanguage !== "kotlin") return;
    const language = monacoLanguage;
    const onFindReferences = language === "kotlin" ? onFindKotlinReferences : onFindJavaReferences;
    const onSearchSymbols = language === "kotlin" ? onSearchKotlinDocumentSymbols : undefined;
    const onCallHierarchy = language === "kotlin" ? onShowKotlinCallHierarchy : undefined;
    const onTypeHierarchy = language === "kotlin" ? onShowKotlinTypeHierarchy : undefined;
    const onImplementations = language === "kotlin" ? onFindKotlinImplementations : undefined;
    const onRename = language === "kotlin" ? onReviewKotlinRename : undefined;
    const onExtract = language === "kotlin" ? onReviewKotlinExtractVariable : undefined;
    const onExtractMethod = language === "kotlin" ? onReviewKotlinExtractMethod : undefined;
    const onInline = language === "kotlin" ? onReviewKotlinInlineVariable : undefined;
    const onInlineMethod = language === "kotlin" ? onReviewKotlinInlineMethod : undefined;
    if (!mounted || !api || !editor || (!onFindReferences && !onSearchSymbols && !onImplementations && !onTypeHierarchy && !onCallHierarchy && !onRename && !onExtract && !onExtractMethod && !onInline && !onInlineMethod)) return;
    return registerEditorModelActions(editor, api.Uri.parse(modelPath).toString(), model => {
      const options = { api, editor, model, filePath };
      const registrations: Monaco.IDisposable[] = [];
      if (onFindReferences) registrations.push(registerReferencesAction({ ...options, language, onFindReferences }));
      if (onSearchSymbols) registrations.push(registerKotlinDocumentSymbolsAction(options, onSearchSymbols));
      if (onCallHierarchy) registrations.push(registerKotlinCallHierarchyAction(options, onCallHierarchy));
      if (onTypeHierarchy) registrations.push(registerKotlinTypeHierarchyAction(options, onTypeHierarchy));
      if (onImplementations) registrations.push(registerKotlinImplementationsAction(options, onImplementations));
      if (onRename) registrations.push(registerKotlinRenameAction(options, onRename));
      if (onInline) registrations.push(registerKotlinInlineVariableAction(options, onInline));
      if (onInlineMethod) registrations.push(registerKotlinInlineMethodAction(options, onInlineMethod));
      if (onExtract) registrations.push(registerKotlinExtractionAction(options, "extractVariable", onExtract));
      if (onExtractMethod) registrations.push(registerKotlinExtractionAction(options, "extractMethod", onExtractMethod));
      return registrations;
    });
  }, [mounted, filePath, monacoLanguage, modelPath, onFindJavaReferences, onFindKotlinReferences, onSearchKotlinDocumentSymbols, onFindKotlinImplementations, onShowKotlinTypeHierarchy, onShowKotlinCallHierarchy,
    onReviewKotlinRename, onReviewKotlinExtractVariable, onReviewKotlinExtractMethod, onReviewKotlinInlineVariable, onReviewKotlinInlineMethod]);

  useEffect(() => {
    const api = monacoRef.current,
      editor = editorRef.current;
    const language = monacoLanguage;
    if (language !== "java" && language !== "kotlin") return;
    const onGoToDefinition = language === "kotlin" ? onGoToKotlinDefinition : onGoToJavaDefinition;
    const onGoToTypeDefinition = language === "kotlin" ? onGoToKotlinTypeDefinition : undefined;
    if (!mounted || !api || !editor || (!onGoToDefinition && !onGoToTypeDefinition)) return;
    return registerEditorModelActions(editor, api.Uri.parse(modelPath).toString(), model => {
      const registrations: Monaco.IDisposable[] = [];
      if (onGoToDefinition) registrations.push(registerJavaDefinitionAction({
        api, editor, model, filePath, language, onGoToDefinition,
      }));
      if (onGoToTypeDefinition) registrations.push(registerJavaDefinitionAction({
        api, editor, model, filePath, language, onGoToDefinition: onGoToTypeDefinition, typeDefinition: true,
      }));
      return registrations;
    });
  }, [mounted, filePath, monacoLanguage, modelPath, onGoToJavaDefinition, onGoToKotlinDefinition, onGoToKotlinTypeDefinition]);

  useEffect(() => {
    const api = monacoRef.current;
    const editor = editorRef.current;
    if (
      !mounted ||
      !api ||
      !editor ||
      readOnly ||
      !hasManagedLanguageAssist ||
      monacoLanguage === "java" ||
      monacoLanguage === "kotlin"
    ) {
      return;
    }
    let registration: Monaco.IDisposable | undefined;
    const register = () => {
      registration?.dispose();
      registration = undefined;
      const model = editor.getModel();
      if (model && model.uri.toString() === api.Uri.parse(modelPath).toString()) {
        registration = registerManagedLanguageAssistProviders({
          api,
          editor,
          model,
          filePath,
          monacoLanguage,
          getAssist: () => managedLanguageAssistRef.current,
          onWorkspaceDocumentChanges,
        });
      }
    };
    const change = editor.onDidChangeModel(register);
    register();
    return () => {
      change.dispose();
      registration?.dispose();
    };
  }, [
    filePath,
    hasManagedLanguageAssist,
    managedAssistGeneration,
    managedAssistLanguageId,
    managedAssistWorkspaceId,
    modelPath,
    monacoLanguage,
    mounted,
    onWorkspaceDocumentChanges,
    readOnly,
  ]);

  useEffect(() => {
    const api = monacoRef.current;
    const editor = editorRef.current;
    if (!mounted || !api || !editor || !cursorNavigationCommands?.length) return;
    return registerEditorModelActions(editor, api.Uri.parse(modelPath).toString(),
      model => [registerEditorCursorActions(api, editor, model, filePath, cursorNavigationCommands)]);
  }, [mounted, filePath, modelPath, cursorNavigationCommands]);

  useEffect(() => {
    const editor = editorRef.current;
    const api = monacoRef.current;
    if (!mounted || !editor || !api) return;
    const expectedModelPath = api.Uri.parse(modelPath).toString();
    const captureViewState = (): void => {
      const model = editor.getModel();
      if (!model || model.isDisposed?.() || model.uri.toString() !== expectedModelPath) return;
      const state = editor.saveViewState();
      if (state) modelViewStateRef.current = { filePath, modelPath: expectedModelPath, state };
    };
    const publish = () => {
      const model = editor.getModel(),
        position = editor.getPosition();
      if (
        position &&
        model &&
        !model.isDisposed?.() &&
        model.uri.toString() === expectedModelPath
      ) {
        captureViewState();
        hostRef.current?.setAttribute("data-editor-cursor-line", String(position.lineNumber));
        cursorCallbackRef.current?.(filePath, {
          line: position.lineNumber,
          column: position.column,
        });
      }
    };
    const synchronizeViewState = (): void => {
      const model = editor.getModel();
      if (!model || model.isDisposed?.() || model.uri.toString() !== expectedModelPath) return;
      const previous = modelViewStateRef.current;
      if (previous?.filePath === filePath && previous.modelPath !== expectedModelPath)
        editor.restoreViewState(previous.state);
      captureViewState();
      publish();
    };
    const cursor = editor.onDidChangeCursorPosition((event) => {
      if (event.source !== "model") captureViewState();
      publish();
    });
    const publishSelection = () => {
      const currentModel = editor.getModel();
      if (!currentModel || currentModel.isDisposed?.() || currentModel.uri.toString() !== expectedModelPath) {
        return;
      }
      const sel = editor.getSelection?.() ?? null;
      if (!sel || (sel.startLineNumber === sel.endLineNumber && sel.startColumn === sel.endColumn)) {
        selectionCallbackRef.current?.(filePath, null);
      } else {
        selectionCallbackRef.current?.(filePath, {
          startLine: Math.max(0, sel.startLineNumber - 1),
          startCharacter: Math.max(0, sel.startColumn - 1),
          endLine: Math.max(0, sel.endLineNumber - 1),
          endCharacter: Math.max(0, sel.endColumn - 1),
          isEmpty: false,
        });
      }
    };
    const selectionListener = editor.onDidChangeCursorSelection?.(() => {
      publishSelection();
    });
    const model = editor.onDidChangeModel(() => {
      synchronizeViewState();
      publishSelection();
    });
    const scroll = editor.onDidScrollChange(captureViewState);
    synchronizeViewState();
    publishSelection();
    return () => {
      cursor.dispose();
      selectionListener?.dispose();
      model.dispose();
      scroll.dispose();
    };
  }, [mounted, filePath, modelPath]);

  const handleMount = useCallback<OnMount>(
    (editor, monaco) => {
      editorRef.current = editor;
      monacoRef.current = monaco;
      layoutEditor(initialSize);
    },
    [initialSize, layoutEditor],
  );

  const handleBoundaryError = useCallback(
    (error: Error) => onFailure(describeFailure(error)),
    [onFailure],
  );
  const memberSelectionDialog = pendingMemberSelection ? (
    <MemberSelectionDialog
      key={pendingMemberSelection.id}
      selection={pendingMemberSelection.selection}
      onCancel={() => finishMemberSelection(null)}
      onConfirm={(selection) => finishMemberSelection(selection)}
    />
  ) : null;

  return (
    <div
      ref={hostRef}
      className="monaco-code-editor-host"
      data-testid="monaco-code-editor-host"
      data-java-implementation-provider-ready={hasImplementations ? "true" : "false"}
      data-java-on-type-formatting-supported={canFormatOnType ? "true" : "false"}
      data-java-on-type-formatting-triggers={onTypeTriggers}
      data-java-template-project-context-status={
        javaTemplateProjectContext?.status ?? "unavailable"
      }
      data-reveal-request-id={revealRequestId === undefined ? undefined : String(revealRequestId)}
      data-reveal-requested-selection={
        revealSelection
          ? `${revealSelection.start.line}:${revealSelection.start.character}-${revealSelection.end.line}:${revealSelection.end.character}`
          : undefined
      }
    >
      {fileActionStatus && (
        <div
          role="alert"
          aria-label="Java file action status"
          className="absolute bottom-1 left-2 z-10 rounded bg-[var(--surface-editor)] p-2 text-xs"
        >
          {fileActionStatus}
        </div>
      )}
      {javaNavigationStatus && (
        <div
          role="status"
          aria-label="Java navigation status"
          aria-live="polite"
          className="pointer-events-none absolute bottom-12 left-2 z-10 max-w-[calc(100%-1rem)] whitespace-normal rounded bg-[var(--surface-editor)] p-2 text-xs"
        >
          {javaNavigationStatus}
        </div>
      )}
      {javaDebugger && (
        <span
          aria-label={monacoLanguage === "kotlin" ? "Kotlin source debugger" : "Java source debugger"}
          className="pointer-events-none absolute right-6 top-1 z-10 rounded bg-[var(--surface-editor)] px-2 text-xs text-[var(--text-secondary)]"
        >
          {debugSourceStatus === "ready"
            ? javaDebugger.mode === "saved"
              ? "Saved source breakpoints"
              : "Source debugging: ready"
            : debugSourceStatus === "loading"
              ? "Checking debugger source…"
              : "Source debugging unavailable"}
          {debugSourceStatus === "unavailable" && (
            <button
              type="button"
              className="pointer-events-auto ml-2 underline"
              onClick={() => sourceRefreshRef.current?.()}
            >
              Retry source binding
            </button>
          )}
        </span>
      )}
      <MonacoErrorBoundary onError={handleBoundaryError} resetKey={attempt}>
        <MonacoEditor
          key={attempt}
          height="100%"
          width="100%"
          path={modelPath}
          language={monacoLanguage}
          defaultValue={content}
          theme={theme}
          saveViewState
          keepCurrentModel={
            !/^(?:refactorkit-java-source|refactorkit-java-platform-source|refactorkit-kotlin-source):\/\//.test(filePath)
          }
          onMount={handleMount}
          onChange={(value) => {
            const nextValue = value ?? "";
            if (!syncingExternalContentRef.current && !readOnly && nextValue !== content)
              onChange(nextValue);
          }}
          options={{
            readOnly,
            domReadOnly: readOnly,
            "semanticHighlighting.enabled": true,
            ariaLabel: `Code editor for ${filePath || "untitled file"}`,
            automaticLayout: true,
            bracketPairColorization: { enabled: true },
            codeLens: true,
            colorDecorators: true,
            cursorBlinking: "smooth",
            folding: true,
            fontFamily: '"JetBrains Mono", "Fira Code", Consolas, monospace',
            fontLigatures: true,
            fontSize: 14,
            formatOnPaste: false,
            glyphMargin: true,
            inlayHints: {
              enabled: monacoLanguage === "kotlin" && !showKotlinArgumentHints && !showKotlinTypeHints ? "off" : "on",
            },
            lineHeight: 21,
            lineNumbers: "on",
            matchBrackets: "always",
            minimap: { enabled: true, showSlider: "mouseover" },
            multiCursorModifier: "alt",
            padding: { top: 12, bottom: 12 },
            parameterHints: { enabled: true, cycle: true },
            quickSuggestions: { other: true, comments: false, strings: true },
            stickyScroll: { enabled: true },
            suggestOnTriggerCharacters: true,
            tabSize: workspaceEditorPreferences?.tabSize ?? 2,
            insertSpaces: workspaceEditorPreferences?.insertSpaces ?? true,
            formatOnType: !readOnly && monacoLanguage === "java" && workspaceEditorPreferences?.formatJavaOnType === true &&
              canFormatOnType,
            wordWrap: "off",
          }}
        />
      </MonacoErrorBoundary>
      {pendingMemberSelection &&
        (pendingMemberSelection.selection.kind === "delegateMethods"
          ? typeof document !== "undefined" && createPortal(memberSelectionDialog, document.body)
          : memberSelectionDialog)}
    </div>
  );
}
