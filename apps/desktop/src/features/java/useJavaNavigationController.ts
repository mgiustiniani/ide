import {
  javaNavigationRefusal,
  type JavaNavigationLocation,
  type JavaNavigationRequest,
  type JavaNavigationResult,
  type JavaEffectiveProjectContext,
  type JavaProjectOperationContext,
  type JavaProjectContextSettings,
} from "@ide/contracts";
import type { EditorViewModel, JavaNavigationPort } from "@ide/web-core";
import type { JavaEditorNavigation } from "@ide/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isJvmProjectBuildInput } from "../jvmProjectBuildInputs";
import { matchesJvmDraftBases, matchesSavedSource, type SavedSourceLoader } from "../editor/savedSource";

interface Dependencies {
  port: JavaNavigationPort;
  loadSaved: SavedSourceLoader;
  workspaceId: string | null;
  generation: number;
  getContext(): { workspaceId: string | null; generation: number; isSwitching: boolean };
  getEditorState(): { contents: Record<string, string>; lastSavedContents: Record<string, string> };
  getProjectContext?(): {
    settings: JavaProjectContextSettings;
    context: JavaEffectiveProjectContext | null;
    revision?: number;
    synchronizationNotice?: string;
  };
  supportsMixedJvmDraftReferences?: boolean;
  supportsMixedJvmDraftDefinition?: boolean;
  captureKotlinCompiler?(): () => boolean;
  captureProjectBuildInputs?(): () => boolean;
  onProjectContextRetired?(message: string): void;
  editor: Pick<EditorViewModel, "reviewSavedBuffers" | "captureEditorBuffers" | "bufferLifetime">;
  navigate(
    location: JavaNavigationLocation,
    canReveal: (afterOpen: boolean) => boolean,
    expectedText: string,
  ): Promise<boolean>;
}

function projectAuthority(dependencies: Dependencies): JavaProjectOperationContext | undefined {
  const selected = dependencies.getProjectContext?.();
  if (!selected?.settings.sdkHome.trim()) return undefined;
  if (selected.synchronizationNotice)
    throw new Error(`${selected.synchronizationNotice} Synchronize the project in Java Project before using project navigation.`);
  if (!selected.context || selected.context.status !== "available")
    throw new Error(
      "Synchronize an effective Java project context before navigating with the selected project JDK.",
    );
  return {
    ...structuredClone(selected.settings),
    contextSchemaVersion: selected.context.schemaVersion,
    snapshotHash: selected.context.snapshotHash,
    contextHash: selected.context.contextHash,
    platformIdentities: selected.context.sdk.map((sdk) => sdk.identitySha256),
  };
}

function recordNavigationLifecycleEvidence(entry: Record<string, unknown>): void {
  if (typeof document === "undefined") return;
  const body = document.body;
  if (!body?.hasAttribute("data-native-java-navigation-diagnostics")) return;
  const attribute = "data-java-navigation-lifecycle-history";
  let history: Array<Record<string, unknown>> = [];
  try {
    const value = JSON.parse(body.getAttribute(attribute) ?? "[]");
    if (Array.isArray(value)) history = value;
  } catch {
    history = [];
  }
  history.push(entry);
  body.setAttribute(attribute, JSON.stringify(history.slice(-16)));
}

interface ReviewedNavigation {
  request: JavaNavigationRequest;
  result: Extract<JavaNavigationResult, { status: "ready" }>;
  verifyBuffers(): void;
  verifySavedBases?(): Promise<boolean>;
  analysisIsCurrent(): boolean;
  sourceLifetime: symbol | undefined;
}

interface SavedBaseAuthority {
  identity: symbol;
  controller: AbortController;
}

function retireSavedBaseAuthority(authorities: Map<string, SavedBaseAuthority>, requestId: string, identity?: symbol) {
  const authority = authorities.get(requestId);
  if (!authority || (identity !== undefined && authority.identity !== identity)) return;
  authorities.delete(requestId);
  authority.controller.abort();
}

function retireAllSavedBaseAuthorities(authorities: Map<string, SavedBaseAuthority>) {
  for (const authority of authorities.values()) authority.controller.abort();
  authorities.clear();
}

const savedOverlayChanged = "A saved file used by Java navigation changed or could not be read. Review the files on disk and resolve the location again.";

/** SDK queries preserve editor drafts; navigation revokes edited or replaced buffers. */
export function useJavaNavigationController(dependencies: Dependencies) {
  const latest = useRef(dependencies);
  latest.current = dependencies;
  const approved = useRef(new Map<string, ReviewedNavigation>());
  const pending = useRef(new Map<string, symbol>());
  const savedBaseAuthorities = useRef(new Map<string, SavedBaseAuthority>());
  const messageRequest = useRef<string | null>(null);
  const messageAnalysisIsCurrent = useRef<(() => boolean) | undefined>(undefined);
  const lifecycle = useRef(0);
  const [notice, setNotice] = useState<{ message: string; needsKotlinCompilerSettings: boolean } | null>(null);
  const contextMatches = useCallback(
    (request: Pick<JavaNavigationRequest, "workspaceId" | "generation" | "projectContext">) => {
      const context = latest.current.getContext();
      let project: JavaProjectOperationContext | undefined;
      try {
        project = projectAuthority(latest.current);
      } catch {
        return false;
      }
      return (
        !context.isSwitching &&
        context.workspaceId === request.workspaceId &&
        context.generation === request.generation &&
        JSON.stringify(project) === JSON.stringify(request.projectContext)
      );
    },
    [],
  );

  useEffect(() => {
    lifecycle.current += 1;
    retireAllSavedBaseAuthorities(savedBaseAuthorities.current);
    approved.current.clear();
    pending.current.clear();
    messageRequest.current = null;
    setNotice(null);
    const { workspaceId, generation, port } = dependencies;
    return () => {
      lifecycle.current += 1;
      retireAllSavedBaseAuthorities(savedBaseAuthorities.current);
      approved.current.clear();
      pending.current.clear();
      messageRequest.current = null;
      if (workspaceId) void port.stop({ workspaceId, generation }).catch(() => undefined);
    };
  }, [dependencies.workspaceId, dependencies.generation, dependencies.port]);

  const cancel = useCallback((requestId: string) => {
    const wasPending = pending.current.has(requestId);
    recordNavigationLifecycleEvidence({
      event: "cancel",
      atMs: Math.round(performance.now()),
      requestId,
      wasPending,
    });
    pending.current.delete(requestId);
    retireSavedBaseAuthority(savedBaseAuthorities.current, requestId);
    if (wasPending) void latest.current.port.cancel(requestId).catch(() => undefined);
    approved.current.delete(requestId);
    if (messageRequest.current === requestId) {
      messageRequest.current = null;
      setNotice(null);
    }
  }, []);

  const query = useCallback(
    async (editorRequest: JavaNavigationRequest): Promise<JavaNavigationResult> => {
      let request: JavaNavigationRequest;
      try {
        const project = projectAuthority(latest.current);
        if (
          project?.projectPath &&
          !editorRequest.document.path.startsWith(`${project.projectPath}/`)
        )
          throw new Error(
            "This Java source is outside the selected project. Select and synchronize its project before navigating.",
          );
        request = { ...editorRequest, projectContext: project };
      } catch (error) {
        const reason =
          error instanceof Error
            ? error.message
            : "The selected Java project context is unavailable.";
        messageAnalysisIsCurrent.current = undefined;
        setNotice({ message: reason, needsKotlinCompilerSettings: false });
        return javaNavigationRefusal(editorRequest, "refused", reason);
      }
      const epoch = lifecycle.current;
      const compilerIsCurrent = request.projectContext &&
        (request.kind === "definition" || request.kind === "references")
        ? latest.current.captureKotlinCompiler?.()
        : undefined;
      const buildInputsAreCurrent = request.projectContext
        ? latest.current.captureProjectBuildInputs?.()
        : undefined;
      const projectRevision = request.projectContext ? latest.current.getProjectContext?.()?.revision : undefined;
      const selectedRevisionIsCurrent = () =>
        projectRevision === undefined || latest.current.getProjectContext?.()?.revision === projectRevision;
      const analysisIsCurrent = () =>
        compilerIsCurrent?.() !== false &&
        buildInputsAreCurrent?.() !== false &&
        selectedRevisionIsCurrent();
      const identity = Symbol(request.requestId);
      retireSavedBaseAuthority(savedBaseAuthorities.current, request.requestId);
      const savedBaseController = new AbortController();
      savedBaseAuthorities.current.set(request.requestId, { identity, controller: savedBaseController });
      pending.current.set(request.requestId, identity);
      approved.current.delete(request.requestId);
      recordNavigationLifecycleEvidence({
        event: "request",
        atMs: Math.round(performance.now()),
        requestId: request.requestId,
        kind: request.kind,
        hasProjectContext: !!request.projectContext,
      });
      const current = () =>
        epoch === lifecycle.current &&
        pending.current.get(request.requestId) === identity &&
        analysisIsCurrent() &&
        contextMatches(request);
      const publish = (message: string | null, compilerNoticeIsCurrent?: () => boolean) => {
        if (current() && messageRequest.current === request.requestId) {
          messageAnalysisIsCurrent.current = compilerNoticeIsCurrent ?? analysisIsCurrent;
          setNotice(message ? { message, needsKotlinCompilerSettings: compilerNoticeIsCurrent !== undefined } : null);
        }
      };
      const refuse = (reason: string) => {
        publish(reason);
        return javaNavigationRefusal(request, "refused", reason);
      };
      try {
        if (!current()) return refuse("The Java workspace changed; retry from the current editor.");
        messageRequest.current = request.requestId;
        if (
          latest.current.getEditorState().contents[request.document.path] !== request.document.text
        )
          return refuse("The Java editor changed; retry from the current cursor.");
        let verifyBuffers: () => void;
        let verifySavedBases: (() => Promise<boolean>) | undefined;
        let unanalysedKotlinDrafts = false;
        try {
          const capture = request.projectContext
            ? latest.current.editor.captureEditorBuffers()
            : undefined;
          const projectDocuments = capture?.documents.filter(
            (document) => !request.projectContext?.projectPath ||
              document.path.startsWith(`${request.projectContext.projectPath}/`),
          );
          if (projectDocuments?.some(document => (document.isDirty || document.isNew) &&
              isJvmProjectBuildInput(document.path, ""))) {
            return refuse("Save or discard the modified Maven or Gradle build files before using project navigation.");
          }
          const kotlinDrafts = request.kind === "references" || request.kind === "definition"
            ? projectDocuments?.filter((document) => document.isDirty && document.path.endsWith(".kt")) ?? []
            : [];
          if (request.kind === "references" && kotlinDrafts.length && !latest.current.supportsMixedJvmDraftReferences)
            return refuse("The selected provider cannot search JVM usages with unsaved Kotlin edits.");
          unanalysedKotlinDrafts = request.kind === "definition" &&
            kotlinDrafts.length > 0 && !latest.current.supportsMixedJvmDraftDefinition;
          const kotlinOverlay = unanalysedKotlinDrafts ? [] : kotlinDrafts;
          const javaDocuments = projectDocuments?.filter(
            (document) =>
              document.path.endsWith(".java") &&
              (!kotlinOverlay.length || document.isDirty || document.path === request.document.path),
          );
          const documents = javaDocuments && [...javaDocuments, ...kotlinOverlay];
          if (capture) {
            if (documents?.some((document) => document.isDirty)) {
              request.editorOverlay = {
                documents: documents.map(({ path, text, version }) => ({ path, text, version })),
              };
              const { lastSavedContents } = latest.current.getEditorState();
              const bases = documents.map(({ path, text, isDirty, isNew }) => ({
                path, savedBase: isNew ? undefined : isDirty ? lastSavedContents[path] : text,
              }));
              const basesAreCurrent = () => {
                if (epoch !== lifecycle.current || !analysisIsCurrent() || !contextMatches(request) ||
                    (pending.current.get(request.requestId) !== identity &&
                      approved.current.get(request.requestId)?.analysisIsCurrent !== analysisIsCurrent)) return false;
                try { capture.verify(); return true; } catch { return false; }
              };
              verifySavedBases = () => matchesJvmDraftBases(latest.current.loadSaved, bases, basesAreCurrent, savedBaseController.signal);
            }
            verifyBuffers = capture.verify;
          } else verifyBuffers = latest.current.editor.reviewSavedBuffers();
        } catch {
          return refuse(
            "Save all editor buffers and wait for file operations before Java binding navigation.",
          );
        }
        const operation = {
          definition: "definition",
          references: "references",
          typeDefinition: "type definition",
          typeHierarchy: "type hierarchy",
          callHierarchy: "call hierarchy",
          implementations: "implementations",
        }[request.kind];
        publish(`Resolving Java ${operation}…`);
        if (verifySavedBases) {
          const matches = await verifySavedBases();
          if (!current()) return refuse("The Java navigation request is no longer current.");
          try {
            verifyBuffers();
          } catch {
            return refuse("Editor buffers changed during Java navigation; retry from the current cursor.");
          }
          if (!matches) return refuse(savedOverlayChanged);
        }
        let result: JavaNavigationResult;
        const portStarted = performance.now();
        recordNavigationLifecycleEvidence({
          event: "port-query-start",
          atMs: Math.round(portStarted),
          requestId: request.requestId,
        });
        try {
          result = await latest.current.port.query(request);
          recordNavigationLifecycleEvidence({
            event: "port-query-resolved",
            atMs: Math.round(performance.now()),
            requestId: request.requestId,
            elapsedMs: Math.round(performance.now() - portStarted),
            status: result.status,
          });
        } catch (error) {
          recordNavigationLifecycleEvidence({
            event: "port-query-rejected",
            atMs: Math.round(performance.now()),
            requestId: request.requestId,
            elapsedMs: Math.round(performance.now() - portStarted),
            error:
              error instanceof Error
                ? `${error.name}: ${error.message}`.slice(0, 512)
                : String(error).slice(0, 512),
          });
          return refuse(
            "The RefactorKit Java navigation provider is unavailable or returned invalid evidence.",
          );
        }
        if (
          result.requestId !== request.requestId ||
          result.workspaceId !== request.workspaceId ||
          result.generation !== request.generation ||
          result.kind !== request.kind ||
          result.documentPath !== request.document.path ||
          result.documentVersion !== request.document.version
        )
          return refuse("RefactorKit returned a Java location for another editor request.");
        const requestIsCurrent = current();
        if (
          result.status !== "ready" && result.projectContextRetired && request.projectContext &&
          epoch === lifecycle.current && selectedRevisionIsCurrent() && contextMatches(request)
        ) {
          publish(result.message);
          latest.current.onProjectContextRetired?.(result.message);
          if (requestIsCurrent) return result;
        }
        if (!requestIsCurrent) {
          recordNavigationLifecycleEvidence({
            event: "request-not-current",
            atMs: Math.round(performance.now()),
            requestId: request.requestId,
            lifecycleCurrent: epoch === lifecycle.current,
            pendingRequestCurrent: pending.current.get(request.requestId) === identity,
            contextCurrent: contextMatches(request),
          });
          return refuse("The Java navigation request is no longer current.");
        }
        if (result.status !== "ready") {
          const needsKotlinCompilerSettings = request.projectContext != null && !result.projectContextRetired &&
            (request.kind === "definition" || request.kind === "references") &&
            result.refusalCode === "kotlin.compilerSettingsRequired";
          const compilerNoticeIsCurrent = needsKotlinCompilerSettings ? () => {
            if (!analysisIsCurrent() || !contextMatches(request)) return false;
            try {
              verifyBuffers();
              return true;
            } catch {
              return false;
            }
          } : undefined;
          if (compilerNoticeIsCurrent?.() === false)
            return refuse("Editor buffers changed during Java navigation; retry from the current cursor.");
          publish(result.message, compilerNoticeIsCurrent);
          return result;
        }
        if (unanalysedKotlinDrafts && result.locations.some(location => location.path.endsWith(".kt")))
          return refuse("The selected provider cannot verify the Kotlin definition with unsaved Kotlin edits.");
        let savedBasesMatch = true;
        if (verifySavedBases) {
          savedBasesMatch = await verifySavedBases();
          if (!current()) return refuse("The Java navigation request is no longer current.");
        }
        try {
          verifyBuffers();
        } catch {
            return refuse("Editor buffers changed during Java navigation; retry from the current cursor.");
        }
        if (!savedBasesMatch) return refuse(savedOverlayChanged);
        if (
          request.projectContext &&
          (result.snapshotHash !== request.projectContext.snapshotHash ||
            result.projectContext?.projectPath !== request.projectContext.projectPath ||
            result.projectContext?.contextHash !== request.projectContext.contextHash ||
            result.projectContext?.contextSchemaVersion !==
              (request.projectContext.contextSchemaVersion ?? "java-project-context-v1") ||
            JSON.stringify(result.projectContext?.platformIdentities) !==
              JSON.stringify(request.projectContext.platformIdentities))
        )
          return refuse("RefactorKit did not attest the selected Java project and SDK context.");
        if (
          request.editorOverlay &&
          (!result.editorOverlay ||
            result.editorOverlay.baseSnapshotHash !== request.projectContext?.snapshotHash ||
            result.editorOverlay.documents.length !== request.editorOverlay.documents.length ||
            request.editorOverlay.documents.some(
              (document) =>
                !result.editorOverlay!.documents.some(
                  (actual) => actual.path === document.path && actual.version === document.version,
                ),
            ))
        )
          return refuse("RefactorKit did not attest the immutable editor buffers.");
        approved.current.set(request.requestId, {
          request,
          result,
          verifyBuffers,
          verifySavedBases,
          analysisIsCurrent,
          sourceLifetime: latest.current.editor.bufferLifetime(request.document.path),
        });
        while (approved.current.size > 2) {
          const oldest = approved.current.keys().next().value!;
          approved.current.delete(oldest);
          retireSavedBaseAuthority(savedBaseAuthorities.current, oldest);
        }
        if (result.truncated || !result.complete || result.warningCount > 0)
          publish(
            `RefactorKit returned ${result.returned} of ${result.total} ${
              {
                definition: "definitions",
                references: "references",
                typeDefinition: "type definitions",
                typeHierarchy: "Java type hierarchy entries",
                callHierarchy: "Java call hierarchy entries",
                implementations: "Java implementations",
              }[request.kind]
            }${result.warningCount ? ` with ${result.warningCount} analysis warnings` : ""}. Additional results or incomplete analysis may remain.`,
          );
        else if (result.locations.length === 0)
          publish(`No Java ${operation} found at this position.`);
        else publish(null);
        return result;
      } finally {
        if (pending.current.get(request.requestId) === identity)
          pending.current.delete(request.requestId);
        if (approved.current.get(request.requestId)?.analysisIsCurrent !== analysisIsCurrent)
          retireSavedBaseAuthority(savedBaseAuthorities.current, request.requestId, identity);
      }
    },
    [contextMatches],
  );

  const openLocation = useCallback(
    async (requestId: string, location: JavaNavigationLocation): Promise<boolean> => {
      const review = approved.current.get(requestId);
      if (!review || !review.analysisIsCurrent() || !contextMatches(review.request)) return false;
      const reviewIsCurrent = () => approved.current.get(requestId) === review &&
        review.analysisIsCurrent() && contextMatches(review.request);
      const reportFailure = (message: string) => {
        if (messageRequest.current !== requestId || !reviewIsCurrent()) return;
        messageAnalysisIsCurrent.current = review.analysisIsCurrent;
        setNotice({ message, needsKotlinCompilerSettings: false });
      };
      const target = review.result.sourceFiles.find((file) => file.path === location.path);
      if (!target) return false;
      const savedKotlinTarget = target.path.endsWith(".kt") &&
        !review.request.editorOverlay?.documents.some(document => document.path === target.path);
      if (review.verifySavedBases || savedKotlinTarget) {
        const [basesMatch, targetMatches] = await Promise.all([
          review.verifySavedBases?.() ?? true,
          !savedKotlinTarget || matchesSavedSource(latest.current.loadSaved, target.path, target.text),
        ]);
        if (!reviewIsCurrent()) return false;
        if (!basesMatch || !targetMatches) {
          reportFailure(!basesMatch ? savedOverlayChanged
            : "The saved Kotlin target changed or could not be read. Review the file on disk and resolve the location again.");
          approved.current.delete(requestId);
          retireSavedBaseAuthority(savedBaseAuthorities.current, requestId);
          return false;
        }
      }
      let verifyExistingBuffers: () => void;
      try {
        review.verifyBuffers();
        verifyExistingBuffers = review.request.projectContext
          ? latest.current.editor.captureEditorBuffers({ allowNewBuffers: true }).verify
          : latest.current.editor.reviewSavedBuffers({ allowNewBuffers: true });
      } catch {
        reportFailure("Editor buffers changed after Java navigation; resolve the location again.");
        return false;
      }
      const canReveal = (afterOpen: boolean) => {
        try {
          verifyExistingBuffers();
        } catch {
          return false;
        }
        return (
          reviewIsCurrent() &&
          latest.current.editor.bufferLifetime(review.request.document.path) ===
            review.sourceLifetime &&
          latest.current.getEditorState().contents[review.request.document.path] ===
            review.request.document.text &&
          ((!afterOpen &&
            !Object.hasOwn(latest.current.getEditorState().contents, location.path)) ||
            latest.current.getEditorState().contents[location.path] === target.text)
        );
      };
      let opened = false;
      try {
        opened = await latest.current.navigate(location, canReveal, target.text);
      } catch {
        /* An opener failure cannot authorize a reveal. */
      }
      if (!opened)
        reportFailure("The navigation target changed or could not be opened. Compare open buffers with disk, then resolve the location again.");
      return opened;
    },
    [contextMatches],
  );

  const navigation = useMemo<JavaEditorNavigation | undefined>(
    () =>
      dependencies.workspaceId
        ? {
            context: { workspaceId: dependencies.workspaceId, generation: dependencies.generation },
            query,
            cancel,
            openLocation,
          }
        : undefined,
    [dependencies.workspaceId, dependencies.generation, query, cancel, openLocation],
  );
  const visible = messageAnalysisIsCurrent.current?.() === false ? null : notice;
  return { navigation, message: visible?.message ?? null, needsKotlinCompilerSettings: visible?.needsKotlinCompilerSettings === true };
}
