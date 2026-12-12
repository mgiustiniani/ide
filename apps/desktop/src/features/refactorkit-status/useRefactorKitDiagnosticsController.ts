import {
  decideTypeScriptDiagnosticsRequest,
  TYPESCRIPT_DIAGNOSTICS_PROVIDER_VERSION,
  type RefactorKitCapabilities,
  type RefactorKitStatus,
  type SavedSnapshotSemanticSessionStartResult,
  type TypeScriptDiagnosticsSemanticSession,
  type TypeScriptDiagnosticsSourceAuthorityRequest,
  type TypeScriptDiagnosticsResponse,
  type TypeScriptDiagnosticsRequest,
  type WorkspaceInfo,
} from "@ide/contracts";
import type { RefactorKitPort } from "@ide/web-core/ports";
import type {
  LanguageDiagnostic,
  LanguageDocumentIdentity,
  LanguageToolingDiagnosticsPresentation,
  ProblemItem,
} from "@ide/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sameSemanticSession } from "../refactorkit-symbol-navigation/semanticSessionIdentity";

const DIAGNOSTIC_OWNER = "refactorkit-typescript-compiler";
const MAX_PRESENTATION_MESSAGE_LENGTH = 180;
const UNAVAILABLE_MESSAGE =
  "Compiler diagnostics require a current authorized TypeScript snapshot and qualified semantic session.";
const FAILED_MESSAGE =
  "Compiler diagnostics could not be completed for the current source snapshot.";
const STALE_MESSAGE = "The source authority changed. Request compiler diagnostics again.";

export interface TypeScriptDiagnosticsEditorDocument {
  readonly path: string;
  readonly version: number;
  readonly content: string;
}

export interface TypeScriptDiagnosticsWorkspaceContext {
  readonly generation: number;
  readonly workspaceId: string | null;
  readonly isSwitching: boolean;
  readonly isMetadataLoading: boolean;
}

export interface UseRefactorKitDiagnosticsControllerDependencies {
  readonly refactorKit: RefactorKitPort;
  readonly status: RefactorKitStatus | null;
  readonly capabilities: RefactorKitCapabilities | null;
  readonly isCheckingCapabilities: boolean;
  readonly workspaceInfo: WorkspaceInfo | null;
  readonly workspaceGeneration: number;
  readonly acceptedSession: Readonly<SavedSnapshotSemanticSessionStartResult> | null;
  retireDiagnosticsSession(session: Readonly<SavedSnapshotSemanticSessionStartResult>): void;
  getWorkspaceContext(): TypeScriptDiagnosticsWorkspaceContext;
  getCurrentDocument(): Readonly<TypeScriptDiagnosticsEditorDocument> | null;
}

interface DiagnosticsProjection {
  readonly workspaceId: string;
  readonly workspaceGeneration: number;
  readonly workspaceRoot: string;
  readonly sourceDocument: Readonly<TypeScriptDiagnosticsEditorDocument>;
  readonly session: Readonly<SavedSnapshotSemanticSessionStartResult>;
  readonly document: Readonly<LanguageDocumentIdentity>;
  readonly diagnostics: readonly Readonly<LanguageDiagnostic>[];
  readonly problemItems: readonly Readonly<ProblemItem>[];
}

interface DiagnosticsControllerState {
  readonly presentation: LanguageToolingDiagnosticsPresentation | null;
  readonly projection: DiagnosticsProjection | null;
}

export interface RefactorKitDiagnosticsController {
  readonly presentation: LanguageToolingDiagnosticsPresentation | null;
  readonly activeDiagnostics: readonly Readonly<LanguageDiagnostic>[];
  readonly activeDiagnosticDocument: Readonly<LanguageDocumentIdentity> | undefined;
  readonly activeDiagnosticOwner: string;
  readonly problemItems: readonly Readonly<ProblemItem>[];
  request(): Promise<void>;
}

interface RequestAuthority {
  readonly session: Readonly<SavedSnapshotSemanticSessionStartResult>;
  readonly workspaceId: string;
  readonly workspaceRoot: string;
  readonly workspaceGeneration: number;
  readonly status: RefactorKitStatus;
  readonly capabilities: RefactorKitCapabilities;
  readonly document: Readonly<TypeScriptDiagnosticsEditorDocument>;
}

function extensionOf(path: string): string {
  const leaf = path.replaceAll("\\", "/").split("/").pop() ?? "";
  const separator = leaf.lastIndexOf(".");
  return separator > 0 && separator < leaf.length - 1
    ? leaf.slice(separator + 1).toLowerCase()
    : "";
}

function createWorkspaceFileUri(rootPath: string, relativePath: string): string {
  const normalizedRoot = rootPath.replaceAll("\\", "/").replace(/\/$/u, "");
  const normalizedRelative = relativePath.replaceAll("\\", "/").replace(/^\/+/, "");
  const absolutePath = `${normalizedRoot}/${normalizedRelative}`;
  return `file://${absolutePath.startsWith("/") ? "" : "/"}${absolutePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/")}`;
}

function boundedSafeMessage(message: string | null | undefined, fallback: string): string {
  const sanitized = (message ?? "")
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/gu, "")
    .replace(/\b(?:file|https?):\/\/\S+/giu, "[redacted resource]")
    .replace(/(?:[A-Za-z]:\\|\/)(?:[^\s/\\]+[/\\])+[^\s,;)]*/gu, "[redacted path]")
    .replace(/\b[a-f0-9]{64}\b/giu, "[redacted identifier]")
    .replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  const text = sanitized || fallback;
  const characters = Array.from(text);
  return characters.length <= MAX_PRESENTATION_MESSAGE_LENGTH
    ? text
    : `${characters.slice(0, MAX_PRESENTATION_MESSAGE_LENGTH - 1).join("")}…`;
}

function refusalMessage(reason: string): string {
  switch (reason) {
    case "invalid-language-id":
    case "capability-extensions-unauthorized":
      return "Open a supported TypeScript source document before requesting compiler diagnostics.";
    case "workspace-generation-stale":
    case "workspace-unauthorized":
    case "semantic-session-authority-mismatch":
      return "The current workspace authority changed. Request compiler diagnostics again.";
    case "source-authority-invalid":
    case "source-authority-bounds-exceeded":
      return "The current editor snapshot cannot be submitted within the advertised diagnostics bounds.";
    case "capability-absent":
    case "capability-ambiguous":
    case "semantic-toolchain-unavailable":
      return "The selected provider does not advertise an unambiguous TypeScript diagnostics capability.";
    case "provider-version-unavailable":
    case "provider-version-mismatch":
      return "The selected diagnostics provider and semantic session versions do not match.";
    case "capability-proposal-inappropriate":
    case "capability-mutation-authority-inappropriate":
    case "capability-stability-inappropriate":
    case "capability-evidence-unqualified":
    case "capability-backend-unauthorized":
    case "capability-runtime-unauthorized":
      return "The selected provider has not qualified compiler diagnostics for this workspace.";
    case "semantic-toolchain-unqualified":
    case "semantic-toolchain-mismatch":
      return "The semantic session does not match the qualified diagnostics toolchain.";
    case "semantic-session-hash-unbound":
    case "semantic-session-snapshot-mismatch":
    case "semantic-session-lease-invalid":
      return "The current semantic session is not bound to this source snapshot.";
    default:
      return UNAVAILABLE_MESSAGE;
  }
}

function diagnosticsSession(
  capabilities: RefactorKitCapabilities,
  session: Readonly<SavedSnapshotSemanticSessionStartResult>,
): TypeScriptDiagnosticsSemanticSession {
  const kernel = capabilities.languageKernel;
  const candidates = kernel?.available
    ? kernel.schema.adapters.flatMap((adapter) =>
        adapter.languageId === "typescript"
          ? adapter.capabilities.filter(({ operation }) => operation === "diagnostics")
          : [],
      )
    : [];
  const capability = candidates.length === 1 ? candidates[0] : undefined;
  if (!capability) return { state: "unavailable", reason: "qualified diagnostics unavailable" };

  return {
    state: "ready",
    qualification: "qualified",
    languageId: session.languageId,
    workspaceId: session.workspaceId,
    workspaceGeneration: session.workspaceGeneration,
    sessionId: session.sessionId,
    semanticLease: session.semanticLease,
    snapshotHash: session.startSnapshotHash,
    providerVersion: session.providerVersion,
    toolchain: {
      evidence: capability.evidence,
      backend: capability.backend,
      runtime: {
        ...capability.runtime,
        limits: { ...capability.runtime.limits },
      },
      extensions: [...capability.extensions],
    },
  };
}

function sameDocument(
  left: Readonly<TypeScriptDiagnosticsEditorDocument> | null,
  right: Readonly<TypeScriptDiagnosticsEditorDocument> | null,
): boolean {
  if (!left || !right) return left === right;
  return (
    left.path === right.path && left.version === right.version && left.content === right.content
  );
}

function responseCorrelates(
  response: Readonly<TypeScriptDiagnosticsResponse>,
  request: Readonly<{
    requestId: string;
    providerVersion?: TypeScriptDiagnosticsRequest["providerVersion"];
    workspaceId: string;
    workspaceGeneration: number;
    sessionId: string;
    expectedSnapshotHash: string;
    semanticLease: string;
  }>,
): boolean {
  return (
    response.schemaVersion === 2 &&
    response.operation === "diagnostics.v2" &&
    response.provider.version === (request.providerVersion ?? TYPESCRIPT_DIAGNOSTICS_PROVIDER_VERSION) &&
    response.requestId === request.requestId &&
    response.workspaceId === request.workspaceId &&
    response.workspaceGeneration === request.workspaceGeneration &&
    response.sessionId === request.sessionId &&
    response.projectSnapshotHash === request.expectedSnapshotHash &&
    response.semanticLease === request.semanticLease
  );
}

function mapProjection(
  response: Extract<TypeScriptDiagnosticsResponse, { status: "ready" }>,
  workspace: WorkspaceInfo,
  authority: Readonly<RequestAuthority>,
): DiagnosticsProjection {
  const diagnostics: readonly Readonly<LanguageDiagnostic>[] = Object.freeze(
    response.diagnostics.map((diagnostic) =>
      Object.freeze({
        range: Object.freeze({
          start: Object.freeze({ ...diagnostic.location.range.start }),
          end: Object.freeze({ ...diagnostic.location.range.end }),
        }),
        severity: diagnostic.severity,
        message: diagnostic.message,
        code: diagnostic.code,
        source: diagnostic.evidence,
      }),
    ),
  );
  const problemItems: readonly Readonly<ProblemItem>[] = Object.freeze(
    response.diagnostics.map((diagnostic, index) =>
      Object.freeze({
        id: `${DIAGNOSTIC_OWNER}:${response.requestId}:${index}`,
        provider: response.provider.name,
        filePath: diagnostic.location.path,
        severity: diagnostic.severity,
        range: Object.freeze({
          start: Object.freeze({ ...diagnostic.location.range.start }),
          end: Object.freeze({ ...diagnostic.location.range.end }),
        }),
        message: diagnostic.message,
        code: diagnostic.code,
        source: diagnostic.evidence,
      }),
    ),
  );
  const path = response.sourceAuthority.documents[0]?.path;
  if (!path) throw new TypeError("Accepted diagnostics response has no source authority");
  return Object.freeze({
    workspaceId: response.workspaceId,
    workspaceGeneration: response.workspaceGeneration,
    workspaceRoot: authority.workspaceRoot,
    sourceDocument: Object.freeze({ ...authority.document }),
    session: Object.freeze({ ...authority.session }),
    document: Object.freeze({
      workspaceId: response.workspaceId,
      path,
      uri: createWorkspaceFileUri(workspace.rootPath, path),
    }),
    diagnostics,
    problemItems,
  });
}

/** Desktop-only orchestration for qualified, current-snapshot RefactorKit diagnostics. */
export function useRefactorKitDiagnosticsController(
  dependencies: UseRefactorKitDiagnosticsControllerDependencies,
): RefactorKitDiagnosticsController {
  const dependenciesRef = useRef(dependencies);
  dependenciesRef.current = dependencies;
  const mountedRef = useRef(true);
  const requestRef = useRef(0);
  const previousWorkspaceRef = useRef({
    workspaceId: dependencies.getWorkspaceContext().workspaceId,
    generation: dependencies.getWorkspaceContext().generation,
    authorizedWorkspaceId: dependencies.workspaceInfo?.id ?? null,
    authorizedGeneration: dependencies.workspaceGeneration,
    rootPath: dependencies.workspaceInfo?.rootPath ?? null,
  });
  const authorityTokenRef = useRef({
    status: dependencies.status,
    checking: dependencies.isCheckingCapabilities,
    session: dependencies.acceptedSession ? { ...dependencies.acceptedSession } : null,
    capabilities: dependencies.capabilities,
    document: dependencies.getCurrentDocument(),
  });
  const [state, setState] = useState<DiagnosticsControllerState>({
    presentation: null,
    projection: null,
  });

  const isCurrent = useCallback((requestId: number, authority: RequestAuthority): boolean => {
    const current = dependenciesRef.current;
    const context = current.getWorkspaceContext();
    const session = current.acceptedSession;
    return (
      mountedRef.current &&
      requestRef.current === requestId &&
      !context.isSwitching &&
      !context.isMetadataLoading &&
      context.workspaceId === authority.workspaceId &&
      context.generation === authority.workspaceGeneration &&
      current.workspaceInfo?.id === authority.workspaceId &&
      current.workspaceInfo.rootPath === authority.workspaceRoot &&
      current.workspaceGeneration === authority.workspaceGeneration &&
      current.status === authority.status &&
      current.status.available &&
      !current.isCheckingCapabilities &&
      current.capabilities === authority.capabilities &&
      sameSemanticSession(session, authority.session) &&
      sameDocument(current.getCurrentDocument(), authority.document)
    );
  }, []);

  const request = useCallback(async (): Promise<void> => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setState((current) => ({ ...current, presentation: { state: "checking" } }));

    const current = dependenciesRef.current;
    const context = current.getWorkspaceContext();
    const workspace = current.workspaceInfo;
    const capabilities = current.capabilities;
    const session = current.acceptedSession;
    const document = current.getCurrentDocument();
    if (
      current.isCheckingCapabilities ||
      !current.status?.available ||
      !workspace ||
      !capabilities ||
      !session ||
      !document ||
      context.isSwitching ||
      context.isMetadataLoading ||
      context.workspaceId !== workspace.id ||
      context.generation !== current.workspaceGeneration
    ) {
      if (mountedRef.current && requestRef.current === requestId) {
        setState((previous) => ({
          ...previous,
          presentation: { state: "refused", message: current.isCheckingCapabilities
            ? "Wait for language provider discovery to finish before requesting diagnostics."
            : !current.status?.available ? "The selected language provider is unavailable."
            : !session
            ? "Start a TypeScript semantic session in Workspace Symbols before requesting diagnostics."
            : !document ? "Open a TypeScript source document before requesting diagnostics."
              : UNAVAILABLE_MESSAGE },
        }));
      }
      return;
    }

    const semanticSession = diagnosticsSession(capabilities, session);
    const sourceAuthority: TypeScriptDiagnosticsSourceAuthorityRequest = {
      kind: "immutable-editor-overlay",
      documents: [{ path: document.path, version: document.version, content: document.content }],
    };
    const decision = decideTypeScriptDiagnosticsRequest({
      languageId: "typescript",
      sourceExtension: extensionOf(document.path),
      requestId: `desktop-diagnostics:${context.generation}:${requestId}`,
      workspaceId: workspace.id,
      workspaceGeneration: context.generation,
      authorizedWorkspaceId: workspace.id,
      authorizedWorkspaceGeneration: current.workspaceGeneration,
      snapshotHash: session.startSnapshotHash,
      sourceAuthority,
      capabilities,
      semanticSession,
    });
    if (decision.kind !== "ready") {
      if (mountedRef.current && requestRef.current === requestId) {
        setState((previous) => ({
          ...previous,
          presentation: {
            state: "refused",
            message: boundedSafeMessage(refusalMessage(decision.reason), UNAVAILABLE_MESSAGE),
          },
        }));
      }
      return;
    }

    const authority: RequestAuthority = {
      session: { ...session },
      workspaceId: workspace.id,
      workspaceRoot: workspace.rootPath,
      workspaceGeneration: context.generation,
      status: current.status,
      capabilities,
      document: { ...document },
    };

    try {
      const response = await current.refactorKit.diagnostics(decision.request);
      if (!isCurrent(requestId, authority)) return;
      if (!responseCorrelates(response, decision.request)) {
        setState((previous) => ({
          ...previous,
          presentation: { state: "error", message: FAILED_MESSAGE },
        }));
        return;
      }
      if (response.status === "ready") {
        const projection = mapProjection(response, workspace, authority);
        setState({
          presentation: { state: "ready", diagnosticCount: projection.problemItems.length },
          projection,
        });
        return;
      }
      if (response.status === "refused" && response.failure.code === "diagnostics.semanticLeaseStale") {
        current.retireDiagnosticsSession(authority.session);
      }
      setState((previous) => ({
        ...previous,
        projection:
          response.status === "refused" && response.failure.code === "diagnostics.semanticLeaseStale"
            ? null
            : previous.projection,
        presentation: {
          state: response.status,
          message: boundedSafeMessage(response.failure.message, FAILED_MESSAGE),
        },
      }));
    } catch {
      if (!isCurrent(requestId, authority)) return;
      setState((previous) => ({
        ...previous,
        presentation: { state: "error", message: FAILED_MESSAGE },
      }));
    }
  }, [isCurrent]);

  const renderedContext = dependencies.getWorkspaceContext();
  const renderedDocument = dependencies.getCurrentDocument();
  const session = dependencies.acceptedSession;
  const projection =
    state.projection && session && dependencies.workspaceInfo && !renderedContext.isSwitching &&
    !renderedContext.isMetadataLoading &&
    state.projection.workspaceId === renderedContext.workspaceId &&
    state.projection.workspaceGeneration === renderedContext.generation &&
    state.projection.workspaceId === dependencies.workspaceInfo.id &&
    state.projection.workspaceRoot === dependencies.workspaceInfo.rootPath &&
    state.projection.workspaceGeneration === dependencies.workspaceGeneration &&
    sameSemanticSession(state.projection.session, session) &&
    sameDocument(state.projection.sourceDocument, renderedDocument)
      ? state.projection
      : null;
  useEffect(() => {
    const previousWorkspace = previousWorkspaceRef.current;
    const workspaceChanged =
      previousWorkspace.workspaceId !== renderedContext.workspaceId ||
      previousWorkspace.generation !== renderedContext.generation ||
      previousWorkspace.authorizedWorkspaceId !== (dependencies.workspaceInfo?.id ?? null) ||
      previousWorkspace.authorizedGeneration !== dependencies.workspaceGeneration ||
      previousWorkspace.rootPath !== (dependencies.workspaceInfo?.rootPath ?? null);
    previousWorkspaceRef.current = {
      workspaceId: renderedContext.workspaceId,
      generation: renderedContext.generation,
      authorizedWorkspaceId: dependencies.workspaceInfo?.id ?? null,
      authorizedGeneration: dependencies.workspaceGeneration,
      rootPath: dependencies.workspaceInfo?.rootPath ?? null,
    };

    const previousAuthority = authorityTokenRef.current;
    const documentChanged = !sameDocument(previousAuthority.document, renderedDocument);
    const sessionChanged = !sameSemanticSession(previousAuthority.session, dependencies.acceptedSession);
    const authorityChanged =
      previousAuthority.status !== dependencies.status ||
      previousAuthority.checking !== dependencies.isCheckingCapabilities ||
      sessionChanged ||
      previousAuthority.capabilities !== dependencies.capabilities ||
      documentChanged;
    authorityTokenRef.current = {
      status: dependencies.status,
      checking: dependencies.isCheckingCapabilities,
      session: dependencies.acceptedSession ? { ...dependencies.acceptedSession } : null,
      capabilities: dependencies.capabilities,
      document: renderedDocument,
    };

    if (!workspaceChanged && !authorityChanged) return;
    requestRef.current += 1;
    setState((current) =>
      workspaceChanged
        ? { presentation: null, projection: null }
        : documentChanged || sessionChanged
          ? {
              presentation: current.presentation ? { state: "refused", message: STALE_MESSAGE } : null,
              projection: null,
            }
          : current.presentation?.state === "checking"
            ? { ...current, presentation: { state: "refused", message: STALE_MESSAGE } }
            : current,
    );
  }, [
    dependencies.acceptedSession,
    session?.languageId,
    session?.workspaceRoot,
    session?.workspaceId,
    session?.workspaceGeneration,
    session?.sessionId,
    session?.semanticLease,
    session?.startSnapshotHash,
    session?.providerProjectSnapshotIdentity,
    session?.provider,
    session?.providerVersion,
    session?.backend,
    dependencies.capabilities,
    dependencies.isCheckingCapabilities,
    dependencies.status,
    dependencies.workspaceInfo?.id,
    dependencies.workspaceInfo?.rootPath,
    dependencies.workspaceGeneration,
    renderedContext.generation,
    renderedContext.workspaceId,
    renderedDocument?.content,
    renderedDocument?.path,
    renderedDocument?.version,
  ]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestRef.current += 1;
    };
  }, []);

  return useMemo(
    () => ({
      presentation: state.presentation?.state === "ready" && !projection
        ? { state: "refused", message: STALE_MESSAGE } : state.presentation,
      activeDiagnostics: projection?.diagnostics ?? [],
      activeDiagnosticDocument: projection?.document,
      activeDiagnosticOwner: DIAGNOSTIC_OWNER,
      problemItems: projection?.problemItems ?? [],
      request,
    }),
    [request, state, projection],
  );
}
