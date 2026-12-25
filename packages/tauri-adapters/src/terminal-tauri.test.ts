import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TauriTerminalAdapter } from "./terminal-tauri";
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: class { constructor(readonly onmessage: (event: unknown) => void) {} },
}));
const native = vi.mocked(invoke);
const context = { workspaceId: "one", generation: 1, clientId: "renderer-one" };
const request = { ...context, sessionId: "pty-1", cursor: 0 };
const firstLaunch = "00000000-0000-4000-8000-000000000001";
const secondLaunch = "00000000-0000-4000-8000-000000000002";
const firstRecovery = "00000000-0000-4000-8000-000000000003";
const secondRecovery = "00000000-0000-4000-8000-000000000004";
const launchedId = (id: string) => `terminal-launch-${id}`;
const result = {
  ...context,
  sessionId: "pty-1",
  state: "running",
  pid: 42,
  shell: "/bin/bash",
  cwd: "/workspace",
  cols: 80,
  rows: 24,
  dataBase64: btoa("raw\u001b"),
  firstCursor: 0,
  nextCursor: 4,
  endCursor: 4,
  reset: false,
  exitCode: null,
  error: null,
};
beforeEach(() => {
  native.mockReset();
  vi.spyOn(crypto, "randomUUID")
    .mockReturnValueOnce(firstLaunch).mockReturnValueOnce(firstRecovery)
    .mockReturnValueOnce(secondLaunch).mockReturnValue(secondRecovery);
});
afterEach(() => vi.restoreAllMocks());

it("accepts only history matching the workspace activation, discovered executable and selected conversation", async () => {
  const adapter = new TauriTerminalAdapter();
  const conversation = { id: firstLaunch, title: "Fixture", updatedAt: 1 };
  const history = { kind: "conversation", conversation, messages: [{ role: "assistant", text: "Reply" }], partial: false };
  const response = { ...context, authorityRevision: 7, discoveryId: "2", history };
  const read = () => adapter.conversationHistory(context, 7, "codex", "2", firstLaunch);
  native.mockResolvedValueOnce(response);
  expect(await read()).toEqual(history);
  expect(native).toHaveBeenLastCalledWith("read_agent_conversation_history", {
    request: { context, authorityRevision: 7, harness: "codex", discoveryId: "2", trusted: true, conversationId: firstLaunch },
  });
  native.mockResolvedValueOnce({ ...response, authorityRevision: 8 });
  await expect(read()).rejects.toThrow("Stale agent history response");
  native.mockResolvedValueOnce({ ...response, history: { ...history, conversation: { ...conversation, id: secondLaunch } } });
  await expect(read()).rejects.toThrow("stale agent conversation history");
});

it("stops the exact registered turn when Stop overtakes registration", async () => {
  const adapter = new TauriTerminalAdapter();
  const stop = new AbortController();
  const progress = vi.fn();
  let settle!: (response: unknown) => void;
  native.mockImplementationOnce(() => new Promise(resolve => { settle = resolve; }));
  native.mockResolvedValueOnce(undefined);
  const outcome = adapter.sendConversationTurn(context, 7, "codex", "2", {
    conversationId: firstRecovery, text: "Follow up", progress, signal: stop.signal,
  });
  const [command, arguments_] = native.mock.calls[0];
  expect(command).toBe("send_agent_conversation_turn");
  const { request: turn, progress: channel } = arguments_ as unknown as {
    request: { identity: { requestId: string; scope: { context: typeof context; conversationId: string } } };
    progress: { onmessage(event: unknown): void };
  };
  stop.abort();
  expect(native).toHaveBeenCalledTimes(1);
  channel.onmessage({ kind: "registered" });
  expect(native).toHaveBeenLastCalledWith("stop_agent_conversation_turn", { identity: turn.identity });
  channel.onmessage({ kind: "accepted", turnId: secondLaunch });
  settle({ requestId: turn.identity.requestId, conversationId: firstRecovery, outcome: { status: "interrupted", turnId: secondLaunch } });
  await expect(outcome).resolves.toEqual({ conversationId: firstRecovery, outcome: { status: "interrupted", turnId: secondLaunch } });
  expect(progress).toHaveBeenCalledWith({ kind: "accepted", turnId: secondLaunch });
});

it("correlates a newly created conversation to the registration before exposing its turn", async () => {
  const adapter = new TauriTerminalAdapter();
  const progress = vi.fn();
  const send = () => adapter.sendConversationTurn(context, 7, "codex", "2", {
    conversationId: null, text: "First message", progress, signal: new AbortController().signal,
  });
  const complete = (returnedId: string) => {
    native.mockImplementationOnce((_command, arguments_) => {
      const { request, progress: channel } = arguments_ as unknown as {
        request: { identity: { requestId: string } }; progress: { onmessage(event: unknown): void };
      };
      expect(request).toMatchObject({ startConversation: true, identity: { scope: { conversationId: null } } });
      channel.onmessage({ kind: "registered" });
      channel.onmessage({ kind: "created", conversationId: firstRecovery });
      channel.onmessage({ kind: "accepted", turnId: secondLaunch });
      return Promise.resolve({ requestId: request.identity.requestId, conversationId: returnedId,
        outcome: { status: "completed", turnId: secondLaunch, text: "Reply", truncated: false } });
    });
    return send();
  };
  await expect(complete(firstRecovery)).resolves.toMatchObject({ conversationId: firstRecovery, outcome: { status: "completed" } });
  await expect(complete(secondRecovery)).rejects.toThrow("Invalid or stale agent turn");
});

it("retires an uncorrelated delta instead of exposing it as the selected agent's text", async () => {
  const stop = new AbortController();
  const progress = vi.fn();
  native.mockImplementationOnce((_command, arguments_) => {
    const channel = (arguments_ as unknown as { progress: { onmessage(event: unknown): void } }).progress;
    channel.onmessage({ kind: "registered" });
    channel.onmessage({ kind: "accepted", turnId: firstLaunch });
    channel.onmessage({ kind: "delta", turnId: secondLaunch, text: "Foreign turn text" });
    return Promise.resolve({});
  }).mockResolvedValueOnce(undefined);
  await expect(new TauriTerminalAdapter().sendConversationTurn(context, 7, "codex", "2", {
    conversationId: firstRecovery, text: "Follow up", progress, signal: stop.signal,
  })).rejects.toThrow("Invalid or stale agent turn");
  expect(progress.mock.calls).toEqual([[{ kind: "accepted", turnId: firstLaunch }]]);
  expect(native.mock.calls[1][0]).toBe("stop_agent_conversation_turn");
});

describe("native PTY adapter", () => {
  it("uses closed nested native requests and preserves raw output/control bytes", async () => {
    native.mockResolvedValue(result);
    const adapter = new TauriTerminalAdapter();
    expect((await adapter.read(request)).dataBase64).toBe(result.dataBase64);
    expect(native).toHaveBeenCalledWith("read_workspace_terminal", {
      request: { context, sessionId: "pty-1", cursor: 0 },
    });
    native.mockResolvedValue({ ...context, sessionId: "pty-1", acceptedBytes: 0 });
    expect((await adapter.write({ ...request, dataBase64: btoa("\u0003") })).acceptedBytes).toBe(0);
  });
  it.each([
    { workspaceId: "two" },
    { generation: 2 },
    { clientId: "old-renderer" },
    { sessionId: "other" },
    { state: "success" },
    { pid: 0 },
    { nextCursor: 5 },
    { dataBase64: "bad$" },
    { endCursor: 3 },
    { exitCode: -1 },
    { cols: 0 },
  ])("rejects malformed or stale snapshots %j", async (patch) => {
    native.mockResolvedValue({ ...result, ...patch });
    await expect(new TauriTerminalAdapter().read(request)).rejects.toThrow();
  });
  it("refuses a missing provider and never supplies a fallback exit status", async () => {
    native.mockRejectedValue(new Error("provider missing"));
    await expect(
      new TauriTerminalAdapter().start({ ...context, trusted: true, cwd: ".", cols: 80, rows: 24 }),
    ).rejects.toThrow();
    native.mockResolvedValue({ ...context, sessionId: "pty-1" });
    await expect(
      new TauriTerminalAdapter().write({ ...request, dataBase64: btoa("x") }),
    ).rejects.toThrow("acknowledgement");
  });
});

it("validates discovered harness IDs and correlates the started terminal program", async () => {
  const adapter = new TauriTerminalAdapter();
  const caps = { ...context, available: true, defaultShell: "/bin/bash", reason: null };
  const codex = { id: "codex", label: "Codex", discoveryId: "2" };
  const pi = { id: "pi", label: "Pi", discoveryId: "1" };
  native.mockResolvedValueOnce({ ...caps, harnesses: [codex] });
  expect((await adapter.capabilities(context)).harnesses).toEqual([codex]);
  native.mockResolvedValueOnce({ ...caps, harnesses: [pi] });
  expect((await adapter.capabilities(context, "refresh")).harnesses).toEqual([pi]);
  expect(native).toHaveBeenLastCalledWith("get_workspace_terminal_capabilities", { request: context, refresh: true });
  native.mockResolvedValueOnce({ ...caps, defaultShell: null, harnesses: [codex] });
  expect((await adapter.capabilities(context)).available).toBe(true);
  native.mockResolvedValueOnce({ ...caps, harnesses: [{ ...codex, id: "../codex" }] });
  await expect(adapter.capabilities(context)).rejects.toThrow("terminal capabilities");
  native.mockResolvedValueOnce({ ...caps, harnesses: [codex, { ...pi, discoveryId: codex.discoveryId }] });
  await expect(adapter.capabilities(context)).rejects.toThrow("terminal capabilities");
  const start = { ...context, trusted: true, cwd: ".", harness: "codex", harnessDiscoveryId: codex.discoveryId, cols: 80, rows: 24 };
  await expect(adapter.start({ ...start, harnessDiscoveryId: undefined })).rejects.toThrow("Refresh agents");
  await expect(adapter.start({ ...start, harness: undefined })).rejects.toThrow("Refresh agents");
  native.mockResolvedValueOnce({ ...result, sessionId: launchedId(firstLaunch), harness: "codex", shell: "/tools/codex" });
  expect((await adapter.start(start)).harness).toBe("codex");
  expect(native).toHaveBeenLastCalledWith("start_workspace_terminal", {
    request: expect.objectContaining({ context, launchId: firstLaunch, recoveryId: firstRecovery, harnessDiscoveryId: codex.discoveryId }),
  });
  native.mockResolvedValueOnce({ ...result, sessionId: launchedId(secondLaunch) });
  native.mockResolvedValueOnce(undefined);
  await expect(adapter.start(start)).rejects.toThrow("Unexpected terminal program");
  expect(native).toHaveBeenLastCalledWith("cancel_workspace_terminal_launch", {
    request: { context, launchId: secondLaunch, recoveryId: secondRecovery },
  });
});

it("does not close a previously accepted session when a launch returns its identity", async () => {
  const adapter = new TauriTerminalAdapter();
  const start = { ...context, trusted: true, cwd: ".", cols: 80, rows: 24 };
  native.mockResolvedValueOnce({ ...result, sessionId: launchedId(firstLaunch) });
  await adapter.start(start);
  native.mockResolvedValueOnce({ ...result, sessionId: launchedId(firstLaunch), dataBase64: "invalid!" });
  native.mockResolvedValueOnce(undefined);
  await expect(adapter.start(start)).rejects.toThrow("Stale terminal response");
  expect(native).toHaveBeenLastCalledWith("cancel_workspace_terminal_launch", {
    request: { context, launchId: secondLaunch, recoveryId: secondRecovery },
  });
});

it("closes a correlated process when its initial snapshot is invalid", async () => {
  const start = { ...context, trusted: true, cwd: ".", cols: 80, rows: 24 };
  native.mockResolvedValueOnce({ ...result, sessionId: launchedId(firstLaunch), dataBase64: "invalid!" });
  native.mockResolvedValueOnce(undefined);
  await expect(new TauriTerminalAdapter().start(start)).rejects.toThrow("Invalid terminal snapshot");
  expect(native).toHaveBeenLastCalledWith("cancel_workspace_terminal_launch", {
    request: { context, launchId: firstLaunch, recoveryId: firstRecovery },
  });
});

it("closes a newly started process if its first output skips bytes without a reset", async () => {
  const start = { ...context, trusted: true, cwd: ".", cols: 80, rows: 24 };
  native.mockResolvedValueOnce({ ...result, sessionId: launchedId(firstLaunch), firstCursor: 1, nextCursor: 5, endCursor: 5 });
  native.mockResolvedValueOnce(undefined);
  await expect(new TauriTerminalAdapter().start(start)).rejects.toThrow("Terminal output arrived out of order");
  expect(native).toHaveBeenLastCalledWith("cancel_workspace_terminal_launch", {
    request: { context, launchId: firstLaunch, recoveryId: firstRecovery },
  });
});

it("accepts a declared output reset when initial terminal history was discarded", async () => {
  const start = { ...context, trusted: true, cwd: ".", cols: 80, rows: 24 };
  native.mockResolvedValueOnce({ ...result, sessionId: launchedId(firstLaunch), reset: true, firstCursor: 100, nextCursor: 104, endCursor: 104 });
  expect((await new TauriTerminalAdapter().start(start)).reset).toBe(true);
  expect(native).toHaveBeenCalledTimes(1);
});

it("reports when cleanup of an invalid initial snapshot fails", async () => {
  const start = { ...context, trusted: true, cwd: ".", cols: 80, rows: 24 };
  native.mockResolvedValueOnce({ ...result, sessionId: launchedId(firstLaunch), dataBase64: "invalid!" });
  native.mockRejectedValueOnce(new Error("process still running"));
  await expect(new TauriTerminalAdapter().start(start)).rejects.toThrow("could not be canceled");
});

it("can clean up a launch when the response has no usable session identity", async () => {
  const start = { ...context, trusted: true, cwd: ".", cols: 80, rows: 24 };
  native.mockResolvedValueOnce({ ...context });
  native.mockResolvedValueOnce(undefined);
  await expect(new TauriTerminalAdapter().start(start)).rejects.toThrow("Stale terminal response");
  expect(native).toHaveBeenLastCalledWith("cancel_workspace_terminal_launch", {
    request: { context, launchId: firstLaunch, recoveryId: firstRecovery },
  });
});

it("cleans up only the requested launch for an uncorrelated response", async () => {
  const start = { ...context, trusted: true, cwd: ".", cols: 80, rows: 24 };
  native.mockResolvedValueOnce({ ...result, workspaceId: "other", dataBase64: "invalid!" });
  native.mockResolvedValueOnce(undefined);
  await expect(new TauriTerminalAdapter().start(start)).rejects.toThrow("Stale terminal response");
  expect(native).toHaveBeenLastCalledWith("cancel_workspace_terminal_launch", {
    request: { context, launchId: firstLaunch, recoveryId: firstRecovery },
  });
});

it("cancels the owned launch when the start invocation fails without a response", async () => {
  const start = { ...context, trusted: true, cwd: ".", cols: 80, rows: 24 };
  native.mockRejectedValueOnce(new Error("transport interrupted"));
  native.mockResolvedValueOnce(undefined);
  await expect(new TauriTerminalAdapter().start(start)).rejects.toThrow("transport interrupted");
  expect(native).toHaveBeenLastCalledWith("cancel_workspace_terminal_launch", {
    request: { context, launchId: firstLaunch, recoveryId: firstRecovery },
  });
});

it("does not invoke native startup when cancellation precedes the request", async () => {
  const abort = new AbortController();
  abort.abort();
  const start = { ...context, trusted: true, cwd: ".", cols: 80, rows: 24 };
  await expect(new TauriTerminalAdapter().start(start, abort.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(native).not.toHaveBeenCalled();
});

it("cancels a pending native launch and ignores its late response", async () => {
  let finish!: (value: unknown) => void;
  native.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
    .mockResolvedValueOnce(undefined);
  const abort = new AbortController();
  const start = { ...context, trusted: true, cwd: ".", cols: 80, rows: 24 };
  const pending = new TauriTerminalAdapter().start(start, abort.signal);
  abort.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(native).toHaveBeenLastCalledWith("cancel_workspace_terminal_launch", {
    request: { context, launchId: firstLaunch, recoveryId: firstRecovery },
  });
  finish({ ...result, sessionId: launchedId(firstLaunch) });
  await Promise.resolve();
  expect(native).toHaveBeenCalledTimes(2);
});

it("reports failed native cancellation without accepting a late response", async () => {
  let finish!: (value: unknown) => void;
  native.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
    .mockRejectedValueOnce(new Error("process still running"));
  const abort = new AbortController();
  const start = { ...context, trusted: true, cwd: ".", cols: 80, rows: 24 };
  const pending = new TauriTerminalAdapter().start(start, abort.signal);
  abort.abort();
  await expect(pending).rejects.toThrow("could not be canceled");
  finish({ ...result, sessionId: launchedId(firstLaunch) });
  await Promise.resolve();
  expect(native).toHaveBeenCalledTimes(2);
});

it("does not cancel a successfully accepted launch on a later abort", async () => {
  const abort = new AbortController();
  const start = { ...context, trusted: true, cwd: ".", cols: 80, rows: 24 };
  native.mockResolvedValueOnce({ ...result, sessionId: launchedId(firstLaunch) });
  await new TauriTerminalAdapter().start(start, abort.signal);
  abort.abort();
  expect(native).toHaveBeenCalledTimes(1);
});

it("does not start when launch and recovery identities are equal", async () => {
  vi.mocked(crypto.randomUUID).mockReset().mockReturnValue(firstLaunch);
  const start = { ...context, trusted: true, cwd: ".", cols: 80, rows: 24 };
  await expect(new TauriTerminalAdapter().start(start)).rejects.toThrow("recovery is unavailable");
  expect(native).not.toHaveBeenCalled();
});
