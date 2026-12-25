import { expect, it, vi } from "vitest";
import type { WorkspaceTerminalPort } from "../ports/workspace-terminal-port";
import { WorkspaceTerminalController } from "./WorkspaceTerminalController";
import { WorkspaceTerminalHarnessSessions } from "./WorkspaceTerminalHarnessSessions";

function fixture() {
  const port: WorkspaceTerminalPort = {
    capabilities: vi.fn(async (context) => ({
      ...context, available: true, reason: null, defaultShell: "/bin/bash",
      harnesses: [{ id: "agent", label: "Local agent" }],
    })),
    start: vi.fn(async (request) => ({
      ...request, sessionId: request.harness ?? "shell", state: "running",
      cursor: 0, firstCursor: 0, nextCursor: 0, endCursor: 0,
      pid: 3, cwd: "/workspace", shell: "/tools/program", dataBase64: "",
      reset: false, error: null, exitCode: null,
    })),
    read: vi.fn<WorkspaceTerminalPort["read"]>(() => new Promise(() => undefined)),
    write: vi.fn(), stop: vi.fn(), resize: vi.fn(), close: vi.fn().mockResolvedValue(undefined),
  };
  const terminal = new WorkspaceTerminalController(port);
  const provider = new WorkspaceTerminalHarnessSessions(terminal);
  const start = async () => {
    terminal.setContext({ workspaceId: "one", generation: 1 });
    await vi.waitFor(() => expect(terminal.getState().capabilities?.available).toBe(true));
    terminal.trust(true);
    await terminal.startHarness(".", "agent");
  };
  return { port, terminal, provider, start };
}

it("reopens the retained agent without starting a process or listing the general shell", async () => {
  const { port, terminal, provider, start } = fixture();
  try {
    await start();
    await terminal.start(".");
    const snapshot = provider.getSnapshot();
    expect(snapshot.sessions).toMatchObject([{ id: "agent", label: "Local agent", state: "running", action: "stop" }]);
    expect(terminal.getState().activeSessionId).toBe("shell");
    expect(provider.select("shell", snapshot)).toBe(false);
    expect(provider.select("agent", snapshot)).toBe(true);
    expect(provider.getSnapshot()).toBe(snapshot);
    expect(terminal.getState().activeSessionId).toBe("agent");
    expect(port.start).toHaveBeenCalledTimes(2);
  } finally { terminal.dispose(); }
});

it("refuses a selection from before an agent with the same id was closed and replaced", async () => {
  const { port, terminal, provider, start } = fixture();
  try {
    await start();
    const retired = provider.getSnapshot();
    await terminal.stop(true);
    await terminal.startHarness(".", "agent");
    await terminal.start(".");
    expect(provider.getSnapshot().sessions).toEqual(retired.sessions);
    expect(provider.select("agent", retired)).toBe(false);
    expect(terminal.getState().activeSessionId).toBe("shell");
    expect(provider.select("agent", provider.getSnapshot())).toBe(true);
    expect(port.start).toHaveBeenCalledTimes(3);
  } finally { terminal.dispose(); }
});

it("preserves the admitted agent identity when a later output response claims a different program", async () => {
  const { port, terminal, provider, start } = fixture();
  try {
    await start();
    const admitted = terminal.getState().sessions[0].snapshot;
    vi.mocked(port.read).mockResolvedValueOnce({ ...admitted, harness: "other" });
    await vi.waitFor(() => expect(terminal.getState().sessions[0].readError).toContain("changed the session's agent identity"));
    expect(provider.getSnapshot().sessions).toMatchObject([{ id: "agent", label: "Local agent", state: "running" }]);
  } finally { terminal.dispose(); }
});

it("stops and closes the captured agent without changing a different active terminal", async () => {
  const { port, terminal, provider, start } = fixture();
  try {
    await start();
    const agent = terminal.getState().sessions[0].snapshot;
    vi.mocked(port.stop).mockResolvedValue({ ...agent, state: "stopped" });
    await terminal.start(".");
    await provider.perform("agent", "stop", provider.getSnapshot());
    expect(port.stop).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "agent" }));
    expect(terminal.getState().activeSessionId).toBe("shell");
    const stopped = provider.getSnapshot();
    expect(stopped.sessions[0]).toMatchObject({ state: "stopped", action: "close" });
    expect(provider.select("agent", stopped)).toBe(true);
    terminal.select("shell");
    await provider.perform("agent", "close", stopped);
    expect(port.close).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "agent" }));
    expect(terminal.getState().activeSessionId).toBe("shell");
    expect(provider.getSnapshot().sessions).toEqual([]);
  } finally { terminal.dispose(); }
});

it("refuses a stale, untrusted or mismatched action without contacting the provider", async () => {
  const { port, terminal, provider, start } = fixture();
  try {
    await start();
    const first = provider.getSnapshot();
    await terminal.stop(true);
    await terminal.startHarness(".", "agent");
    const replacement = provider.getSnapshot();
    await provider.perform("agent", "stop", first);
    await provider.perform("agent", "close", replacement);
    terminal.trust(false);
    await provider.perform("agent", "stop", replacement);
    terminal.trust(true);
    await provider.perform("agent", "stop", replacement);
    expect(port.stop).not.toHaveBeenCalled();
    expect(port.close).toHaveBeenCalledOnce();
    expect(provider.getSnapshot().sessions[0].state).toBe("running");
  } finally { terminal.dispose(); }
});

it("keeps a failed Stop retryable and ignores a late failure after workspace retirement", async () => {
  const { port, terminal, provider, start } = fixture();
  try {
    await start();
    vi.mocked(port.stop).mockRejectedValueOnce(new Error("Could not stop the process"));
    await provider.perform("agent", "stop", provider.getSnapshot());
    expect(provider.getSnapshot().sessions[0]).toMatchObject({
      state: "running", action: "stop", busy: false, error: "Could not stop the process",
    });

    let reject!: (error: Error) => void;
    vi.mocked(port.stop).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    const pending = provider.perform("agent", "stop", provider.getSnapshot());
    expect(provider.getSnapshot().sessions[0]).toMatchObject({ busy: true, action: null, error: null });
    await provider.perform("agent", "stop", provider.getSnapshot());
    expect(port.stop).toHaveBeenCalledTimes(2);
    terminal.setContext({ workspaceId: "other", generation: 2 });
    await start();
    reject(new Error("The earlier session could not be stopped"));
    await pending;
    expect(provider.getSnapshot().sessions[0]).toMatchObject({ busy: false, action: "stop", error: null });
    expect(terminal.getState().error).toBeNull();
  } finally { terminal.dispose(); }
});

it("derives working/idle activity from observed PTY cursor advances and flags background exits", async () => {
  vi.useFakeTimers();
  let clock = 1_000;
  const { port, terminal, start } = fixture();
  const pendingReads: Array<(value: Awaited<ReturnType<typeof port.read>>) => void> = [];
  vi.mocked(port.read).mockImplementation(() => new Promise((resolve) => { pendingReads.push(resolve); }));
  const tracked = new WorkspaceTerminalHarnessSessions(terminal, () => clock, 5_000);
  const listener = vi.fn();
  const unsubscribe = tracked.subscribe(listener);
  try {
    await start();
    expect(tracked.getSnapshot().sessions[0]).toMatchObject({ activity: "idle", unseenExit: false });
    const admitted = terminal.getState().sessions[0].snapshot;

    await vi.advanceTimersByTimeAsync(150);
    clock = 2_000;
    pendingReads.shift()?.({
      ...admitted, firstCursor: 0, nextCursor: 2, endCursor: 2, dataBase64: btoa("ok"),
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(tracked.getSnapshot().sessions[0].activity).toBe("working");

    clock = 7_500;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(tracked.getSnapshot().sessions[0].activity).toBe("idle");

    await terminal.start(".");
    expect(terminal.getState().activeSessionId).toBe("shell");
    const agentRead = pendingReads.pop();
    expect(agentRead).toBeDefined();
    agentRead?.({
      ...admitted, sessionId: "agent", state: "exited", exitCode: 0, firstCursor: 2, nextCursor: 2, endCursor: 2,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(tracked.getSnapshot().sessions[0]).toMatchObject({
      state: "exited", activity: "exited", unseenExit: true,
    });
    expect(tracked.select("agent", tracked.getSnapshot())).toBe(true);
    expect(tracked.getSnapshot().sessions[0].unseenExit).toBe(false);
  } finally {
    unsubscribe();
    terminal.dispose();
    vi.useRealTimers();
  }
});
