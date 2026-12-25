import {
  decideSavedSnapshotDefinitionRequest,
  decideSavedSnapshotSemanticSessionStartRequest,
  decideSavedSnapshotSemanticSessionStopRequest,
  decideSavedSnapshotSymbolSearchRequest,
  normalizeProviderPoint,
  normalizeSavedSnapshotDefinitionResult,
  normalizeSavedSnapshotSemanticSessionStartResult,
  normalizeSavedSnapshotSemanticSessionStopResult,
  normalizeSavedSnapshotSymbolSearchResult,
  isSemanticSnapshotStale,
  isSemanticSessionEnded,
  type RefactorKitCapabilities,
  type RefactorKitStatus,
  type RelevantTypeScriptJavaScriptBuffer,
  type SavedSnapshotDefinitionResult,
  type SavedSnapshotExternalToolchainApproval,
  type SavedSnapshotSemanticSessionStartResult,
  type SavedSnapshotSymbolSearchPolicyInput,
  type SavedSnapshotSymbolSearchResult,
  type TypeScriptJavaScriptLanguageId,
  type TypeScriptJavaScriptSemanticSession,
  type WorkspaceInfo,
} from "@ide/contracts";
import type { RefactorKitPort } from "@ide/web-core/ports";
import type {
  SemanticSearchAvailability,
  SemanticSearchEvidenceState,
  SemanticSearchSnapshotState,
  SemanticSearchToolchainPathField,
  SemanticSearchToolchainPaths,
  SemanticSymbolSearchResult,
} from "@ide/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sameSemanticSession } from "./semanticSessionIdentity";
import { isNavigationWorkspaceCurrent, type SymbolNavigationWorkspace } from "./symbolNavigationWorkspace";
import { useJavaSymbolNavigation, type JavaSymbolNavigation } from "./useJavaSymbolNavigation";

export type { SemanticNavigationWorkspaceContext } from "./symbolNavigationWorkspace";
export type { JavaNavigationAvailability, JavaNavigationOperation, JavaSymbolLocation } from "./useJavaSymbolNavigation";

const MAX_VISIBLE_RESULTS = 100;
const MAX_SAFE_MESSAGE_LENGTH = 180;
const SEARCH_ERROR = "Semantic symbol search could not be completed.";
const DEFINITION_ERROR = "The semantic definition could not be opened.";
const STALE_SNAPSHOT = "The semantic session is no longer current. Run the search again.";
const SESSION_ENDED = "The semantic session ended. Run the search again.";
const UNAUTHORIZED_REASON = "Authorize a desktop workspace before using semantic search.";
const CAPABILITY_REASON = "Accepted experimental language-server evidence is unavailable.";
export interface SemanticNavigationEditorBuffer extends RelevantTypeScriptJavaScriptBuffer {
  languageId?: TypeScriptJavaScriptLanguageId;
}

export interface RefactorKitSymbolNavigationWorkspaceCollaborator {
  /** Invalidates work immediately and waits for any authorized session to stop. */
  resetWorkspace(nextWorkspaceGeneration: number): Promise<void>;
}

export interface UseRefactorKitSymbolNavigationControllerDependencies extends SymbolNavigationWorkspace {
  refactorKit: RefactorKitPort;
  status: RefactorKitStatus | null;
  capabilities: RefactorKitCapabilities | null;
  javaSourceAnalysisAvailable?: boolean;
  isCheckingCapabilities: boolean;
  getRelevantBuffers(): readonly SemanticNavigationEditorBuffer[];
}

export interface RefactorKitSymbolNavigationController extends JavaSymbolNavigation {
  language: TypeScriptJavaScriptLanguageId;
  query: string;
  toolchainPaths: SemanticSearchToolchainPaths;
  approvedForSession: boolean;
  snapshotState: SemanticSearchSnapshotState;
  evidenceState: SemanticSearchEvidenceState;
  availability: SemanticSearchAvailability;
  availabilityReason: string | null;
  results: readonly SemanticSymbolSearchResult[];
  resultLimit: number;
  isBusy: boolean;
  canSubmit: boolean;
  canStartSession: boolean;
  error: string | null;
  refusal: string | null;
  hasActiveSession: boolean;
  /** Current normalized session authority; consumed only by desktop diagnostics orchestration. */
  acceptedSession: Readonly<SavedSnapshotSemanticSessionStartResult> | null;
  /** Retire only the session whose diagnostics identified a stale lease. */
  retireDiagnosticsSession(session: Readonly<SavedSnapshotSemanticSessionStartResult>): void;
  setLanguage(language: TypeScriptJavaScriptLanguageId): void;
  setQuery(query: string): void;
  setToolchainPath(field: SemanticSearchToolchainPathField, value: string): void;
  setApprovedForSession(approved: boolean): void;
  submit(): Promise<void>;
  startSession(): Promise<void>;
  selectResult(result: SemanticSymbolSearchResult): Promise<void>;
  cancel(): void;
  stop(): Promise<void>;
  workspaceCollaborator: RefactorKitSymbolNavigationWorkspaceCollaborator;
}

type SessionOperation = () => Promise<void>;

interface SavedDefinitionOpening {
  readonly root: string;
  readonly target: string;
  addedDestination: boolean;
}

function boundedMessage(message: string): string {
  return message.slice(0, MAX_SAFE_MESSAGE_LENGTH);
}

function onlyBecameDirty(
  previous: readonly SemanticNavigationEditorBuffer[],
  current: readonly SemanticNavigationEditorBuffer[],
): boolean {
  return previous.length === current.length && previous.every((buffer, index) => {
    const next = current[index];
    return next?.path === buffer.path && next.savedState === "saved" &&
      buffer.savedState === "saved" && (!buffer.dirty || next.dirty);
  });
}

function refusalMessage(reason: string): string {
  switch (reason) {
    case "query-empty":
      return "Enter a symbol query.";
    case "query-too-long":
    case "query-invalid":
      return "The symbol query is not valid.";
    case "toolchain-unapproved":
      return "Explicitly approve the external toolchain paths for this session.";
    case "toolchain-path-invalid":
    case "toolchain-not-external":
    case "toolchain-discovery-enabled":
      return "Use valid external toolchain paths; PATH and workspace-local discovery stay disabled.";
    case "relevant-buffer-unsaved":
      return "Semantic search is refused while a participating buffer has never been saved.";
    case "relevant-buffer-dirty":
      return "Semantic search is refused while a participating buffer is dirty.";
    case "javascript-incompleteness-disclosure-required":
      return "Acknowledge that dynamic or mixed JavaScript results may be incomplete.";
    case "workspace-unauthorized":
    case "workspace-generation-stale":
    case "semantic-session-authority-mismatch":
    case "semantic-session-stop-authority-mismatch":
      return UNAUTHORIZED_REASON;
    case "symbol-not-in-current-result":
    case "stale-search-selection":
    case "search-result-authority-mismatch":
    case "search-result-session-mismatch":
    case "search-result-snapshot-mismatch":
      return "The selected result is stale. Run the search again.";
    default:
      return CAPABILITY_REASON;
  }
}

function extensionOf(path: string): string | null {
  const leaf = path.replaceAll("\\", "/").split("/").pop() ?? "";
  const separator = leaf.lastIndexOf(".");
  if (separator <= 0 || separator === leaf.length - 1) return null;
  return leaf.slice(separator + 1).toLowerCase();
}

function languageForExtension(extension: string | null): TypeScriptJavaScriptLanguageId | null {
  if (extension === "ts" || extension === "tsx" || extension === "mts" || extension === "cts") {
    return "typescript";
  }
  if (extension === "js" || extension === "jsx" || extension === "mjs" || extension === "cjs") {
    return "javascript";
  }
  return null;
}

function isAbsolutePath(path: string): boolean {
  const normalized = path.replaceAll("\\", "/");
  return (
    normalized.startsWith("/") ||
    /^[A-Za-z]:\//u.test(normalized) ||
    /^\/\/[^/]+\/[^/]+/u.test(normalized)
  );
}

function absoluteBufferPath(workspaceRoot: string, path: string): string {
  if (isAbsolutePath(path)) return path;
  return `${workspaceRoot.replace(/[\\/]+$/u, "")}/${path}`;
}

function onlyAddedSavedDefinition(
  opening: SavedDefinitionOpening,
  previous: readonly SemanticNavigationEditorBuffer[],
  current: readonly SemanticNavigationEditorBuffer[],
): boolean {
  if (opening.addedDestination || current.length !== previous.length + 1) return false;
  const isDestination = ({ path }: SemanticNavigationEditorBuffer) =>
    absoluteBufferPath(opening.root, path) === opening.target;
  if (previous.some(isDestination)) return false;
  const added = current.find(isDestination);
  if (!added || added.savedState !== "saved" || added.dirty) return false;
  const remaining = current.filter((buffer) => buffer !== added);
  return previous.every(({ path, savedState, dirty }, index) => {
    const next = remaining[index];
    return next?.path === path && next.savedState === savedState && next.dirty === dirty;
  });
}

function safeBuffers(
  getRelevantBuffers: () => readonly SemanticNavigationEditorBuffer[],
): readonly SemanticNavigationEditorBuffer[] {
  try {
    return getRelevantBuffers().map((buffer) => ({ ...buffer }));
  } catch {
    return [{ path: "", savedState: "never-saved", dirty: false }];
  }
}

function snapshotStateOf(
  buffers: readonly SemanticNavigationEditorBuffer[],
): SemanticSearchSnapshotState {
  if (buffers.some(({ savedState }) => savedState !== "saved")) return "never-saved";
  if (buffers.some(({ dirty }) => dirty)) return "dirty";
  return "saved";
}

function sourceExtension(
  language: TypeScriptJavaScriptLanguageId,
  buffers: readonly SemanticNavigationEditorBuffer[],
): string {
  const matching = buffers.find((buffer) => {
    const extension = extensionOf(buffer.path);
    return buffer.languageId === language || languageForExtension(extension) === language;
  });
  return extensionOf(matching?.path ?? "") ?? (language === "typescript" ? "ts" : "js");
}

function operationBackend(
  capabilities: RefactorKitCapabilities,
  language: TypeScriptJavaScriptLanguageId,
): string {
  const kernel = capabilities.languageKernel;
  if (!kernel?.available) return "";
  const operations = kernel.schema.adapters
    .filter(({ languageId }) => languageId === language)
    .flatMap(({ capabilities: adapterCapabilities }) => adapterCapabilities);
  return operations.find(({ operation }) => operation === "workspaceSymbols")?.backend ?? "";
}

function hasAcceptedEvidence(
  capabilities: RefactorKitCapabilities | null,
  language: TypeScriptJavaScriptLanguageId,
): boolean {
  const kernel = capabilities?.languageKernel;
  if (!kernel?.available || !capabilities?.providerVersion) return false;
  const adapters = kernel.schema.adapters.filter(({ languageId }) => languageId === language);
  const symbols = adapters.flatMap((adapter) =>
    adapter.capabilities
      .filter(({ operation }) => operation === "workspaceSymbols")
      .map((operation) => ({ adapter, operation })),
  );
  const definitions = adapters.flatMap((adapter) =>
    adapter.capabilities
      .filter(({ operation }) => operation === "definition")
      .map((operation) => ({ adapter, operation })),
  );
  if (
    symbols.length !== 1 ||
    definitions.length !== 1 ||
    symbols[0]!.adapter !== definitions[0]!.adapter
  ) {
    return false;
  }
  const operations = [symbols[0]!.operation, definitions[0]!.operation];
  if (capabilities.providerVersion === "0.8.0") {
    const snapshotSearch = symbols[0]!.adapter.capabilities.filter(
      ({ operation }) => operation === "snapshotSymbolSearch",
    );
    if (snapshotSearch.length !== 1) return false;
    operations.push(snapshotSearch[0]!);
  }
  const symbolOperation = symbols[0]!.operation;
  return (
    operations.every(
      (operation) =>
        operation.stability === "experimental" &&
        operation.evidence === "language-server" &&
        operation.mutationAuthority === "none" &&
        operation.runtime.executionMode === "external-process" &&
        operation.runtime.supportsTimeout &&
        operation.runtime.supportsCancellation &&
        operation.runtime.usesWorkspaceOverlay &&
        operation.runtime.recordsProcessProvenance,
    ) &&
    operations.every((operation) =>
      operation.backend === symbolOperation.backend &&
      JSON.stringify(operation.runtime) === JSON.stringify(symbolOperation.runtime) &&
      [...operation.extensions].sort().join("\u0000") ===
        [...symbolOperation.extensions].sort().join("\u0000"),
    )
  );
}

function toolchainApproval(
  paths: SemanticSearchToolchainPaths,
  approvedForSession: boolean,
): SavedSnapshotExternalToolchainApproval {
  return {
    ...paths,
    userApproved: approvedForSession,
    allowPathNodeDiscovery: false,
    allowWorkspaceLocalToolchain: false,
  };
}

function sessionFromStart(
  result: Readonly<SavedSnapshotSemanticSessionStartResult>,
): Extract<TypeScriptJavaScriptSemanticSession, { state: "active" }> {
  return {
    state: "active",
    languageId: result.languageId,
    workspaceId: result.workspaceId,
    workspaceGeneration: result.workspaceGeneration,
    sessionId: result.sessionId,
    semanticLease: result.semanticLease,
    startSnapshotHash: result.startSnapshotHash,
    snapshot: { state: "saved", identity: result.providerProjectSnapshotIdentity },
    providerVersion: result.providerVersion,
    toolchain: {
      backend: result.toolchain.backend,
      runtime: {
        ...result.toolchain.runtime,
        limits: { ...result.toolchain.runtime.limits },
      },
      extensions: [...result.toolchain.extensions],
      nodeExecutable: result.toolchain.nodeExecutable,
      languageServerPackageRoot: result.toolchain.languageServerPackageRoot,
      typeScriptPackageRoot: result.toolchain.typeScriptPackageRoot,
    },
  };
}

function cloneStartCandidate(result: Readonly<SavedSnapshotSemanticSessionStartResult>) {
  return {
    ...result,
    toolchain: {
      ...result.toolchain,
      runtime: { ...result.toolchain.runtime, limits: { ...result.toolchain.runtime.limits } },
      extensions: [...result.toolchain.extensions],
    },
    processProvenance: { ...result.processProvenance },
  };
}

function cloneSearchCandidate(result: Readonly<SavedSnapshotSymbolSearchResult>) {
  return {
    ...result,
    completeness: { ...result.completeness },
    symbols: result.symbols.map((symbol) => ({ ...symbol })),
  };
}

function cloneDefinitionCandidate(result: Readonly<SavedSnapshotDefinitionResult>) {
  return {
    ...result,
    selectedSymbol: { ...result.selectedSymbol },
    point: { ...result.point },
  };
}

/**
 * Desktop-only composition for one transient saved-snapshot semantic session.
 * It stores no path or opaque identity outside this mounted controller and emits no logs.
 */
export function useRefactorKitSymbolNavigationController(
  dependencies: UseRefactorKitSymbolNavigationControllerDependencies,
): RefactorKitSymbolNavigationController {
  const dependenciesRef = useRef(dependencies);
  dependenciesRef.current = dependencies;
  const { navigation: javaNavigation, reset: resetJavaNavigation } = useJavaSymbolNavigation(dependencies);
  const mountedRef = useRef(true);
  const requestRef = useRef(0);
  const operationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const activeSessionRef = useRef<Readonly<SavedSnapshotSemanticSessionStartResult> | null>(null);
  const busySessionRef = useRef<Readonly<SavedSnapshotSemanticSessionStartResult> | null>(null);
  const currentSearchRef = useRef<Readonly<SavedSnapshotSymbolSearchResult> | null>(null);
  const definitionOpening = useRef<SavedDefinitionOpening | null>(null);

  const [language, setLanguageState] = useState<TypeScriptJavaScriptLanguageId>("typescript");
  const [query, setQueryState] = useState("");
  const [toolchainPaths, setToolchainPaths] = useState<SemanticSearchToolchainPaths>({
    nodeExecutable: "",
    languageServerPackageRoot: "",
    typeScriptPackageRoot: "",
  });
  const [approvedForSession, setApprovedForSessionState] = useState(false);
  const [results, setResults] = useState<readonly SemanticSymbolSearchResult[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [hasActiveSession, setHasActiveSession] = useState(false);
  const [acceptedSession, setAcceptedSession] =
    useState<Readonly<SavedSnapshotSemanticSessionStartResult> | null>(null);
  const enqueue = useCallback((operation: SessionOperation): Promise<void> => {
    const queued = operationQueueRef.current.then(operation, operation);
    operationQueueRef.current = queued.then(
      () => undefined,
      () => undefined,
    );
    return queued;
  }, []);

  const clearSearch = useCallback((): void => {
    currentSearchRef.current = null;
    setResults([]);
  }, []);

  const retireSession = useCallback((session: Readonly<SavedSnapshotSemanticSessionStartResult>, reason: string): void => {
    if (activeSessionRef.current !== session) return;
    activeSessionRef.current = null;
    setHasActiveSession(false);
    setAcceptedSession(null);
    clearSearch();
    setRefusal(reason);
  }, [clearSearch]);

  const stopExactSession = useCallback(
    async (session: Readonly<SavedSnapshotSemanticSessionStartResult>): Promise<void> => {
      const decision = decideSavedSnapshotSemanticSessionStopRequest({
        session,
        currentWorkspaceId: session.workspaceId,
        currentWorkspaceGeneration: session.workspaceGeneration,
      });
      if (decision.kind !== "ready") return;
      try {
        const candidate =
          await dependenciesRef.current.refactorKit.stopSavedSnapshotSemanticSession(
            decision.request,
          );
        normalizeSavedSnapshotSemanticSessionStopResult({
          request: decision.request,
          candidate: { ...candidate },
        });
      } catch {
        // Cleanup is best-effort and intentionally emits neither provider details nor logs.
      }
    },
    [],
  );

  const detachActiveSession = useCallback(async (): Promise<void> => {
    const session = activeSessionRef.current;
    activeSessionRef.current = null;
    if (busySessionRef.current === session) busySessionRef.current = null;
    currentSearchRef.current = null;
    if (mountedRef.current) {
      setHasActiveSession(false);
      setAcceptedSession(null);
      setResults([]);
    }
    if (session) await stopExactSession(session);
  }, [stopExactSession]);

  const retireDiagnosticsSession = useCallback((session: Readonly<SavedSnapshotSemanticSessionStartResult>): void => {
    const active = activeSessionRef.current;
    const current = dependenciesRef.current;
    const context = current.getWorkspaceContext();
    if (!mountedRef.current || !active || !sameSemanticSession(active, session) || context.isSwitching ||
        context.isMetadataLoading || context.workspaceId !== active.workspaceId ||
        context.generation !== active.workspaceGeneration ||
        current.workspaceInfo?.id !== active.workspaceId || current.workspaceInfo.rootPath !== active.workspaceRoot ||
        current.workspaceGeneration !== active.workspaceGeneration) return;
    if (busySessionRef.current === active) {
      busySessionRef.current = null;
      setIsBusy(false);
    }
    retireSession(active, STALE_SNAPSHOT);
    void enqueue(() => stopExactSession(active));
  }, [enqueue, retireSession, stopExactSession]);

  const invalidate = useCallback((): number => {
    requestRef.current += 1;
    setIsBusy(false);
    setError(null);
    setRefusal(null);
    clearSearch();
    return requestRef.current;
  }, [clearSearch]);

  const replaceConfiguration = useCallback((): void => {
    invalidate();
    void enqueue(detachActiveSession);
  }, [detachActiveSession, enqueue, invalidate]);

  const setLanguage = useCallback(
    (nextLanguage: TypeScriptJavaScriptLanguageId): void => {
      if (
        (nextLanguage !== "typescript" && nextLanguage !== "javascript") ||
        nextLanguage === language
      ) {
        return;
      }
      replaceConfiguration();
      setApprovedForSessionState(false);
      setLanguageState(nextLanguage);
    },
    [language, replaceConfiguration],
  );

  const setQuery = useCallback(
    (nextQuery: string): void => {
      requestRef.current += 1;
      setQueryState(nextQuery);
      setIsBusy(false);
      setError(null);
      setRefusal(null);
      clearSearch();
      void enqueue(detachActiveSession);
    },
    [clearSearch, detachActiveSession, enqueue],
  );

  const setToolchainPath = useCallback(
    (field: SemanticSearchToolchainPathField, value: string): void => {
      replaceConfiguration();
      setApprovedForSessionState(false);
      setToolchainPaths((current) => ({ ...current, [field]: value }));
    },
    [replaceConfiguration],
  );

  const setApprovedForSession = useCallback(
    (approved: boolean): void => {
      if (!approved) replaceConfiguration();
      setApprovedForSessionState(approved);
      setError(null);
      setRefusal(null);
    },
    [replaceConfiguration],
  );

  const isRequestCurrent = useCallback(
    (
      requestId: number,
      workspaceId: string,
      workspaceGeneration: number,
      session?: Readonly<SavedSnapshotSemanticSessionStartResult>,
      snapshotIdentity?: string,
    ): boolean => {
      const current = dependenciesRef.current.getWorkspaceContext();
      return (
        mountedRef.current &&
        requestRef.current === requestId &&
        isNavigationWorkspaceCurrent(current, workspaceId, workspaceGeneration) &&
        (!session || activeSessionRef.current?.sessionId === session.sessionId) &&
        (!snapshotIdentity ||
          activeSessionRef.current?.providerProjectSnapshotIdentity === snapshotIdentity)
      );
    },
    [],
  );

  const isCleanRequestCurrent = useCallback(
    (
      requestId: number,
      workspaceId: string,
      workspaceGeneration: number,
      session?: Readonly<SavedSnapshotSemanticSessionStartResult>,
      snapshotIdentity?: string,
    ): boolean =>
      isRequestCurrent(requestId, workspaceId, workspaceGeneration, session, snapshotIdentity) &&
      snapshotStateOf(safeBuffers(dependenciesRef.current.getRelevantBuffers)) === "saved",
    [isRequestCurrent],
  );

  const buildSearchAuthorization = useCallback(
    (
      selectedLanguage: TypeScriptJavaScriptLanguageId,
      selectedQuery: string,
      paths: SemanticSearchToolchainPaths,
      approved: boolean,
      workspace: WorkspaceInfo,
      generation: number,
      capabilities: RefactorKitCapabilities,
      session: Readonly<SavedSnapshotSemanticSessionStartResult>,
      buffers: readonly SemanticNavigationEditorBuffer[],
    ): SavedSnapshotSymbolSearchPolicyInput => ({
      languageId: selectedLanguage,
      sourceExtension: sourceExtension(selectedLanguage, buffers),
      workspaceRoot: workspace.rootPath,
      workspaceId: workspace.id,
      workspaceGeneration: generation,
      authorizedWorkspaceId: workspace.id,
      authorizedWorkspaceGeneration: generation,
      currentSavedSnapshotIdentity: session.providerProjectSnapshotIdentity,
      query: selectedQuery,
      capabilities,
      semanticSession: sessionFromStart(session),
      approvedToolchain: toolchainApproval(paths, approved),
      relevantBuffers: buffers.map((buffer) => ({
        path: absoluteBufferPath(workspace.rootPath, buffer.path),
        savedState: buffer.savedState,
        dirty: buffer.dirty,
      })),
      javascriptCompatibility: {
        semantics: selectedLanguage === "javascript" ? "dynamic-or-mixed" : "not-dynamic-or-mixed",
        incompletenessDisclosure: selectedLanguage === "javascript" ? "shown" : "not-shown",
      },
      fallback: "none",
    }),
    [],
  );

  const runSemanticSession = useCallback(async (action: "start" | "search"): Promise<void> => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    busySessionRef.current = null;
    const selectedLanguage = language;
    const selectedQuery = query;
    const selectedPaths = { ...toolchainPaths };
    const selectedApproval = approvedForSession;
    setIsBusy(true);
    setError(null);
    setRefusal(null);
    clearSearch();

    await enqueue(async () => {
      await detachActiveSession();
      if (!mountedRef.current || requestRef.current !== requestId) return;
      setError(null);
      setRefusal(null);

      const currentDependencies = dependenciesRef.current;
      const workspace = currentDependencies.workspaceInfo;
      const context = currentDependencies.getWorkspaceContext();
      const capabilities = currentDependencies.capabilities;
      if (
        !workspace ||
        !capabilities ||
        context.isSwitching ||
        context.isMetadataLoading ||
        context.workspaceId !== workspace.id ||
        context.generation !== currentDependencies.workspaceGeneration
      ) {
        if (mountedRef.current && requestRef.current === requestId) {
          setRefusal(boundedMessage(!workspace ? UNAUTHORIZED_REASON : CAPABILITY_REASON));
          setIsBusy(false);
        }
        return;
      }

      if (!hasAcceptedEvidence(capabilities, selectedLanguage)) {
        if (isRequestCurrent(requestId, workspace.id, context.generation)) {
          setRefusal(CAPABILITY_REASON);
          setIsBusy(false);
        }
        return;
      }

      const buffers = safeBuffers(currentDependencies.getRelevantBuffers);
      const startDecision = decideSavedSnapshotSemanticSessionStartRequest({
        languageId: selectedLanguage,
        sourceExtension: sourceExtension(selectedLanguage, buffers),
        workspaceRoot: workspace.rootPath,
        workspaceId: workspace.id,
        workspaceGeneration: context.generation,
        authorizedWorkspaceRoot: workspace.rootPath,
        authorizedWorkspaceId: workspace.id,
        currentWorkspaceGeneration: context.generation,
        providerVersion: capabilities.providerVersion ?? "",
        backend: operationBackend(capabilities, selectedLanguage),
        capabilities,
        approvedToolchain: toolchainApproval(selectedPaths, selectedApproval),
        relevantBuffers: buffers.map((buffer) => ({
          path: absoluteBufferPath(workspace.rootPath, buffer.path),
          savedState: buffer.savedState,
          dirty: buffer.dirty,
        })),
        javascriptCompatibility: {
          semantics:
            selectedLanguage === "javascript" ? "dynamic-or-mixed" : "not-dynamic-or-mixed",
          incompletenessDisclosure: selectedLanguage === "javascript" ? "shown" : "not-shown",
        },
      });
      if (startDecision.kind !== "ready") {
        if (isRequestCurrent(requestId, workspace.id, context.generation)) {
          setRefusal(boundedMessage(refusalMessage(startDecision.reason)));
          setIsBusy(false);
        }
        return;
      }

      let started: Readonly<SavedSnapshotSemanticSessionStartResult>;
      try {
        const candidate = await currentDependencies.refactorKit.startSavedSnapshotSemanticSession(
          startDecision.request,
        );
        const normalized = normalizeSavedSnapshotSemanticSessionStartResult({
          request: startDecision.request,
          candidate: cloneStartCandidate(candidate),
        });
        if (normalized.kind !== "ready") {
          if (isCleanRequestCurrent(requestId, workspace.id, context.generation)) {
            setRefusal(boundedMessage(refusalMessage(normalized.reason)));
            setIsBusy(false);
          }
          return;
        }
        started = normalized.result;
      } catch {
        if (isCleanRequestCurrent(requestId, workspace.id, context.generation)) {
          setError(SEARCH_ERROR);
          setIsBusy(false);
        }
        return;
      }

      if (!isCleanRequestCurrent(requestId, workspace.id, context.generation)) {
        await stopExactSession(started);
        return;
      }
      activeSessionRef.current = started;
      busySessionRef.current = started;
      setAcceptedSession(started);
      setHasActiveSession(true);
      if (action === "start") {
        busySessionRef.current = null;
        setIsBusy(false);
        return;
      }

      const authorization = buildSearchAuthorization(
        selectedLanguage,
        selectedQuery,
        selectedPaths,
        selectedApproval,
        workspace,
        context.generation,
        capabilities,
        started,
        buffers,
      );
      const searchDecision = decideSavedSnapshotSymbolSearchRequest(authorization);
      if (searchDecision.kind !== "ready") {
        setRefusal(boundedMessage(refusalMessage(searchDecision.reason)));
        setIsBusy(false);
        return;
      }

      try {
        const candidate = await currentDependencies.refactorKit.searchSavedSnapshotSymbols(
          searchDecision.request,
        );
        const normalized = normalizeSavedSnapshotSymbolSearchResult({
          request: searchDecision.request,
          candidate: cloneSearchCandidate(candidate),
        });
        if (normalized.kind !== "ready") {
          if (
            isCleanRequestCurrent(
              requestId,
              workspace.id,
              context.generation,
              started,
              started.providerProjectSnapshotIdentity,
            )
          ) {
            setRefusal(boundedMessage(refusalMessage(normalized.reason)));
            setIsBusy(false);
          }
          return;
        }
        if (
          !isCleanRequestCurrent(
            requestId,
            workspace.id,
            context.generation,
            started,
            started.providerProjectSnapshotIdentity,
          )
        ) {
          return;
        }
        currentSearchRef.current = normalized.result;
        setResults(
          normalized.result.symbols.slice(0, MAX_VISIBLE_RESULTS).map((symbol) => ({
            opaqueSymbolId: symbol.id,
            name: symbol.name,
            kind: symbol.kind,
          })),
        );
        setIsBusy(false);
      } catch (error) {
        if (
          isCleanRequestCurrent(
            requestId,
            workspace.id,
            context.generation,
            started,
            started.providerProjectSnapshotIdentity,
          )
        ) {
          if (isSemanticSnapshotStale(error)) retireSession(started, STALE_SNAPSHOT);
          else if (isSemanticSessionEnded(error)) retireSession(started, SESSION_ENDED);
          else setError(SEARCH_ERROR);
          setIsBusy(false);
        }
      }
    });
  }, [
    approvedForSession,
    buildSearchAuthorization,
    clearSearch,
    detachActiveSession,
    enqueue,
    isCleanRequestCurrent,
    isRequestCurrent,
    language,
    query,
    stopExactSession,
    retireSession,
    toolchainPaths,
  ]);
  const submit = useCallback(() => runSemanticSession("search"), [runSemanticSession]);
  const startSession = useCallback(() => runSemanticSession("start"), [runSemanticSession]);

  const selectResult = useCallback(
    async (selected: SemanticSymbolSearchResult): Promise<void> => {
      const requestId = requestRef.current + 1;
      requestRef.current = requestId;
      busySessionRef.current = activeSessionRef.current;
      const selectedLanguage = language;
      const selectedQuery = query;
      const selectedPaths = { ...toolchainPaths };
      const selectedApproval = approvedForSession;
      setIsBusy(true);
      setError(null);
      setRefusal(null);

      await enqueue(async () => {
        const currentDependencies = dependenciesRef.current;
        const workspace = currentDependencies.workspaceInfo;
        const context = currentDependencies.getWorkspaceContext();
        const capabilities = currentDependencies.capabilities;
        const session = activeSessionRef.current;
        const searchResult = currentSearchRef.current;
        if (
          !workspace ||
          !capabilities ||
          !session ||
          !searchResult ||
          context.isSwitching ||
          context.isMetadataLoading ||
          context.workspaceId !== workspace.id ||
          context.generation !== session.workspaceGeneration
        ) {
          if (mountedRef.current && requestRef.current === requestId) {
            setRefusal("The selected result is stale. Run the search again.");
            setIsBusy(false);
          }
          return;
        }

        if (!hasAcceptedEvidence(capabilities, selectedLanguage)) {
          await detachActiveSession();
          if (isRequestCurrent(requestId, workspace.id, context.generation)) {
            setRefusal(CAPABILITY_REASON);
            setIsBusy(false);
          }
          return;
        }

        const buffers = safeBuffers(currentDependencies.getRelevantBuffers);
        const authorization = buildSearchAuthorization(
          selectedLanguage,
          selectedQuery,
          selectedPaths,
          selectedApproval,
          workspace,
          context.generation,
          capabilities,
          session,
          buffers,
        );
        const definitionDecision = decideSavedSnapshotDefinitionRequest({
          authorization,
          currentSearchResult: searchResult,
          selectedSymbolId: selected.opaqueSymbolId,
        });
        if (definitionDecision.kind !== "ready") {
          if (isRequestCurrent(requestId, workspace.id, context.generation, session)) {
            setRefusal(boundedMessage(refusalMessage(definitionDecision.reason)));
            setIsBusy(false);
          }
          return;
        }

        const selectedSymbol = searchResult.symbols.find(
          ({ id }) => id === selected.opaqueSymbolId,
        );
        if (!selectedSymbol) {
          setRefusal("The selected result is stale. Run the search again.");
          setIsBusy(false);
          return;
        }

        let providerReturned = false;
        let opening: SavedDefinitionOpening | null = null;
        try {
          const candidate = await currentDependencies.refactorKit.resolveSavedSnapshotDefinition(
            definitionDecision.request,
          );
          providerReturned = true;
          const normalized = normalizeSavedSnapshotDefinitionResult({
            request: definitionDecision.request,
            currentSearchResult: searchResult,
            selectedSymbol,
            candidate: cloneDefinitionCandidate(candidate),
          });
          if (normalized.kind !== "ready") {
            if (isCleanRequestCurrent(requestId, workspace.id, context.generation, session)) {
              setRefusal(boundedMessage(refusalMessage(normalized.reason)));
              setIsBusy(false);
            }
            return;
          }
          const isSelectionCurrent = () =>
            isCleanRequestCurrent(
              requestId,
              workspace.id,
              context.generation,
              session,
              session.providerProjectSnapshotIdentity,
            ) && currentSearchRef.current === searchResult;
          if (!isSelectionCurrent()) return;
          const point = normalizeProviderPoint(normalized.result.point);
          if (point.kind !== "ready") {
            setRefusal(boundedMessage(refusalMessage(point.reason)));
            setIsBusy(false);
            return;
          }
          opening = {
            root: workspace.rootPath,
            target: absoluteBufferPath(workspace.rootPath, normalized.result.file),
            addedDestination: false,
          };
          definitionOpening.current = opening;
          const opened = await currentDependencies.navigateToPoint(
            normalized.result.file, point.point, isSelectionCurrent,
          );
          if (isSelectionCurrent()) {
            if (!opened) setError(DEFINITION_ERROR);
            setIsBusy(false);
          }
        } catch (error) {
          if (isCleanRequestCurrent(requestId, workspace.id, context.generation, session)) {
            if (!providerReturned && isSemanticSnapshotStale(error)) retireSession(session, STALE_SNAPSHOT);
            else if (!providerReturned && isSemanticSessionEnded(error)) retireSession(session, SESSION_ENDED);
            else setError(DEFINITION_ERROR);
            setIsBusy(false);
          }
        } finally {
          if (opening && definitionOpening.current === opening) {
            definitionOpening.current = null;
            if (opening.addedDestination && currentSearchRef.current === searchResult) {
              clearSearch();
              void enqueue(detachActiveSession);
            }
          }
        }
      });
    },
    [
      approvedForSession,
      buildSearchAuthorization,
      clearSearch,
      detachActiveSession,
      enqueue,
      isCleanRequestCurrent,
      isRequestCurrent,
      retireSession,
      language,
      query,
      toolchainPaths,
    ],
  );

  const resetSessionState = useCallback((): void => {
    requestRef.current += 1;
    setQueryState("");
    setToolchainPaths({
      nodeExecutable: "",
      languageServerPackageRoot: "",
      typeScriptPackageRoot: "",
    });
    setApprovedForSessionState(false);
    setIsBusy(false);
    setError(null);
    setRefusal(null);
    clearSearch();
  }, [clearSearch]);

  const stop = useCallback(async (): Promise<void> => {
    resetSessionState();
    await enqueue(detachActiveSession);
  }, [detachActiveSession, enqueue, resetSessionState]);

  const cancel = useCallback((): void => {
    resetSessionState();
    void enqueue(detachActiveSession);
  }, [detachActiveSession, enqueue, resetSessionState]);

  const resetWorkspace = useCallback(
    async (_nextWorkspaceGeneration: number): Promise<void> => {
      resetJavaNavigation();
      resetSessionState();
      await enqueue(detachActiveSession);
    },
    [detachActiveSession, enqueue, resetJavaNavigation, resetSessionState],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestRef.current += 1;
      void enqueue(detachActiveSession);
    };
  }, [detachActiveSession, enqueue]);

  const buffers = safeBuffers(dependencies.getRelevantBuffers);
  const snapshotState = snapshotStateOf(buffers);
  const bufferAuthority = buffers
    .map(({ path, savedState, dirty }) => `${path.length}:${path}:${savedState}:${dirty ? 1 : 0}`)
    .join("|");
  const previousBufferAuthorityRef = useRef(bufferAuthority);
  const previousBuffersRef = useRef(buffers.map((buffer) => ({ ...buffer })));
  useEffect(() => {
    if (previousBufferAuthorityRef.current === bufferAuthority) return;
    const previous = previousBuffersRef.current;
    previousBufferAuthorityRef.current = bufferAuthority;
    previousBuffersRef.current = buffers.map((buffer) => ({ ...buffer }));
    const opening = definitionOpening.current;
    if (opening && onlyAddedSavedDefinition(opening, previous, buffers)) {
      opening.addedDestination = true;
      return;
    }
    const retainForDiagnostics = activeSessionRef.current !== null &&
      onlyBecameDirty(previous, buffers);
    requestRef.current += 1;
    setIsBusy(false);
    setError(null);
    setRefusal(null);
    clearSearch();
    if (!retainForDiagnostics) void enqueue(detachActiveSession);
  }, [bufferAuthority, clearSearch, detachActiveSession, enqueue]);

  const renderedWorkspaceContext = dependencies.getWorkspaceContext();
  const authorized =
    dependencies.workspaceInfo !== null &&
    renderedWorkspaceContext.workspaceId === dependencies.workspaceInfo.id &&
    renderedWorkspaceContext.generation === dependencies.workspaceGeneration &&
    !renderedWorkspaceContext.isSwitching &&
    !renderedWorkspaceContext.isMetadataLoading;
  const acceptedEvidence = hasAcceptedEvidence(dependencies.capabilities, language);
  const evidenceState: SemanticSearchEvidenceState = dependencies.isCheckingCapabilities
    ? "checking"
    : acceptedEvidence
      ? "accepted"
      : "unavailable";
  const availability: SemanticSearchAvailability =
    authorized && dependencies.status?.available && acceptedEvidence ? "available" : "unavailable";
  const availabilityReason = !authorized
    ? UNAUTHORIZED_REASON
    : !dependencies.status?.available || !acceptedEvidence
      ? CAPABILITY_REASON
      : null;
  const canStartSession =
    availability === "available" &&
    snapshotState === "saved" &&
    approvedForSession &&
    !isBusy;
  const canSubmit = canStartSession && query.trim().length > 0;
  const workspaceCollaborator = useMemo<RefactorKitSymbolNavigationWorkspaceCollaborator>(
    () => ({ resetWorkspace }),
    [resetWorkspace],
  );

  return useMemo(
    () => ({
      language,
      query,
      toolchainPaths,
      approvedForSession,
      snapshotState,
      evidenceState,
      availability,
      availabilityReason,
      results,
      resultLimit: MAX_VISIBLE_RESULTS,
      isBusy,
      canSubmit,
      canStartSession,
      error,
      refusal,
      hasActiveSession,
      acceptedSession,
      retireDiagnosticsSession,
      setLanguage,
      setQuery,
      setToolchainPath,
      setApprovedForSession,
      submit,
      startSession,
      selectResult,
      cancel,
      stop,
      ...javaNavigation,
      workspaceCollaborator,
    }),
    [
      acceptedSession,
      retireDiagnosticsSession,
      approvedForSession,
      availability,
      availabilityReason,
      canSubmit,
      canStartSession,
      cancel,
      error,
      evidenceState,
      hasActiveSession,
      isBusy,
      language,
      query,
      refusal,
      results,
      selectResult,
      setApprovedForSession,
      setLanguage,
      setQuery,
      setToolchainPath,
      snapshotState,
      stop,
      submit,
      startSession,
      toolchainPaths,
      javaNavigation,
      workspaceCollaborator,
    ],
  );
}
