import type { JavaEditorFileActions } from "./javaReviewCommands";
import type { EditorCursorCommand, EditorSelectionSpan } from "./editorCursorActions";
import type { KotlinTestTemplateFramework } from "./kotlinTemplates";
import type {
  EditorTab as EditorTabType,
  JavaCompletionRequest,
  JavaNavigationRequest,
  JavaNavigationResult,
  JavaNavigationLocation,
  JavaCompletionResponse,
  JavaFormattingRequest,
  JavaRangeFormattingRequest,
  JavaOnTypeFormattingRequest,
  JavaRangeFormattingResponse,
  JavaFormattingResponse,
  JavaCodeActionsRequest,
  JavaCodeActionApplyRequest,
  JavaCodeActionsResponse,
  JavaRenameRequest,
  JavaRenameResponse,
  JavaDocumentSymbolsRequest,
  JavaDocumentSymbolsResponse,
  JavaDocumentHighlightsRequest,
  JavaDocumentHighlightsResponse,
  JavaImplementationsRequest,
  JavaDefinitionsRequest,
  JavaDefinitionsResponse,
  JavaReferenceLocation,
  JavaImplementationsResponse,
  JavaCallHierarchyRequest,
  JavaCallHierarchyResponse,
  JavaReferencesRequest,
  JavaReferencesResponse,
  JavaSemanticTokensRequest,
  JavaSemanticTokensResponse,
  JavaInlayHintsRequest,
  JavaInlayHintsResponse,
  JavaHoverRequest,
  JavaHoverResponse,
  JavaSemanticDocumentTarget,
  JavaSignatureHelpRequest,
  JavaSignatureHelpResponse,
  Language,
  LanguageServiceCancellationId,
  JavaDebuggerSourceView,
  CursorPosition,
  LanguageRange,
  JavaLibraryDefinition,
  JavaCoverageLine,
  WorkspaceEditorPreferences,
  JavaEffectiveProjectContext,
} from "@ide/contracts";
import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from "react";
import type { LanguageDiagnostic, LanguageDocumentIdentity } from "../diagnostics";
import { EditorTab } from "./EditorTab";
import { loadMonacoCodeEditor } from "./lazyMonaco";
import { WelcomePage } from "./WelcomePage";
import type { KotlinDraftAssist } from "./kotlinDraftAssist";
import type { ManagedLanguageEditorAssist } from "./managedLanguageAssist";
import type { CommandPaletteCommand } from "../CommandPalette";

export type { KotlinDraftAssist } from "./kotlinDraftAssist";
export type { ManagedLanguageEditorAssist } from "./managedLanguageAssist";

export interface EditorRevealRequest {
  /** File that should receive focus. Must match the active Editor filePath. */
  filePath: string;
  /** 1-based line number. */
  line: number;
  /** Optional 1-based column number. Defaults to the start of the line. */
  column?: number;
  /** Changes for every navigation, including repeated navigation to one location. */
  requestId: string | number;
  /** Optional zero-based UTF-16 selection in the already validated document. */
  selection?: LanguageRange;
}

export interface JavaEditorSemanticContext {
  readonly workspaceId: string;
  readonly generation: number;
  readonly document: Readonly<JavaSemanticDocumentTarget>;
}

export interface JavaWorkspaceDocumentChange {
  readonly filePath: string;
  readonly before: string;
  readonly after: string;
}

/** Presentation boundary for semantics of the current synchronized Java document. */
export interface JavaEditorSemantics {
  readonly context?: Readonly<JavaEditorSemanticContext>;
  /** Exact buffer represented by context, used to wait for post-typing synchronization. */
  readonly documentText?: string;
  readonly semanticTokensEnabled?: boolean;
  readonly formattingEnabled?: boolean;
  readonly rangeFormattingEnabled?: boolean;
  readonly onTypeFormattingTriggers?: readonly string[];
  inlayHints?(request: JavaInlayHintsRequest): Promise<JavaInlayHintsResponse>;
  completion(request: JavaCompletionRequest): Promise<JavaCompletionResponse>;
  formatDocument?(request: JavaFormattingRequest): Promise<JavaFormattingResponse>;
  formatRange?(request: JavaRangeFormattingRequest): Promise<JavaRangeFormattingResponse>;
  formatOnType?(request: JavaOnTypeFormattingRequest): Promise<JavaFormattingResponse>;
  hover(request: JavaHoverRequest): Promise<JavaHoverResponse>;
  signatureHelp(request: JavaSignatureHelpRequest): Promise<JavaSignatureHelpResponse>;
  codeActions(request: JavaCodeActionsRequest): Promise<JavaCodeActionsResponse>;
  applyCodeAction?(request: JavaCodeActionApplyRequest): Promise<boolean>;
  rename?(request: JavaRenameRequest): Promise<JavaRenameResponse>;
  documentSymbols(request: JavaDocumentSymbolsRequest): Promise<JavaDocumentSymbolsResponse>;
  documentHighlights(
    request: JavaDocumentHighlightsRequest,
  ): Promise<JavaDocumentHighlightsResponse>;
  implementations(request: JavaImplementationsRequest): Promise<JavaImplementationsResponse>;
  definitions?(request: JavaDefinitionsRequest): Promise<JavaDefinitionsResponse>;
  typeDefinitions?(request: JavaDefinitionsRequest): Promise<JavaDefinitionsResponse>;
  callHierarchy?(request: JavaCallHierarchyRequest): Promise<JavaCallHierarchyResponse>;
  references(request: JavaReferencesRequest): Promise<JavaReferencesResponse>;
  semanticTokens(request: JavaSemanticTokensRequest): Promise<JavaSemanticTokensResponse>;
  cancel(cancellationId: LanguageServiceCancellationId): void | Promise<void>;
}

export interface JavaEditorNavigation {
  readonly context: { workspaceId: string; generation: number };
  readonly typeDefinitionAvailable?: boolean;
  readonly implementationsAvailable?: boolean;
  /** Read preview text from a current draft or a read-only workspace snapshot. */
  readSource?(filePath: string, isCurrent: () => boolean): Promise<string | null>;
  query(request: JavaNavigationRequest): Promise<JavaNavigationResult>;
  /** Revoke local result presentation; the native RPC retains its bounded timeout. */
  cancel(requestId: string): void;
  openLocation(requestId: string, location: JavaNavigationLocation): Promise<boolean>;
  navigateToImplementation?(
    location: JavaNavigationLocation,
    canReveal: (afterOpen: boolean) => boolean,
  ): Promise<boolean>;
  /** Open the provider-owned source file as an immutable library document. */
  openDependencySource?(request: JavaNavigationRequest): Promise<void>;
  queryDependencyDefinition?(
    request: JavaNavigationRequest,
    selection?: JavaNavigationResult,
  ): Promise<JavaLibraryDefinition | null>;
  openDependencyDefinition?(requestId: string, range: LanguageRange): Promise<boolean>;
}

export interface JavaEditorDebugger {
  readonly context: { workspaceId: string; generation: number; sessionId?: string };
  readonly mode?: "saved" | "live";
  readonly canRunToCursor?: boolean;
  source(document: { path: string; text: string; version: number }): Promise<
    Pick<
      JavaDebuggerSourceView,
      "documentPath" | "documentVersion" | "sourcePath" | "executionLine"
    > & {
      breakpoints: { line: number; verified: boolean; enabled?: boolean }[];
    }
  >;
  toggleBreakpoint(
    document: { path: string; text: string; version: number },
    line: number,
  ): Promise<void>;
  runToCursor(
    document: { path: string; text: string; version: number },
    line: number,
  ): Promise<void>;
}

/** Measured Java line coverage bound to one source path and completed test session. */
export interface JavaEditorCoverage {
  readonly context: { workspaceId: string; generation: number; sessionId: string };
  readonly filePath: string;
  readonly lines: readonly JavaCoverageLine[];
  readonly sourceCurrent: boolean;
}

/** Launch discovery uses provider-owned identities for this exact saved editor frame. */
export interface JavaEditorLaunch {
  readonly context: { workspaceId: string; generation: number };
  readonly available: boolean;
  readonly testAtCursor?: {
    readonly debugAvailable: boolean;
    readonly coverageAvailable?: boolean;
    run(
      document: Parameters<JavaEditorLaunch["run"]>[0],
      isCurrent: () => boolean,
      operation?: "run" | "debug" | "coverage",
    ): Promise<void>;
  };
  run(
    document: {
      path: string;
      text: string;
      version: number;
      position?: { line: number; character: number };
    },
    isCurrent: () => boolean,
    operation?: "run" | "debug",
    withSelection?: (launch: (isCurrent: () => boolean) => Promise<void>) => Promise<void>,
  ): Promise<void>;
}

export type JavaKotlinRenameTarget = NonNullable<Exclude<JavaNavigationRequest["reviewKotlinTarget"], "returnType">>;
export type JavaKotlinReviewKind = JavaKotlinRenameTarget | "return-type";

export interface JavaEditorKotlinRenameActions {
  readonly context: { workspaceId: string; generation: number };
  readonly items: readonly { kind: JavaKotlinReviewKind; label: string }[];
  review(kind: JavaKotlinReviewKind, path: string, position: { line: number; column: number }): void;
}

export interface EditorProps {
  onCursorPositionChange?(filePath: string, position: CursorPosition): void;
  onSelectionChange?(filePath: string, selection: EditorSelectionSpan | null): void;
  /** Opens Java Intelligence and searches JDT LS references from this editor cursor. */
  onFindJavaReferences?(filePath: string, position: CursorPosition): void;
  onShowKotlinCallHierarchy?(filePath: string, position: CursorPosition): void;
  onShowKotlinTypeHierarchy?(filePath: string, position: CursorPosition): void;
  onFindKotlinImplementations?(filePath: string, position: CursorPosition): void;
  onFindKotlinReferences?(filePath: string, position: CursorPosition): void;
  onSearchKotlinDocumentSymbols?(): void;
  onReviewKotlinRename?(filePath: string, position: CursorPosition): void;
  onReviewKotlinExtractMethod?(filePath: string, range: LanguageRange, text: string, selection: AbortSignal): void | Promise<void>;
  onReviewKotlinExtractVariable?(filePath: string, range: LanguageRange, text: string, selection: AbortSignal): void | Promise<void>;
  onReviewKotlinInlineVariable?(filePath: string, position: CursorPosition, text: string): void;
  onReviewKotlinInlineMethod?(filePath: string, position: CursorPosition, text: string): void;
  kotlinDraftAssist?: KotlinDraftAssist;
  managedLanguageAssist?: ManagedLanguageEditorAssist;
  kotlinDraftAssistRevision?: number | string;
  kotlinDraftFormatting?: boolean;
  kotlinDraftSelectionFormatting?: boolean;
  kotlinDraftOrganizeImports?: boolean;
  kotlinDraftQuickFix?: boolean;
  onKotlinBufferCommandsChange?(path: string, commands: readonly CommandPaletteCommand[], source?: "editing" | "launch" | "structure"): void;
  kotlinSemanticHighlightingScope?: string;
  kotlinParameterHintLines?: boolean;
  /** Resolves the current Java editor cursor through JDT LS and opens its workspace definition. */
  onGoToJavaDefinition?(filePath: string, position: CursorPosition): void | Promise<void>;
  onGoToKotlinDefinition?(filePath: string, position: CursorPosition): void | Promise<void>;
  onGoToKotlinTypeDefinition?(filePath: string, position: CursorPosition): void | Promise<void>;
  cursorNavigationCommands?: readonly EditorCursorCommand[];
  /** Opens a correlated JDT LS definition returned as a fallback for RefactorKit navigation. */
  onNavigateJavaDefinition?(
    location: JavaReferenceLocation,
    isCurrent: (afterOpen: boolean) => boolean,
  ): boolean | Promise<boolean>;
  content: string;
  language: Language;
  onChange: (value: string) => void;
  /** Commit a validated multi-file Java edit to the open workspace buffers. */
  onWorkspaceDocumentChanges?: (changes: readonly JavaWorkspaceDocumentChange[]) => boolean;
  /** An empty path means that no document is active. */
  filePath: string;
  /** Acknowledge a reveal only after Monaco has applied it to the active model. */
  onRevealHandled?(requestId: string | number): void;
  isLoading?: boolean;
  /** Prevent typing while an application-owned workspace transformation is running. */
  readOnly?: boolean;
  tabs?: EditorTabType[];
  tabLabels?: Readonly<Record<string, string>>;
  onTabActivate?: (filePath: string) => void;
  onTabClose?: (filePath: string) => void;
  /** Requests creation of a validated basename. Filesystem work remains application-owned. */
  onCreateNewFile?: (name: string) => void | Promise<void>;
  /** Optional destination shown beside the create-file form. */
  createFileTargetLabel?: string;
  /** Application-specific content for the editor with no active document. */
  emptyContent?: React.ReactNode;
  onWelcomeGoToFile?: () => void;
  onWelcomeOpenFolder?: () => void;
  onWelcomeOpenRecentWorkspaces?: () => void;
  onWelcomeOpenRecent?: () => void;
  onWelcomeRecentFileClick?: (path: string) => void;
  welcomeRecentFiles?: { name: string; path: string }[];
  revealRequest?: EditorRevealRequest | null;
  diagnostics?: readonly LanguageDiagnostic[];
  /** URI of the open workspace file, available before the language service starts. */
  modelUri?: string;
  /** Markers require the exact document path; language-service URI metadata is optional. */
  documentIdentity?: Pick<LanguageDocumentIdentity, "path"> & Partial<LanguageDocumentIdentity>;
  diagnosticOwner?: string;
  diagnosticText?: string;
  /** Verified Find Usages locations in the matching editor text. */
  kotlinUsageHighlights?: { text: string; ranges: readonly LanguageRange[] };
  /** Omit this value, or its context, to disable interactive Java semantics. */
  javaSemantics?: JavaEditorSemantics;
  /** Current RefactorKit context used to offer test templates only for known test source sets. */
  javaTemplateProjectContext?: JavaEffectiveProjectContext;
  /** Workspace-relative project root for context source-root resolution. */
  javaTemplateProjectPath?: string;
  kotlinTestTemplateFrameworks?: readonly KotlinTestTemplateFramework[];
  /** Saved-source binding navigation is independent of the JDT LS completion session. */
  javaNavigation?: JavaEditorNavigation;
  javaDebugger?: JavaEditorDebugger;
  javaLaunch?: JavaEditorLaunch;
  javaCoverage?: JavaEditorCoverage;
  javaFileActions?: JavaEditorFileActions;
  javaKotlinRenameActions?: JavaEditorKotlinRenameActions;
  /** Opens the workbench Refactor Hub from the editor context menu for any editable file. */
  onOpenRefactorHub?: () => void;
  /** Workspace indentation supplied to Monaco and Java formatter requests. */
  workspaceEditorPreferences?: WorkspaceEditorPreferences;
}

type MonacoLazyBoundaryProps = {
  attempt: number;
  children: ReactNode;
  onFailure: (reason: string) => void;
};

type MonacoLazyBoundaryState = { failed: boolean };

class MonacoLazyBoundary extends Component<MonacoLazyBoundaryProps, MonacoLazyBoundaryState> {
  state: MonacoLazyBoundaryState = { failed: false };

  static getDerivedStateFromError(): MonacoLazyBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: Error, _info: ErrorInfo): void {
    const detail = error.message.trim();
    this.props.onFailure(detail ? `Monaco failed: ${detail}` : "Monaco failed to start.");
  }

  componentDidUpdate(previousProps: MonacoLazyBoundaryProps): void {
    if (previousProps.attempt !== this.props.attempt && this.state.failed) {
      this.setState({ failed: false });
    }
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

function createLazyMonacoCodeEditor() {
  return lazy(loadMonacoCodeEditor);
}

function activeFileName(filePath: string): string {
  return filePath.split(/[\\/]/).filter(Boolean).pop() ?? filePath;
}

function OpeningEditorPlaceholder({ filePath }: { filePath: string }): JSX.Element {
  return (
    <div
      className="editor-opening-placeholder"
      data-testid="editor-opening-placeholder"
      role="status"
      aria-live="polite"
    >
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M6 2.75h8l4 4V21.25H6z" stroke="currentColor" strokeWidth="1.25" />
        <path d="M14 2.75v4h4" stroke="currentColor" strokeWidth="1.25" />
      </svg>
      <strong>{activeFileName(filePath)}</strong>
      <span>Opening editor…</span>
      <div className="editor-opening-lines" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}

function MonacoFailurePlaceholder({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): JSX.Element {
  return (
    <div
      className="editor-failure-placeholder"
      data-testid="editor-failure-placeholder"
      role="alert"
    >
      <strong>Editor could not be opened</strong>
      <span>{message}</span>
      <button type="button" onClick={onRetry}>
        Retry Monaco
      </button>
    </div>
  );
}

/** Monaco-only editor with an inert placeholder during loading and layout. */
export function Editor(props: EditorProps): JSX.Element {
  const { content, filePath, isLoading = false, language, onChange, revealRequest, tabs } = props;
  const [readyFilePath, setReadyFilePath] = useState<string | null>(null);
  const [monacoFailure, setMonacoFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [tabMenu, setTabMenu] = useState<{ filePath: string; x: number; y: number } | null>(null);
  const [monacoHost, setMonacoHost] = useState({ width: 0, height: 0, renderable: false });
  const [monacoActivated, setMonacoActivated] = useState(false);
  const [monacoLayerElement, setMonacoLayerElement] = useState<HTMLDivElement | null>(null);
  const previousFilePathRef = useRef(filePath);
  const LazyMonacoCodeEditor = useMemo(createLazyMonacoCodeEditor, [attempt]);
  const hasActiveFile = filePath.trim().length > 0;
  const monacoReady = readyFilePath === filePath && hasActiveFile && !isLoading;
  const rendererAvailable = hasActiveFile && !isLoading && !monacoFailure;

  const handleMonacoLayerMount = useCallback((element: HTMLDivElement | null) => {
    setMonacoLayerElement((current) => (current === element ? current : element));
  }, []);

  useLayoutEffect(() => {
    if (!rendererAvailable || !monacoLayerElement) {
      setMonacoHost((current) =>
        current.width === 0 && current.height === 0 && !current.renderable
          ? current
          : { width: 0, height: 0, renderable: false },
      );
      setMonacoActivated(false);
      return;
    }

    const host = monacoLayerElement;
    let measureFrame: number | null = null;
    const hasVisibleLayoutTree = (): boolean => {
      if (!host.isConnected) return false;

      let element: HTMLElement | null = host;
      while (element) {
        const style = typeof getComputedStyle === "function" ? getComputedStyle(element) : null;
        if (style?.display === "none") return false;
        // The host's own visibility is presentation state while Monaco is pending.
        // Ancestor visibility still means the editor area is intentionally hidden.
        if (element !== host && style?.visibility === "hidden") return false;
        element = element.parentElement;
      }
      return true;
    };
    const measure = (): void => {
      const rect = host.getBoundingClientRect();
      const width = Math.max(0, rect.width || host.clientWidth);
      const height = Math.max(0, rect.height || host.clientHeight);
      const intersectsViewport =
        rect.right > 0 &&
        rect.bottom > 0 &&
        rect.left < window.innerWidth &&
        rect.top < window.innerHeight;
      const documentVisible = document.visibilityState !== "hidden";
      const renderable =
        width > 0 && height > 0 && hasVisibleLayoutTree() && intersectsViewport && documentVisible;

      setMonacoHost((current) =>
        current.width === width && current.height === height && current.renderable === renderable
          ? current
          : { width, height, renderable },
      );
      if (renderable) setMonacoActivated(true);
    };
    const scheduleMeasure = (): void => {
      if (measureFrame !== null) cancelAnimationFrame(measureFrame);
      measureFrame = requestAnimationFrame(() => {
        measureFrame = null;
        measure();
      });
    };

    measure();
    const resizeObserver =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    resizeObserver?.observe(host);
    const intersectionObserver =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(scheduleMeasure);
    intersectionObserver?.observe(host);
    window.addEventListener("resize", scheduleMeasure);
    window.addEventListener("pageshow", scheduleMeasure);
    window.addEventListener("focus", scheduleMeasure);
    document.addEventListener("visibilitychange", scheduleMeasure);

    return () => {
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("pageshow", scheduleMeasure);
      window.removeEventListener("focus", scheduleMeasure);
      document.removeEventListener("visibilitychange", scheduleMeasure);
      if (measureFrame !== null) cancelAnimationFrame(measureFrame);
    };
  }, [monacoLayerElement, rendererAvailable]);

  useEffect(() => {
    if (previousFilePathRef.current !== filePath) {
      previousFilePathRef.current = filePath;
      setMonacoFailure(null);
    }
    setReadyFilePath(null);
  }, [filePath, isLoading]);

  const handleMonacoFailure = useCallback((reason: string) => {
    setReadyFilePath(null);
    setMonacoFailure(reason);
  }, []);
  const handleMonacoReady = useCallback(
    (ready: boolean) => {
      setReadyFilePath((current) => (ready ? filePath : current === filePath ? null : current));
    },
    [filePath],
  );
  const retryMonaco = useCallback(() => {
    setMonacoFailure(null);
    setReadyFilePath(null);
    setAttempt((current) => current + 1);
  }, []);

  return (
    <div className="editor-root h-full min-h-0 w-full min-w-0 overflow-hidden bg-[var(--surface-editor)] flex flex-col">
      {tabs && tabs.length > 0 && (
        <div className="editor-tab-bar" role="tablist" aria-label="Editor tabs">
          {tabs.map((tab) => (
            <EditorTab
              key={tab.filePath}
              tab={tab}
              label={props.tabLabels?.[tab.filePath]}
              onActivate={(path) => props.onTabActivate?.(path)}
              onClose={(path) => props.onTabClose?.(path)}
              onContextMenu={(path, point) => setTabMenu({ filePath: path, x: point.x, y: point.y })}
            />
          ))}
        </div>
      )}
      {tabMenu && tabs && (
        <>
          <div className="fixed inset-0 z-40" aria-hidden="true" onPointerDown={() => setTabMenu(null)} />
          <div
            role="menu"
            aria-label={`Tab actions for ${tabMenu.filePath}`}
            className="fixed z-50 min-w-44 rounded border border-[var(--border-default)] bg-[var(--surface-overlay)] p-1 shadow-xl"
            style={{ left: tabMenu.x, top: tabMenu.y }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setTabMenu(null);
              }
            }}
          >
            <button
              type="button"
              role="menuitem"
              className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)]"
              onClick={() => {
                const target = tabMenu.filePath;
                setTabMenu(null);
                props.onTabClose?.(target);
              }}
            >
              Close
            </button>
            <button
              type="button"
              role="menuitem"
              className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] disabled:opacity-45"
              disabled={tabs.length <= 1}
              onClick={() => {
                const keep = tabMenu.filePath;
                setTabMenu(null);
                for (const t of tabs) {
                  if (t.filePath !== keep) props.onTabClose?.(t.filePath);
                }
              }}
            >
              Close Others
            </button>
            <button
              type="button"
              role="menuitem"
              className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)]"
              onClick={() => {
                setTabMenu(null);
                for (const t of tabs) props.onTabClose?.(t.filePath);
              }}
            >
              Close All
            </button>
            <button
              type="button"
              role="menuitem"
              className="w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--highlight-bg)]"
              onClick={() => {
                const target = tabMenu.filePath;
                setTabMenu(null);
                void navigator.clipboard?.writeText(target);
              }}
            >
              Copy Relative Path
            </button>
          </div>
        </>
      )}

      <div className="editor-content flex-1 min-h-0 min-w-0 overflow-hidden relative">
        {!hasActiveFile ? (
          props.emptyContent ?? <WelcomePage
            onCreateNewFile={props.onCreateNewFile}
            createFileTargetLabel={props.createFileTargetLabel}
            onGoToFile={props.onWelcomeGoToFile}
            onOpenFolder={props.onWelcomeOpenFolder}
            onOpenRecentWorkspaces={props.onWelcomeOpenRecentWorkspaces}
            onOpenRecent={props.onWelcomeOpenRecent}
            recentFiles={props.welcomeRecentFiles}
            onRecentFileClick={props.onWelcomeRecentFileClick}
          />
        ) : isLoading ? (
          <OpeningEditorPlaceholder filePath={filePath} />
        ) : monacoFailure ? (
          <MonacoFailurePlaceholder message={monacoFailure} onRetry={retryMonaco} />
        ) : (
          <div className="editor-renderer-stack" data-testid="editor-renderer-stack">
            <div
              ref={handleMonacoLayerMount}
              className={`editor-monaco-layer${monacoReady ? " editor-monaco-layer--ready" : ""}`}
              data-testid="editor-monaco-layer"
              aria-hidden={!monacoReady}
            >
              {monacoActivated && (
                <MonacoLazyBoundary attempt={attempt} onFailure={handleMonacoFailure}>
                  <Suspense fallback={null}>
                    <LazyMonacoCodeEditor
                      key={
                        /^(?:refactorkit-java-source|refactorkit-java-platform-source|refactorkit-kotlin-source):\/\//.test(
                          filePath,
                        )
                          ? filePath
                          : "workspace"
                      }
                      attempt={attempt}
                      content={content}
                      readOnly={props.readOnly}
                      language={language}
                      onChange={onChange}
                      onWorkspaceDocumentChanges={props.onWorkspaceDocumentChanges}
                      onCursorPositionChange={props.onCursorPositionChange}
                      onSelectionChange={props.onSelectionChange}
                      onFindJavaReferences={props.onFindJavaReferences}
                      onShowKotlinCallHierarchy={props.onShowKotlinCallHierarchy}
                      onShowKotlinTypeHierarchy={props.onShowKotlinTypeHierarchy}
                      onFindKotlinImplementations={props.onFindKotlinImplementations}
                      onFindKotlinReferences={props.onFindKotlinReferences}
                      onSearchKotlinDocumentSymbols={props.onSearchKotlinDocumentSymbols}
                      onReviewKotlinRename={props.onReviewKotlinRename}
                      onReviewKotlinExtractMethod={props.onReviewKotlinExtractMethod}
                      onReviewKotlinExtractVariable={props.onReviewKotlinExtractVariable}
                      onReviewKotlinInlineVariable={props.onReviewKotlinInlineVariable}
                      onReviewKotlinInlineMethod={props.onReviewKotlinInlineMethod}
                      kotlinDraftAssist={props.kotlinDraftAssist}
                      managedLanguageAssist={props.managedLanguageAssist}
                      kotlinDraftAssistRevision={props.kotlinDraftAssistRevision}
                      kotlinDraftFormatting={props.kotlinDraftFormatting}
                      kotlinDraftSelectionFormatting={props.kotlinDraftSelectionFormatting}
                      kotlinDraftOrganizeImports={props.kotlinDraftOrganizeImports}
                      kotlinDraftQuickFix={props.kotlinDraftQuickFix}
                      onKotlinBufferCommandsChange={props.onKotlinBufferCommandsChange}
                      kotlinSemanticHighlightingScope={props.kotlinSemanticHighlightingScope}
                      kotlinParameterHintLines={props.kotlinParameterHintLines}
                      onGoToJavaDefinition={props.onGoToJavaDefinition}
                      onGoToKotlinDefinition={props.onGoToKotlinDefinition}
                      onGoToKotlinTypeDefinition={props.onGoToKotlinTypeDefinition}
                      cursorNavigationCommands={props.cursorNavigationCommands}
                      onNavigateJavaDefinition={props.onNavigateJavaDefinition}
                      onRevealHandled={props.onRevealHandled}
                      filePath={filePath}
                      modelUri={props.modelUri}
                      initialSize={{ width: monacoHost.width, height: monacoHost.height }}
                      isRenderable={monacoHost.renderable}
                      revealRequest={revealRequest}
                      diagnostics={props.diagnostics}
                      documentIdentity={props.documentIdentity}
                      diagnosticOwner={props.diagnosticOwner}
                      diagnosticText={props.diagnosticText}
                      kotlinUsageHighlights={props.kotlinUsageHighlights}
                      javaSemantics={props.javaSemantics}
                      javaTemplateProjectContext={props.javaTemplateProjectContext}
                      javaTemplateProjectPath={props.javaTemplateProjectPath}
                      kotlinTestTemplateFrameworks={props.kotlinTestTemplateFrameworks}
                      javaNavigation={props.javaNavigation}
                      javaDebugger={props.javaDebugger}
                      javaLaunch={props.javaLaunch}
                      javaCoverage={props.javaCoverage}
                      javaFileActions={props.javaFileActions}
                      javaKotlinRenameActions={props.javaKotlinRenameActions}
                      onOpenRefactorHub={props.onOpenRefactorHub}
                      workspaceEditorPreferences={props.workspaceEditorPreferences}
                      onFailure={handleMonacoFailure}
                      onReadyChange={handleMonacoReady}
                    />
                  </Suspense>
                </MonacoLazyBoundary>
              )}
            </div>
            {!monacoReady && <OpeningEditorPlaceholder filePath={filePath} />}
          </div>
        )}
      </div>
    </div>
  );
}
