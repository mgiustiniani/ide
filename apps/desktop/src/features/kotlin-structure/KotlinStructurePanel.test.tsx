import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { KotlinStructureRequest, KotlinStructureResult } from "@ide/contracts";
import { KotlinStructurePanel } from "./KotlinStructurePanel";

const range = { start: { line: 0, character: 4 }, end: { line: 0, character: 7 } };

function fixture() {
  const document = { path: "App.kt", text: "fun app() {}", savedBase: "fun app() {}", lifetime: Symbol(), bufferDirty: false, dirty: false };
  const read = vi.fn(async (r: KotlinStructureRequest): Promise<KotlinStructureResult> => ({
    requestId: r.requestId, path: r.path, truncated: false,
    symbols: [{ name: "app", kind: "function", range }],
  }));
  const reveal = vi.fn(() => true);
  return {
    read,
    reveal,
    props: {
      active: true, workspaceId: "workspace", workspaceGeneration: 1, runtimeRevision: "runtime",
      settings: { projectPath: ".", sdkHome: "/jdk", mavenRepository: "",
        activeMavenProfiles: [], inactiveMavenProfiles: [] },
      document, getCurrentDocument: () => document, isWorkspaceCurrent: () => true, read, reveal,
      loadSaved: async (filePath: string) => ({ filePath, content: document.text }),
      beginReveal: () => new AbortController().signal,
    },
  };
}

it("reveals the exact compiler declaration in the saved source", async () => {
  const f = fixture();
  render(<KotlinStructurePanel {...f.props} />);
  fireEvent.click(screen.getByRole("button", { name: "Read Kotlin declarations" }));
  fireEvent.click(await screen.findByRole("button", { name: "Open function app" }));
  expect(f.read).toHaveBeenCalledWith(expect.objectContaining({ path: "App.kt", text: "fun app() {}" }), expect.any(Function), expect.any(AbortSignal));
  await waitFor(() => expect(f.reveal).toHaveBeenCalledWith("App.kt", range, expect.any(Function)));
});

it("focuses the symbol search, filters the accepted outline and opens a match from the keyboard", async () => {
  const f = fixture();
  f.read.mockImplementation(async request => ({
    requestId: request.requestId, path: request.path, truncated: false,
    symbols: [{ name: "app", kind: "function", range },
      { name: "child", qualifiedName: "Holder.child", kind: "property", range }],
  }));
  const ready = vi.fn();
  const view = render(<KotlinStructurePanel {...f.props} active={false} searchRequested onSearchReady={ready} />);
  expect(f.read).not.toHaveBeenCalled();
  view.rerender(<KotlinStructurePanel {...f.props} searchRequested onSearchReady={ready} />);
  const search = screen.getByRole("searchbox", { name: "Filter Kotlin declarations" });
  expect(document.activeElement).toBe(search);
  expect(ready).toHaveBeenCalledTimes(1);
  await screen.findByRole("button", { name: "Open function app" });
  fireEvent.change(search, { target: { value: "OTHER" } });
  expect(screen.getByText("No declarations match the filter.")).toBeTruthy();
  fireEvent.change(search, { target: { value: "HOLDER" } });
  expect(screen.queryByRole("button", { name: "Open function app" })).toBeNull();
  const match = screen.getByRole("button", { name: "Open property Holder.child" });
  fireEvent.keyDown(search, { key: "ArrowDown" });
  expect(document.activeElement).toBe(match);
  fireEvent.keyDown(match, { key: "ArrowUp" });
  expect(document.activeElement).toBe(search);
  fireEvent.keyDown(search, { key: "Enter" });
  await waitFor(() => expect(f.reveal).toHaveBeenCalledWith("App.kt", range, expect.any(Function)));
  expect(f.read).toHaveBeenCalledTimes(1);
});

it.each(["saved", "draft", "companion-only draft"] as const)("retires a %s outline when the file on disk changes", async mode => {
  const f = fixture();
  const saved = f.props.document.text;
  const document = mode === "saved" ? f.props.document : {
    ...f.props.document, bufferDirty: mode === "draft", dirty: true, canCheckDraft: true,
    text: mode === "draft" ? saved + "\n" : saved, version: 3,
    companions: mode === "companion-only draft" ? [
      { path: "Peer.kt", text: "fun changed() = 1", savedBase: saved, lifetime: Symbol(), version: 2 },
    ] : [],
  };
  let onDisk = saved;
  let peerOnDisk = saved;
  let changeDuringRead = true;
  const readResult = vi.fn(async (request: KotlinStructureRequest) => {
    if (changeDuringRead) onDisk = "fun replacement() {}";
    return {
      requestId: request.requestId, path: request.path, truncated: false,
      symbols: [{ name: "app", kind: "function", range }],
    };
  });
  render(<KotlinStructurePanel {...f.props} document={document} getCurrentDocument={() => document}
    loadSaved={async filePath => ({ filePath, content: filePath === "Peer.kt" ? peerOnDisk : onDisk })}
    read={readResult}
    readProjectDraft={async (request, version) => ({ ...await readResult(request), version })} />);
  const read = screen.getByRole("button", { name: "Read Kotlin declarations" });
  if (mode !== "saved") {
    if (mode === "companion-only draft") peerOnDisk = "fun replacement() {}";
    else onDisk = "fun replacement() {}";
    fireEvent.click(read);
    expect((await screen.findByRole("alert")).textContent).toMatch(/changed on disk/);
    expect(readResult).not.toHaveBeenCalled();
    onDisk = saved;
    peerOnDisk = saved;
  }
  fireEvent.click(read);
  expect((await screen.findByRole("alert")).textContent).toMatch(/changed on disk/);
  expect(screen.queryByRole("button", { name: "Open function app" })).toBeNull();

  changeDuringRead = false;
  onDisk = saved;
  fireEvent.click(read);
  const symbol = await screen.findByRole("button", { name: "Open function app" });
  if (mode === "companion-only draft") peerOnDisk = "fun replacement() {}";
  else onDisk = "fun replacement() {}";
  fireEvent.click(symbol);
  expect((await screen.findByRole("alert")).textContent).toMatch(/changed on disk/);
  expect(screen.queryByRole("button", { name: "Open function app" })).toBeNull();
  expect(f.reveal).not.toHaveBeenCalled();
});

it("withdraws a Maven outline when the project context changes while the source stays open", async () => {
  const f = fixture();
  let projectRevision = 1;
  const props = { ...f.props, getProjectContextRevision: () => projectRevision };
  const { rerender } = render(<KotlinStructurePanel {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Read Kotlin declarations" }));
  const symbol = await screen.findByRole("button", { name: "Open function app" });
  ++projectRevision;
  await act(async () => { fireEvent.click(symbol); });
  expect(f.reveal).not.toHaveBeenCalled();
  rerender(<KotlinStructurePanel {...props} />);
  expect(screen.queryByRole("button", { name: "Open function app" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Read Kotlin declarations" }));
  await screen.findByRole("button", { name: "Open function app" });
  expect(f.read).toHaveBeenCalledTimes(2);
});

it("passes the evaluated Gradle context and retires a result when that context changes", async () => {
  const f = fixture();
  const gradleContext = {
    ...f.props.settings,
    contextHash: "evaluated", snapshotHash: "snapshot",
    contextSchemaVersion: "java-project-context-v7" as const, platformIdentities: [],
  };
  const view = render(<KotlinStructurePanel {...f.props} settings={{ ...f.props.settings, gradleContext }} />);
  fireEvent.click(screen.getByRole("button", { name: "Read Kotlin declarations" }));
  await screen.findByRole("button", { name: "Open function app" });
  expect(f.read).toHaveBeenCalledWith(expect.objectContaining({ gradleContext }), expect.any(Function), expect.any(AbortSignal));
  const next = { ...gradleContext, snapshotHash: "updated-snapshot" };
  view.rerender(<KotlinStructurePanel {...f.props} settings={{ ...f.props.settings, gradleContext: next }} />);
  expect(screen.queryByRole("button", { name: "Open function app" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Read Kotlin declarations" }));
  await screen.findByRole("button", { name: "Open function app" });
  expect(f.read).toHaveBeenLastCalledWith(expect.objectContaining({ gradleContext: next }), expect.any(Function), expect.any(AbortSignal));
});

it("reads Kotlin draft declarations and discards a reply after an edit to a captured Java companion", async () => {
  const f = fixture();
  const peer = { path: "Peer.kt", text: "fun value() = 1", savedBase: "fun value() = 0", lifetime: Symbol(), version: 2 };
  const java = { path: "Helper.java", text: "class Helper {}", savedBase: "class Helper {}\n", lifetime: Symbol(), version: 2 };
  let document = { ...f.props.document, bufferDirty: true, dirty: true, canCheckDraft: true, version: 7, companions: [java, peer] };
  type Result = KotlinStructureResult & { version: number };
  let resolve!: (result: Result) => void;
  const result = (request: KotlinStructureRequest, version: number, name: string): Result => ({
    requestId: request.requestId, version, path: request.path, truncated: false,
    symbols: [{ name, kind: "function", range }],
  });
  const readProjectDraft = vi.fn(async (
    request: KotlinStructureRequest, version: number,
    _companions: unknown, _isCurrent: () => boolean, _signal: AbortSignal,
  ) => result(request, version, "app"))
    .mockReturnValueOnce(new Promise(reply => { resolve = reply; }));
  const props = { ...f.props, getCurrentDocument: () => document, readProjectDraft,
    loadSaved: async (filePath: string) => ({
      filePath, content: [peer, java].find(item => item.path === filePath)?.savedBase ?? f.props.document.text,
    }),
  };
  const view = render(<KotlinStructurePanel {...props} document={document} />);
  fireEvent.click(screen.getByRole("button", { name: "Read Kotlin declarations" }));
  await waitFor(() => expect(readProjectDraft).toHaveBeenCalledTimes(1));
  expect(readProjectDraft).toHaveBeenCalledWith(
    expect.objectContaining({ text: document.text }), 7,
    [{ path: java.path, text: java.text, version: 2 }, { path: peer.path, text: peer.text, version: 2 }],
    expect.any(Function), expect.any(AbortSignal), f.props.document.text,
  );
  const [request] = readProjectDraft.mock.calls[0]!;
  document = { ...document, companions: [{ ...java, text: "class Helper { int value; }", version: 3 }, peer] };
  view.rerender(<KotlinStructurePanel {...props} document={document} />);
  expect(readProjectDraft.mock.calls[0][4].aborted).toBe(true);
  await act(async () => resolve(result(request, 7, "obsolete")));
  expect(screen.queryByRole("button", { name: "Open function obsolete" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Read Kotlin declarations" }));
  fireEvent.click(await screen.findByRole("button", { name: "Open function app" }));
  await waitFor(() => expect(f.reveal).toHaveBeenCalledWith(document.path, range, expect.any(Function)));
  expect(f.read).not.toHaveBeenCalled();

  const pending = new Promise<Result>(reply => { resolve = reply; });
  readProjectDraft.mockReturnValueOnce(pending);
  fireEvent.click(screen.getByRole("button", { name: "Read Kotlin declarations" }));
  await waitFor(() => expect(readProjectDraft).toHaveBeenCalledTimes(3));
  view.rerender(<KotlinStructurePanel {...props} active={false} document={document} />);
  const [closedRequest, version, , , signal] = readProjectDraft.mock.calls[2];
  expect(signal.aborted).toBe(true);
  await act(async () => resolve(result(closedRequest, version, "closed")));
  expect(screen.queryByRole("button", { name: "Open function closed" })).toBeNull();
});

it("replaces a pending draft outline with saved declarations when the same buffer is saved", async () => {
  const f = fixture();
  const text = "fun /* 😀 */ state(): Thread.State = Thread.State.NEW";
  const stateRange = { start: { line: 0, character: 13 }, end: { line: 0, character: 18 } };
  let document = { ...f.props.document, text, bufferDirty: true, dirty: true, canCheckDraft: true, version: 7, companions: [] };
  type DraftResult = KotlinStructureResult & { version: number };
  let finishDraft!: (result: DraftResult) => void;
  const draftReply = new Promise<DraftResult>(resolve => { finishDraft = resolve; });
  const readProjectDraft = vi.fn((
    _request: KotlinStructureRequest, _version: number, _companions: unknown,
    _isCurrent: () => boolean, _signal: AbortSignal,
  ) => draftReply);
  f.read.mockImplementation(async request => ({
    requestId: request.requestId, path: request.path, truncated: false,
    symbols: [{ name: "state", kind: "function", range: stateRange }],
  }));
  const props = { ...f.props, getCurrentDocument: () => document, readProjectDraft,
    loadSaved: async (filePath: string) => ({ filePath, content: document.dirty ? f.props.document.text : text }),
  };
  const view = render(<KotlinStructurePanel {...props} document={document} />);
  const read = () => fireEvent.click(screen.getByRole("button", { name: "Read Kotlin declarations" }));
  read();
  await waitFor(() => expect(readProjectDraft).toHaveBeenCalledTimes(1));
  const [request, version, , , signal] = readProjectDraft.mock.calls[0]!;
  document = { ...document, bufferDirty: false, dirty: false };
  view.rerender(<KotlinStructurePanel {...props} document={document} />);
  expect(signal.aborted).toBe(true);

  read();
  await screen.findByRole("button", { name: "Open function state" });
  await act(async () => finishDraft({
    requestId: request.requestId, version, path: request.path, truncated: false,
    symbols: [{ name: "obsolete", kind: "function", range }],
  }));
  expect(f.read).toHaveBeenLastCalledWith(expect.objectContaining({ text }), expect.any(Function), expect.any(AbortSignal));
  expect(screen.queryByRole("button", { name: "Open function obsolete" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open function state" }));
  await waitFor(() => expect(f.reveal).toHaveBeenCalledWith(document.path, stateRange, expect.any(Function)));
});

it("withholds analysis for drafts and drops a result when the file becomes dirty", async () => {
  const f = fixture();
  let resolve!: (result: KotlinStructureResult) => void;
  f.read.mockReturnValueOnce(new Promise(result => { resolve = result; }));
  const view = render(<KotlinStructurePanel {...f.props} />);
  fireEvent.click(screen.getByRole("button", { name: "Read Kotlin declarations" }));
  view.rerender(<KotlinStructurePanel {...f.props} document={{ ...f.props.document, bufferDirty: true, dirty: true }} />);
  await act(async () => resolve({
    requestId: f.read.mock.calls[0]![0].requestId, path: "App.kt", truncated: false,
    symbols: [{ name: "app", kind: "function", range }],
  }));
  const button = screen.getByRole("button", { name: "Read Kotlin declarations" }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Open function app" })).toBeNull();
});

it("opens declarations for the current script draft and ignores results after a version change", async () => {
  const f = fixture();
  let document = { ...f.props.document, path: "Demo.kts", text: "val draft = 42",
    bufferDirty: true, dirty: true, canCheckDraft: true, version: 4 };
  type Result = KotlinStructureResult & { version: number };
  let resolve!: (result: Result) => void;
  const result = (request: KotlinStructureRequest, version: number, name: string): Result => ({
    requestId: request.requestId, path: request.path, version, truncated: false,
    symbols: [{ name, kind: "property", range }],
  });
  const readScriptDraft = vi.fn(async (request: KotlinStructureRequest, version: number) =>
    result(request, version, "draft"));
  readScriptDraft.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const props = { ...f.props, savedScriptAvailable: true, readScriptDraft,
    getCurrentDocument: () => document };
  const view = render(<KotlinStructurePanel {...props} document={document} />);
  const read = () => fireEvent.click(screen.getByRole("button", { name: "Read Kotlin declarations" }));
  read();
  await waitFor(() => expect(readScriptDraft).toHaveBeenCalledTimes(1));
  const [firstRequest] = readScriptDraft.mock.calls[0]!;
  document = { ...document, version: 5 };
  view.rerender(<KotlinStructurePanel {...props} document={document} />);
  await act(async () => resolve(result(firstRequest, 4, "old")));
  expect(screen.queryByRole("button", { name: "Open property old" })).toBeNull();

  read();
  fireEvent.click(await screen.findByRole("button", { name: "Open property draft" }));
  expect(readScriptDraft).toHaveBeenLastCalledWith(expect.objectContaining({ text: document.text }), 5,
    expect.any(Function), expect.any(AbortSignal), f.props.document.text);
  await waitFor(() => expect(f.reveal).toHaveBeenCalledWith("Demo.kts", range, expect.any(Function)));
  expect(f.read).not.toHaveBeenCalled();
});

it("keeps an unsupported Kotlin DSL script out of the standalone outline", () => {
  const f = fixture();
  const document = { ...f.props.document, path: "build.gradle.kts" };
  render(<KotlinStructurePanel {...f.props} document={document} getCurrentDocument={() => document}
    savedScriptAvailable />);
  expect((screen.getByRole("button", { name: "Read Kotlin declarations" }) as HTMLButtonElement).disabled).toBe(true);
});

it("withdraws the saved outline from the build draft through synchronization", async () => {
  const f = fixture();
  let document = { ...f.props.document, buildInputBlock: undefined as string | undefined, buildInputsRevision: 1 };
  const props = { ...f.props, getCurrentDocument: () => document };
  const view = render(<KotlinStructurePanel {...props} document={document} />);
  const read = screen.getByRole("button", { name: "Read Kotlin declarations" }) as HTMLButtonElement;
  fireEvent.click(read);
  await screen.findByRole("button", { name: "Open function app" });

  document = { ...document, buildInputBlock: "Save or discard the modified Maven or Gradle build files.", buildInputsRevision: 2 };
  view.rerender(<KotlinStructurePanel {...props} document={document} />);
  expect(read.disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Open function app" })).toBeNull();
  expect(screen.getByText(/modified Maven or Gradle build files/u)).toBeTruthy();
  document = { ...document, buildInputBlock: "Synchronize the project in Java Project before using Kotlin project analysis.",
    buildInputsRevision: 3 };
  view.rerender(<KotlinStructurePanel {...props} document={document} />);
  expect(read.disabled).toBe(true);
  expect(screen.getByText(/Synchronize the project in Java Project/u)).toBeTruthy();
  expect(f.read).toHaveBeenCalledTimes(1);

  document = { ...document, buildInputBlock: undefined };
  view.rerender(<KotlinStructurePanel {...props} document={document} />);
  expect(read.disabled).toBe(false);
  expect(screen.queryByRole("button", { name: "Open function app" })).toBeNull();
  fireEvent.click(read);
  await screen.findByRole("button", { name: "Open function app" });
  expect(f.read).toHaveBeenCalledTimes(2);
});
