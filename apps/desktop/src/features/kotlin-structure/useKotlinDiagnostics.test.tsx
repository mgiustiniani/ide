import { act, renderHook, waitFor } from "@testing-library/react";
import type { KotlinDraftDiagnosticsResult } from "@ide/contracts";
import { expect, it, vi } from "vitest";
import { useKotlinDiagnostics } from "./useKotlinDiagnostics";
import { kotlinBuildDraftMessage } from "./kotlinDraftOverlay";
import { matchesJvmDraftBases } from "../editor/savedSource";

it.each([false, true])("withdraws Gradle script diagnostics without the syntax scope attestation (draft %s)", async draft => {
  const document = {
    path: "build.gradle.kts", text: "unknownBuildDslMethod()", savedBase: "unknownBuildDslMethod()",
    lifetime: Symbol(), version: 1, bufferDirty: draft, dirty: draft, canCheckDraft: draft,
    companions: [],
  };
  let includeScope = true;
  const result = ({ requestId, path }: { requestId: string; path: string }) => ({
    requestId, path, diagnostics: [],
    ...(includeScope ? { analysisMode: "syntax-only" as const } : {}),
  });
  const settings = { projectPath: "", sdkHome: "/jdk", mavenRepository: "",
    activeMavenProfiles: [], inactiveMavenProfiles: [] };
  const hook = renderHook(() => useKotlinDiagnostics({
    document, workspaceId: "workspace", generation: 1, compilerRevision: 0,
    draftAvailable: false, draftScriptAvailable: true, savedScriptAvailable: true,
    settings, getCurrentDocument: () => document, isWorkspaceCurrent: () => true,
    loadSaved: async filePath => ({ filePath, content: document.savedBase }),
    read: async request => ({ ...result(request), otherDiagnostics: 0 }),
    readDraft: async (request, capture) => ({
      ...result(request), kind: "diagnostics", version: capture.version, total: 0, truncated: false,
    }),
  }));
  await act(() => hook.result.current.check());
  expect(hook.result.current.results).toHaveLength(1);
  expect(hook.result.current.message).toBe(draft ? "No syntax diagnostics for this Gradle script draft."
    : "No syntax diagnostics for this saved Gradle script.");

  includeScope = false;
  await act(() => hook.result.current.check());
  expect(hook.result.current.results).toEqual([]);
  expect(hook.result.current.unavailableReason).toBe("RefactorKit returned diagnostics for a different kind of Kotlin check.");
});

it("cancels a queued companion check when Kotlin diagnostics is closed", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const blocker = matchesJvmDraftBases(async (path) => {
    await gate;
    return { filePath: path, content: "saved" };
  }, [{ path: "hold-1", savedBase: "saved" }, { path: "hold-2", savedBase: "saved" }]);
  const document = {
    path: "Probe.kt", text: "val value = 2", savedBase: "val value = 1", lifetime: Symbol(), version: 2,
    bufferDirty: true, dirty: true, canCheckDraft: true, diskChanged: false,
    companions: [{ path: "Peer.java", text: "class Peer {}", savedBase: "class Peer {}", lifetime: Symbol(), version: 1 }],
  };
  const loadSaved = vi.fn(async (path: string) => ({ filePath: path, content: document.savedBase }));
  const readDraft = vi.fn();
  const settings = { projectPath: ".", sdkHome: "/jdk", mavenRepository: "",
    activeMavenProfiles: [], inactiveMavenProfiles: [] };
  const hook = renderHook(() => useKotlinDiagnostics({
    document, workspaceId: "workspace", generation: 1, compilerRevision: 0, draftAvailable: true,
    settings, getCurrentDocument: () => document, isWorkspaceCurrent: () => true,
    loadSaved, read: vi.fn(), readDraft,
  }));
  let pending!: Promise<void>;
  await act(async () => { pending = hook.result.current.check(); });
  await waitFor(() => expect(loadSaved).toHaveBeenCalledWith("Probe.kt"));
  act(() => hook.unmount());
  const result = await Promise.race([pending.then(() => "finished"),
    new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), 50))]);
  release();
  await blocker;
  await pending;
  expect(result).toBe("finished");
  expect(loadSaved).not.toHaveBeenCalledWith("Peer.java");
  expect(readDraft).not.toHaveBeenCalled();
});

it.each([false, true])("retains checked open documents across tab switches (draft %s)", async draft => {
  const first = {
    path: "First.kt", text: "val value = missing()", savedBase: "val value = missing()", lifetime: Symbol(), version: 1,
    bufferDirty: draft, dirty: draft, canCheckDraft: draft, diskChanged: false,
    companions: draft ? [{ path: "Peer.kt", text: "fun other() = 0", savedBase: "fun other() = 1", lifetime: Symbol(), version: 2 }] : [],
  };
  const second = { ...first, path: "Second.kt", lifetime: Symbol() };
  let projectRevision = 1;
  const open = new Map([[first.path, first], [second.path, second]]);
  const saved = new Map([[first.path, first.text], [second.path, second.text], ["Peer.kt", "fun other() = 1"]]);
  const options = {
    workspaceId: "workspace", generation: 1, compilerRevision: 0, draftAvailable: true,
    settings: { projectPath: ".", sdkHome: "/jdk", mavenRepository: "", activeMavenProfiles: [], inactiveMavenProfiles: [] },
    getProjectContextRevision: () => projectRevision,
    isWorkspaceCurrent: () => true,
    loadSaved: async (filePath: string) => ({ filePath, content: saved.get(filePath)! }),
  };
  const response = ({ path, requestId }: { path: string; requestId: string }) => ({
    path, requestId, diagnostics: [{
      message: "Unresolved reference", severity: "error" as const,
      range: { start: { line: 0, character: 12 }, end: { line: 0, character: 19 } },
    }],
  });
  const hook = renderHook(path => useKotlinDiagnostics({
    ...options,
    document: open.get(path) ?? null,
    getCurrentDocument: (file = path) => open.get(file) ?? null,
    read: async request => ({ ...response(request), otherDiagnostics: 0 }),
    readDraft: async (request, capture) => ({
      ...response(request), version: capture.version,
      kind: "diagnostics", total: 1, returned: 1, complete: true, truncated: false,
    }),
  }), { initialProps: first.path });
  await act(() => hook.result.current.check());
  const firstResult = hook.result.current.result!;
  hook.rerender(second.path);
  expect(hook.result.current.results).toEqual([firstResult]);
  expect(hook.result.current.result).toBeUndefined();
  await act(() => hook.result.current.check());
  expect(hook.result.current.results.map(result => result.path)).toEqual([first.path, second.path]);
  expect(await hook.result.current.verifyResultText(firstResult)).toBe(first.text);

  if (draft) {
    open.set(first.path, { ...first, companions: [{ ...first.companions[0], version: 3 }] });
    expect(hook.result.current.isResultCurrent(firstResult)).toBe(false);
    hook.rerender(second.path);
  } else {
    saved.set(first.path, "val value = 2");
    await act(async () => expect(await hook.result.current.verifyResultText(firstResult)).toBeNull());
  }
  expect(hook.result.current.results.map(result => result.path)).toEqual([second.path]);
  open.delete(second.path);
  hook.rerender(first.path);
  expect(hook.result.current.results).toEqual([]);
  saved.set(first.path, first.text);
  await act(() => hook.result.current.check());
  expect(hook.result.current.results.map(result => result.path)).toEqual([first.path]);
  ++projectRevision;
  hook.rerender(first.path);
  expect(hook.result.current.results).toEqual([]);
  await act(() => hook.result.current.check());
  expect(hook.result.current.results.map(result => result.path)).toEqual([first.path]);
  open.set(first.path, { ...open.get(first.path)!, diskChanged: true });
  hook.rerender(first.path);
  expect(hook.result.current.results).toEqual([]);
  expect(hook.result.current.canCheck).toBe(false);
});

it.each(["unchanged", "changed", "failed"] as const)(
  "handles previous Kotlin diagnostics during a recheck (%s)", async mode => {
    const saved = "val answer = 42";
    let onDisk = saved;
    const document = {
      path: "Probe.kt", text: "val answer = missing()", savedBase: saved, lifetime: Symbol(), version: 3,
      bufferDirty: true, dirty: true, canCheckDraft: true, companions: [],
    };
    const error = {
      message: "Unresolved reference", severity: "error" as const,
      range: { start: { line: 0, character: 13 }, end: { line: 0, character: 20 } },
    };
    const readDraft = vi.fn<Parameters<typeof useKotlinDiagnostics>[0]["readDraft"]>()
      .mockImplementationOnce(async (request, draft) => ({
        kind: "diagnostics", requestId: request.requestId, path: request.path, version: draft.version,
        diagnostics: [error], total: 1, truncated: false,
      }));
    const settings = { projectPath: ".", sdkHome: "/jdk", mavenRepository: "",
      activeMavenProfiles: [], inactiveMavenProfiles: [] };
    const hook = renderHook(() => useKotlinDiagnostics({
      document, workspaceId: "workspace", generation: 1, compilerRevision: 0, draftAvailable: true,
      settings, getCurrentDocument: () => document, isWorkspaceCurrent: () => true,
      loadSaved: async filePath => ({ filePath, content: onDisk }), read: vi.fn(), readDraft,
    }));
    await act(() => hook.result.current.check());
    const original = hook.result.current.result!;
    expect(original.diagnostics).toEqual([error]);
    if (mode === "changed") {
      onDisk = "val answer = 43";
      await act(() => hook.result.current.check());
      expect(readDraft).toHaveBeenCalledOnce();
      expect(hook.result.current.results).toEqual([]);
      expect(hook.result.current.isResultCurrent(original)).toBe(false);
      expect(hook.result.current.unavailableReason).toMatch(/changed on disk/);
      return;
    }
    let finish!: () => void;
    readDraft.mockImplementationOnce((request, draft) => new Promise((resolve, reject) => {
      finish = () => {
        if (mode === "failed") reject(new Error("Kotlin diagnostics are unavailable."));
        else resolve({
          kind: "diagnostics", requestId: request.requestId, path: request.path, version: draft.version,
          diagnostics: [], total: 0, truncated: false,
        });
      };
    }));
    let pending!: Promise<void>;
    try {
      await act(async () => { pending = hook.result.current.check(); });
      await waitFor(() => expect(readDraft).toHaveBeenCalledTimes(2));
      expect(hook.result.current.checkingManually).toBe(true);
      expect(hook.result.current.results).toEqual([original]);
      expect(hook.result.current.isResultCurrent(original)).toBe(true);
    } finally {
      await act(async () => { finish?.(); await pending; });
    }
    expect(hook.result.current.isResultCurrent(original)).toBe(false);
    if (mode === "failed") {
      expect(hook.result.current.result).toBeUndefined();
      expect(hook.result.current.unavailableReason).toBe("Kotlin diagnostics are unavailable.");
    } else {
      expect(hook.result.current.result?.diagnostics).toEqual([]);
      expect(hook.result.current.message).toBe("No diagnostics for this draft.");
    }
  },
);

it("withdraws saved Kotlin diagnostics when the file changes before a recheck", async () => {
  const document = {
    path: "Probe.kt", text: "val answer = missing()", lifetime: Symbol(), version: 1,
    bufferDirty: false, dirty: false, canCheckDraft: false, companions: [],
  };
  let onDisk = document.text;
  const settings = { projectPath: ".", sdkHome: "/jdk", mavenRepository: "",
    activeMavenProfiles: [], inactiveMavenProfiles: [] };
  const read = vi.fn<Parameters<typeof useKotlinDiagnostics>[0]["read"]>(async request => ({
    requestId: request.requestId, path: request.path, otherDiagnostics: 0,
    diagnostics: [{
      message: "Unresolved reference", severity: "error",
      range: { start: { line: 0, character: 13 }, end: { line: 0, character: 20 } },
    }],
  }));
  const hook = renderHook(() => useKotlinDiagnostics({
    document, workspaceId: "workspace", generation: 1, compilerRevision: 0, draftAvailable: false,
    settings, getCurrentDocument: () => document, isWorkspaceCurrent: () => true,
    loadSaved: async filePath => ({ filePath, content: onDisk }), read, readDraft: vi.fn(),
  }));
  await act(() => hook.result.current.check());
  expect(hook.result.current.results).toHaveLength(1);
  onDisk = "val answer = 42";
  await act(() => hook.result.current.check());
  expect(read).toHaveBeenCalledOnce();
  expect(hook.result.current.results).toEqual([]);
  expect(hook.result.current.unavailableReason).toMatch(/changed on disk/);
});

it.each(["scripts/Example.kts", "build.gradle.kts"])(
  "checks saved script %s only when the runtime advertises it", async path => {
  const saved = {
    path, text: "val result = 42", lifetime: Symbol(), version: 1,
    bufferDirty: false, dirty: false, canCheckDraft: true, companions: [],
  };
  let current = saved;
  const read = vi.fn<Parameters<typeof useKotlinDiagnostics>[0]["read"]>(
    async request => ({
      requestId: request.requestId, path: request.path, diagnostics: [], otherDiagnostics: 0,
      ...(path.endsWith(".gradle.kts") ? { analysisMode: "syntax-only" } : {}),
    }),
  );
  const readDraft = vi.fn();
  const settings = { projectPath: ".", sdkHome: "/jdk", mavenRepository: "",
    activeMavenProfiles: [], inactiveMavenProfiles: [] };
  const options: Parameters<typeof useKotlinDiagnostics>[0] = {
    document: saved, workspaceId: "workspace", generation: 1, compilerRevision: 0,
    settings, gradleContext: { ...settings, contextHash: "context", snapshotHash: "snapshot",
      contextSchemaVersion: "java-project-context-v7", platformIdentities: [] },
    draftAvailable: true, getCurrentDocument: () => current, isWorkspaceCurrent: () => true,
    loadSaved: async filePath => ({ filePath, content: saved.text }), read, readDraft,
  };
  const hook = renderHook(({ available, document }) => useKotlinDiagnostics({
    ...options, document, savedScriptAvailable: available,
  }), { initialProps: { available: false, document: saved } });
  expect(hook.result.current.canCheck).toBe(false);
  hook.rerender({ available: true, document: saved });
  expect(hook.result.current.canCheck).toBe(true);
  await act(async () => hook.result.current.check());
  expect(read.mock.calls[0][0]).toMatchObject({ path: saved.path, text: saved.text, gradleContext: undefined });
  expect(hook.result.current.result?.diagnostics).toEqual([]);
  current = { ...saved, text: "val result = 43", version: 2, bufferDirty: true, dirty: true };
  hook.rerender({ available: true, document: current });
  expect(hook.result.current.canCheck).toBe(false);
  expect(hook.result.current.result).toBeUndefined();
  await act(async () => hook.result.current.check());
  expect(readDraft).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(1);
});

it("checks Gradle Kotlin DSL draft syntax without a Gradle project context", async () => {
  const saved = "plugins { java }\n";
  const document = {
    path: "settings.gradle.kts", text: "plugins { ) }\n", savedBase: saved, lifetime: Symbol(), version: 4,
    bufferDirty: true, dirty: true, canCheckDraft: true, companions: [],
  };
  const readDraft = vi.fn<Parameters<typeof useKotlinDiagnostics>[0]["readDraft"]>(
    async ({ path, requestId }, { version }) => ({
      path, requestId, version, kind: "diagnostics", diagnostics: [], complete: true, total: 0, returned: 0, truncated: false,
      analysisMode: "syntax-only",
    }),
  );
  const read = vi.fn();
  const options = {
    document, workspaceId: "workspace", generation: 1, compilerRevision: 0,
    draftAvailable: false, savedScriptAvailable: true,
    settings: { projectPath: ".", sdkHome: "/jdk", mavenRepository: "", activeMavenProfiles: [], inactiveMavenProfiles: [] },
    getCurrentDocument: () => document, isWorkspaceCurrent: () => true,
    loadSaved: async (filePath: string) => ({ filePath, content: saved }), read, readDraft,
  };
  const hook = renderHook(({ available }) => useKotlinDiagnostics({
    ...options, draftScriptAvailable: available,
  }), { initialProps: { available: false } });
  expect(hook.result.current.canCheck).toBe(false);
  hook.rerender({ available: true });
  await act(async () => hook.result.current.check());
  expect(read).not.toHaveBeenCalled();
  expect(readDraft.mock.calls[0].slice(0, 2)).toEqual([
    expect.objectContaining({ path: document.path, text: saved, gradleContext: undefined }),
    { text: document.text, version: document.version, companions: [] },
  ]);
  expect(hook.result.current.result?.diagnostics).toEqual([]);
});

it.each(["kt", "kts"] as const)("checks %s diagnostic authority across a project refresh", async extension => {
  const document = {
    path: `Probe.${extension}`, text: "val answer = dependency()", lifetime: Symbol(), version: 1,
    bufferDirty: false, dirty: false, canCheckDraft: false, companions: [],
  };
  let projectRevision = 1;
  const options = {
    workspaceId: "workspace", generation: 1, compilerRevision: 0, draftAvailable: false, savedScriptAvailable: true,
    settings: { projectPath: ".", sdkHome: "/jdk", mavenRepository: "", activeMavenProfiles: [], inactiveMavenProfiles: [] },
    getProjectContextRevision: () => projectRevision,
    getCurrentDocument: () => document, isWorkspaceCurrent: () => true,
    loadSaved: async (filePath: string) => ({ filePath, content: document.text }),
    readDraft: vi.fn(),
  };
  let gradleContext: Parameters<typeof useKotlinDiagnostics>[0]["gradleContext"] = {
    ...options.settings, contextHash: "context", snapshotHash: "snapshot",
    contextSchemaVersion: "java-project-context-v7", platformIdentities: [],
  };
  const diagnostics = [{
    message: "Unresolved dependency", severity: "error" as const,
    range: { start: { line: 0, character: 13 }, end: { line: 0, character: 23 } },
  }];
  const reply = (requestId: string) => ({ requestId, path: document.path, diagnostics, otherDiagnostics: 0 });
  let finish!: () => void;
  const read = vi.fn<Parameters<typeof useKotlinDiagnostics>[0]["read"]>()
    .mockImplementationOnce(async ({ requestId }) => reply(requestId))
    .mockImplementationOnce(({ requestId }) => new Promise(resolve => {
      finish = () => resolve(reply(requestId));
    }))
    .mockImplementation(async ({ requestId }) => ({ ...reply(requestId), diagnostics: [] }));
  const hook = renderHook(() => useKotlinDiagnostics({ ...options, document, gradleContext, read }));
  try {
    await act(() => hook.result.current.check());
    const accepted = hook.result.current.result!;
    expect(accepted.diagnostics).toEqual(diagnostics);
    expect(read.mock.calls[0][0].gradleContext).toBe(extension === "kt" ? gradleContext : undefined);
    ++projectRevision;
    expect(hook.result.current.isResultCurrent(accepted)).toBe(extension === "kts");
    gradleContext = { ...gradleContext, snapshotHash: "new-snapshot" };
    hook.rerender();
    expect(hook.result.current.result).toBe(extension === "kts" ? accepted : undefined);

    let checking!: Promise<void>;
    await act(async () => { checking = hook.result.current.check(); });
    expect(read).toHaveBeenCalledTimes(2);
    ++projectRevision;
    // Let the response settle before React renders the newer context.
    await act(async () => { finish(); await checking; });
    expect(hook.result.current.result?.diagnostics).toEqual(extension === "kts" ? diagnostics : undefined);
    hook.rerender();
    await act(() => hook.result.current.check());
    expect(hook.result.current.result?.diagnostics).toEqual([]);
  } finally {
    finish?.();
    hook.unmount();
  }
});

it.each([
  "active buffer", "companion buffer", "Java companion buffer", "Java companion buffer during an explicit check",
  "script draft", "project build input", "saved project build input",
])("discards results after changes to the %s", async changed => {
  vi.useFakeTimers();
  const javaCompanion = changed.startsWith("Java companion buffer");
  const manual = changed.endsWith("during an explicit check");
  const peer = {
    path: javaCompanion ? "Peer.java" : "Peer.kt",
    text: javaCompanion ? "class Peer { static int absent() { return 1; } }" : "fun absent() = 1",
    savedBase: javaCompanion ? "class Peer {}" : "fun saved() = 1",
    lifetime: Symbol(), version: 1,
  };
  const companionChanged = javaCompanion || changed === "companion buffer";
  const savedBuild = changed === "saved project build input";
  const buildChanged = savedBuild || changed === "project build input";
  const buildBlock = savedBuild ? "Synchronize the project in Java Project before using Kotlin project analysis."
    : kotlinBuildDraftMessage;
  const first = {
    path: changed === "script draft" ? "Probe.kts" : "Probe.kt",
    text: "val draft = absent()", savedBase: "val saved = 1", lifetime: Symbol(), version: 1,
    bufferDirty: true, dirty: true, canCheckDraft: true,
    companions: companionChanged ? [peer] : [],
    buildInputBlock: undefined as string | undefined, buildInputsRevision: buildChanged ? 1 : undefined,
  };
  let current = first;
  let resolveOld!: (result: KotlinDraftDiagnosticsResult) => void;
  const old = new Promise<KotlinDraftDiagnosticsResult>(resolve => { resolveOld = resolve; });
  const readDraft = vi.fn<Parameters<typeof useKotlinDiagnostics>[0]["readDraft"]>()
    .mockReturnValueOnce(old)
    .mockImplementation(async (request, draft) => ({
      kind: "diagnostics", requestId: request.requestId, path: request.path, version: draft.version,
      diagnostics: [], total: 0, truncated: false,
    }));
  const options: Parameters<typeof useKotlinDiagnostics>[0] = {
    document: first, workspaceId: "workspace", generation: 1, compilerRevision: 0,
    settings: { projectPath: ".", sdkHome: "/jdk", mavenRepository: "", activeMavenProfiles: [], inactiveMavenProfiles: [] },
    draftAvailable: changed !== "script draft", draftScriptAvailable: changed === "script draft", automaticDraftCheck: true,
    getCurrentDocument: () => current, isWorkspaceCurrent: () => true,
    loadSaved: async filePath => ({ filePath, content: filePath === peer.path ? peer.savedBase : "val saved = 1" }),
    read: vi.fn(), readDraft,
  };
  const hook = renderHook(document => useKotlinDiagnostics({ ...options, document }), { initialProps: first });
  try {
    await act(async () => {
      if (manual) {
        void hook.result.current.check();
      } else {
        await vi.advanceTimersByTimeAsync(701);
      }
    });
    expect(readDraft).toHaveBeenCalledTimes(1);
    expect(readDraft.mock.calls[0][4]).toBe(!manual);
    const request = readDraft.mock.calls[0][0];
    expect(request.text).toBe("val saved = 1");
    act(() => {
      current = companionChanged ? { ...first, companions: [{ ...peer, text: peer.text.replace("1", "4"), version: 2 }] }
        : buildChanged ? { ...first, buildInputBlock: buildBlock, buildInputsRevision: 2 }
        : { ...first, text: "val draft = 4", version: 2 };
      hook.rerender(current);
    });
    expect(readDraft.mock.calls[0][3].aborted).toBe(true);
    if (buildChanged) {
      expect(hook.result.current.canCheck).toBe(false);
      expect(hook.result.current.unavailableReason).toBe(buildBlock);
      await act(async () => hook.result.current.check());
      expect(readDraft).toHaveBeenCalledTimes(1);
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(701); });
    act(() => {
      current = companionChanged ? { ...first, companions: [{ ...peer, version: 3 }] }
        : buildChanged ? { ...first, buildInputsRevision: 3 }
          : { ...first, version: 3 };
      hook.rerender(current);
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(701); });
    expect(readDraft).toHaveBeenCalledTimes(1);
    await act(async () => resolveOld({
      kind: "diagnostics", requestId: request.requestId, path: first.path, version: first.version, total: 1, truncated: false,
      diagnostics: [{
        message: "Obsolete diagnostic", severity: "error",
        range: { start: { line: 0, character: 12 }, end: { line: 0, character: 18 } },
      }],
    }));
    expect(readDraft.mock.calls.map(([, draft]) =>
      companionChanged ? draft.companions[0].version : draft.version)).toEqual([1, buildChanged ? 1 : 3]);
    expect(readDraft.mock.calls[1][4]).toBe(true);
    expect(hook.result.current.result?.diagnostics).toEqual([]);
    expect(hook.result.current.message).toBe("No diagnostics for this draft.");
    const accepted = hook.result.current.result!;
    expect(hook.result.current.isResultCurrent(accepted)).toBe(true);
    current = companionChanged
      ? { ...current, companions: [{ ...peer, text: peer.text + "\n", version: 4 }] }
      : { ...current, text: current.text + "\n", version: 4 };
    expect(hook.result.current.isResultCurrent(accepted)).toBe(false);
    hook.rerender(current);
    expect(hook.result.current.result).toBeUndefined();
  } finally {
    hook.unmount();
    vi.useRealTimers();
  }
});

it.each(["saved file", "draft", "companion-only draft"] as const)("withdraws diagnostics for a %s when its disk source changes", async (mode) => {
  const savedText = "val answer = 42";
  const draft = mode !== "saved file";
  const document = {
    path: "Probe.kt", text: mode === "draft" ? "val answer = missing()" : savedText, savedBase: savedText,
    lifetime: Symbol(), version: 1, bufferDirty: mode === "draft", dirty: draft, canCheckDraft: draft,
    companions: mode === "companion-only draft" ? [
      { path: "Peer.kt", text: "fun changed() = 1", savedBase: "fun original() = 1", lifetime: Symbol(), version: 2 },
    ] : [],
  };
  let onDisk = { filePath: document.path, content: savedText };
  let peerOnDisk = "fun original() = 1";
  let replaceDuringCheck = true;
  const readResult = vi.fn((request: { requestId: string; path: string }) => {
    if (replaceDuringCheck) onDisk = { ...onDisk, content: savedText + "\n" };
    return {
      requestId: request.requestId, path: request.path,
      diagnostics: [{
        message: "Compiler diagnostic", severity: "error" as const,
        range: { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } },
      }],
    };
  });
  const settings = { projectPath: ".", sdkHome: "/jdk", mavenRepository: "", activeMavenProfiles: [], inactiveMavenProfiles: [] };
  const { result } = renderHook(() => useKotlinDiagnostics({
    document, workspaceId: "workspace", generation: 1, compilerRevision: 0, draftAvailable: true,
    settings,
    getCurrentDocument: () => document, isWorkspaceCurrent: () => true,
    loadSaved: async filePath => filePath === "Peer.kt" ? { filePath, content: peerOnDisk } : onDisk,
    read: async request => ({ ...readResult(request), otherDiagnostics: 0 }),
    readDraft: async (request, capture) => ({
      ...readResult(request), kind: "diagnostics", version: capture.version, total: 1, truncated: false,
    }),
  }));
  if (mode === "companion-only draft") {
    peerOnDisk = "fun external() = 2";
    await act(() => result.current.check());
    expect(result.current.unavailableReason).toMatch(/changed on disk/);
    expect(readResult).not.toHaveBeenCalled();
    peerOnDisk = "fun original() = 1";
  }
  await act(() => result.current.check());
  expect(result.current.result).toBeUndefined();
  expect(result.current.unavailableReason).toMatch(/changed on disk/);

  replaceDuringCheck = false;
  onDisk = { filePath: document.path, content: savedText };
  await act(() => result.current.check());
  const accepted = result.current.result!;
  expect(accepted.diagnostics).toHaveLength(1);
  if (mode === "companion-only draft") peerOnDisk = "fun external() = 2";
  else onDisk = { filePath: "Different.kt", content: savedText };
  await act(async () => expect(await result.current.verifyResultText(accepted)).toBeNull());
  expect(result.current.result).toBeUndefined();
  expect(result.current.isResultCurrent(accepted)).toBe(false);
  expect(result.current.unavailableReason).toMatch(/changed on disk/);
});

it.each(["overlay", "automatic-overlay", "saved"] as const)("checks opened and newly saved Kotlin text with the %s reader", async method => {
  vi.useFakeTimers();
  const broken = "val answer = missing()";
  let document = {
    path: method === "saved" ? "Probe.kts" : "Probe.kt", text: broken,
    lifetime: Symbol(), version: 1, bufferDirty: false, dirty: false, canCheckDraft: false, companions: [],
  };
  const settings = { projectPath: ".", sdkHome: "/jdk", mavenRepository: "", activeMavenProfiles: [], inactiveMavenProfiles: [] };
  const diagnostics = [{
    message: "Unresolved name", severity: "error" as const,
    range: { start: { line: 0, character: 13 }, end: { line: 0, character: 20 } },
  }];
  const read = vi.fn<Parameters<typeof useKotlinDiagnostics>[0]["read"]>(async request => ({
    requestId: request.requestId, path: request.path, diagnostics: request.text === broken ? diagnostics : [],
    otherDiagnostics: 0,
  }));
  const readDraft = vi.fn<Parameters<typeof useKotlinDiagnostics>[0]["readDraft"]>(async (request, draft) => ({
    requestId: request.requestId, path: request.path, diagnostics: draft.text === broken ? diagnostics : [],
    kind: "diagnostics", version: draft.version, total: draft.text === broken ? 1 : 0, truncated: false,
  }));
  const loadSaved = vi.fn(async (filePath: string) => ({ filePath, content: document.text }));
  const hook = renderHook((savedCheckMode: Parameters<typeof useKotlinDiagnostics>[0]["savedCheckMode"]) => useKotlinDiagnostics({
    document, workspaceId: "workspace", generation: 1, compilerRevision: 0, draftAvailable: true,
    savedScriptAvailable: method === "saved", savedCheckMode, settings, loadSaved,
    getCurrentDocument: () => document, isWorkspaceCurrent: () => true, read, readDraft,
  }), { initialProps: undefined });
  try {
    await act(async () => vi.advanceTimersByTimeAsync(701));
    expect(read).not.toHaveBeenCalled();
    expect(readDraft).not.toHaveBeenCalled();
    hook.rerender(method);
    await act(async () => vi.advanceTimersByTimeAsync(701));
    expect(hook.result.current.result?.diagnostics).toEqual(diagnostics);
    expect(hook.result.current.draft).toBe(false);
    if (method !== "saved") {
      expect(readDraft).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: document.text }),
        { text: document.text, version: 1, companions: [] }, expect.any(Function), expect.any(AbortSignal), true);
      expect(read).not.toHaveBeenCalled();
    } else {
      expect(read).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: document.text }),
        expect.any(Function), expect.any(AbortSignal), true);
      expect(readDraft).not.toHaveBeenCalled();
    }

    document = { ...document, text: "val answer = 42", version: 2, dirty: true, bufferDirty: true };
    hook.rerender(method);
    expect(hook.result.current.result).toBeUndefined();
    document = { ...document, dirty: false, bufferDirty: false };
    hook.rerender(method);
    await act(async () => vi.advanceTimersByTimeAsync(701));
    expect(hook.result.current.message).toBe("No diagnostics for this saved file.");
    if (method !== "saved") {
      expect(readDraft).toHaveBeenLastCalledWith(expect.objectContaining({ text: document.text }),
        { text: document.text, version: 2, companions: [] }, expect.any(Function), expect.any(AbortSignal), true);
    } else {
      expect(read).toHaveBeenLastCalledWith(expect.objectContaining({ text: document.text }),
        expect.any(Function), expect.any(AbortSignal), true);
    }

    await act(() => hook.result.current.check());
    if (method === "overlay") {
      expect(readDraft.mock.calls.at(-1)?.[4]).toBe(false);
      expect(read).not.toHaveBeenCalled();
    } else {
      expect(read.mock.calls.at(-1)?.[3]).toBe(false);
    }
  } finally {
    hook.unmount();
    vi.useRealTimers();
  }
});

it("replaces a pending automatic Kotlin check with an explicit one after cleanup", async () => {
  vi.useFakeTimers();
  const document = {
    path: "Probe.kt", text: "val answer = 42", lifetime: Symbol(), version: 1,
    bufferDirty: false, dirty: false, canCheckDraft: false, companions: [],
  };
  const settings = { projectPath: ".", sdkHome: "/jdk", mavenRepository: "", activeMavenProfiles: [], inactiveMavenProfiles: [] };
  const read = vi.fn<Parameters<typeof useKotlinDiagnostics>[0]["read"]>(async request => ({
    requestId: request.requestId, path: request.path, diagnostics: [], otherDiagnostics: 0,
  }));
  let release!: () => void;
  const readDraft = vi.fn<Parameters<typeof useKotlinDiagnostics>[0]["readDraft"]>()
    .mockImplementationOnce((request, draft) => new Promise(resolve => {
      release = () => resolve({
        kind: "diagnostics", requestId: request.requestId, path: request.path, version: draft.version,
        diagnostics: [{
          message: "Obsolete", severity: "error",
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } },
        }],
        total: 1, truncated: false,
      });
    }))
    .mockImplementation(async (request, draft) => ({
      kind: "diagnostics", requestId: request.requestId, path: request.path, version: draft.version,
      diagnostics: [], total: 0, truncated: false,
    }));
  const hook = renderHook(() => useKotlinDiagnostics({
    document, workspaceId: "workspace", generation: 1, compilerRevision: 0, draftAvailable: true,
    savedCheckMode: "overlay", settings, loadSaved: async filePath => ({ filePath, content: document.text }),
    getCurrentDocument: () => document, isWorkspaceCurrent: () => true, read, readDraft,
  }));
  try {
    await act(async () => vi.advanceTimersByTimeAsync(701));
    expect(readDraft).toHaveBeenCalledOnce();
    const automaticSignal = readDraft.mock.calls[0][3];
    let explicit!: Promise<void>;
    act(() => { explicit = hook.result.current.check(); });
    expect(automaticSignal.aborted).toBe(true);
    expect(readDraft).toHaveBeenCalledOnce();
    await act(async () => { release(); await explicit; });
    expect(read).not.toHaveBeenCalled();
    expect(readDraft).toHaveBeenCalledTimes(2);
    expect(readDraft.mock.calls[1][4]).toBe(false);
    expect(hook.result.current.result?.diagnostics).toEqual([]);
  } finally {
    release?.();
    hook.unmount();
    vi.useRealTimers();
  }
});

it("explains a missing project JDK and checks the same saved source when a JDK is selected", async () => {
  const document = {
    path: "Probe.kt", text: "val answer = 42", lifetime: Symbol(), version: 1, bufferDirty: false, dirty: false,
    canCheckDraft: false, companions: [],
  };
  const read = vi.fn<Parameters<typeof useKotlinDiagnostics>[0]["read"]>(async request => ({
    requestId: request.requestId, path: request.path, diagnostics: [], otherDiagnostics: 0,
  }));
  const settings = { projectPath: ".", sdkHome: "", mavenRepository: "", activeMavenProfiles: [], inactiveMavenProfiles: [] };
  const hook = renderHook(({ settings }) => useKotlinDiagnostics({
    document, workspaceId: "workspace", generation: 1, compilerRevision: 0, draftAvailable: true,
    settings,
    getCurrentDocument: () => document, isWorkspaceCurrent: () => true,
    loadSaved: async filePath => ({ filePath, content: document.text }), read, readDraft: vi.fn(),
  }), { initialProps: { settings } });
  expect(hook.result.current).toMatchObject({ canCheck: false, needsProjectJdk: true,
    unavailableReason: "Select a project JDK in Java Project before checking Kotlin." });
  await act(async () => hook.result.current.check());
  expect(read).not.toHaveBeenCalled();
  hook.rerender({ settings: { ...settings, sdkHome: "/jdk" } });
  expect(hook.result.current).toMatchObject({ canCheck: true, needsProjectJdk: false });
  await act(async () => hook.result.current.check());
  expect(hook.result.current.message).toBe("No diagnostics for this saved file.");
});
