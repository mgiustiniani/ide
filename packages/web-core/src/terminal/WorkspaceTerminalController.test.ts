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
});
