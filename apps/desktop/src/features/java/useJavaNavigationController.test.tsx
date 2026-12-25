import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  javaNavigationRefusal,
  type JavaNavigationRequest,
  type JavaNavigationResult,
} from "@ide/contracts";
import { EditorViewModel, type JavaNavigationPort } from "@ide/web-core";
import { createEditorStore } from "@ide/web-core/state";
import { EditorOpenCoordinator } from "@ide/web-core/editor-open-coordinator";
import type { EditorPort } from "@ide/web-core/ports";
import { useJavaNavigationController } from "./useJavaNavigationController";
import { createKotlinReadQueue } from "../kotlin-structure/kotlinReadQueue";
import { matchesJvmDraftBases } from "../editor/savedSource";
import { jvmBuildInputsChanged, jvmProjectBuildInputMatcher } from "../jvmProjectBuildInputs";
import { javaProjectContextResponse } from "../../../../../tests/story/fixtures/java-project-context-response";
import type { JavaEffectiveProjectContext, JavaProjectContextSettings } from "@ide/contracts";

const projectSettings: JavaProjectContextSettings = {
  projectPath: "",
  sdkHome: "/jdk",
  mavenRepository: "/maven",
  activeMavenProfiles: ["alternate"],
  inactiveMavenProfiles: ["inactive"],
};
function effectiveProject(
  schemaVersion: JavaEffectiveProjectContext["schemaVersion"] = "java-project-context-v1",
) {
  return {
    ...javaProjectContextResponse({
      ...projectSettings,
      workspaceId: "one",
      generation: 1,
      requestId: "context",
    }).context,
    schemaVersion,
  };
}

const source = "class Main { Helper helper; }";
const target = "class Helper {}";
const request: JavaNavigationRequest = {
  workspaceId: "one",
  generation: 1,
  requestId: "definition-1",
  kind: "definition",
  document: { path: "Main.java", text: source, version: 1 },
  position: { line: 0, character: 13 },
  includeDeclaration: true,
  limit: 1,
};
const location = {
  path: "Helper.java",
  range: { start: { line: 0, character: 6 }, end: { line: 0, character: 12 } },
};
function ready(query = request): Extract<JavaNavigationResult, { status: "ready" }> {
  return {
    workspaceId: query.workspaceId,
    generation: query.generation,
    requestId: query.requestId,
    kind: query.kind,
    documentPath: query.document.path,
    documentVersion: query.document.version,
    status: "ready",
    locations: [location],
    sourceFiles: [{ path: "Helper.java", text: target }],
    items: [],
    returned: 1,
    ...(query.editorOverlay
      ? {
          editorOverlay: {
            baseSnapshotHash: query.projectContext!.snapshotHash,
            providerSnapshotHash: "d".repeat(64),
            overlayHash: "e".repeat(64),
            documents: query.editorOverlay.documents.map((document) => ({
              path: document.path,
              version: document.version,
              contentSha256: "f".repeat(64),
            })),
          },
        }
      : {}),
    total: 1,
    truncated: false,
    complete: true,
    warningCount: 0,
    snapshotHash: "a".repeat(64),
    ...(query.projectContext
      ? {
          projectContext: {
            projectPath: query.projectContext.projectPath,
            contextHash: query.projectContext.contextHash,
            contextSchemaVersion:
              query.projectContext.contextSchemaVersion ?? "java-project-context-v1",
            platformIdentities: [...query.projectContext.platformIdentities],
          },
        }
      : {}),
    sourceHash: "b".repeat(64),
    indexGeneration: 3,
    provider: {
      name: "RefactorKit",
      version: "0.7.0",
      backend: "eclipse-jdt-3.44-bindings-v1",
      evidence: "compiler",
    },
  };
}
async function harness(
  getProjectContext?: Parameters<typeof useJavaNavigationController>[0]["getProjectContext"],
  supportsMixedJvmDraftReferences = false,
  supportsMixedJvmDraftDefinition = false,
  captureKotlinCompiler?: () => () => boolean,
  captureProjectBuildInputs?: () => () => boolean,
) {
  const store = createEditorStore();
  const disk = new Map([
    ["Main.java", source],
    ["Helper.java", target],
  ]);
  const filePort: EditorPort = {
    loadContent: vi.fn(async (path: string) => ({
      filePath: path,
      content: disk.get(path)!,
      language: "java",
    })),
    getOpenFiles: vi.fn(async () => store.getState().openFiles),
    saveContent: vi.fn(async (path: string, text: string) => {
      disk.set(path, text);
      return store.getState().openFiles;
    }),
    closeFile: vi.fn(async (path: string) =>
      store.getState().openFiles.filter((file) => file.filePath !== path),
    ),
  };
  const editor = new EditorViewModel(store.getState, filePort);
  await editor.openFile("Main.java");
  const port: JavaNavigationPort = {
    query: vi.fn(async (query) => ready(query)),
    cancel: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
  };
  const context = { workspaceId: "one" as string | null, generation: 1, isSwitching: false };
  const revealed = vi.fn();
  const onProjectContextRetired = vi.fn();
  const coordinator = new EditorOpenCoordinator(editor, store.getState);
  const navigate = vi.fn(
    async (item: typeof location, canReveal: (afterOpen: boolean) => boolean, expectedText?: string) => {
      if (!canReveal(false)) return false;
      if (expectedText === undefined) await coordinator.open(item.path);
      else await coordinator.open(item.path, expectedText, () => canReveal(false));
      if (coordinator.state.status !== "ready") return false;
      if (!canReveal(true)) return false;
      revealed(item);
      return true;
    },
  );
  const props = {
    port,
    loadSaved: async (path: string) => {
      const content = disk.get(path);
      if (content === undefined) throw new Error("File not found");
      return { filePath: path, content };
    },
    workspaceId: context.workspaceId,
    generation: context.generation,
    getContext: () => context,
    getEditorState: store.getState,
    getProjectContext,
    supportsMixedJvmDraftReferences,
    supportsMixedJvmDraftDefinition,
    captureKotlinCompiler,
    captureProjectBuildInputs,
    onProjectContextRetired,
    editor,
    navigate,
  };
  const hook = renderHook(useJavaNavigationController, { initialProps: props });
  async function query(value = request) {
    let response!: JavaNavigationResult;
    await act(async () => {
      response = await hook.result.current.navigation!.query(value);
    });
    return response;
  }
  return {
    store,
    disk,
    editor,
    filePort,
    port,
    context,
    props,
    hook,
    revealed,
    navigate,
    query,
    onProjectContextRetired,
  };
}

describe("Java navigation editor authority", () => {
  it.each(["canceled", "edited"] as const)("skips a queued saved-base read when Java navigation is %s", async (reason) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const blocker = matchesJvmDraftBases(async (path) => {
      await gate;
      return { filePath: path, content: "saved" };
    }, [{ path: "hold-1", savedBase: "saved" }, { path: "hold-2", savedBase: "saved" }]);
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
    const loadSaved = vi.fn(h.props.loadSaved);
    h.props.loadSaved = loadSaved;
    h.hook.rerender(h.props);
    const draft = `// draft\n${source}`;
    h.editor.updateContent("Main.java", draft);
    let pending!: Promise<JavaNavigationResult>;
    act(() => {
      pending = h.hook.result.current.navigation!.query({ ...request, document: { ...request.document, text: draft } });
      if (reason === "canceled") h.hook.result.current.navigation!.cancel(request.requestId);
      else h.editor.updateContent("Main.java", `${draft}\n// newer`);
    });
    let beforeRelease: JavaNavigationResult | "waiting" = "waiting";
    if (reason === "canceled") await act(async () => {
      beforeRelease = await Promise.race([pending, new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), 50))]);
    });
    let response!: JavaNavigationResult;
    await act(async () => {
      release();
      await blocker;
      response = await pending;
    });
    if (reason === "canceled") expect(beforeRelease).toMatchObject({ status: "refused" });
    expect(response).toMatchObject({ status: "refused" });
    if (reason === "edited") expect(response).toMatchObject({ message: expect.stringMatching(/Editor buffers changed/) });
    expect(loadSaved).not.toHaveBeenCalled();
    expect(h.port.query).not.toHaveBeenCalled();
    expect(h.disk.get("Main.java")).toBe(source);
  });

  it("retires queued reads when a request ID is reused without canceling the replacement", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const blocker = matchesJvmDraftBases(async (path) => {
      await gate;
      return { filePath: path, content: "saved" };
    }, [{ path: "hold-1", savedBase: "saved" }, { path: "hold-2", savedBase: "saved" }]);
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
    const loadSaved = vi.fn(h.props.loadSaved);
    h.props.loadSaved = loadSaved;
    h.hook.rerender(h.props);
    const draft = `// draft\n${source}`;
    h.editor.updateContent("Main.java", draft);
    let first!: Promise<JavaNavigationResult>;
    let replacement!: Promise<JavaNavigationResult>;
    act(() => {
      const current = { ...request, document: { ...request.document, text: draft } };
      first = h.hook.result.current.navigation!.query(current);
      replacement = h.hook.result.current.navigation!.query(current);
    });
    let beforeRelease: JavaNavigationResult | "waiting" = "waiting";
    await act(async () => {
      beforeRelease = await Promise.race([first, new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), 50))]);
    });
    let accepted!: JavaNavigationResult;
    await act(async () => {
      release();
      await blocker;
      accepted = await replacement;
    });
    expect(beforeRelease).toMatchObject({ status: "refused" });
    expect(accepted).toMatchObject({ status: "ready" });
    expect(loadSaved).toHaveBeenCalled();
    expect(h.port.query).toHaveBeenCalledOnce();
  });

  it("retires queued reads when the workspace changes", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const blocker = matchesJvmDraftBases(async (path) => {
      await gate;
      return { filePath: path, content: "saved" };
    }, [{ path: "hold-1", savedBase: "saved" }, { path: "hold-2", savedBase: "saved" }]);
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
    const loadSaved = vi.fn(h.props.loadSaved);
    h.props.loadSaved = loadSaved;
    h.hook.rerender(h.props);
    const draft = `// draft\n${source}`;
    h.editor.updateContent("Main.java", draft);
    let pending!: Promise<JavaNavigationResult>;
    act(() => {
      pending = h.hook.result.current.navigation!.query({ ...request, document: { ...request.document, text: draft } });
      h.context.workspaceId = "two";
      h.context.generation = 2;
      h.hook.rerender({ ...h.props, workspaceId: "two", generation: 2 });
    });
    let beforeRelease: JavaNavigationResult | "waiting" = "waiting";
    await act(async () => {
      beforeRelease = await Promise.race([pending, new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), 50))]);
      release();
      await blocker;
      await pending;
    });
    expect(beforeRelease).toMatchObject({ status: "refused" });
    expect(loadSaved).not.toHaveBeenCalled();
    expect(h.port.query).not.toHaveBeenCalled();
  });

  it("cancels a queued recheck when a reviewed Java result is dismissed", async () => {
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
    const draft = `// draft\n${source}`;
    h.editor.updateContent("Main.java", draft);
    expect(await h.query({ ...request, document: { ...request.document, text: draft } })).toMatchObject({ status: "ready" });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const blocker = matchesJvmDraftBases(async (path) => {
      await gate;
      return { filePath: path, content: "saved" };
    }, [{ path: "hold-1", savedBase: "saved" }, { path: "hold-2", savedBase: "saved" }]);
    let pending!: Promise<boolean>;
    act(() => {
      pending = h.hook.result.current.navigation!.openLocation!(request.requestId, location);
      h.hook.result.current.navigation!.cancel(request.requestId);
    });
    let beforeRelease: boolean | "waiting" = "waiting";
    await act(async () => {
      beforeRelease = await Promise.race([pending, new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), 50))]);
      release();
      await blocker;
      await pending;
    });
    expect(beforeRelease).toBe(false);
    expect(h.navigate).not.toHaveBeenCalled();
  });

  it.each(["definition", "references"] as const)("refuses Java %s while a project build file has a draft", async kind => {
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
    h.disk.set("build.gradle.kts", "plugins {}");
    await h.editor.openFile("build.gradle.kts");
    h.editor.updateContent("build.gradle.kts", 'plugins { java }');
    h.store.getState().setActiveFile("Main.java");

    expect(await h.query({ ...request, kind })).toMatchObject({
      status: "refused",
      message: "Save or discard the modified Maven or Gradle build files before using project navigation.",
    });
    expect(h.port.query).not.toHaveBeenCalled();
    expect(h.store.getState().contents["build.gradle.kts"]).toBe('plugins { java }');
    expect(h.disk.get("build.gradle.kts")).toBe("plugins {}");
  });

  it("revokes Java results after a build edit is discarded and the build tab is closed", async () => {
    let buildRevision = 0;
    const h = await harness(
      () => ({ settings: projectSettings, context: effectiveProject() }),
      false, false, undefined, () => {
        const revision = buildRevision;
        return () => revision === buildRevision;
      },
    );
    const unsubscribe = h.store.subscribe((next, before) => {
      if (jvmBuildInputsChanged(before, next, jvmProjectBuildInputMatcher(""))) buildRevision += 1;
    });
    try {
      expect(await h.query()).toMatchObject({ status: "ready" });
      let finish!: () => void;
      const waiting = new Promise<void>(resolve => { finish = resolve; });
      vi.mocked(h.port.query).mockImplementationOnce(async query => {
        await waiting;
        return ready(query);
      });
      let pending!: Promise<JavaNavigationResult>;
      act(() => {
        pending = h.hook.result.current.navigation!.query({ ...request, requestId: "while-editing-build" });
      });
      await waitFor(() => expect(h.port.query).toHaveBeenCalledTimes(2));
      h.disk.set("pom.xml", "<project/>");
      await h.editor.openFile("pom.xml");
      h.editor.updateContent("pom.xml", "<project><!-- draft --></project>");
      h.editor.updateContent("pom.xml", "<project/>");
      await h.editor.closeFile("pom.xml");
      expect(h.store.getState().tabs.map(tab => tab.filePath)).toEqual(["Main.java"]);
      finish();
      await act(async () => {
        expect(await pending).toMatchObject({ status: "refused" });
        expect(await h.hook.result.current.navigation!.openLocation(request.requestId, location)).toBe(false);
      });
      expect(h.navigate).not.toHaveBeenCalled();
      expect(await h.query({ ...request, requestId: "after-discard" })).toMatchObject({ status: "ready" });
    } finally {
      unsubscribe();
    }
  });

  it("revokes pending and previously reviewed JVM locations when the Kotlin compiler changes", async () => {
    const compiler = createKotlinReadQueue();
    const h = await harness(
      () => ({ settings: projectSettings, context: effectiveProject() }),
      false, false, compiler.captureCompiler,
    );
    expect(await h.query()).toMatchObject({ status: "ready" });
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => { finish = resolve; });
    vi.mocked(h.port.query).mockImplementationOnce(async query => {
      await waiting;
      return ready(query);
    });
    let pending!: Promise<JavaNavigationResult>;
    const delayed = { ...request, requestId: "delayed-jvm-navigation" };
    act(() => { pending = h.hook.result.current.navigation!.query(delayed); });
    await waitFor(() => expect(h.port.query).toHaveBeenCalledTimes(2));
    compiler.compilerChanged();
    finish();
    await act(async () => {
      expect(await pending).toMatchObject({ status: "refused" });
      expect(await h.hook.result.current.navigation!.openLocation(request.requestId, location)).toBe(false);
    });
    expect(h.navigate).not.toHaveBeenCalled();
    expect(await h.query({ ...request, requestId: "new-jvm-navigation" })).toMatchObject({ status: "ready" });
    await act(async () => {
      expect(await h.hook.result.current.navigation!.openLocation("new-jvm-navigation", location)).toBe(true);
    });
  });

  it("rejects Java-origin JVM usages across a build change even when identical project hashes return", async () => {
    const project = effectiveProject();
    let revision = 1;
    let synchronizationNotice: string | undefined;
    const h = await harness(() => ({
      settings: projectSettings,
      context: project,
      revision,
      synchronizationNotice,
    }));
    const usages = { ...request, kind: "references" as const, requestId: "reviewed-jvm-usages" };
    const kotlinLocation = { ...location, path: "Calls.kt" };
    const kotlinText = "fun call() = Helper()";
    const mixedResult = (query: JavaNavigationRequest) => ({
      ...ready(query),
      locations: [kotlinLocation],
      sourceFiles: [{ path: kotlinLocation.path, text: kotlinText }],
      complete: false,
    });
    h.disk.set(kotlinLocation.path, kotlinText);
    vi.mocked(h.port.query).mockImplementation(async query => mixedResult(query));
    expect(await h.query(usages)).toMatchObject({ status: "ready" });
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => { finish = resolve; });
    vi.mocked(h.port.query).mockImplementationOnce(async query => {
      await waiting;
      return mixedResult(query);
    });
    let pending!: Promise<JavaNavigationResult>;
    act(() => {
      pending = h.hook.result.current.navigation!.query({ ...usages, requestId: "pending-jvm-usages" });
    });
    await waitFor(() => expect(h.port.query).toHaveBeenCalledTimes(2));
    revision++;
    synchronizationNotice = "Project build inputs changed on disk.";
    expect(await h.query({ ...usages, requestId: "blocked-jvm-usages" })).toMatchObject({
      status: "refused",
      message: expect.stringMatching(/build inputs changed on disk.*Synchronize/),
    });
    expect(h.port.query).toHaveBeenCalledTimes(2);
    revision++;
    synchronizationNotice = undefined;
    await act(async () => {
      finish();
      expect(await pending).toMatchObject({ status: "refused" });
      expect(await h.hook.result.current.navigation!.openLocation(usages.requestId, kotlinLocation)).toBe(false);
    });
    expect(h.navigate).not.toHaveBeenCalled();
    expect(await h.query({ ...usages, requestId: "synchronized-jvm-usages" })).toMatchObject({ status: "ready" });
    await act(async () => {
      expect(await h.hook.result.current.navigation!.openLocation("synchronized-jvm-usages", kotlinLocation)).toBe(true);
    });
  });

  it("carries selected project SDK repository profiles and provider identities into navigation", async () => {
    const selected = { settings: projectSettings, context: effectiveProject() };
    const h = await harness(() => selected);
    expect(await h.query()).toMatchObject({
      status: "ready",
      projectContext: { contextHash: "b".repeat(64) },
    });
    expect(h.port.query).toHaveBeenCalledWith(
      expect.objectContaining({
        projectContext: {
          ...projectSettings,
          contextSchemaVersion: "java-project-context-v1",
          snapshotHash: "a".repeat(64),
          contextHash: "b".repeat(64),
          platformIdentities: ["c".repeat(64)],
        },
      }),
    );
    selected.settings = { ...projectSettings, activeMavenProfiles: ["other"] };
    await act(async () =>
      expect(
        await h.hook.result.current.navigation!.openLocation(request.requestId, location),
      ).toBe(false),
    );
    expect(h.revealed).not.toHaveBeenCalled();
  });

  it.each([false, true])("offers Kotlin settings only for a current Java request (stale: %s)", async stale => {
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
    let complete!: (result: JavaNavigationResult) => void;
    vi.mocked(h.port.query).mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    let pending!: Promise<JavaNavigationResult>;
    act(() => { pending = h.hook.result.current.navigation!.query(request); });
    await waitFor(() => expect(h.port.query).toHaveBeenCalledOnce());
    if (stale) act(() => h.editor.updateContent("Main.java", `${source}\n// editor changed`));
    const message = "Configure the Kotlin compiler for navigation.";
    await act(async () => {
      complete({
        ...javaNavigationRefusal(request, "unavailable", message),
        status: "unavailable",
        message,
        refusalCode: "kotlin.compilerSettingsRequired",
      });
      await pending;
    });
    expect(h.hook.result.current.needsKotlinCompilerSettings).toBe(!stale);
    expect(h.hook.result.current.message).toBe(stale
      ? "Editor buffers changed during Java navigation; retry from the current cursor." : message);
    expect(h.revealed).not.toHaveBeenCalled();
    expect(h.onProjectContextRetired).not.toHaveBeenCalled();
  });

  it("retires the selected project context when the native bridge reports that its session was discarded", async () => {
    const message =
      "RefactorKit could not complete Java navigation. The project session was retired; synchronize the Java project and retry.";
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
    vi.mocked(h.port.query).mockResolvedValueOnce({
      ...javaNavigationRefusal(request, "refused", message),
      status: "refused",
      message,
      projectContextRetired: true,
    });

    await expect(h.query()).resolves.toMatchObject({
      status: "refused",
      projectContextRetired: true,
    });

    expect(h.onProjectContextRetired).toHaveBeenCalledOnce();
    expect(h.onProjectContextRetired).toHaveBeenCalledWith(message);
    expect(h.hook.result.current.message).toBe(message);
  });
  it("retires the selected project context even if an editor buffer changes while the failed query is pending", async () => {
    const message = "The selected project session was retired; synchronize again.";
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
    let complete!: (result: JavaNavigationResult) => void;
    vi.mocked(h.port.query).mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );

    let pending!: Promise<JavaNavigationResult>;
    act(() => {
      pending = h.hook.result.current.navigation!.query(request);
    });
    await waitFor(() => expect(h.port.query).toHaveBeenCalledOnce());
    act(() => h.editor.updateContent("Main.java", `${source}\n// concurrent edit`));

    let response!: JavaNavigationResult;
    await act(async () => {
      complete({
        ...javaNavigationRefusal(request, "refused", message),
        status: "refused",
        message,
        projectContextRetired: true,
      });
      response = await pending;
    });

    expect(response).toMatchObject({ status: "refused", projectContextRetired: true });
    expect(h.onProjectContextRetired).toHaveBeenCalledOnce();
    expect(h.onProjectContextRetired).toHaveBeenCalledWith(message);
  });

  it.each(["same session", "unavailable session", "resynchronized", "uncorrelated reply"] as const)(
    "applies retirement from a cancelled query only to its selected session (%s)",
    async (outcome) => {
      const message = "The selected project session was retired; synchronize again.";
      const context = effectiveProject();
      let revision = 1;
      const h = await harness(() => ({ settings: projectSettings, context, revision }));
      let complete!: (result: JavaNavigationResult) => void;
      vi.mocked(h.port.query).mockImplementationOnce(() =>
        new Promise((resolve) => { complete = resolve; }),
      );
      let pending!: Promise<JavaNavigationResult>;
      act(() => { pending = h.hook.result.current.navigation!.query(request); });
      await waitFor(() => expect(h.port.query).toHaveBeenCalledOnce());
      act(() => h.hook.result.current.navigation!.cancel(request.requestId));
      if (outcome === "resynchronized") revision += 1;

      await act(async () => {
        complete({
          ...javaNavigationRefusal(request, "refused", message),
          ...(outcome === "uncorrelated reply" ? { requestId: "another-request" } : {}),
          status: outcome === "unavailable session" ? "unavailable" : "refused",
          message,
          projectContextRetired: true,
        });
        expect(await pending).toMatchObject({ status: "refused" });
      });

      const retiresContext = outcome === "same session" || outcome === "unavailable session";
      expect(h.onProjectContextRetired).toHaveBeenCalledTimes(retiresContext ? 1 : 0);
      expect(h.hook.result.current.message).toBeNull();
      expect(h.navigate).not.toHaveBeenCalled();
    },
  );
  it("carries a v2 project-context schema into native Java navigation", async () => {
    const selected = {
      settings: projectSettings,
      context: effectiveProject("java-project-context-v2"),
    };
    const h = await harness(() => selected);
    expect(await h.query()).toMatchObject({
      status: "ready",
      projectContext: { contextSchemaVersion: "java-project-context-v2" },
    });
    expect(h.port.query).toHaveBeenCalledWith(
      expect.objectContaining({
        projectContext: expect.objectContaining({
          contextSchemaVersion: "java-project-context-v2",
        }),
      }),
    );
  });
  it.each(["partial", "unavailable", "outside"])(
    "refuses %s selected project context before calling the provider",
    async (kind) => {
      const selected = {
        settings:
          kind === "outside" ? { ...projectSettings, projectPath: "maven" } : projectSettings,
        context:
          kind === "unavailable"
            ? null
            : {
                ...effectiveProject(),
                status: kind === "partial" ? ("partial" as const) : ("available" as const),
              },
      };
      const h = await harness(() => selected);
      expect(await h.query()).toMatchObject({ status: "refused" });
      expect(h.port.query).not.toHaveBeenCalled();
      expect(h.store.getState().contents["Main.java"]).toBe(source);
    },
  );
  it("rejects missing SDK attestation and a context replaced during a delayed query", async () => {
    const selected = { settings: projectSettings, context: effectiveProject() };
    const h = await harness(() => selected);
    vi.mocked(h.port.query).mockResolvedValueOnce(ready());
    expect(await h.query()).toMatchObject({ status: "refused" });
    let finish!: () => void;
    vi.mocked(h.port.query).mockImplementationOnce(async (value) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return ready(value);
    });
    let pending!: Promise<JavaNavigationResult>;
    await act(async () => {
      pending = h.hook.result.current.navigation!.query(request);
    });
    selected.context = { ...selected.context, contextHash: "d".repeat(64) };
    await act(async () => {
      finish();
      expect(await pending).toMatchObject({ status: "refused" });
    });
    expect(h.revealed).not.toHaveBeenCalled();
  });
  it("opens a verified saved target through the real editor without saving any source", async () => {
    const h = await harness();
    expect(await h.query()).toMatchObject({ status: "ready" });
    await act(async () =>
      expect(
        await h.hook.result.current.navigation!.openLocation(request.requestId, location),
      ).toBe(true),
    );
    expect(h.revealed).toHaveBeenCalledWith(location);
    expect(h.store.getState().contents["Helper.java"]).toBe(target);
    expect(h.filePort.saveContent).not.toHaveBeenCalled();
    h.hook.unmount();
    expect(h.port.stop).toHaveBeenCalledWith({ workspaceId: "one", generation: 1 });
  });

  it("refuses a dirty companion buffer before contacting RefactorKit", async () => {
    const h = await harness();
    await h.editor.openFile("Helper.java");
    h.editor.updateContent("Helper.java", "companion draft");
    expect(await h.query()).toMatchObject({ status: "refused" });
    expect(h.port.query).not.toHaveBeenCalled();
    expect(h.store.getState().contents["Helper.java"]).toBe("companion draft");
  });

  it("navigates with captured dirty Java companions under SDK authority without saving them", async () => {
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
    await h.editor.openFile("Helper.java");
    const draft = "// editor draft\n" + target;
    h.editor.updateContent("Helper.java", draft);
    vi.mocked(h.port.query).mockImplementation(async (query) => ({
      ...ready(query),
      sourceFiles: [{ path: "Helper.java", text: draft }],
    }));
    const result = await h.query();
    expect(result.status).toBe("ready");
    const sent = vi.mocked(h.port.query).mock.calls[0][0];
    expect(sent.editorOverlay?.documents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "Main.java", text: source }),
        expect.objectContaining({ path: "Helper.java", text: draft }),
      ]),
    );
    await act(async () =>
      expect(
        await h.hook.result.current.navigation!.openLocation(request.requestId, location),
      ).toBe(true),
    );
    expect(h.store.getState().contents["Helper.java"]).toBe(draft);
    expect(h.filePort.saveContent).not.toHaveBeenCalled();
  });

  it.each(["typeDefinition", "typeHierarchy", "callHierarchy", "implementations"] as const)(
    "refuses to open a %s result after the saved base of another captured draft changes",
    async (kind) => {
      const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
      const peer = "Peer.java";
      const saved = "class Peer {}";
      const draft = "class Peer { Helper helper; }";
      h.disk.set(peer, saved);
      await h.editor.openFile(peer);
      act(() => h.editor.updateContent(peer, draft));
      expect(await h.query({ ...request, kind })).toMatchObject({ status: "ready" });
      h.disk.set(peer, "class Peer { int external; }");

      await act(async () => {
        expect(await h.hook.result.current.navigation!.openLocation(request.requestId, location))
          .toBe(false);
      });
      expect(h.navigate).not.toHaveBeenCalled();
      expect(h.store.getState().contents[peer]).toBe(draft);
      expect(h.disk.get(peer)).toBe("class Peer { int external; }");
      expect(h.filePort.saveContent).not.toHaveBeenCalled();
    },
  );

  it("opens saved Kotlin references only while both captured Java buffers are current", async () => {
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
    const kotlin = "val result = Answer.score(1)";
    const kotlinUsage = {
      path: "Calls.kt",
      range: { start: { line: 0, character: 20 }, end: { line: 0, character: 25 } },
    };
    h.disk.set(kotlinUsage.path, kotlin);
    await h.editor.openFile("Helper.java");
    const callerDraft = "// caller draft\n" + source;
    h.editor.updateContent("Main.java", callerDraft);
    h.editor.updateContent("Helper.java", "// first peer\n" + target);
    vi.mocked(h.port.query).mockImplementation(async query => ({
      ...ready(query),
      complete: false,
      locations: [kotlinUsage],
      sourceFiles: [{ path: kotlinUsage.path, text: kotlin }],
    }));
    const references: JavaNavigationRequest = {
      ...request,
      requestId: "first-draft-refs",
      kind: "references",
      document: { ...request.document, text: callerDraft },
    };
    expect(await h.query(references)).toMatchObject({ status: "ready", complete: false });
    h.editor.updateContent("Helper.java", "// second peer\n" + target);
    const open = (id: string) => h.hook.result.current.navigation!.openLocation(id, kotlinUsage);
    await act(async () => expect(await open(references.requestId)).toBe(false));
    expect(h.revealed).not.toHaveBeenCalled();

    const refreshed = { ...references, requestId: "second-draft-refs" };
    expect(await h.query(refreshed)).toMatchObject({ status: "ready", complete: false });
    await act(async () => expect(await open(refreshed.requestId)).toBe(true));
    expect(h.revealed).toHaveBeenCalledExactlyOnceWith(kotlinUsage);
    expect(h.store.getState().contents["Main.java"]).toBe(callerDraft);
    expect(h.filePort.saveContent).not.toHaveBeenCalled();
  });

  it.each([
    { supported: true, dirtyJava: true },
    { supported: true, dirtyJava: false },
    { supported: false, dirtyJava: true },
  ])("checks mixed JVM capability ($supported) with dirty Java ($dirtyJava)", async ({ supported, dirtyJava }) => {
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }), supported);
    const path = "Calls.kt";
    const saved = "val answer = Answer.score(1)";
    const draft = "// Unsaved\n" + saved;
    const usage = { path, range: {
      start: { line: 1, character: 20 }, end: { line: 1, character: 25 },
    } };
    h.disk.set(path, saved);
    await h.editor.openFile(path);
    await h.editor.openFile("Helper.java");
    h.editor.updateContent(path, draft);
    const javaText = dirtyJava ? "// Unsaved Java\n" + source : source;
    if (dirtyJava) h.editor.updateContent("Main.java", javaText);
    vi.mocked(h.port.query).mockImplementation(async query => ({
      ...ready(query), complete: false, sameModuleMixedDraftCallersAnalyzed: true,
      locations: [usage], sourceFiles: [{ path, text: h.store.getState().contents[path] }],
    }));
    const references: JavaNavigationRequest = {
      ...request, kind: "references", document: { ...request.document, text: javaText },
    };
    const result = await h.query(references);
    if (!supported) {
      expect(result.status).toBe("refused");
      expect(h.port.query).not.toHaveBeenCalled();
      return;
    }
    expect(result).toMatchObject({ status: "ready", complete: false, sameModuleMixedDraftCallersAnalyzed: true });
    expect(vi.mocked(h.port.query).mock.calls[0][0].editorOverlay?.documents).toEqual([
      expect.objectContaining({ path: "Main.java", text: javaText }),
      expect.objectContaining({ path, text: draft }),
    ]);
    const open = () => h.hook.result.current.navigation!.openLocation(references.requestId, usage);
    await act(async () => expect(await open()).toBe(true));
    h.editor.updateContent(path, draft.replace("score(1)", 'score("new")'));
    await act(async () => expect(await open()).toBe(false));
    expect(h.revealed).toHaveBeenCalledExactlyOnceWith(usage);
    expect(h.disk.get(path)).toBe(saved);
    expect(h.filePort.saveContent).not.toHaveBeenCalled();
  });

  it.each(["definition", "references"] as const)("checks the saved base of a Kotlin draft used by Java %s", async kind => {
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }), true, true);
    const path = "Answer.kt";
    const saved = "fun answer() = 1";
    const draft = "\n" + saved;
    const changed = "fun answer() = 2";
    const destination = {
      path, range: { start: { line: 1, character: 4 }, end: { line: 1, character: 10 } },
    };
    h.disk.set(path, saved);
    await h.editor.openFile(path);
    h.editor.updateContent(path, draft);
    const query = { ...request, kind };
    const response = (sent: JavaNavigationRequest) => ({
      ...ready(sent), locations: [destination], sourceFiles: [{ path, text: draft }],
    });
    const run = vi.mocked(h.port.query);
    run.mockImplementation(async sent => response(sent));
    h.disk.set(path, changed);
    expect(await h.query(query)).toMatchObject({ status: "refused" });
    expect(run).not.toHaveBeenCalled();

    h.disk.set(path, saved);
    run.mockImplementationOnce(async sent => {
      h.disk.set(path, changed);
      return response(sent);
    });
    expect(await h.query(query)).toMatchObject({ status: "refused" });
    expect(run).toHaveBeenCalledOnce();

    h.disk.set(path, saved);
    expect(await h.query(query)).toMatchObject({ status: "ready", locations: [destination] });
    h.disk.set(path, changed);
    const open = () => h.hook.result.current.navigation!.openLocation(query.requestId, destination);
    await act(async () => expect(await open()).toBe(false));
    expect(h.hook.result.current.message).toMatch(/saved file used by Java navigation changed/);
    expect(h.navigate).not.toHaveBeenCalled();
    expect(h.disk.get(path)).toBe(changed);
    expect(h.store.getState().contents[path]).toBe(draft);

    h.disk.set(path, saved);
    await act(async () => expect(await open()).toBe(false));
    expect(await h.query(query)).toMatchObject({ status: "ready", locations: [destination] });
    await act(async () => expect(await open()).toBe(true));
    expect(h.revealed).toHaveBeenCalledExactlyOnceWith(destination);
    expect(h.filePort.saveContent).not.toHaveBeenCalled();
  });

  it("does not reveal a saved Kotlin definition after its file changes on disk", async () => {
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
    const path = "Answer.kt";
    const saved = "fun answer() = 1";
    const destination = { ...location, path };
    h.disk.set(path, saved);
    await h.editor.openFile(path);
    vi.mocked(h.port.query).mockImplementation(async sent => ({
      ...ready(sent), locations: [destination], sourceFiles: [{ path, text: saved }],
    }));
    expect(await h.query()).toMatchObject({ status: "ready" });
    h.disk.set(path, "\n" + saved);
    await act(async () =>
      expect(await h.hook.result.current.navigation!.openLocation(request.requestId, destination)).toBe(false),
    );
    expect(h.navigate).not.toHaveBeenCalled();
    expect(h.store.getState().contents[path]).toBe(saved);
  });

  it.each(["definition", "references"] as const)("keeps the Java editor when a Kotlin %s target changes during opening", async kind => {
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
    const path = "Answer.kt";
    const saved = "fun answer() = 1";
    const changed = "\n" + saved;
    const destination = { ...location, path };
    const query = { ...request, kind };
    h.disk.set(path, saved);
    vi.mocked(h.port.query).mockImplementation(async sent => ({
      ...ready(sent), locations: [destination], sourceFiles: [{ path, text: saved }],
    }));
    expect(await h.query(query)).toMatchObject({ status: "ready" });
    vi.mocked(h.filePort.loadContent).mockImplementationOnce(async () => {
      h.disk.set(path, changed);
      return { filePath: path, content: changed, language: "kotlin" };
    });
    const open = () => h.hook.result.current.navigation!.openLocation(query.requestId, destination);
    await act(async () => expect(await open()).toBe(false));
    expect(h.store.getState().activeFilePath).toBe("Main.java");
    expect(h.store.getState().contents[path]).toBeUndefined();
    expect(h.disk.get(path)).toBe(changed);
    expect(h.revealed).not.toHaveBeenCalled();

    h.disk.set(path, saved);
    expect(await h.query(query)).toMatchObject({ status: "ready" });
    await act(async () => expect(await open()).toBe(true));
    expect(h.store.getState().activeFilePath).toBe(path);
    expect(h.revealed).toHaveBeenCalledExactlyOnceWith(destination);
  });

  it("keeps the current query notice when an earlier preview fails to open", async () => {
    const h = await harness();
    expect(await h.query()).toMatchObject({ status: "ready" });
    let finishRead!: () => void;
    const blockedRead = new Promise<void>(resolve => { finishRead = resolve; });
    vi.mocked(h.filePort.loadContent).mockImplementationOnce(async path => {
      await blockedRead;
      return { filePath: path, content: "class Changed {}", language: "java" };
    });
    let opened!: Promise<boolean>;
    await act(async () => {
      opened = h.hook.result.current.navigation!.openLocation(request.requestId, location);
    });
    expect(h.filePort.loadContent).toHaveBeenLastCalledWith(location.path);

    const next = { ...request, kind: "references" as const, requestId: "next-references" };
    const refusal = "Save all editor buffers and wait for file operations before Java binding navigation.";
    expect(await h.query(next)).toMatchObject({ status: "refused", message: refusal });
    expect(h.port.query).toHaveBeenCalledOnce();

    await act(async () => {
      finishRead();
      expect(await opened).toBe(false);
    });
    expect(h.hook.result.current.message).toBe(refusal);
    expect(h.store.getState().activeFilePath).toBe("Main.java");
    expect(h.revealed).not.toHaveBeenCalled();
  });

  it.each([true, false])("opens only attested Kotlin definitions while dispatching F12 (%s)", async supported => {
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }), false, supported);
    const path = "Answer.kt";
    const saved = "fun answer(): Int = 1\n";
    const draft = "\n" + saved;
    const destination = {
      path, range: { start: { line: 1, character: 4 }, end: { line: 1, character: 10 } },
    };
    h.disk.set(path, saved);
    await h.editor.openFile(path);
    h.editor.updateContent(path, draft);
    vi.mocked(h.port.query).mockImplementationOnce(async query => ({
      ...ready(query), locations: [destination], sourceFiles: [{ path, text: draft }],
    }));
    const result = await h.query();
    const sent = vi.mocked(h.port.query).mock.calls[0][0];
    if (supported) {
      expect(sent.editorOverlay?.documents.map(document => document.path)).toEqual(["Main.java", path]);
      expect(result).toMatchObject({ status: "ready", locations: [destination] });
      const open = () => h.hook.result.current.navigation!.openLocation(request.requestId, destination);
      await act(async () => expect(await open()).toBe(true));
      h.editor.updateContent(path, "\n" + draft);
      await act(async () => expect(await open()).toBe(false));
      expect(h.revealed).toHaveBeenCalledExactlyOnceWith(destination);
    } else {
      expect(sent.editorOverlay).toBeUndefined();
      expect(result.status).toBe("refused");
      expect(await h.query()).toMatchObject({ status: "ready", locations: [location] });
    }
    expect(h.disk.get(path)).toBe(saved);
    expect(h.filePort.saveContent).not.toHaveBeenCalled();
  });

  it("preserves a non-Java draft while navigating saved Java under SDK authority", async () => {
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
    h.disk.set("notes.txt", "saved notes");
    await h.editor.openFile("notes.txt");
    h.editor.updateContent("notes.txt", "unrelated draft");
    expect(await h.query()).toMatchObject({ status: "ready" });
    expect(vi.mocked(h.port.query).mock.calls[0][0].editorOverlay).toBeUndefined();
    await act(async () =>
      expect(
        await h.hook.result.current.navigation!.openLocation(request.requestId, location),
      ).toBe(true),
    );
    expect(h.store.getState().contents["notes.txt"]).toBe("unrelated draft");
    expect(h.disk.get("notes.txt")).toBe("saved notes");
    expect(h.filePort.saveContent).not.toHaveBeenCalled();
  });

  it("revokes a saved Java result when the captured non-Java draft changes", async () => {
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
    h.disk.set("notes.txt", "saved notes");
    await h.editor.openFile("notes.txt");
    h.editor.updateContent("notes.txt", "unrelated draft");
    expect(await h.query()).toMatchObject({ status: "ready" });
    h.editor.updateContent("notes.txt", "changed draft");
    await act(async () =>
      expect(
        await h.hook.result.current.navigation!.openLocation(request.requestId, location),
      ).toBe(false),
    );
    expect(h.revealed).not.toHaveBeenCalled();
    expect(h.store.getState().contents["notes.txt"]).toBe("changed draft");
    expect(h.disk.get("notes.txt")).toBe("saved notes");
    expect(h.filePort.saveContent).not.toHaveBeenCalled();
  });

  it("revokes SDK overlay results when another Java draft changes and returns to identical text", async () => {
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
    await h.editor.openFile("Helper.java");
    h.editor.updateContent("Helper.java", "// editor draft\n" + target);
    let resolve!: (result: JavaNavigationResult) => void;
    const pending = {
      promise: new Promise<JavaNavigationResult>((complete) => {
        resolve = complete;
      }),
      resolve: (result: JavaNavigationResult) => resolve(result),
    };
    vi.mocked(h.port.query).mockImplementationOnce(() => pending.promise);
    let result!: Promise<JavaNavigationResult>;
    await act(async () => {
      result = h.hook.result.current.navigation!.query(request);
    });
    const sent = vi.mocked(h.port.query).mock.calls[0][0];
    h.editor.updateContent("Helper.java", "changed again");
    h.editor.updateContent("Helper.java", "// editor draft\n" + target);
    await act(async () => {
      pending.resolve(ready(sent));
      expect((await result).status).toBe("refused");
    });
    expect(h.revealed).not.toHaveBeenCalled();
  });

  it("rejects an SDK dirty query result without immutable-buffer attestation", async () => {
    const h = await harness(() => ({ settings: projectSettings, context: effectiveProject() }));
    h.editor.updateContent("Main.java", "// editor draft\n" + source);
    vi.mocked(h.port.query).mockImplementation(async (query) => {
      const result = ready(query);
      delete result.editorOverlay;
      return result;
    });
    expect(
      (
        await h.query({
          ...request,
          document: { ...request.document, text: "// editor draft\n" + source },
        })
      ).status,
    ).toBe("refused");
    expect(h.filePort.saveContent).not.toHaveBeenCalled();
  });

  it.each(["ready", "failure"])(
    "revokes a cancelled query before a delayed %s response",
    async (outcome) => {
      const h = await harness();
      let finish!: () => void;
      vi.mocked(h.port.query).mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        if (outcome === "failure") throw new Error("late provider failure");
        return ready();
      });
      let operation!: Promise<JavaNavigationResult>;
      act(() => {
        operation = h.hook.result.current.navigation!.query(request);
      });
      expect(h.hook.result.current.message).toContain("Resolving");
      act(() => {
        h.hook.result.current.navigation!.cancel(request.requestId);
      });
      expect(h.port.cancel).toHaveBeenCalledWith(request.requestId);
      expect(h.hook.result.current.message).toBeNull();
      await act(async () => {
        finish();
        expect(await operation).toMatchObject({ status: "refused" });
      });
      expect(h.hook.result.current.message).toBeNull();
      expect(
        await h.hook.result.current.navigation!.openLocation(request.requestId, location),
      ).toBe(false);
      expect(h.navigate).not.toHaveBeenCalled();
      expect(h.port.stop).not.toHaveBeenCalled();
    },
  );

  it("keeps the current query status when an older request finishes or is cancelled", async () => {
    const h = await harness();
    let finish!: () => void;
    vi.mocked(h.port.query).mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return ready();
    });
    let older!: Promise<JavaNavigationResult>;
    act(() => {
      older = h.hook.result.current.navigation!.query(request);
    });
    const next = { ...request, requestId: "next" };
    vi.mocked(h.port.query).mockResolvedValueOnce(
      javaNavigationRefusal(next, "unavailable", "Install the provider."),
    );
    await h.query(next);
    await act(async () => {
      finish();
      await older;
    });
    expect(h.hook.result.current.message).toBe("Install the provider.");
    act(() => {
      h.hook.result.current.navigation!.cancel(request.requestId);
    });
    expect(h.hook.result.current.message).toBe("Install the provider.");
    expect(await h.hook.result.current.navigation!.openLocation(request.requestId, location)).toBe(
      false,
    );
  });

  it.each(["edit-save", "close-reopen", "workspace"])(
    "rejects a delayed query after %s",
    async (change) => {
      const h = await harness();
      let resolve!: (value: JavaNavigationResult) => void;
      vi.mocked(h.port.query).mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      );
      let pending!: Promise<JavaNavigationResult>;
      act(() => {
        pending = h.hook.result.current.navigation!.query(request);
      });
      if (change === "edit-save") {
        h.editor.updateContent("Main.java", "changed");
        h.editor.updateContent("Main.java", source);
        await h.editor.saveFile("Main.java");
      } else if (change === "close-reopen") {
        await h.editor.closeFile("Main.java");
        await h.editor.openFile("Main.java");
      } else {
        h.context.generation = 2;
        h.hook.rerender({ ...h.props, generation: 2 });
      }
      let response!: JavaNavigationResult;
      await act(async () => {
        resolve(ready());
        response = await pending;
      });
      expect(response.status).toBe("refused");
      await act(async () =>
        expect(
          await h.hook.result.current.navigation!.openLocation(request.requestId, location),
        ).toBe(false),
      );
      expect(h.revealed).not.toHaveBeenCalled();
    },
  );

  it.each(["changed disk target", "source edit and save", "workspace switch", "cancellation"])(
    "keeps the Java editor while opening after %s",
    async (change) => {
      const h = await harness();
      await h.query();
      vi.mocked(h.filePort.loadContent).mockImplementationOnce(async (path) => {
        if (change === "changed disk target") h.disk.set(path, "class Changed {} ");
        else if (change === "source edit and save") {
          h.editor.updateContent("Main.java", "temporary change");
          h.editor.updateContent("Main.java", source);
          await h.editor.saveFile("Main.java");
        } else if (change === "cancellation")
          h.hook.result.current.navigation!.cancel(request.requestId);
        else h.context.generation = 2;
        return { filePath: path, content: h.disk.get(path)!, language: "java" };
      });
      await act(async () =>
        expect(
          await h.hook.result.current.navigation!.openLocation(request.requestId, location),
        ).toBe(false),
      );
      expect(h.revealed).not.toHaveBeenCalled();
      expect(h.store.getState().activeFilePath).toBe("Main.java");
      expect(h.store.getState().contents["Helper.java"]).toBeUndefined();
    },
  );

  it("preserves dirty target edits and rejects a result from another request", async () => {
    const h = await harness();
    await h.query();
    await h.editor.openFile("Helper.java");
    h.editor.updateContent("Helper.java", "unsaved target");
    await act(async () =>
      expect(
        await h.hook.result.current.navigation!.openLocation(request.requestId, location),
      ).toBe(false),
    );
    expect(h.navigate).not.toHaveBeenCalled();
    expect(h.store.getState().contents["Helper.java"]).toBe("unsaved target");
    h.editor.updateContent("Helper.java", target);
    await h.editor.saveFile("Helper.java");
    vi.mocked(h.port.query).mockResolvedValueOnce({ ...ready(), requestId: "another" });
    expect(await h.query()).toMatchObject({ status: "refused" });
  });

  it("reports unavailable providers and partial references without fabricated locations", async () => {
    const h = await harness();
    vi.mocked(h.port.query).mockResolvedValueOnce(
      javaNavigationRefusal(request, "unavailable", "Install RefactorKit."),
    );
    expect(await h.query()).toMatchObject({ status: "unavailable" });
    expect(h.hook.result.current.message).toBe("Install RefactorKit.");
    vi.mocked(h.port.query).mockRejectedValueOnce(new Error("provider failure"));
    expect(await h.query()).toMatchObject({ status: "refused" });
    const refs = { ...request, requestId: "references-1", kind: "references" as const };
    vi.mocked(h.port.query).mockResolvedValueOnce({ ...ready(refs), total: 2, truncated: true });
    expect(await h.query(refs)).toMatchObject({ status: "ready", complete: true, truncated: true });
    expect(h.hook.result.current.message).toContain("1 of 2 references");
    expect(h.filePort.saveContent).not.toHaveBeenCalled();
  });

  it("records a bounded provider rejection cause only in opt-in diagnostics", async () => {
    const h = await harness();
    const previousEnabled = document.body.getAttribute("data-native-java-navigation-diagnostics");
    const previousHistory = document.body.getAttribute("data-java-navigation-lifecycle-history");
    document.body.setAttribute("data-native-java-navigation-diagnostics", "");
    vi.mocked(h.port.query).mockRejectedValueOnce(new Error("adapter normalization failed"));

    try {
      expect(await h.query()).toMatchObject({ status: "refused" });
      expect(h.hook.result.current.message).toBe(
        "The RefactorKit Java navigation provider is unavailable or returned invalid evidence.",
      );
      const history = JSON.parse(
        document.body.getAttribute("data-java-navigation-lifecycle-history") ?? "[]",
      ) as Array<Record<string, unknown>>;
      expect(history.at(-1)).toMatchObject({
        event: "port-query-rejected",
        error: "Error: adapter normalization failed",
      });
    } finally {
      if (previousEnabled === null)
        document.body.removeAttribute("data-native-java-navigation-diagnostics");
      else document.body.setAttribute("data-native-java-navigation-diagnostics", previousEnabled);
      if (previousHistory === null)
        document.body.removeAttribute("data-java-navigation-lifecycle-history");
      else document.body.setAttribute("data-java-navigation-lifecycle-history", previousHistory);
    }
  });
});
