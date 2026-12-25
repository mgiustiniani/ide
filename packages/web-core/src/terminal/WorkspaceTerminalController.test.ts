import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceTerminalPort } from "../ports/workspace-terminal-port";
import type { RawTerminalFeedEvent, WorkspaceTerminalSnapshot } from "@ide/contracts";
import { WorkspaceTerminalController } from "./WorkspaceTerminalController";
const bytes = (text: string) => btoa(text);
function snapshot(
  context: any,
  extra: Partial<WorkspaceTerminalSnapshot> = {},
): WorkspaceTerminalSnapshot {
  return {
    ...context,
    sessionId: "pty-1",
    cursor: 0,
    state: "running",
    pid: 42,
    shell: "/bin/bash",
    cwd: "/workspace",
    cols: 80,
    rows: 24,
    dataBase64: "",
    firstCursor: 0,
    nextCursor: 0,
    endCursor: 0,
    reset: false,
    exitCode: null,
    error: null,
    ...extra,
  };
}
function setup() {
  const port: WorkspaceTerminalPort = {
    capabilities: vi.fn(async (context) => ({
      ...context,
      available: true,
      defaultShell: "/bin/bash",
      reason: null,
    })),
    start: vi.fn(async (request) => snapshot(request)),
    read: vi.fn(async (request) =>
      snapshot(request, {
        firstCursor: request.cursor,
        nextCursor: request.cursor,
        endCursor: request.cursor,
      }),
    ),
    write: vi.fn(async (request) => ({
      ...request,
      acceptedBytes: atob(request.dataBase64).length,
    })),
    resize: vi.fn(async (request) => snapshot(request, { cols: request.cols, rows: request.rows })),
    stop: vi.fn(async (request) =>
      snapshot(request, {
        state: "stopped",
        firstCursor: request.cursor,
        nextCursor: request.cursor,
        endCursor: request.cursor,
      }),
    ),
    close: vi.fn().mockResolvedValue(undefined),
  };
  const controller = new WorkspaceTerminalController(port);
  controller.setContext({ workspaceId: "one", generation: 1 });
  return { controller, port };
}
const tick = () => vi.advanceTimersByTimeAsync(0);
let controllers: WorkspaceTerminalController[];
beforeEach(() => {
  vi.useFakeTimers();
  controllers = [];
});
afterEach(() => {
  for (const controller of controllers) controller.dispose();
  vi.useRealTimers();
});
async function running() {
  const item = setup();
  controllers.push(item.controller);
  await tick();
  item.controller.trust(true);
  await item.controller.start(".");
  return item;
}
describe("interactive workspace terminal transport", () => {
  it.each([{ workspaceId: "other" }, { generation: 2 }, { clientId: "other" }])(
    "refuses terminal capabilities with a different context before any launch: %o", async (mismatch) => {
    const initial = setup();
    controllers.push(initial.controller);
    initial.controller.dispose();
    vi.mocked(initial.port.capabilities).mockImplementationOnce(async (context) => ({
      ...context, ...mismatch, available: true, defaultShell: "/bin/bash", reason: null,
    }));
    const controller = new WorkspaceTerminalController(initial.port);
    controllers.push(controller);
    controller.setContext({ workspaceId: "one", generation: 1 });
    await tick();
    controller.trust(true);
    await controller.start(".");
    expect(initial.port.start).not.toHaveBeenCalled();
    expect(controller.getState().capabilities?.available).toBe(false);
    expect(controller.getState().capabilities?.reason).toMatch(/stale/i);
  });
  it("enforces terminal capacity before asking any provider to start a ninth session", async () => {
    const { controller, port } = setup();
    controllers.push(controller);
    await tick();
    controller.trust(true);
    let sequence = 0;
    vi.mocked(port.start).mockImplementation(async (request) => snapshot(request, { sessionId: `pty-${++sequence}` }));
    for (let index = 0; index < 9; index++) await controller.start(".");
    expect(port.start).toHaveBeenCalledTimes(8);
    expect(controller.getState().sessions).toHaveLength(8);
    expect(controller.getState().error).toMatch(/close a terminal/i);
  });
  it("keeps read failures with their session while other output continues and clears them on recovery", async () => {
    const { controller, port } = await running();
    vi.mocked(port.start).mockImplementationOnce(async (request) => snapshot(request, { sessionId: "pty-2" }));
    await controller.start(".");
    let recover = false;
    vi.mocked(port.read).mockImplementation(async (request) => {
      if (request.sessionId === "pty-1" && !recover) throw new Error("First terminal read failed");
      return snapshot(request, {
        sessionId: request.sessionId, dataBase64: bytes("x"), firstCursor: request.cursor,
        nextCursor: request.cursor + 1, endCursor: request.cursor + 1,
      });
    });
    await vi.advanceTimersByTimeAsync(100);
    const first = () => controller.getState().sessions.find(({ snapshot: item }) => item.sessionId === "pty-1");
    const second = () => controller.getState().sessions.find(({ snapshot: item }) => item.sessionId === "pty-2");
    expect(first()?.readError).toBe("First terminal read failed");
    expect(second()?.readError).toBeNull();
    expect(second()?.snapshot.nextCursor).toBe(1);
    expect(controller.getState().error).toBeNull();
    recover = true;
    await vi.advanceTimersByTimeAsync(100);
    expect(first()?.readError).toBeNull();
    expect(first()?.snapshot.nextCursor).toBe(1);
  });

  it("does not erase a command failure when another session produces output", async () => {
    const { controller, port } = await running();
    vi.mocked(port.start).mockImplementationOnce(async (request) => snapshot(request, { sessionId: "pty-2" }));
    await controller.start(".");
    vi.mocked(port.write).mockRejectedValueOnce(new Error("Input delivery failed"));
    controller.input("x");
    await tick();
    expect(controller.getState().error).toBe("Input delivery failed");
    vi.mocked(port.read).mockImplementation(async (request) => snapshot(request, {
      sessionId: request.sessionId,
      dataBase64: bytes("x"), firstCursor: request.cursor,
      nextCursor: request.cursor + 1, endCursor: request.cursor + 1,
    }));
    await vi.advanceTimersByTimeAsync(100);
    expect(controller.getState().sessions[0].snapshot.nextCursor).toBe(1);
    expect(controller.getState().error).toBe("Input delivery failed");
    controller.dismissError();
    expect(controller.getState().error).toBeNull();
  });

  it("ignores a late read failure after a workspace replaces the session", async () => {
    const { controller, port } = await running();
    let reject!: (error: Error) => void;
    vi.mocked(port.read).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    await vi.advanceTimersByTimeAsync(100);
    controller.setContext({ workspaceId: "two", generation: 2 });
    await tick();
    controller.trust(true);
    await controller.start(".");
    reject(new Error("Old workspace read failed"));
    await tick();
    expect(controller.getState().sessions[0].snapshot.workspaceId).toBe("two");
    expect(controller.getState().sessions[0].readError).toBeNull();
    expect(controller.getState().error).toBeNull();
  });
  it("rejects output attributed to a different workspace before updating the feed", async () => {
    const { controller, port } = await running();
    vi.mocked(port.read).mockImplementationOnce(async (request) => snapshot(request, {
      workspaceId: "other", dataBase64: bytes("x"), nextCursor: 1, endCursor: 1,
    }));
    await vi.advanceTimersByTimeAsync(100);
    expect(controller.getState().sessions[0].snapshot.workspaceId).toBe("one");
    expect(controller.getState().sessions[0].snapshot.nextCursor).toBe(0);
    expect(controller.getState().sessions[0].readError).toMatch(/stale/i);
  });
  it("rejects an inconsistent output byte range without advancing the cursor", async () => {
    const { controller, port } = await running();
    vi.mocked(port.read).mockImplementationOnce(async (request) => snapshot(request, {
      dataBase64: bytes("x"), nextCursor: 2, endCursor: 2,
    }));
    await vi.advanceTimersByTimeAsync(100);
    expect(controller.getState().sessions[0].snapshot.nextCursor).toBe(0);
    expect(controller.getState().sessions[0].readError).toMatch(/output range/i);
  });
  it.each([
    { dataBase64: "invalid!", nextCursor: 0, endCursor: 0 },
    { dataBase64: "", firstCursor: -1, nextCursor: 0, endCursor: 0 },
    { dataBase64: bytes("x"), nextCursor: 1, endCursor: 0 },
    { dataBase64: btoa("x".repeat(65_537)), nextCursor: 65_537, endCursor: 65_537 },
  ])("rejects malformed or oversized provider output without advancing", async (patch) => {
    const { controller, port } = await running();
    vi.mocked(port.read).mockImplementationOnce(async (request) => snapshot(request, patch));
    await vi.advanceTimersByTimeAsync(100);
    expect(controller.getState().sessions[0].snapshot.nextCursor).toBe(0);
    expect(controller.getState().sessions[0].readError).toBeTruthy();
  });
  it("rejects a reset that moves the output start behind the accepted cursor", async () => {
    const { controller, port } = await running();
    vi.mocked(port.read).mockImplementationOnce(async (request) => snapshot(request, {
      dataBase64: bytes("x"), nextCursor: 1, endCursor: 1,
    })).mockImplementationOnce(async (request) => snapshot(request, {
      reset: true, dataBase64: bytes("x"), firstCursor: 0, nextCursor: 1, endCursor: 1,
    }));
    await vi.advanceTimersByTimeAsync(200);
    expect(controller.getState().sessions[0].snapshot.nextCursor).toBe(1);
    expect(controller.getState().sessions[0].readError).toMatch(/out of order/i);
  });

  it("keeps polling another session while one read is stalled", async () => {
    const { controller, port } = await running();
    vi.mocked(port.start).mockImplementationOnce(async (request) => snapshot(request, { sessionId: "pty-2" }));
    await controller.start(".");
    let release!: (value: WorkspaceTerminalSnapshot) => void;
    let stalledRequest: Parameters<WorkspaceTerminalPort["read"]>[0] | undefined;
    vi.mocked(port.read).mockImplementation((request) => {
      if (request.sessionId === "pty-1") {
        stalledRequest = request;
        return new Promise((resolve) => { release = resolve; });
      }
      return Promise.resolve(snapshot(request, {
        sessionId: request.sessionId,
        dataBase64: bytes("x"), firstCursor: request.cursor,
        nextCursor: request.cursor + 1, endCursor: request.cursor + 1,
      }));
    });
    try {
      await vi.advanceTimersByTimeAsync(350);
      const calls = vi.mocked(port.read).mock.calls.map(([request]) => request.sessionId);
      expect(calls.filter((id) => id === "pty-1")).toHaveLength(1);
      expect(calls.filter((id) => id === "pty-2").length).toBeGreaterThanOrEqual(3);
      expect(controller.getState().sessions.find(({ snapshot: item }) => item.sessionId === "pty-2")?.snapshot.nextCursor).toBeGreaterThanOrEqual(3);
    } finally {
      if (stalledRequest) release(snapshot(stalledRequest));
      await tick();
    }
  });

  it("drains a stopped session even when its previous read is stalled", async () => {
    const { controller, port } = await running();
    let release!: (value: WorkspaceTerminalSnapshot) => void;
    let staleRequest: Parameters<WorkspaceTerminalPort["read"]>[0] | undefined;
    vi.mocked(port.read).mockImplementationOnce((request) => {
      staleRequest = request;
      return new Promise((resolve) => { release = resolve; });
    }).mockImplementation(async (request) => snapshot(request, {
      state: "stopped", dataBase64: bytes("done"), firstCursor: request.cursor,
      nextCursor: request.cursor + 4, endCursor: request.cursor + 4,
    }));
    vi.mocked(port.stop).mockImplementationOnce(async (request) => snapshot(request, {
      state: "stopped", firstCursor: request.cursor, nextCursor: request.cursor, endCursor: 4,
    }));
    try {
      await vi.advanceTimersByTimeAsync(100);
      expect(staleRequest).toBeDefined();
      await controller.stop();
      await vi.advanceTimersByTimeAsync(100);
      expect(controller.getState().sessions[0].snapshot.nextCursor).toBe(4);
      let replay = "";
      controller.getState().sessions[0].feed.subscribe((event) => { replay += new TextDecoder().decode(event.data); })();
      expect(replay).toBe("done");
    } finally {
      if (staleRequest) release(snapshot(staleRequest, {
        dataBase64: bytes("old"), firstCursor: 0, nextCursor: 3, endCursor: 3,
      }));
      await tick();
    }
    expect(controller.getState().sessions[0].snapshot.nextCursor).toBe(4);
    let replay = "";
    controller.getState().sessions[0].feed.subscribe((event) => { replay += new TextDecoder().decode(event.data); })();
    expect(replay).toBe("done");
  });

  it("keeps the newer read in flight when an obsolete read finishes", async () => {
    const { controller, port } = await running();
    let releaseOld!: (value: WorkspaceTerminalSnapshot) => void;
    let releaseNew!: (value: WorkspaceTerminalSnapshot) => void;
    let oldRequest!: Parameters<WorkspaceTerminalPort["read"]>[0];
    let newRequest!: Parameters<WorkspaceTerminalPort["read"]>[0];
    vi.mocked(port.read).mockImplementationOnce((request) => {
      oldRequest = request;
      return new Promise((resolve) => { releaseOld = resolve; });
    }).mockImplementationOnce((request) => {
      newRequest = request;
      return new Promise((resolve) => { releaseNew = resolve; });
    });
    vi.mocked(port.stop).mockImplementationOnce(async (request) => snapshot(request, {
      state: "stopped", firstCursor: request.cursor, nextCursor: request.cursor, endCursor: 4,
    }));
    await vi.advanceTimersByTimeAsync(100);
    await controller.stop();
    await vi.advanceTimersByTimeAsync(100);
    expect(port.read).toHaveBeenCalledTimes(2);
    releaseOld(snapshot(oldRequest));
    await vi.advanceTimersByTimeAsync(350);
    expect(port.read).toHaveBeenCalledTimes(2);
    releaseNew(snapshot(newRequest, {
      state: "stopped", dataBase64: bytes("done"), firstCursor: 0, nextCursor: 4, endCursor: 4,
    }));
    await tick();
    expect(controller.getState().sessions[0].snapshot.nextCursor).toBe(4);
  });

  it("isolates a failed state observer while starting a terminal", async () => {
    const { controller, port } = setup();
    controllers.push(controller);
    await tick();
    controller.trust(true);
    const broken = vi.fn(() => {
      if (controller.getState().pending) throw new Error("private observer failure");
    });
    const observed: Array<string | null> = [];
    const healthy = vi.fn(() => observed.push(controller.getState().error));
    const stopBroken = controller.subscribe(broken);
    const stopHealthy = controller.subscribe(healthy);
    try {
      await controller.start(".");
      expect(port.start).toHaveBeenCalledOnce();
      expect(controller.getState().sessions.map(({ snapshot }) => snapshot.sessionId)).toEqual(["pty-1"]);
      expect(controller.getState().pending).toBe(false);
      expect(controller.getState().error).toBe("A terminal view stopped updating. Reopen it to try again.");
      expect(controller.getState().error).not.toContain("private observer failure");
      expect(broken).toHaveBeenCalledOnce();
      expect(healthy).toHaveBeenCalled();
      expect(observed).toContain("A terminal view stopped updating. Reopen it to try again.");
    } finally { stopBroken(); stopHealthy(); }
  });

  it("preserves a provider error if an observer fails while it is published", async () => {
    const { controller, port } = setup();
    controllers.push(controller);
    await tick();
    controller.trust(true);
    vi.mocked(port.start).mockRejectedValueOnce(new Error("The provider refused this launch."));
    const stopBroken = controller.subscribe(() => {
      if (controller.getState().error) throw new Error("view details");
    });
    try {
      await controller.start(".");
      expect(controller.getState().error).toBe("The provider refused this launch.");
      expect(controller.getState().pending).toBe(false);
    } finally { stopBroken(); }
  });

  it("keeps an adopted process polled if an observer fails during adoption", async () => {
    const { controller, port } = setup();
    controllers.push(controller);
    await tick();
    controller.trust(true);
    const broken = vi.fn(() => {
      if (controller.getState().sessions.length > 0) throw new Error("observer failed");
    });
    const stopBroken = controller.subscribe(broken);
    try {
      await controller.start(".");
      expect(controller.getState().sessions).toHaveLength(1);
      expect(controller.getState().pending).toBe(false);
      await vi.advanceTimersByTimeAsync(100);
      expect(port.read).toHaveBeenCalledOnce();
      expect(port.close).not.toHaveBeenCalled();
    } finally { stopBroken(); }
  });

  it("honors trust withdrawal even if the same observer subsequently throws", async () => {
    const { controller, port } = setup();
    controllers.push(controller);
    await tick();
    controller.trust(true);
    const stopBroken = controller.subscribe(() => {
      if (controller.getState().pending && controller.getState().trusted) {
        controller.trust(false);
        throw new Error("observer failed after revocation");
      }
    });
    try {
      await controller.start(".");
      expect(port.start).not.toHaveBeenCalled();
      expect(controller.getState()).toMatchObject({ trusted: false, pending: false });
    } finally { stopBroken(); }
  });

  it("still retires the old process and discovers the new workspace if an observer fails", async () => {
    const { controller, port } = await running();
    const old = controller.getState().sessions[0].snapshot;
    const broken = vi.fn(() => {
      if (controller.getState().pending && !controller.getState().capabilities) throw new Error("view failed");
    });
    const stopBroken = controller.subscribe(broken);
    try {
      controller.setContext({ workspaceId: "two", generation: 2 });
      await tick();
      expect(port.close).toHaveBeenCalledWith(expect.objectContaining({
        workspaceId: "one", generation: 1, sessionId: old.sessionId,
      }));
      expect(port.capabilities).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: "two", generation: 2 }));
      expect(controller.getState()).toMatchObject({ trusted: false, pending: false, sessions: [] });
      expect(broken).toHaveBeenCalledOnce();
    } finally { stopBroken(); }
  });

  it("keeps output and its cursor intact when one terminal view fails", async () => {
    const { controller, port } = await running();
    const feed = controller.getState().sessions[0].feed;
    const broken = vi.fn((event: RawTerminalFeedEvent) => { if (event.kind === "data") throw new Error("view failed"); });
    const visible = vi.fn<(event: RawTerminalFeedEvent) => void>();
    feed.subscribe(broken);
    feed.subscribe(visible);
    vi.mocked(port.read).mockImplementation(async (request) => snapshot(request, {
      dataBase64: request.cursor === 0 ? bytes("abc") : "",
      firstCursor: request.cursor,
      nextCursor: request.cursor === 0 ? 3 : request.cursor,
      endCursor: 3,
    }));
    await vi.advanceTimersByTimeAsync(200);
    expect(visible.mock.calls[1]![0].kind).toBe("data");
    expect([...visible.mock.calls[1]![0].data]).toEqual([97, 98, 99]);
    expect(vi.mocked(port.read).mock.calls[1]![0].cursor).toBe(3);
    expect(controller.getState().error).toContain("display");
    const replay = vi.fn<(event: RawTerminalFeedEvent) => void>();
    feed.subscribe(replay)();
    expect(replay.mock.calls[0]![0].kind).toBe("reset");
    expect([...replay.mock.calls[0]![0].data]).toEqual([97, 98, 99]);
  });

  it("isolates a failed clear notification and removes a failed initial subscriber", async () => {
    const { controller, port } = await running();
    const feed = controller.getState().sessions[0].feed;
    const initialFailure = vi.fn(() => { throw new Error("cannot attach"); });
    expect(() => feed.subscribe(initialFailure)).toThrow("cannot attach");
    let first = true;
    const broken = vi.fn(() => { if (first) first = false; else throw new Error("cannot clear"); });
    const visible = vi.fn();
    feed.subscribe(broken);
    feed.subscribe(visible);
    controller.clear();
    expect(visible).toHaveBeenLastCalledWith({ kind: "reset", data: new Uint8Array() });
    expect(controller.getState().error).toContain("display");
    await vi.advanceTimersByTimeAsync(100);
    expect(port.read).toHaveBeenCalled();
    expect(initialFailure).toHaveBeenCalledOnce();
    controller.clear();
    expect(broken).toHaveBeenCalledTimes(2);
  });

  it("delivers replacement output when a listener fails during a history reset", async () => {
    const { controller, port } = await running();
    const feed = controller.getState().sessions[0].feed;
    let attached = false;
    feed.subscribe((event) => {
      if (event.kind === "reset" && attached) throw new Error("view failed");
      attached = true;
    });
    const visible = vi.fn<(event: RawTerminalFeedEvent) => void>();
    feed.subscribe(visible);
    vi.mocked(port.read).mockResolvedValueOnce(snapshot(controller.getState().sessions[0].snapshot, {
      reset: true, firstCursor: 10, nextCursor: 13, endCursor: 13, cursor: 13, dataBase64: bytes("new"),
    }));
    await vi.advanceTimersByTimeAsync(100);
    expect(visible.mock.calls.map(([event]) => event.kind)).toEqual(["reset", "reset", "data"]);
    expect([...visible.mock.calls[2]![0].data]).toEqual([110, 101, 119]);
    expect(controller.getState().error).toContain("display");
    expect(controller.getState().sessions[0].snapshot.cursor).toBe(13);
  });

  it("replays only the most recent raw output after wrapping and clears it on request", async () => {
    const { controller, port } = await running();
    const block = "x".repeat(65_536);
    const suffix = "\xf0\x9f\x98\x80";
    let remaining = 17;
    vi.mocked(port.read).mockImplementation(async (request) => {
      const data = remaining-- > 1 ? block : suffix;
      return snapshot(request, {
        dataBase64: btoa(data), firstCursor: request.cursor,
        nextCursor: request.cursor + data.length, endCursor: request.cursor + data.length,
      });
    });
    for (let index = 0; index < 17; index += 1) await vi.advanceTimersByTimeAsync(100);
    const feed = controller.getState().sessions[0].feed;
    let replay: Uint8Array = new Uint8Array();
    feed.subscribe((event) => { replay = event.data; })();
    expect(replay).toHaveLength(1_048_576);
    expect([...replay.slice(-5)]).toEqual([120, 0xf0, 0x9f, 0x98, 0x80]);
    replay.fill(0);
    feed.subscribe((event) => { replay = event.data; })();
    expect([...replay.slice(-4)]).toEqual([0xf0, 0x9f, 0x98, 0x80]);
    controller.clear();
    feed.subscribe((event) => { replay = event.data; })();
    expect(replay).toHaveLength(0);
  });

  it("requires trust and native capabilities, then retains a real session when no view subscribes", async () => {
    const { controller, port } = setup();
    controllers.push(controller);
    await tick();
    await controller.start(".");
    expect(port.start).not.toHaveBeenCalled();
    controller.trust(true);
    await controller.start("nested", "/bin/zsh");
    expect(port.start).toHaveBeenCalledWith(
      expect.objectContaining({ trusted: true, cwd: "nested", shell: "/bin/zsh" }),
      expect.any(AbortSignal),
    );
    vi.mocked(port.read).mockImplementation(async (request) =>
      snapshot(request, {
        dataBase64: bytes("real output"),
        firstCursor: request.cursor,
        nextCursor: request.cursor + 11,
        endCursor: request.cursor + 11,
      }),
    );
    await vi.advanceTimersByTimeAsync(100);
    let replay: any;
    controller.getState().sessions[0].feed.subscribe((event) => {
      replay = event;
    })();
    expect(new TextDecoder().decode(replay.data)).toBe("real output");
    expect(port.close).not.toHaveBeenCalled();
  });
  it("forwards Ctrl+C and paste in order, retries only unaccepted bytes and rejects oversized paste", async () => {
    const { controller, port } = await running();
    const submitted: string[] = [];
    vi.mocked(port.write).mockImplementation(async (request) => {
      const data = atob(request.dataBase64);
      submitted.push(data);
      return {
        ...request,
        acceptedBytes: submitted.length === 1 ? 0 : submitted.length === 2 ? 2 : data.length,
      };
    });
    controller.input("paste\r\u0003");
    await tick();
    await vi.advanceTimersByTimeAsync(20);
    expect(submitted).toEqual(["paste\r\u0003", "paste\r\u0003", "ste\r\u0003"]);
    controller.input("a".repeat(65_537));
    expect(controller.getState().error).toContain("64 KiB");
    expect(submitted).toHaveLength(3);
  });
  it("drops an old read and unsent input after Stop while draining final output exactly once", async () => {
    const { controller, port } = await running();
    let finishRead!: (value: WorkspaceTerminalSnapshot) => void;
    vi.mocked(port.read).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRead = resolve;
        }),
    );
    vi.mocked(port.write).mockImplementation(async (request) => ({ ...request, acceptedBytes: 0 }));
    controller.input("pending");
    await tick();
    await vi.advanceTimersByTimeAsync(100);
    const context = controller.getState().sessions[0].snapshot;
    vi.mocked(port.stop).mockResolvedValue(
      snapshot(context, {
        state: "stopped",
        dataBase64: bytes("done"),
        nextCursor: 4,
        endCursor: 4,
      }),
    );
    await controller.stop();
    finishRead(snapshot(context, { dataBase64: bytes("stale"), nextCursor: 5, endCursor: 5 }));
    await tick();
    vi.mocked(port.read).mockImplementation(async (request) =>
      snapshot(request, {
        state: "stopped",
        dataBase64: bytes("done"),
        firstCursor: 0,
        nextCursor: 4,
        endCursor: 4,
      }),
    );
    await vi.advanceTimersByTimeAsync(100);
    let replay: any;
    controller.getState().sessions[0].feed.subscribe((event) => {
      replay = event;
    })();
    expect(new TextDecoder().decode(replay.data)).toBe("done");
    expect(controller.getState().sessions[0].snapshot.state).toBe("stopped");
    const count = vi.mocked(port.write).mock.calls.length;
    await vi.advanceTimersByTimeAsync(200);
    expect(port.write).toHaveBeenCalledTimes(count);
  });
  it("closes a Start response belonging to a replaced workspace and resets trust", async () => {
    const { controller, port } = setup();
    controllers.push(controller);
    await tick();
    controller.trust(true);
    let resolve!: (value: WorkspaceTerminalSnapshot) => void;
    vi.mocked(port.start).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const request = controller.start(".");
    const old = vi.mocked(port.start).mock.calls[0][0];
    controller.setContext({ workspaceId: "two", generation: 2 });
    expect(vi.mocked(port.start).mock.calls[0][1]?.aborted).toBe(true);
    resolve(snapshot(old));
    await request;
    expect(port.close).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: "one", generation: 1, sessionId: "pty-1" }),
    );
    expect(controller.getState().trusted).toBe(false);
    expect(controller.getState().sessions).toHaveLength(0);
  });
  it("does not adopt a pending launch after trust is revoked and restored", async () => {
    const { controller, port } = await running();
    let resolve!: (value: WorkspaceTerminalSnapshot) => void;
    vi.mocked(port.start).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const pending = controller.start(".");
    const request = vi.mocked(port.start).mock.calls[1]![0];
    controller.trust(false);
    controller.trust(true);
    resolve(snapshot(request, { sessionId: "late-pty" }));
    await pending;
    expect(port.close).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "late-pty" }));
    expect(port.close).not.toHaveBeenCalledWith(expect.objectContaining({ sessionId: "pty-1" }));
    expect(controller.getState().sessions.map(({ snapshot }) => snapshot.sessionId)).toEqual(["pty-1"]);
    expect(controller.getState().pending).toBe(false);
  });
  it("signals a pending launch on trust withdrawal without closing an existing session", async () => {
    const { controller, port } = await running();
    vi.mocked(port.start).mockImplementationOnce((_request, signal) => new Promise((_resolve, reject) => {
      signal!.addEventListener("abort", () => reject(new DOMException("Canceled", "AbortError")), { once: true });
    }));
    const pending = controller.start(".");
    controller.trust(false);
    await pending;
    expect(port.close).not.toHaveBeenCalled();
    expect(controller.getState().sessions.map(({ snapshot }) => snapshot.sessionId)).toEqual(["pty-1"]);
    expect(controller.getState()).toMatchObject({ trusted: false, pending: false, error: null });
  });
  it("keeps the launch pending until cancellation is acknowledged after trust returns", async () => {
    const { controller, port } = await running();
    let acknowledge!: () => void;
    vi.mocked(port.start).mockImplementationOnce((_request, signal) => new Promise((_resolve, reject) => {
      signal!.addEventListener("abort", () => { acknowledge = () => reject(new DOMException("Canceled", "AbortError")); }, { once: true });
    }));
    const pending = controller.start(".");
    controller.trust(false);
    controller.trust(true);
    expect(controller.getState().pending).toBe(true);
    acknowledge();
    await pending;
    expect(controller.getState()).toMatchObject({ trusted: true, pending: false, error: null });
    expect(controller.getState().sessions).toHaveLength(1);
  });
  it("does not call the provider if trust is withdrawn while publishing the pending state", async () => {
    const { controller, port } = await running();
    const unsubscribe = controller.subscribe(() => {
      if (controller.getState().pending && controller.getState().trusted) controller.trust(false);
    });
    await controller.start(".");
    expect(port.start).toHaveBeenCalledOnce();
    expect(controller.getState()).toMatchObject({ trusted: false, pending: false });
    expect(controller.getState().sessions.map(({ snapshot }) => snapshot.sessionId)).toEqual(["pty-1"]);
    unsubscribe();
  });
  it("reports failure to close a late launch when its provider ignores cancellation", async () => {
    const { controller, port } = await running();
    let resolve!: (value: WorkspaceTerminalSnapshot) => void;
    vi.mocked(port.start).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    vi.mocked(port.close).mockRejectedValueOnce(new Error("Could not stop the late process."));
    const pending = controller.start(".");
    const request = vi.mocked(port.start).mock.calls[1]![0];
    controller.trust(false);
    resolve(snapshot(request, { sessionId: "late-pty" }));
    await pending;
    expect(controller.getState().error).toContain("Could not stop the late process");
    expect(controller.getState().sessions.map(({ snapshot }) => snapshot.sessionId)).toEqual(["pty-1"]);
    expect(controller.getState().pending).toBe(false);
  });
  it("keeps existing sessions visible and reports a failed launch cleanup", async () => {
    const { controller, port } = await running();
    vi.mocked(port.start).mockRejectedValueOnce(new Error("The terminal process could not be closed."));
    await controller.start(".");
    expect(controller.getState().error).toContain("could not be closed");
    expect(controller.getState().sessions.map(({ snapshot }) => snapshot.sessionId)).toEqual(["pty-1"]);
    expect(controller.getState().pending).toBe(false);
  });
  it("closes a uniquely identified launch whose initial output cannot be adopted", async () => {
    const { controller, port } = await running();
    let finishClose!: () => void;
    vi.mocked(port.start).mockImplementationOnce(async (request) => snapshot(request, {
      sessionId: "new-pty", firstCursor: 1,
    }));
    vi.mocked(port.close).mockImplementationOnce(() => new Promise((resolve) => { finishClose = resolve; }));
    const pending = controller.start(".");
    await tick();
    expect(port.close).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "new-pty", workspaceId: "one" }));
    expect(controller.getState().pending).toBe(true);
    expect(controller.getState().sessions.map(({ snapshot: item }) => item.sessionId)).toEqual(["pty-1"]);
    finishClose();
    await pending;
    expect(controller.getState().error).toContain("out of order");
    expect(controller.getState().pending).toBe(false);
  });
  it("closes a new launch if its output range is inconsistent", async () => {
    const { controller, port } = await running();
    vi.mocked(port.start).mockImplementationOnce(async (request) => snapshot(request, {
      sessionId: "new-pty", dataBase64: bytes("x"), nextCursor: 2, endCursor: 2,
    }));
    await controller.start(".");
    expect(port.close).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "new-pty" }));
    expect(controller.getState().sessions.map(({ snapshot: item }) => item.sessionId)).toEqual(["pty-1"]);
    expect(controller.getState().error).toMatch(/output range/i);
  });
  it("closes a new session when the provider started a different program", async () => {
    const { controller, port } = await running();
    vi.mocked(port.start).mockImplementationOnce(async (request) => snapshot(request, {
      sessionId: "new-pty", harness: "other",
    }));
    await controller.start(".");
    expect(port.close).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "new-pty" }));
    expect(controller.getState().sessions.map(({ snapshot: item }) => item.sessionId)).toEqual(["pty-1"]);
    expect(controller.getState().error).toMatch(/unexpected terminal program/i);
  });
  it("reports failed cleanup after an unadoptable launch without hiding its original failure", async () => {
    const { controller, port } = await running();
    vi.mocked(port.start).mockImplementationOnce(async (request) => snapshot(request, {
      sessionId: "new-pty", firstCursor: 1,
    }));
    vi.mocked(port.close).mockRejectedValueOnce(new Error("Cleanup refused"));
    await controller.start(".");
    expect(controller.getState().error).toContain("out of order");
    expect(controller.getState().error).toContain("Cleanup refused");
    expect(controller.getState().capabilities?.available).toBe(false);
    expect(controller.getState().sessions.map(({ snapshot: item }) => item.sessionId)).toEqual(["pty-1"]);
  });
  it("refuses an ambiguous duplicate launch without replacing or closing the existing session", async () => {
    const { controller, port } = await running();
    const original = controller.getState().sessions[0];
    vi.mocked(port.start).mockImplementationOnce(async (request) => snapshot(request, { sessionId: "pty-1" }));
    await controller.start(".");
    expect(port.close).not.toHaveBeenCalled();
    expect(controller.getState().sessions).toHaveLength(1);
    expect(controller.getState().sessions[0].feed).toBe(original.feed);
    expect(controller.getState().capabilities?.available).toBe(false);
    expect(controller.getState().error).toMatch(/existing session/i);
    await controller.start(".");
    expect(port.start).toHaveBeenCalledTimes(2);
    expect(controller.getState().error).toMatch(/reopen the workspace/i);
    await controller.stop(true);
    expect(port.close).toHaveBeenCalledOnce();
    expect(port.close).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "pty-1" }));
    expect(controller.getState().sessions).toHaveLength(0);
  });
  it("does not close an existing session when a canceled launch returns its identity", async () => {
    const { controller, port } = await running();
    let resolve!: (value: WorkspaceTerminalSnapshot) => void;
    vi.mocked(port.start).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const pending = controller.start(".");
    const request = vi.mocked(port.start).mock.calls[1][0];
    controller.trust(false);
    resolve(snapshot(request, { sessionId: "pty-1" }));
    await pending;
    expect(port.close).not.toHaveBeenCalled();
    expect(controller.getState().sessions.map(({ snapshot: item }) => item.sessionId)).toEqual(["pty-1"]);
    expect(controller.getState().capabilities?.available).toBe(false);
    expect(controller.getState().error).toMatch(/existing session/i);
  });
  it("refuses a response for a different workspace without targeting an unverified session", async () => {
    const { controller, port } = await running();
    vi.mocked(port.start).mockImplementationOnce(async (request) => snapshot(request, {
      sessionId: "unverified", workspaceId: "other",
    }));
    await controller.start(".");
    expect(port.close).not.toHaveBeenCalled();
    expect(controller.getState().sessions.map(({ snapshot: item }) => item.sessionId)).toEqual(["pty-1"]);
    expect(controller.getState().capabilities?.available).toBe(false);
    expect(controller.getState().error).toMatch(/unverified/i);
  });
  it("does not report an old cleanup failure in a replacement workspace", async () => {
    const { controller, port } = await running();
    let rejectClose!: (error: Error) => void;
    vi.mocked(port.start).mockImplementationOnce(async (request) => snapshot(request, {
      sessionId: "unadoptable", firstCursor: 1,
    }));
    vi.mocked(port.close).mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectClose = reject; }));
    const pending = controller.start(".");
    await tick();
    expect(port.close).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "unadoptable" }));
    controller.setContext({ workspaceId: "two", generation: 2 });
    await tick();
    controller.trust(true);
    await controller.start(".");
    rejectClose(new Error("Old cleanup failed"));
    await pending;
    expect(controller.getState().sessions[0].snapshot.workspaceId).toBe("two");
    expect(controller.getState().capabilities?.available).toBe(true);
    expect(controller.getState().error).toBeNull();
  });
  it("serializes resize and applies the latest dimensions after an in-flight resize", async () => {
    const { controller, port } = await running();
    let finish!: (value: WorkspaceTerminalSnapshot) => void;
    vi.mocked(port.resize).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const first = controller.resize(90, 25);
    await tick();
    await controller.resize(103, 31);
    await controller.resize(110, 33);
    expect(port.resize).toHaveBeenCalledTimes(1);
    finish(snapshot(controller.getState().sessions[0].snapshot, { cols: 90, rows: 25 }));
    await first;
    expect(port.resize).toHaveBeenCalledTimes(2);
    expect(vi.mocked(port.resize).mock.calls[1][0]).toEqual(
      expect.objectContaining({ cols: 110, rows: 33 }),
    );
    expect(controller.getState().sessions[0].snapshot.cols).toBe(110);
  });
  it("reports native refusal and does not mark the session stopped when Stop fails", async () => {
    const { controller, port } = await running();
    vi.mocked(port.stop).mockRejectedValue(new Error("owned process still running"));
    await controller.stop();
    expect(controller.getState().sessions[0].snapshot.state).toBe("running");
    expect(controller.getState().sessions[0].busy).toBe(false);
    expect(controller.getState().error).toBe("owned process still running");
  });
  it.each(["acknowledgement", "failure"] as const)(
    "delivers only new input after a refused Stop and a retired write's %s",
    async (outcome) => {
      const { controller, port } = await running();
      let settleOldWrite!: () => void;
      vi.mocked(port.write).mockImplementationOnce((request) => new Promise((resolve, reject) => {
        settleOldWrite = () => {
          if (outcome === "failure") reject(new Error("Retired write failed"));
          else resolve({ ...request, acceptedBytes: 1 });
        };
      }));
      controller.input("old");
      controller.input("discard this too");
      vi.mocked(port.stop).mockRejectedValueOnce(new Error("Stop refused"));
      await controller.stop();
      controller.input("new");
      expect(port.write).toHaveBeenCalledTimes(1);

      settleOldWrite();
      await tick();

      expect(vi.mocked(port.write).mock.calls.map(([request]) => atob(request.dataBase64)))
        .toEqual(["old", "new"]);
      expect(controller.getState().error).toBe("Stop refused");
    },
  );
  it("delivers only the latest fresh geometry after a refused Stop and a retired resize", async () => {
    const { controller, port } = await running();
    let finishOldResize!: () => void;
    vi.mocked(port.resize).mockImplementationOnce((request) => new Promise((resolve) => {
      finishOldResize = () => resolve(snapshot(request, { cols: request.cols, rows: request.rows }));
    }));
    const old = controller.resize(90, 25);
    await controller.resize(95, 26);
    vi.mocked(port.stop).mockRejectedValueOnce(new Error("Stop refused"));
    await controller.stop();
    await controller.resize(105, 30);
    await controller.resize(120, 35);
    expect(port.resize).toHaveBeenCalledTimes(1);

    finishOldResize();
    await old;
    await tick();

    expect(vi.mocked(port.resize).mock.calls.map(([{ cols, rows }]) => [cols, rows]))
      .toEqual([[90, 25], [120, 35]]);
    expect(controller.getState().sessions[0].snapshot).toMatchObject({ cols: 120, rows: 35 });
    expect(controller.getState().error).toBe("Stop refused");
  });
  it("does not send a retired queued resize when Stop is refused without a fresh resize", async () => {
    const { controller, port } = await running();
    let finishOldResize!: () => void;
    vi.mocked(port.resize).mockImplementationOnce((request) => new Promise((resolve) => {
      finishOldResize = () => resolve(snapshot(request, { cols: request.cols, rows: request.rows }));
    }));
    const old = controller.resize(90, 25);
    await controller.resize(95, 26);
    vi.mocked(port.stop).mockRejectedValueOnce(new Error("Stop refused"));
    await controller.stop();

    finishOldResize();
    await old;
    await tick();

    expect(port.resize).toHaveBeenCalledTimes(1);
  });
  it("does not adopt a stop response for another workspace", async () => {
    const { controller, port } = await running();
    vi.mocked(port.stop).mockImplementationOnce(async (request) => snapshot(request, {
      workspaceId: "other", state: "stopped",
    }));
    await controller.stop();
    expect(controller.getState().sessions[0].snapshot.workspaceId).toBe("one");
    expect(controller.getState().sessions[0].snapshot.state).toBe("running");
    expect(controller.getState().error).toMatch(/stale/i);
  });
  it("does not accept input acknowledgements from another session", async () => {
    const { controller, port } = await running();
    vi.mocked(port.write).mockImplementationOnce(async (request) => ({
      ...request, sessionId: "other", acceptedBytes: 1,
    }));
    controller.input("x");
    await tick();
    expect(controller.getState().error).toMatch(/stale/i);
  });
  it("does not apply dimensions from another terminal", async () => {
    const { controller, port } = await running();
    vi.mocked(port.resize).mockImplementationOnce(async (request) => snapshot(request, {
      sessionId: "other", cols: request.cols, rows: request.rows,
    }));
    await controller.resize(90, 30);
    expect(controller.getState().sessions[0].snapshot.cols).toBe(80);
    expect(controller.getState().error).toMatch(/stale/i);
  });
  it("bounds the replay transcript and applies a native output gap as a reset", async () => {
    const { controller, port } = await running();
    vi.mocked(port.read).mockImplementation(async (request) =>
      snapshot(request, {
        dataBase64: bytes("x".repeat(65_536)),
        firstCursor: request.cursor,
        nextCursor: request.cursor + 65_536,
        endCursor: request.cursor + 65_536,
      }),
    );
    await vi.advanceTimersByTimeAsync(1800);
    let replay: any;
    controller.getState().sessions[0].feed.subscribe((event) => {
      replay = event;
    })();
    expect(replay.data.length).toBe(1_048_576);
    vi.mocked(port.read).mockImplementationOnce(async (request) =>
      snapshot(request, {
        reset: true,
        dataBase64: bytes("after gap"),
        firstCursor: request.cursor + 100,
        nextCursor: request.cursor + 109,
        endCursor: request.cursor + 109,
      }),
    );
    await vi.advanceTimersByTimeAsync(100);
    controller.getState().sessions[0].feed.subscribe((event) => {
      replay = event;
    })();
    expect(new TextDecoder().decode(replay.data)).toBe("after gap");
  });

  it("reattaches live sessions before claiming capabilities and keeps trust disabled until confirmed", async () => {
    const order: string[] = [];
    const port: WorkspaceTerminalPort = {
      reattach: vi.fn(async (context) => {
        order.push("reattach");
        return [
          snapshot(
            { ...context, sessionId: "agent-1", cursor: 0 },
            {
              sessionId: "agent-1",
              harness: "pi",
              reset: true,
              dataBase64: bytes("restored"),
              firstCursor: 0,
              nextCursor: 8,
              endCursor: 8,
            },
          ),
        ];
      }),
      capabilities: vi.fn(async (context) => {
        order.push("capabilities");
        return {
          ...context,
          available: true,
          defaultShell: "/bin/bash",
          harnesses: [{ id: "pi", label: "Pi" }],
          reason: null,
        };
      }),
      start: vi.fn(),
      read: vi.fn(async (request) =>
        snapshot(request, {
          harness: "pi",
          firstCursor: request.cursor,
          nextCursor: request.cursor,
          endCursor: request.cursor,
        }),
      ),
      write: vi.fn(),
      resize: vi.fn(),
      stop: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    };
    const controller = new WorkspaceTerminalController(port);
    controllers.push(controller);
    controller.setContext({ workspaceId: "workspace-1", generation: 1 });
    await tick();
    expect(order).toEqual(["reattach", "capabilities"]);
    expect(controller.getState().trusted).toBe(false);
    expect(controller.getState().activeSessionId).toBe("agent-1");
    expect(controller.getState().sessions).toHaveLength(1);
    let replay: any;
    controller.getState().sessions[0].feed.subscribe((event) => {
      replay = event;
    })();
    expect(new TextDecoder().decode(replay.data)).toBe("restored");
    await vi.advanceTimersByTimeAsync(100);
    expect(port.read).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "agent-1", cursor: 8 }),
    );
  });
});
