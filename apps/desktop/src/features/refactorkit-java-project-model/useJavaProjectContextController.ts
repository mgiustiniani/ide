import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type {
  JavaEffectiveProjectContext,
  JavaProjectContextAuthority,
  JavaProjectContextRequest,
  JavaProjectContextSettings,
  JavaProjectSourceSetKind,
  JavaProjectLanguageSettingsRequest,
  JavaProjectLanguageSettingsResult,
  JavaSavedSourceRecoveryRequest,
  JavaProjectDependencyCyclesResult,
} from "@ide/contracts";
import type { JavaProjectContextPort } from "@ide/web-core";
import {
  captureJavaProjectOperationContext, isJavaGradleSettings, supportsDependencyCycleContext,
} from "@ide/contracts";
import {
  changedSavedJvmBuildInput,
  jvmProjectBuildInputMatcher,
  type SavedBuildInputEditors,
} from "../jvmProjectBuildInputs";

const defaults: JavaProjectContextSettings = {
  projectPath: "",
  sdkHome: "",
  mavenRepository: "",
  activeMavenProfiles: [],
  inactiveMavenProfiles: [],
};
interface WorkspaceContext {
  workspaceId: string | null;
  generation: number;
  isSwitching: boolean;
  isMetadataLoading: boolean;
}
function gradleIdentitiesAreQualified(context: JavaEffectiveProjectContext): boolean {
  const gradleModules = context.modules.filter(
    (module) => module.providerId === "gradle-effective-v1",
  );
  if (gradleModules.length === 0) return true;
  return (
    (context.schemaVersion === "java-project-context-v3" ||
      context.schemaVersion === "java-project-context-v4" ||
      context.schemaVersion === "java-project-context-v5" ||
      context.schemaVersion === "java-project-context-v6" ||
      context.schemaVersion === "java-project-context-v7") &&
    gradleModules.length > 0 &&
    gradleModules.every(
      (module) => module.buildRoot !== undefined && module.projectPath !== undefined,
    )
  );
}
type ProjectSyncRequirement = { kind: "build-input" | "git"; path?: string };

export function projectSyncNotice(requirement: ProjectSyncRequirement | undefined): string | undefined {
  if (!requirement) return;
  if (requirement.kind === "git") return "The Git operation may have changed project inputs.";
  return requirement.path ? `Build input ${requirement.path} changed on disk.` : "Project build inputs changed on disk.";
}

export interface JavaProjectContextController {
  settings: JavaProjectContextSettings;
  context: JavaEffectiveProjectContext | null;
  getContextRevision(): number;
  engineVersion: string | null;
  isBusy: boolean;
  isDiscoveringCapabilities?: boolean;
  isSynchronizing(): boolean;
  error: string | null;
  message: string | null;
  projectSyncRequirement?: ProjectSyncRequirement;
  getProjectSyncRequirement(): ProjectSyncRequirement | undefined;
  recoveryAction?: "prepare-gradle" | "open-gradle-build" | "edit-gradle-user-home" | "edit-project-jdk";
  savedSourceRecovery?: JavaSavedSourceRecoveryRequest;
  recoverSavedSources?(
    request: JavaSavedSourceRecoveryRequest,
    beginWrite: () => () => void,
    reconcile: (isCurrent: () => boolean, recovered: boolean) => Promise<string | undefined>,
  ): Promise<void>;
  setSettings(settings: JavaProjectContextSettings): void;
  /** Retire observed source authority while preserving the transaction-owning SDK session. */
  retireContext(message?: string): void;
  requireSynchronizationAfterGit(): void;
  /** Stop filesystem monitoring before an operation saves reviewed editor buffers. */
  pauseMonitoring(): Promise<void>;
  synchronize(expected?: JavaProjectContextAuthority & { settings: JavaProjectContextSettings }): Promise<void>;
  /** Caller reviews saved buffers before acquisition and throughout navigation. Never evaluates Gradle. */
  reviewForSourceNavigation(expected: JavaProjectContextSettings): Promise<{
    context: JavaEffectiveProjectContext;
    isCurrent(): boolean;
  }>;
  refreshForExecution(
    expected: JavaProjectContextSettings,
    selection?: {
      providerId?: string;
      moduleId: string;
      sourceSetId?: string;
      sourceSetKind?: JavaProjectSourceSetKind;
    },
    options?: {
      afterSavedBufferReview?: true;
      requiredFacts?: JavaProjectContextRequest["requiredFacts"];
    },
  ): Promise<JavaEffectiveProjectContext>;
  evaluateGradle(): Promise<void>;
  applyLanguageSettings(): Promise<JavaProjectLanguageSettingsResult | null>;
  inspectDependencyCycles?(providerId: string, signal?: AbortSignal): Promise<JavaProjectDependencyCyclesResult | null>;
  inspectSource(
    providerId: string | undefined,
    moduleId: string,
    sourceSetId: string,
    path: string,
    symbol: string,
  ): Promise<void>;
  inspectJpms(providerId: string | undefined, moduleId: string, sourceSetId: string): Promise<void>;
  inspectMavenTestJvm?(moduleId: string, sourceSetId: string): Promise<void>;
  cancel(): void;
}
interface Dependencies {
  port: JavaProjectContextPort;
  workspaceId: string | null;
  generation: number;
  isDiscoveringCapabilities?: boolean;
  supportsProviderQualifiedSourceAssociation?: boolean;
  supportsJavaProjectContextV7?: boolean;
  supportsAggregateGradleCompositeIdentity?: boolean;
  getWorkspaceContext(): WorkspaceContext;
  isGitSourceWriteInProgress?(): boolean;
  /** Opt into read-only source refresh only while editor/workspace writes are idle. */
  canRefreshSourceContext?(): boolean;
  pendingEditorSaveCompletion?(): Promise<void> | undefined;
  subscribeEditor?(listener: (state: SavedBuildInputEditors, previous: SavedBuildInputEditors) => void): () => void;
  storage?: Pick<Storage, "getItem" | "setItem">;
}
function restored(
  storage: Dependencies["storage"],
  workspace: string | null,
): JavaProjectContextSettings {
  if (!storage || !workspace) return { ...defaults };
  try {
    const raw = storage.getItem(`java-project-context:${workspace}`);
    if (!raw || raw.length > 65_536) return { ...defaults };
    const data = JSON.parse(raw) as JavaProjectContextSettings;
    if (
      ![data.projectPath, data.sdkHome, data.mavenRepository].every(
        (s) => typeof s === "string" && s.length <= 4096 && !s.includes("\0"),
      ) ||
      ![data.activeMavenProfiles, data.inactiveMavenProfiles].every(
        (items) =>
          Array.isArray(items) &&
          items.length <= 64 &&
          items.every(
            (s) => typeof s === "string" && s.length > 0 && s.length <= 256 && !s.includes("\0"),
          ),
      ) ||
      (data.gradle !== undefined && !isJavaGradleSettings(data.gradle))
    )
      return { ...defaults };
    return {
      projectPath: data.projectPath,
      sdkHome: data.sdkHome,
      mavenRepository: data.mavenRepository,
      activeMavenProfiles: data.activeMavenProfiles,
      inactiveMavenProfiles: data.inactiveMavenProfiles,
      ...(data.gradle
        ? {
            gradle: {
              executable: data.gradle.executable,
              userHome: data.gradle.userHome,
              ...(data.gradle.gradleRuntimeHome !== undefined
                ? { gradleRuntimeHome: data.gradle.gradleRuntimeHome }
                : {}),
              projectProperties: data.gradle.projectProperties,
            },
          }
        : {}),
    };
  } catch {
    return { ...defaults };
  }
}
export function useJavaProjectContextController(deps: Dependencies): JavaProjectContextController {
  const [draft, setDraft] = useState(() => ({
    workspaceId: deps.workspaceId,
    settings: restored(deps.storage, deps.workspaceId),
  }));
  const settings = draft.workspaceId === deps.workspaceId ? draft.settings : defaults;
  const signature = JSON.stringify(settings);
  const [observed, setObserved] = useState<{
    workspaceId: string;
    generation: number;
    signature: string;
    context: JavaEffectiveProjectContext;
    engineVersion: string;
  } | null>(null);
  const [isBusy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [notice, setNotice] = useState<{
      message: string;
      action?: JavaProjectContextController["recoveryAction"];
      savedSourceRecovery?: JavaSavedSourceRecoveryRequest;
    } | null>(null);
  const [projectSyncRequirement, renderProjectSyncRequirement] = useState<ProjectSyncRequirement>();
  const pendingProjectSync = useRef<ProjectSyncRequirement>();
  const setProjectSyncRequirement = useCallback((input: ProjectSyncRequirement | undefined) => {
    pendingProjectSync.current = input;
    renderProjectSyncRequirement(input);
  }, []);
  const getProjectSyncRequirement = useCallback(() => pendingProjectSync.current, []);
  const setMessage = useCallback((message: string | null, action?: JavaProjectContextController["recoveryAction"]) => {
    setNotice(message === null ? null : { message, action });
  }, []);
  const revision = useRef(0),
    sequence = useRef(0),
    busy = useRef(false);
  const getContextRevision = useCallback(() => revision.current, []);
  const isSynchronizing = useCallback(() => busy.current, []);
  const sourceRefreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sourceRefreshEpoch = useRef(0);
  const cancelSourceRefresh = useCallback(() => {
    if (sourceRefreshTimer.current !== null) clearTimeout(sourceRefreshTimer.current);
    sourceRefreshTimer.current = null;
    sourceRefreshEpoch.current++;
  }, []);
  const refreshSourceContext = useRef<(() => Promise<void>) | null>(null);
  const publishedContext = useRef<{
    context: JavaEffectiveProjectContext;
    revision: number;
    workspaceId: string;
    generation: number;
    port: JavaProjectContextPort;
    signature: string;
  } | null>(null);
  const lastInvalidation = useRef({ revision: 0, reason: "the project context changed" });
  const latestQueryRequest = useRef<{ requestId: string; token: number } | null>(null);
  const executionQueryDiagnostic = useRef<{
    requestId: string | null;
    status: "not-started" | "pending" | "discarded" | "refused" | "failed" | "completed";
    reason: string;
  } | null>(null);
  const invalidate = useCallback(
    (reason: string) => {
      cancelSourceRefresh();
      revision.current++;
      lastInvalidation.current = { revision: revision.current, reason };
    },
    [cancelSourceRefresh],
  );
  const projectWatch = useRef<{ watchId: string; stop: () => void | Promise<void> } | null>(null);
  const pendingWatchStop = useRef<Promise<void>>(Promise.resolve());
  const stopWatching = useCallback(() => {
    const active = projectWatch.current;
    projectWatch.current = null;
    if (active) {
      let stopped: void | Promise<void>;
      try {
        stopped = active.stop();
      } catch {
        stopped = undefined;
      }
      pendingWatchStop.current = Promise.all([
        pendingWatchStop.current.catch(() => undefined),
        Promise.resolve(stopped).catch(() => undefined),
      ]).then(() => undefined);
    }
    return pendingWatchStop.current;
  }, []);
  const pendingStop = useRef<Promise<void>>(Promise.resolve());
  const enqueueStop = useCallback(
    (port: JavaProjectContextPort, workspaceId: string, generation: number) => {
      pendingStop.current = pendingStop.current
        .catch(() => undefined)
        .then(() => port.stop({ workspaceId, generation }))
        .catch(() => undefined);
    },
    [],
  );
  const clearLanguageSettings = useCallback(
    (port: JavaProjectContextPort, workspaceId: string | null, generation: number) => {
      if (!workspaceId || !port.clearLanguageSettings) return Promise.resolve();
      return port.clearLanguageSettings({ workspaceId, generation }).catch(() => undefined);
    },
    [],
  );
  const latest = useRef(deps);
  latest.current = deps;
  // Settings are updated when accepted, before React commits the panel's draft.
  const settingsRef = useRef(settings);
  const context =
    observed?.workspaceId === deps.workspaceId &&
    observed.generation === deps.generation &&
    observed.signature === signature
      ? observed.context
      : null;
  const retireContext = useCallback((notice?: string) => {
    invalidate("the editor or another operation retired the project context");
    busy.current = false;
    setBusy(false);
    const current = latest.current;
    void clearLanguageSettings(current.port, current.workspaceId, current.generation);
    setObserved(null);
    setError(null);
    setMessage(notice ?? null);
    void stopWatching();
  }, [clearLanguageSettings, invalidate, setMessage, stopWatching]);
  const requireSynchronizationAfterGit = useCallback(() => {
    const requirement = { kind: "git" } as const;
    setProjectSyncRequirement(requirement);
    retireContext(`${projectSyncNotice(requirement)} Synchronize the project before using its context again.`);
  }, [retireContext, setProjectSyncRequirement]);
  const cancel = useCallback(() => {
    invalidate("the synchronization was cancelled");
    busy.current = false;
    setBusy(false);
    setMessage("Project-context request cancelled.");
    void stopWatching();
    const current = latest.current;
    void clearLanguageSettings(current.port, current.workspaceId, current.generation);
    if (current.workspaceId) enqueueStop(current.port, current.workspaceId, current.generation);
  }, [clearLanguageSettings, enqueueStop, invalidate, stopWatching]);
  useLayoutEffect(() => {
    invalidate("the workspace or project-context service changed");
    busy.current = false;
    setBusy(false);
    setObserved(null);
    setProjectSyncRequirement(undefined);
    setError(null);
    setMessage(null);
    const restoredSettings = restored(deps.storage, deps.workspaceId);
    settingsRef.current = restoredSettings;
    setDraft({ workspaceId: deps.workspaceId, settings: restoredSettings });
    const { workspaceId, generation, port } = deps;
    return () => {
      invalidate("the workspace or project-context service changed");
      void stopWatching();
      void clearLanguageSettings(port, workspaceId, generation);
      if (workspaceId) enqueueStop(port, workspaceId, generation);
    };
  }, [
    deps.workspaceId,
    deps.generation,
    deps.port,
    deps.storage,
    clearLanguageSettings,
    enqueueStop,
    invalidate,
    setProjectSyncRequirement,
    stopWatching,
  ]);
  useLayoutEffect(() => {
    if (!deps.workspaceId || !deps.subscribeEditor || !settings.sdkHome.trim()) return;
    const previous = publishedContext.current;
    const buildEvidence = context ?? (
      previous?.workspaceId === deps.workspaceId && previous.generation === deps.generation &&
      previous.port === deps.port && previous.signature === signature ? previous.context : null
    );
    const isBuildInput = jvmProjectBuildInputMatcher(settings.projectPath, buildEvidence);
    return deps.subscribeEditor((state, previous) => {
      const workspace = latest.current.getWorkspaceContext();
      if (workspace.workspaceId !== deps.workspaceId || workspace.generation !== deps.generation ||
          workspace.isSwitching || workspace.isMetadataLoading || settingsRef.current !== settings) return;
      const path = changedSavedJvmBuildInput(previous, state, isBuildInput);
      if (!path) return;
      if (pendingProjectSync.current?.kind !== "git")
        setProjectSyncRequirement({ kind: "build-input", path });
      retireContext(`Build input ${path} changed on disk. Synchronize the project before using its context again.`);
    });
  }, [context, deps.generation, deps.port, deps.subscribeEditor, deps.workspaceId, retireContext,
    setProjectSyncRequirement, settings, signature]);
  const setSettings = useCallback(
    (value: JavaProjectContextSettings) => {
      const changedKeys = (
        [
          "projectPath",
          "sdkHome",
          "mavenRepository",
          "activeMavenProfiles",
          "inactiveMavenProfiles",
          "gradle",
        ] as const
      ).filter((key) => JSON.stringify(settingsRef.current[key]) !== JSON.stringify(value[key]));
      invalidate(
        changedKeys.length
          ? `Java Project settings changed (${changedKeys.join(", ")})`
          : "Java Project settings were re-applied",
      );
      busy.current = false;
      setBusy(false);
      setObserved(null);
      if ((value.projectPath || ".") !== (settingsRef.current.projectPath || ".") &&
          pendingProjectSync.current?.kind !== "git")
        setProjectSyncRequirement(undefined);
      setError(null);
      setMessage(null);
      void stopWatching();
      settingsRef.current = value;
      const current = latest.current;
      void clearLanguageSettings(current.port, current.workspaceId, current.generation);
      setDraft({ workspaceId: current.workspaceId, settings: value });
      if (current.workspaceId) enqueueStop(current.port, current.workspaceId, current.generation);
    },
    [clearLanguageSettings, enqueueStop, invalidate, setProjectSyncRequirement, stopWatching],
  );
  const query = useCallback(
    async (
      selection?: {
        providerId?: string;
        moduleId: string;
        sourceSetId?: string;
        sourceSetKind?: JavaProjectSourceSetKind;
        sourceRelativePath?: string;
        symbol?: string;
      },
      evaluateGradle = false,
      providerQualificationRefresh = false,
      afterSavedBufferReview = false,
      priorContextOverride?: JavaEffectiveProjectContext,
      aggregateGradleCompositeContext = false,
      requiredFacts?: JavaProjectContextRequest["requiredFacts"],
    ) => {
      const executionSelection = Boolean(selection && afterSavedBufferReview);
      const noteExecutionQuery = (
        status: NonNullable<typeof executionQueryDiagnostic.current>["status"],
        reason: string,
        requestId: string | null = null,
      ) => {
        if (executionSelection) executionQueryDiagnostic.current = { requestId, status, reason };
      };
      const current = latest.current,
        workspace = current.getWorkspaceContext();
      if (
        !current.workspaceId ||
        workspace.workspaceId !== current.workspaceId ||
        workspace.generation !== current.generation ||
        workspace.isSwitching ||
        workspace.isMetadataLoading ||
        busy.current
      ) {
        noteExecutionQuery(
          "not-started",
          "the workspace is unavailable or another synchronization is active",
        );
        return;
      }
      if (current.isGitSourceWriteInProgress?.()) {
        noteExecutionQuery("not-started", "Git is still updating the workspace files");
        return;
      }
      if (
        (observed?.context.schemaVersion === "java-project-context-v6" ||
          observed?.context.schemaVersion === "java-project-context-v7") &&
        observed.context.semanticAnalysis?.availability === "unqualified" &&
        (selection?.symbol !== undefined ||
          requiredFacts?.includes("jpms") === true ||
          (selection?.sourceRelativePath !== undefined &&
            !(
              observed.context.schemaVersion === "java-project-context-v7" &&
              selection.symbol === undefined
            )))
      ) {
        setMessage(
          "Only v7 metadata contexts can identify source-file ownership by path; Java symbol and module analysis remains unavailable.",
        );
        noteExecutionQuery(
          "refused",
          "the selected project context does not qualify semantic analysis",
        );
        return;
      }
      const configured = structuredClone(settingsRef.current);
      if (!configured.sdkHome.trim()) {
        setError("Select a full JDK home before synchronizing the project.");
        noteExecutionQuery("not-started", "a full JDK home is not selected");
        return;
      }
      if (evaluateGradle && !isJavaGradleSettings(configured.gradle)) {
        setError(
          "Select an absolute Gradle executable and valid Gradle settings before evaluating the project.",
        );
        noteExecutionQuery("not-started", "valid Gradle settings are not selected");
        return;
      }
      const capturedSignature = JSON.stringify(configured);
      const prior = selection
        ? priorContextOverride
          ? {
              workspaceId: current.workspaceId,
              generation: current.generation,
              signature: capturedSignature,
              context: priorContextOverride,
            }
          : observed
        : null;
      const canAdvancePastReviewedSourceSave = Boolean(selection && afterSavedBufferReview);
      const requestsV7Context = Boolean(
        current.supportsJavaProjectContextV7 &&
        selection?.providerId &&
        selection.moduleId &&
        (selection.sourceSetId !== undefined || selection.sourceSetKind !== undefined),
      );
      const providerScopedContextHash = Boolean(
        prior &&
        (!requestsV7Context || prior.context.schemaVersion === "java-project-context-v7") &&
        (!providerQualificationRefresh ||
          !selection?.providerId ||
          (selection.sourceSetKind !== undefined
            ? prior.context.schemaVersion === "java-project-context-v4" ||
              prior.context.schemaVersion === "java-project-context-v5" ||
              prior.context.schemaVersion === "java-project-context-v6" ||
              prior.context.schemaVersion === "java-project-context-v7"
            : prior.context.schemaVersion === "java-project-context-v3" ||
              prior.context.schemaVersion === "java-project-context-v4" ||
              prior.context.schemaVersion === "java-project-context-v5" ||
              prior.context.schemaVersion === "java-project-context-v6" ||
              prior.context.schemaVersion === "java-project-context-v7")),
      );
      if (
        selection &&
        ((!prior && !canAdvancePastReviewedSourceSave) ||
          (prior &&
            (prior.workspaceId !== current.workspaceId ||
              prior.generation !== current.generation ||
              prior.signature !== capturedSignature)))
      ) {
        noteExecutionQuery(
          "not-started",
          "the selected source set is not bound to the current project context",
        );
        return;
      }
      const token = ++revision.current;
      const request: JavaProjectContextRequest = {
        projectPath: configured.projectPath,
        sdkHome: configured.sdkHome,
        mavenRepository: configured.mavenRepository,
        activeMavenProfiles: configured.activeMavenProfiles,
        inactiveMavenProfiles: configured.inactiveMavenProfiles,
        ...(configured.gradle ? { gradle: configured.gradle } : {}),
        workspaceId: current.workspaceId,
        generation: current.generation,
        requestId: `java-project-${++sequence.current}`,
        ...selection,
        ...(aggregateGradleCompositeContext
          ? { aggregateGradleCompositeContext: true as const }
          : {}),
        ...(requiredFacts ? { requiredFacts } : {}),
        ...(evaluateGradle ? { evaluateGradle: true as const } : {}),
        ...(prior && !canAdvancePastReviewedSourceSave
          ? {
              expectedSnapshotHash: prior.context.snapshotHash,
              ...(providerScopedContextHash
                ? { expectedContextHash: prior.context.contextHash }
                : {}),
            }
          : {}),
      };
      latestQueryRequest.current = { requestId: request.requestId, token };
      noteExecutionQuery("pending", "the provider query is pending", request.requestId);
      const isCurrent = () => {
        const active = latest.current.getWorkspaceContext();
        return (
          revision.current === token &&
          active.workspaceId === request.workspaceId &&
          active.generation === request.generation &&
          !active.isSwitching &&
          !active.isMetadataLoading &&
          JSON.stringify(settingsRef.current) === capturedSignature
        );
      };
      const staleReason = () => {
        if (revision.current !== token) {
          const latestRequest = latestQueryRequest.current;
          if (latestRequest && latestRequest.token !== token)
            return "a newer project-context query superseded this request";
          if (lastInvalidation.current.revision > token)
            return `the project context was invalidated because ${lastInvalidation.current.reason}`;
          return "the project-context revision changed";
        }
        const active = latest.current.getWorkspaceContext();
        if (
          active.workspaceId !== request.workspaceId ||
          active.generation !== request.generation ||
          active.isSwitching
        )
          return "the active workspace changed";
        if (active.isMetadataLoading) return "workspace metadata is still loading";
        if (JSON.stringify(settingsRef.current) !== capturedSignature)
          return "Java Project settings changed";
        return "the active project context changed";
      };
      busy.current = true;
      setBusy(true);
      setError(null);
      setMessage(
        evaluateGradle
          ? "Evaluating Gradle build scripts and synchronizing project metadata…"
          : "Synchronizing saved project inputs…",
      );
      // Retire the old context immediately; a failed synchronization cannot leave it current.
      const stoppingWatch = stopWatching();
      setObserved(null);
      try {
        await stoppingWatch;
        await clearLanguageSettings(current.port, request.workspaceId, request.generation);
        await pendingStop.current;
        if (!isCurrent()) {
          noteExecutionQuery("discarded", staleReason(), request.requestId);
          return;
        }
        const response = await current.port.query(request);
        if (!isCurrent()) {
          noteExecutionQuery("discarded", staleReason(), request.requestId);
          return;
        }
        if (
          response.workspaceId !== request.workspaceId ||
          response.generation !== request.generation ||
          response.requestId !== request.requestId ||
          response.projectPath !== request.projectPath
        )
          throw new Error("The provider returned an uncorrelated project context.");
        if ("context" in response) {
          const needsGradleIdentityQualification = Boolean(
            !selection &&
            current.supportsProviderQualifiedSourceAssociation &&
            response.status === "available" &&
            response.context.modules.some(
              (module) => module.providerId === "gradle-effective-v1",
            ) &&
            !gradleIdentitiesAreQualified(response.context),
          );
          if (needsGradleIdentityQualification) {
            noteExecutionQuery("completed", "the provider context was acquired", request.requestId);
            return response.context;
          }
          let trackingUnavailable = false;
          if (current.port.watch) {
            const watchId = `java-project-watch-${++sequence.current}`;
            let pendingSourceRefreshEpoch: number | undefined;
            try {
              const stop = await current.port.watch(
                { workspaceId: request.workspaceId, generation: request.generation },
                request.projectPath,
                watchId,
                (event) => {
                  const workspace = latest.current.getWorkspaceContext();
                  // A build change on the same watch takes precedence while a source refresh waits.
                  const supersedesSourceRefresh =
                    event.status === "changed" && event.changeKind === "buildConfiguration" &&
                    pendingSourceRefreshEpoch === sourceRefreshEpoch.current &&
                    projectWatch.current?.watchId === watchId &&
                    workspace.workspaceId === request.workspaceId && workspace.generation === request.generation &&
                    !workspace.isSwitching && !workspace.isMetadataLoading &&
                    JSON.stringify(settingsRef.current) === capturedSignature;
                  if (!isCurrent() && !supersedesSourceRefresh) {
                    noteExecutionQuery("discarded", staleReason(), request.requestId);
                    return;
                  }
                  if (event.status === "changed") {
                    if (event.changeKind === "buildConfiguration" && pendingProjectSync.current?.kind !== "git")
                      setProjectSyncRequirement({ kind: "build-input" });
                    invalidate("Java project files changed on disk");
                    busy.current = false;
                    setBusy(false);
                    const clearingLanguageSettings = clearLanguageSettings(
                      current.port,
                      request.workspaceId,
                      request.generation,
                    );
                    setObserved(null);
                    setError(null);
                    setMessage(
                      "Java project files changed on disk. Synchronize the project before using its context again.",
                    );
                    if (event.changeKind === "source" && !pendingProjectSync.current && latest.current.canRefreshSourceContext) {
                      const refreshRevision = revision.current;
                      const refreshEpoch = sourceRefreshEpoch.current;
                      pendingSourceRefreshEpoch = refreshEpoch;
                      setMessage("Source files changed. Refreshing project context…");
                      sourceRefreshTimer.current = setTimeout(() => {
                        sourceRefreshTimer.current = null;
                        void (async () => {
                          await clearingLanguageSettings;
                          const refreshIsCurrent = () => {
                            const workspace = latest.current.getWorkspaceContext();
                            return sourceRefreshEpoch.current === refreshEpoch &&
                              revision.current === refreshRevision && latest.current.port === current.port &&
                              workspace.workspaceId === request.workspaceId && workspace.generation === request.generation &&
                              !workspace.isSwitching && !workspace.isMetadataLoading &&
                              JSON.stringify(settingsRef.current) === capturedSignature;
                          };
                          try {
                            while (refreshIsCurrent()) {
                              const saving = latest.current.pendingEditorSaveCompletion?.();
                              if (saving) {
                                setMessage("Waiting for editor saves before refreshing project context…");
                                await saving;
                                continue;
                              }
                              if (latest.current.canRefreshSourceContext?.() === true) {
                                await refreshSourceContext.current?.();
                                return;
                              }
                              break;
                            }
                          } catch {
                            // Keep the context retired if the editor cannot confirm it's safe to refresh.
                          }
                          if (refreshIsCurrent()) {
                            void stopWatching();
                            setMessage("Java project files changed on disk. Synchronize the project before using its context again.");
                          }
                        })();
                      }, 300);
                    } else {
                      void stopWatching();
                    }
                  } else {
                    trackingUnavailable = true;
                    setMessage(
                      "Project context synchronized, but automatic change tracking is unavailable. Synchronize manually after project changes.",
                    );
                  }
                },
              );
              if (isCurrent()) projectWatch.current = { watchId, stop };
              else stop();
            } catch {
              trackingUnavailable = true;
              if (isCurrent())
                setMessage(
                  "Project context synchronized, but automatic change tracking is unavailable. Synchronize manually after project changes.",
                );
            }
          }
          // Publish the context only after watcher setup settles. Otherwise the
          // language-settings effect can race the watcher fallback and have its
          // explicit JDT LS outcome overwritten by the generic sync message.
          if (!isCurrent()) {
            noteExecutionQuery("discarded", staleReason(), request.requestId);
            return;
          }
          publishedContext.current = {
            context: response.context,
            revision: token,
            workspaceId: request.workspaceId,
            generation: request.generation,
            port: current.port,
            signature: capturedSignature,
          };
          setObserved({
            workspaceId: request.workspaceId,
            generation: request.generation,
            signature: capturedSignature,
            context: response.context,
            engineVersion: response.engineVersion,
          });
          setMessage(
            trackingUnavailable
              ? "Project context synchronized, but automatic change tracking is unavailable. Synchronize manually after project changes."
              : response.status === "available"
                ? "Effective Java project context synchronized."
                : "Partial project context. Effective import and analysis are unavailable for this provider.",
          );
          try {
            current.storage?.setItem(
              `java-project-context:${request.workspaceId}`,
              capturedSignature,
            );
          } catch {
            setMessage("Project context loaded; its settings could not be retained.");
          }
          noteExecutionQuery("completed", "the provider context was acquired", request.requestId);
          return response.context;
        } else {
          noteExecutionQuery("refused", response.message, request.requestId);
          const canEvaluateForMetadata =
            response.status === "refused" &&
            response.code === "java.context.sourceLevelUnsupported" &&
            !selection &&
            !evaluateGradle &&
            isJavaGradleSettings(request.gradle);
          setError(response.message);
          let recovery = canEvaluateForMetadata
            ? "Use Evaluate Gradle project to load build metadata."
            : null;
          let recoveryAction: JavaProjectContextController["recoveryAction"];
          if (response.status === "refused" && response.code === "ide.java.context.savedSourceRecoveryRequired"
              && !selection && current.port.recoverSavedSources) {
            setNotice({
              message: "Recover interrupted changes to saved files before synchronizing this project.",
              savedSourceRecovery: {
                workspaceId: request.workspaceId,
                generation: request.generation,
                projectPath: request.projectPath,
                requestId: request.requestId,
              },
            });
            return;
          } else if (response.status === "refused" && response.code === "java.context.compilerOptionsIncomplete") {
            recovery = "Declare the intended Java release or make the source, target and compiler configuration explicit in the build. " +
              (evaluateGradle ? "Then select Evaluate Gradle project again." : "Then select Synchronize project again.");
          } else if (evaluateGradle && response.status === "refused" && response.code === "gradle.sync.compilerSdkMismatch") {
            recovery = "Select the compiler JDK declared by the Gradle source sets as the Project JDK, then evaluate again. The Gradle runtime JDK only controls the Gradle process.";
            recoveryAction = "edit-project-jdk";
          } else if (evaluateGradle && response.status === "refused" && response.code === "gradle.sync.exportFailed") {
            const cause = response.gradleFailureCause;
            if (cause === "gradle.sync.cause.offlineDependencyUnavailable") {
              recovery = "In Java Run, trust the workspace and select Prepare Gradle dependencies. This uses network access and the same Gradle user home. Then select Evaluate Gradle project again.";
              recoveryAction = "prepare-gradle";
            } else if (cause === "gradle.sync.cause.offlinePluginResolutionFailed") {
              recovery = "Check the plugin version and plugin repositories in the build. In Java Run, trust the workspace and select Prepare Gradle dependencies. Then select Evaluate Gradle project again.";
              recoveryAction = "prepare-gradle";
            } else if (cause === "gradle.sync.cause.cachePermissionDenied" || cause === "gradle.sync.cause.cacheReadOnly") {
              recovery = "Choose a writable Gradle user home in Java Project, then select Evaluate Gradle project again.";
              recoveryAction = "edit-gradle-user-home";
            } else if (cause === "gradle.sync.cause.daemonSocketPermissionDenied") {
              recovery = "Gradle needs a local socket to start its daemon. Evaluate the project in an environment that allows local socket connections.";
            } else if (!cause || cause === "gradle.sync.cause.unknown") {
              recovery = "Build the same project in Java Run to inspect compiler locations, or run Gradle in a trusted shell with the selected settings to see the full error. If dependencies are missing, resolve them with network access in the same Gradle user home, then evaluate again.";
              recoveryAction = "open-gradle-build";
            }
          }
          setMessage(recovery, recoveryAction);
        }
      } catch (failure) {
        noteExecutionQuery(
          "failed",
          failure instanceof Error ? failure.message : "Java project synchronization failed",
          request.requestId,
        );
        if (isCurrent()) {
          setError(
            failure instanceof Error ? failure.message : "Java project synchronization failed.",
          );
          setMessage(null);
        }
      } finally {
        if (isCurrent()) {
          busy.current = false;
          setBusy(false);
        }
      }
    },
    [clearLanguageSettings, invalidate, observed, setProjectSyncRequirement, stopWatching],
  );
  const refuseUnqualifiedGradleContext = useCallback(
    (notice: string) => {
      invalidate("the Gradle project context could not be qualified");
      busy.current = false;
      setBusy(false);
      void stopWatching();
      const current = latest.current;
      void clearLanguageSettings(current.port, current.workspaceId, current.generation);
      setObserved(null);
      setError(notice);
      setMessage(null);
    },
    [clearLanguageSettings, invalidate, stopWatching],
  );
  const synchronizeAggregate = useCallback(
    async (evaluateGradle = false) => {
      if (evaluateGradle && latest.current.isDiscoveringCapabilities) return;
      const requirement = pendingProjectSync.current;
      const clearSyncRequirement = (context: JavaEffectiveProjectContext) => {
        const published = publishedContext.current;
        if (requirement && pendingProjectSync.current === requirement &&
          context.status === "available" && published?.context === context && published.revision === revision.current)
          setProjectSyncRequirement(undefined);
      };
      const useAggregateGradleContext =
        evaluateGradle && deps.supportsAggregateGradleCompositeIdentity === true;
      const aggregate = await query(
        undefined,
        evaluateGradle,
        false,
        false,
        undefined,
        useAggregateGradleContext,
      );
      if (
        !aggregate ||
        aggregate.status !== "available" ||
        !deps.supportsProviderQualifiedSourceAssociation ||
        gradleIdentitiesAreQualified(aggregate)
      ) {
        if (aggregate) clearSyncRequirement(aggregate);
        return;
      }
      const module = aggregate.modules.find(
        (candidate) =>
          candidate.providerId === "gradle-effective-v1" && candidate.sourceSets.length > 0,
      );
      const sourceSet =
        module?.sourceSets.find((candidate) => candidate.kind === "main") ?? module?.sourceSets[0];
      if (!module || !sourceSet) {
        refuseUnqualifiedGradleContext(
          "The Gradle provider did not return a selectable source set with build identity.",
        );
        return;
      }
      const qualified = await query(
        {
          providerId: module.providerId,
          moduleId: module.id,
          sourceSetId: sourceSet.id,
        },
        false,
        true,
        false,
        aggregate,
      );
      if (qualified && !gradleIdentitiesAreQualified(qualified))
        refuseUnqualifiedGradleContext(
          "The Gradle provider omitted buildRoot or projectPath for at least one project; composite project selection is unavailable.",
        );
      else if (qualified) clearSyncRequirement(qualified);
    },
    [
      deps.supportsAggregateGradleCompositeIdentity,
      deps.supportsProviderQualifiedSourceAssociation,
      query,
      refuseUnqualifiedGradleContext,
      setProjectSyncRequirement,
    ],
  );
  refreshSourceContext.current = () => synchronizeAggregate();
  const capturePublishedContext = useCallback(() => {
    const published = publishedContext.current;
    if (!published || !context || published.context !== context) return null;
    const isCurrent = () => {
      const current = latest.current, workspace = current.getWorkspaceContext();
      return publishedContext.current === published &&
        published.revision === revision.current && published.port === current.port &&
        published.workspaceId === current.workspaceId && published.generation === current.generation &&
        workspace.workspaceId === published.workspaceId && workspace.generation === published.generation &&
        !workspace.isSwitching && !workspace.isMetadataLoading &&
        JSON.stringify(settingsRef.current) === signature;
    };
    return isCurrent() ? { published, context, isCurrent } : null;
  }, [context, signature]);
  const applyLanguageSettings = useCallback(async () => {
    const selection = capturePublishedContext();
    if (!selection) return null;
    const { published, context, isCurrent } = selection;
    if (!published.port.applyLanguageSettings) return null;
    const request: JavaProjectLanguageSettingsRequest = {
      workspaceId: published.workspaceId,
      generation: published.generation,
      projectPath: settings.projectPath,
      contextSchemaVersion: context.schemaVersion,
      snapshotHash: context.snapshotHash,
      contextHash: context.contextHash,
    };
    try {
      const result = await published.port.applyLanguageSettings(request);
      if (!isCurrent()) return null;
      if (result.workspaceId !== request.workspaceId || result.generation !== request.generation ||
          result.projectPath !== request.projectPath || result.contextSchemaVersion !== request.contextSchemaVersion ||
          result.contextHash !== request.contextHash || result.snapshotHash !== request.snapshotHash) {
        setError("The language-settings response does not match the synchronized project context. Synchronize again.");
        setMessage(null);
        return null;
      }
      setMessage(result.message);
      return result;
    } catch (failure) {
      if (isCurrent()) {
        setError(typeof failure === "string" ? failure : failure instanceof Error ? failure.message
          : "JDT LS could not apply the verified project compiler settings.");
        setMessage(null);
      }
      return null;
    }
  }, [capturePublishedContext, setMessage, settings.projectPath]);

  const inspectDependencyCycles = useCallback(async (providerId: string, signal?: AbortSignal) => {
    const selection = capturePublishedContext();
    if (!selection || signal?.aborted || pendingProjectSync.current || busy.current) return null;
    const { published, context, isCurrent } = selection;
    if (!published.port.inspectDependencyCycles ||
        !supportsDependencyCycleContext(context.schemaVersion, providerId) ||
        !context.providers.some(provider => provider.providerId === providerId && provider.status === "available"))
      return null;
    const projectContext = captureJavaProjectOperationContext(
      { settings: settingsRef.current, context }, { allowUnqualifiedSemanticAnalysis: true },
    );
    if (!projectContext) return null;
    const request = {
      projectContext, workspaceId: published.workspaceId, generation: published.generation, providerId,
      requestId: `java-dependency-cycles-${++sequence.current}`,
    };
    try {
      const result = await (signal ? published.port.inspectDependencyCycles(request, signal)
        : published.port.inspectDependencyCycles(request));
      if (!result || !isCurrent() || pendingProjectSync.current) return null;
      if (result.workspaceId !== request.workspaceId || result.generation !== request.generation ||
          result.requestId !== request.requestId || result.providerId !== providerId ||
          result.projectPath !== projectContext.projectPath ||
          result.snapshotHash !== projectContext.snapshotHash || result.contextHash !== projectContext.contextHash ||
          result.contextSchemaVersion !== projectContext.contextSchemaVersion)
        throw new Error("The dependency-cycle reply belongs to another project context.");
      return result;
    } catch (error) {
      if (!isCurrent() || pendingProjectSync.current) return null;
      throw error;
    }
  }, [capturePublishedContext]);

  const recoverSavedSources = useCallback<
    NonNullable<JavaProjectContextController["recoverSavedSources"]>
  >(async (request, beginWrite, reconcile) => {
      const current = latest.current;
      const observedRevision = revision.current;
      const isCurrent = () => {
        const workspace = latest.current.getWorkspaceContext();
        return latest.current.port === current.port &&
          revision.current === observedRevision &&
          workspace.workspaceId === request.workspaceId &&
          workspace.generation === request.generation &&
          !workspace.isSwitching && !workspace.isMetadataLoading &&
          settingsRef.current.projectPath === request.projectPath;
      };
      if (busy.current || notice?.savedSourceRecovery !== request ||
          !current.port.recoverSavedSources || !isCurrent()) return;
      let release: (() => void) | undefined;
      busy.current = true;
      try {
        release = beginWrite();
        setError(null);
        setMessage("Recovering interrupted changes to saved files…");
        let failure: unknown;
        let recovered = false;
        try {
          await current.port.recoverSavedSources(request);
          recovered = true;
        } catch (error) {
          failure = error;
        }
        if (!isCurrent()) return;
        const warning = await reconcile(isCurrent, recovered).catch(
          () => "The file view could not be refreshed. Compare open buffers with disk before saving.",
        );
        if (!isCurrent()) return;
        if (recovered) {
          setMessage(["Saved-file recovery completed. Synchronize the project again.", warning].filter(Boolean).join(" "));
        } else {
          setError(typeof failure === "string" ? failure : failure instanceof Error
            ? failure.message : "RefactorKit did not confirm saved-file recovery.");
          setNotice({
            message: warning ?? "Inspect the project files before retrying recovery.",
            savedSourceRecovery: request,
          });
        }
      } catch (error) {
        if (isCurrent())
          setError(error instanceof Error ? error.message : "Could not start saved-file recovery.");
      } finally {
        if (isCurrent()) busy.current = false;
        release?.();
      }
    }, [notice?.savedSourceRecovery, setMessage]);

  return {
    settings,
    context,
    getContextRevision,
    engineVersion: context ? observed!.engineVersion : null,
    isBusy,
    isDiscoveringCapabilities: deps.isDiscoveringCapabilities,
    isSynchronizing,
    error,
    message: notice?.message ?? null,
    projectSyncRequirement,
    getProjectSyncRequirement,
    requireSynchronizationAfterGit,
    recoveryAction: notice?.action,
    savedSourceRecovery: notice?.savedSourceRecovery,
    recoverSavedSources,
    setSettings,
    pauseMonitoring: () => {
      cancelSourceRefresh();
      return stopWatching();
    },
    applyLanguageSettings,
    inspectDependencyCycles: deps.port.inspectDependencyCycles ? inspectDependencyCycles : undefined,
    retireContext,
    synchronize: async (expected) => {
      if (expected) {
        const active = latest.current.getWorkspaceContext();
        if (
          active.workspaceId !== expected.workspaceId ||
          active.generation !== expected.generation ||
          active.isSwitching ||
          active.isMetadataLoading ||
          JSON.stringify(settingsRef.current) !== JSON.stringify(expected.settings)
        )
          return;
      }
      await synchronizeAggregate();
    },
    reviewForSourceNavigation: async (expected) => {
      const captured = latest.current.getWorkspaceContext();
      const expectedSignature = JSON.stringify(expected);
      const sameWorkspaceAndSettings = () => {
        const active = latest.current.getWorkspaceContext();
        return (
          active.workspaceId === captured.workspaceId &&
          active.generation === captured.generation &&
          !active.isSwitching &&
          !active.isMetadataLoading &&
          JSON.stringify(settingsRef.current) === expectedSignature
        );
      };
      if (!sameWorkspaceAndSettings())
        throw new Error("Java Project settings changed before source navigation.");
      // A fresh aggregate locates selectable provider IDs even after test execution
      // retired the prior context. Qualified acquisition supplies workspace paths.
      const aggregate = await query(undefined, false, true, true);
      if (!sameWorkspaceAndSettings() || !aggregate || aggregate.status !== "available")
        throw new Error(
          "Synchronize Java Project before opening a compiled test declaration; Gradle evaluation must be explicit.",
        );
      const module = aggregate.modules.find((candidate) => candidate.sourceSets.length > 0);
      const sourceSet =
        module?.sourceSets.find((candidate) => candidate.kind === "test") ?? module?.sourceSets[0];
      if (!module || !sourceSet)
        throw new Error("The provider returned no selectable Java source set.");
      const fresh = await query(
        { providerId: module.providerId, moduleId: module.id, sourceSetId: sourceSet.id },
        false,
        true,
        true,
      );
      const published = publishedContext.current;
      const isCurrent = () =>
        sameWorkspaceAndSettings() &&
        !busy.current &&
        published !== null &&
        publishedContext.current === published &&
        published.revision === revision.current;
      if (!fresh || fresh.status !== "available" || published?.context !== fresh || !isCurrent())
        throw new Error("The Java Project context changed while acquiring test source ownership.");
      return { context: fresh, isCurrent };
    },
    refreshForExecution: async (expected, selection, options) => {
      if (JSON.stringify(expected) !== JSON.stringify(settingsRef.current))
        throw new Error("The Java Project settings changed before execution.");
      if (
        selection &&
        Number(selection.sourceSetId !== undefined) +
          Number(selection.sourceSetKind !== undefined) !==
          1
      )
        throw new Error("Select exactly one provider-owned Java source set.");
      const qualifiedSelection = selection
        ? {
            ...((options?.afterSavedBufferReview === true ||
              options?.requiredFacts?.includes("jpms") === true ||
              context?.schemaVersion === "java-project-context-v3" ||
              context?.schemaVersion === "java-project-context-v4" ||
              context?.schemaVersion === "java-project-context-v5" ||
              context?.schemaVersion === "java-project-context-v6" ||
              context?.schemaVersion === "java-project-context-v7" ||
              deps.supportsProviderQualifiedSourceAssociation) &&
            selection.providerId
              ? { providerId: selection.providerId }
              : {}),
            moduleId: selection.moduleId,
            ...(selection.sourceSetKind !== undefined
              ? { sourceSetKind: selection.sourceSetKind }
              : { sourceSetId: selection.sourceSetId }),
          }
        : undefined;
      const invalidationBeforeRefresh = lastInvalidation.current.revision;
      const acquireExecutionContext = () =>
        query(
          qualifiedSelection,
          false,
          true,
          options?.afterSavedBufferReview === true,
          undefined,
          false,
          options?.requiredFacts,
        );
      let fresh = await acquireExecutionContext();
      if (!fresh && options?.afterSavedBufferReview === true) {
        const workspace = latest.current.getWorkspaceContext();
        if (
          JSON.stringify(expected) === JSON.stringify(settingsRef.current) &&
          workspace.workspaceId === latest.current.workspaceId &&
          workspace.generation === latest.current.generation &&
          !workspace.isSwitching &&
          !workspace.isMetadataLoading &&
          !busy.current
        )
          fresh = await acquireExecutionContext();
      }
      const active = latest.current.getWorkspaceContext();
      if (
        !fresh ||
        fresh.status !== "available" ||
        JSON.stringify(expected) !== JSON.stringify(settingsRef.current)
      ) {
        const reason =
          JSON.stringify(expected) !== JSON.stringify(settingsRef.current)
            ? "Java Project settings changed during refresh."
            : active.isSwitching ||
                active.workspaceId !== latest.current.workspaceId ||
                active.generation !== latest.current.generation
              ? "The active workspace changed during refresh."
              : active.isMetadataLoading
                ? "Workspace metadata is still loading."
                : busy.current
                  ? "Another Java Project synchronization is still in progress."
                  : !fresh &&
                      executionQueryDiagnostic.current &&
                      executionQueryDiagnostic.current.status !== "completed" &&
                      executionQueryDiagnostic.current.status !== "pending"
                    ? `The execution project-context query did not complete because ${executionQueryDiagnostic.current.reason}.`
                    : lastInvalidation.current.revision > invalidationBeforeRefresh
                      ? `The context refresh was invalidated because ${lastInvalidation.current.reason}.`
                      : !fresh
                        ? "The project-context query did not complete."
                        : "The provider returned partial project context.";
        throw new Error(
          `An available project context is required. ${reason} Synchronize Java Project; Gradle evaluation must be explicit.`,
        );
      }
      return fresh;
    },
    evaluateGradle: async () => {
      await synchronizeAggregate(true);
    },
    inspectSource: async (providerId, moduleId, sourceSetId, path, symbol) => {
      const semanticAnalysisUnqualified =
        (observed?.context.schemaVersion === "java-project-context-v6" ||
          observed?.context.schemaVersion === "java-project-context-v7") &&
        observed.context.semanticAnalysis?.availability === "unqualified";
      const v7OwnerOnlyPathSelection =
        observed?.context.schemaVersion === "java-project-context-v7" &&
        Boolean(path?.trim()) &&
        !symbol?.trim();
      if (semanticAnalysisUnqualified && !v7OwnerOnlyPathSelection) {
        setMessage(
          observed?.context.schemaVersion === "java-project-context-v7"
            ? "This context can identify source-file ownership by path, but Java symbol analysis is unavailable."
            : "Source-file ownership and Java analysis are unavailable for this metadata-only context.",
        );
        return;
      }
      const priorJpms = observed?.context.modules
        .find(
          (module) => module.id === moduleId && (!providerId || module.providerId === providerId),
        )
        ?.sourceSets.find((sourceSet) => sourceSet.id === sourceSetId)?.jpms;
      await query(
        {
          ...(providerId ? { providerId } : {}),
          moduleId,
          sourceSetId,
          ...(path ? { sourceRelativePath: path } : {}),
          ...(symbol ? { symbol } : {}),
        },
        false,
        false,
        false,
        undefined,
        false,
        !semanticAnalysisUnqualified && priorJpms?.availability === "complete"
          ? ["jpms"]
          : undefined,
      );
    },
    inspectJpms: async (providerId, moduleId, sourceSetId) => {
      if (
        (observed?.context.schemaVersion === "java-project-context-v6" ||
          observed?.context.schemaVersion === "java-project-context-v7") &&
        observed.context.semanticAnalysis?.availability === "unqualified"
      ) {
        setMessage("Java module descriptor analysis is unavailable for this project context.");
        return;
      }
      await query(
        { ...(providerId ? { providerId } : {}), moduleId, sourceSetId },
        false,
        true,
        false,
        undefined,
        false,
        ["jpms"],
      );
    },
    inspectMavenTestJvm: deps.supportsJavaProjectContextV7
      ? async (moduleId, sourceSetId) => {
          await query({ providerId: "maven-effective-v1", moduleId, sourceSetId }, false, true);
        }
      : undefined,
    cancel,
  };
}
