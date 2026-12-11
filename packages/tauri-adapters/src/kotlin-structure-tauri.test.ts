import { Channel, invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, it, vi } from "vitest";
import type { JavaProjectOperationContext, KotlinDraftResult, KotlinStructureRequest } from "@ide/contracts";
import { KotlinCompilerSettingsRequiredError, KotlinFormatterSettingsRequiredError, KotlinProjectJdkRequiredError, KotlinScriptToolchainRequiredError } from "@ide/contracts";
import {
  readKotlinDraft, readKotlinDraftCallHierarchy, readKotlinDraftDefinition, readKotlinDraftDiagnostics, readKotlinDraftImplementations,
  readKotlinDraftOutline, readKotlinDraftReferences, readKotlinDraftTypeHierarchy,
  readKotlinCallHierarchy, readKotlinDefinition, readKotlinImplementations, readKotlinReferences, readKotlinTypeHierarchy,
  readKotlinScriptDraftOutline, readKotlinStyleRevisions, readKotlinDiagnostics, readKotlinTestSource,
  previewKotlinFormat, previewKotlinRename, readKotlinChangeSignatureParameters,
} from "./kotlin-structure-tauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: class { constructor(public onmessage: (value: null) => void) {} },
}));

const request: KotlinStructureRequest = {
  workspaceId: "project", workspaceGeneration: 2, requestId: "kotlin-draft-1",
  projectPath: ".", path: "Main.kt", text: "fun sample() = 1", sdkHome: "/jdk",
  mavenRepository: "", activeMavenProfiles: [], inactiveMavenProfiles: [],
};
const draft = {
  kind: "signatureHelp", version: 3, text: "fun sample() = call(",
  position: { line: 0, character: 20 },
} as const;

beforeEach(() => { vi.mocked(invoke).mockReset(); });

it("distinguishes native compiler and JDK settings refusals from ordinary failures", async () => {
  const message = "Configure the Kotlin compiler JAR and its dependencies in Settings → Languages.";
  const changed = "Compiler artifact kotlin-stdlib-2.0.21.jar does not match the supported Kotlin toolchain.";
  vi.mocked(invoke)
    .mockRejectedValueOnce({ code: "kotlin.compilerSettingsRequired", message })
    .mockRejectedValueOnce({ code: "kotlin.compilerSettingsRequired", message: changed })
    .mockRejectedValueOnce({ code: "kotlin.projectJdkRequired", message: "Select a supported JDK." })
    .mockRejectedValueOnce(message);
  await expect(readKotlinDiagnostics(request)).rejects.toBeInstanceOf(KotlinCompilerSettingsRequiredError);
  const abort = new AbortController();
  await expect(readKotlinDraftDiagnostics(request, { text: draft.text, version: draft.version, companions: [] },
    abort.signal)).rejects.toMatchObject({ name: "KotlinCompilerSettingsRequiredError", message: changed });
  await expect(readKotlinDiagnostics(request)).rejects.toBeInstanceOf(KotlinProjectJdkRequiredError);
  await expect(readKotlinDiagnostics(request)).rejects.not.toBeInstanceOf(KotlinCompilerSettingsRequiredError);
});

it("preserves a standalone script toolchain refusal without guessing the failed component", async () => {
  vi.mocked(invoke).mockRejectedValueOnce({
    code: "kotlin.scriptToolchainRequired", message: "Check both script toolchain settings.",
  });
  await expect(readKotlinDiagnostics({ ...request, path: "Demo.kts" }))
    .rejects.toBeInstanceOf(KotlinScriptToolchainRequiredError);
});

it("preserves Kotlin test cursor recovery and the unavailable report lookup", async () => {
  const { projectPath, sdkHome, mavenRepository, activeMavenProfiles, inactiveMavenProfiles, workspaceId, workspaceGeneration } = request;
  const context: JavaProjectOperationContext = {
    projectPath, sdkHome, mavenRepository, activeMavenProfiles, inactiveMavenProfiles,
    contextHash: "context", snapshotHash: "snapshot", contextSchemaVersion: "java-project-context-v7", platformIdentities: [],
  };
  const ownership = { workspaceId, workspaceGeneration, requestId: "test-source", context,
    providerId: "maven-effective-v1", moduleId: "app", sourceSetId: "test" };
  const sourceSelection = { path: "src/test/kotlin/SampleTest.kt", contentSha256: "a".repeat(64),
    position: { line: 1, character: 5 } };
  const unavailable = { requestId: ownership.requestId, status: "unavailable" };
  vi.mocked(invoke)
    .mockRejectedValueOnce({ code: "kotlin.compilerSettingsRequired", message: "Choose a Kotlin compiler." })
    .mockRejectedValueOnce({ code: "kotlin.projectJdkRequired", message: "Choose a supported JDK." })
    .mockResolvedValueOnce(unavailable);
  await expect(readKotlinTestSource({ ...ownership, sourceSelection })).rejects.toBeInstanceOf(KotlinCompilerSettingsRequiredError);
  await expect(readKotlinTestSource({ ...ownership, sourceSelection })).rejects.toBeInstanceOf(KotlinProjectJdkRequiredError);
  await expect(readKotlinTestSource({ ...ownership, className: "pkg.SampleTest" })).resolves.toEqual(unavailable);
});

it("preserves toolchain refusals during refactoring preview and parameter lookup", async () => {
  const { projectPath, sdkHome, mavenRepository, activeMavenProfiles, inactiveMavenProfiles } = request;
  const context: JavaProjectOperationContext = {
    projectPath, sdkHome, mavenRepository, activeMavenProfiles, inactiveMavenProfiles,
    contextHash: "context", snapshotHash: "snapshot", contextSchemaVersion: "java-project-context-v7", platformIdentities: [],
  };
  vi.mocked(invoke)
    .mockRejectedValueOnce({ code: "kotlin.compilerSettingsRequired", message: "Choose a supported compiler." })
    .mockRejectedValueOnce({ code: "kotlin.projectJdkRequired", message: "Choose a supported JDK." })
    .mockRejectedValueOnce({ code: "kotlin.formatterSettingsRequired", message: "Choose KtLint." })
    .mockRejectedValueOnce({ code: "kotlin.formatterSettingsRequired", message: "Choose KtLint." });
  const position = { line: 0, character: 4 };
  await expect(previewKotlinRename(request, context, position, "updated"))
    .rejects.toBeInstanceOf(KotlinCompilerSettingsRequiredError);
  await expect(readKotlinChangeSignatureParameters(request, context, position, "changeSignature.reorderParameters"))
    .rejects.toBeInstanceOf(KotlinProjectJdkRequiredError);
  await expect(previewKotlinFormat(request, context)).rejects.toBeInstanceOf(KotlinFormatterSettingsRequiredError);
  await expect(readKotlinDraft(request, { kind: "format", text: draft.text, version: draft.version }, []))
    .rejects.toBeInstanceOf(KotlinFormatterSettingsRequiredError);
});

it("preserves absent Kotlin style files and rejects incomplete revision responses", async () => {
  const paths = ["src/.editorconfig", ".editorconfig"];
  const revisions = [null, "a".repeat(64)];
  vi.mocked(invoke).mockResolvedValueOnce(revisions).mockResolvedValueOnce([null]);
  await expect(readKotlinStyleRevisions("project", 2, paths)).resolves.toEqual(revisions);
  expect(invoke).toHaveBeenCalledWith("read_kotlin_style_revisions", {
    workspaceId: "project", generation: 2, paths,
  });
  await expect(readKotlinStyleRevisions("project", 2, paths)).rejects.toThrow("Could not verify");
});

it("cancels an already registered draft and waits for the native operation to finish", async () => {
  let finish!: (value: KotlinDraftResult | null) => void;
  const native = new Promise<KotlinDraftResult | null>(resolve => { finish = resolve; });
  vi.mocked(invoke).mockReturnValueOnce(native).mockResolvedValueOnce(undefined);
  const abort = new AbortController();
  const result = readKotlinDraft(request, draft, undefined, undefined, abort.signal);
  const args = vi.mocked(invoke).mock.calls[0][1] as { onRegistered: Channel<null> };
  args.onRegistered.onmessage(null);
  abort.abort();
  expect(invoke).toHaveBeenNthCalledWith(2, "cancel_refactorkit_kotlin_draft", { cancellation: {
    workspaceId: "project", workspaceGeneration: 2, requestId: "kotlin-draft-1",
  } });
  const completed = vi.fn();
  void result.then(completed);
  await Promise.resolve();
  expect(completed).not.toHaveBeenCalled();
  finish(null);
  await expect(result).resolves.toBeNull();
});

it.each(["saved", "draft"] as const)("cancels a %s Gradle Kotlin syntax check after native registration", async source => {
  const script = { ...request, path: "build.gradle.kts" };
  let finish!: () => void;
  vi.mocked(invoke)
    .mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(undefined);
  const scope = new AbortController();
  const result = source === "saved" ? readKotlinDiagnostics(script, scope.signal)
    : readKotlinDraftDiagnostics(script, { text: draft.text, version: draft.version }, scope.signal);
  const [[command, args]] = vi.mocked(invoke).mock.calls;
  expect(command).toBe(source === "saved" ? "read_refactorkit_kotlin_diagnostics" : "read_refactorkit_kotlin_draft");
  scope.abort();
  expect(invoke).toHaveBeenCalledTimes(1);
  (args as { onRegistered: Channel<null> }).onRegistered.onmessage(null);
  expect(invoke).toHaveBeenNthCalledWith(2, "cancel_refactorkit_kotlin_draft", {
    cancellation: { workspaceId: script.workspaceId, workspaceGeneration: script.workspaceGeneration,
      requestId: script.requestId },
  });
  finish();
  await expect(result).resolves.toBeNull();
});

it.each([
  ["diagnostics", readKotlinDraftDiagnostics],
  ["documentSymbols", readKotlinDraftOutline],
  ["definition", readKotlinDraftDefinition],
  ["references", readKotlinDraftReferences],
  ["implementations", readKotlinDraftImplementations],
  ["typeHierarchy", readKotlinDraftTypeHierarchy],
  ["callHierarchy", readKotlinDraftCallHierarchy],
] as const)("waits for native cancellation before the next %s request", async (kind, read) => {
  let finishRead!: () => void;
  let finishCancellation!: () => void;
  vi.mocked(invoke)
    .mockReturnValueOnce(new Promise<void>(resolve => { finishRead = resolve; }))
    .mockReturnValueOnce(new Promise<void>(resolve => { finishCancellation = resolve; }));
  const scope = new AbortController();
  const overlay = { text: draft.text, version: draft.version, position: draft.position, companions: [] };
  const result = read(request, overlay, scope.signal);
  const params = vi.mocked(invoke).mock.calls[0][1] as { onRegistered: Channel<null> };
  expect(params).toMatchObject({ draft: { kind, version: draft.version, text: draft.text } });
  params.onRegistered.onmessage(null);
  scope.abort();
  finishRead();
  const completed = vi.fn();
  void result.then(completed);
  expect(invoke).toHaveBeenCalledTimes(2);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(completed).not.toHaveBeenCalled();
  finishCancellation();
  await expect(result).resolves.toBeNull();
});

it("sends a parameter hint window separately from the captured document", async () => {
  vi.mocked(invoke).mockResolvedValue(null);
  const parameterHintLines = { startLine: 530, endLine: 551 };
  const draftOverlay = { path: request.path, text: draft.text, version: draft.version, companions: [], parameterHintLines };
  await readKotlinDraftOutline(request, draftOverlay);
  expect(invoke).toHaveBeenCalledWith("read_refactorkit_kotlin_draft", {
    request, parameterHintLines, draft: { kind: "documentSymbols", text: draft.text, version: draft.version, companions: [] },
  });
});

it("keeps the existing native arguments for saved reads without a cancellation signal", async () => {
  const script = { ...request, path: "Demo.kts" };
  vi.mocked(invoke).mockResolvedValue(null);
  await readKotlinDefinition(request, draft.position);
  await readKotlinDefinition(script, draft.position);
  expect(invoke).toHaveBeenNthCalledWith(1, "read_refactorkit_kotlin_definition", { request, position: draft.position });
  expect(invoke).toHaveBeenNthCalledWith(2, "read_refactorkit_kotlin_definition", { request: script, position: draft.position });
});

it("cancels a standalone script draft outline after native registration", async () => {
  const script = { ...request, path: "Demo.kts" };
  let finish!: () => void;
  vi.mocked(invoke)
    .mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(undefined);
  const scope = new AbortController();
  const overlay = { text: draft.text, version: draft.version };
  const result = readKotlinScriptDraftOutline(script, overlay, scope.signal);
  const params = vi.mocked(invoke).mock.calls[0][1] as { onRegistered: Channel<null> };
  expect(params).toMatchObject({ request: script, draft: overlay });
  params.onRegistered.onmessage(null);
  scope.abort();
  expect(invoke).toHaveBeenNthCalledWith(2, "cancel_refactorkit_kotlin_draft", {
    cancellation: { workspaceId: script.workspaceId, workspaceGeneration: script.workspaceGeneration, requestId: script.requestId },
  });
  finish();
  await expect(result).resolves.toBeNull();
});

it("sends a format selection separately from the captured Kotlin document", async () => {
  const formatLines = { startLine: 1, endLine: 2 };
  vi.mocked(invoke).mockResolvedValue(null);
  await readKotlinDraft(request, { kind: "format", version: 3, text: draft.text, formatLines });
  expect(invoke).toHaveBeenCalledWith("read_refactorkit_kotlin_draft", {
    request, draft: { kind: "format", version: 3, text: draft.text, companions: undefined },
    savedScriptAssistance: undefined, formatLines,
  });
});

it.each([
  [request.path, undefined],
  [request.path, { startLine: 1, endLine: 2 }],
  ["Demo.kts", undefined],
  ["build.gradle.kts", { startLine: 1, endLine: 2 }],
] as const)(
  "cancels Kotlin formatting for %s after native registration (selection %j)",
  async (path, formatLines) => {
    let finish!: (value: KotlinDraftResult) => void;
    vi.mocked(invoke)
      .mockReturnValueOnce(new Promise<KotlinDraftResult>(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(undefined);
    const cancellation = new AbortController();
    const result = readKotlinDraft({ ...request, path }, { kind: "format", version: 3, text: draft.text, formatLines },
      undefined, undefined, cancellation.signal);
    const args = vi.mocked(invoke).mock.calls[0][1] as { onRegistered: Channel<null> };
    cancellation.abort();
    expect(invoke).toHaveBeenCalledTimes(1);
    args.onRegistered.onmessage(null);
    expect(invoke).toHaveBeenNthCalledWith(2, "cancel_refactorkit_kotlin_draft", {
      cancellation: { workspaceId: request.workspaceId, workspaceGeneration: request.workspaceGeneration,
        requestId: request.requestId },
    });
    finish({ kind: "format", path, version: 3, formattedText: draft.text });
    await expect(result).resolves.toBeNull();
  },
);

it.each([
  ["definition", readKotlinDefinition],
  ["references", readKotlinReferences],
  ["implementations", readKotlinImplementations],
  ["type_hierarchy", readKotlinTypeHierarchy],
  ["call_hierarchy", readKotlinCallHierarchy],
] as const)("cancels a saved %s request only after native registration", async (command, read) => {
  let finish!: () => void;
  vi.mocked(invoke)
    .mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(undefined);
  const scope = new AbortController();
  const result = read(request, draft.position, scope.signal);
  expect(invoke).toHaveBeenNthCalledWith(1, `read_refactorkit_kotlin_${command}`, expect.objectContaining({
    request, position: draft.position,
  }));
  const params = vi.mocked(invoke).mock.calls[0][1] as { onRegistered: Channel<null> };
  scope.abort();
  expect(invoke).toHaveBeenCalledTimes(1);
  params.onRegistered.onmessage(null);
  expect(invoke).toHaveBeenNthCalledWith(2, "cancel_refactorkit_kotlin_draft", {
    cancellation: { workspaceId: request.workspaceId, workspaceGeneration: request.workspaceGeneration, requestId: request.requestId },
  });
  finish();
  await expect(result).resolves.toBeNull();
});

it("sends an early abort only after the native registration is known", async () => {
  let reject!: (error: Error) => void;
  vi.mocked(invoke)
    .mockReturnValueOnce(new Promise((_resolve, fail) => { reject = fail; }))
    .mockResolvedValueOnce(undefined);
  const abort = new AbortController();
  const result = readKotlinDraft(request, draft, undefined, undefined, abort.signal);
  abort.abort();
  expect(invoke).toHaveBeenCalledTimes(1);
  const args = vi.mocked(invoke).mock.calls[0][1] as { onRegistered: Channel<null> };
  args.onRegistered.onmessage(null);
  args.onRegistered.onmessage(null);
  expect(invoke).toHaveBeenCalledTimes(2);
  reject(new Error("native operation canceled"));
  await expect(result).resolves.toBeNull();
});

it("skips native dispatch if already canceled and keeps normal completion and late abort separate", async () => {
  const aborted = new AbortController();
  aborted.abort();
  await expect(readKotlinDraft(request, draft, undefined, undefined, aborted.signal)).resolves.toBeNull();
  expect(invoke).not.toHaveBeenCalled();

  const response: KotlinDraftResult = {
    kind: "signatureHelp", path: request.path, version: 3, activeSignature: 0, activeParameter: 0,
    signatures: [{ label: "call(x)", parameters: [{ label: "x" }] }],
  };
  vi.mocked(invoke).mockResolvedValueOnce(response);
  const live = new AbortController();
  await expect(readKotlinDraft(request, draft, undefined, undefined, live.signal)).resolves.toEqual(response);
  live.abort();
  expect(invoke).toHaveBeenCalledTimes(1);
});
