import { act, renderHook, waitFor } from "@testing-library/react";
import type {
  AttachPiWorkspaceAgentRequest,
  AgentTerminalProcessAuthority,
  AgentTerminalStartAuthority,
  DetachPiWorkspaceAgentRequest,
  PiWorkspaceAgentAccessories,
  PiWorkspaceAgentAttachment,
  PiWorkspaceAgentOutputEvent,
  PiWorkspaceAgentSessionSnapshot,
  PiWorkspaceAgentStatusEvent,
  ResizePiWorkspaceAgentRequest,
  WorkspaceInfo,
} from "@ide/contracts";
import type { PiWorkspaceAgentPort } from "@ide/web-core/ports";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode, type ReactNode } from "react";

import { usePiWorkspaceAgentController } from "./usePiWorkspaceAgentController";

const WORKSPACE_A: WorkspaceInfo = {
  id: "workspace-a",
  name: "Workspace A",
  rootPath: "/workspace/a",
};
const WORKSPACE_B: WorkspaceInfo = {
  id: "workspace-b",
  name: "Workspace B",
  rootPath: "/workspace/b",
};

function encode(value: string): string {
  return btoa(value);
}

class FakePiWorkspaceAgentPort implements PiWorkspaceAgentPort {
  readonly sessions = new Map<string, PiWorkspaceAgentSessionSnapshot>();
  readonly transcripts = new Map<string, string>([
    ["workspace-a", "A-initial\r\n"],
    ["workspace-b", "B-initial\r\n"],
  ]);
  readonly outputListeners = new Set<(event: PiWorkspaceAgentOutputEvent) => void>();
  readonly statusListeners = new Set<(event: PiWorkspaceAgentStatusEvent) => void>();
  readonly attach = vi.fn(async (request: AttachPiWorkspaceAgentRequest) => {
    const current = this.ensureSession(request.workspaceId, request.workspaceName);
    return this.attachment(current);
  });
  readonly detach = vi.fn(async (_request: DetachPiWorkspaceAgentRequest) => undefined);
  readonly write = vi.fn(async (_workspaceId: string, _data: Uint8Array, _generation: number, _attachment: number) => undefined);
  readonly resize = vi.fn(async (_request: ResizePiWorkspaceAgentRequest) => undefined);
  readonly start = vi.fn(async (authority: AgentTerminalStartAuthority) => {
    const workspaceId = authority.workspaceId;
    const current = this.ensureSession(workspaceId, workspaceId);
    current.processState = "running";
    current.processGeneration += 1;
    return this.attachment(current);
  });
  readonly stop = vi.fn(async (authority: AgentTerminalProcessAuthority, confirmed: true) => {
    expect(confirmed).toBe(true);
    const workspaceId = authority.workspaceId;
    const current = this.ensureSession(workspaceId, workspaceId);
    current.processState = "stopped";
    delete current.processId;
    return this.attachment(current);
  });
  readonly snapshot = vi.fn(async (workspaceId: string) =>
    this.attachment(this.ensureSession(workspaceId, workspaceId)),
  );
  readonly accessories = vi.fn(
    async (workspaceId: string): Promise<PiWorkspaceAgentAccessories> => ({
      protocolVersion: 6,
      workspaceId,
      changes: [],
      resources: [],
      warnings: [],
    }),
  );
  readonly openDetached = vi.fn(async (workspaceId: string) => ({
    protocolVersion: 6 as const,
    workspaceId,
    workspaceName: this.ensureSession(workspaceId, workspaceId).workspaceName,
  }));
  readonly getDetachedBinding = vi.fn(async () => ({
    protocolVersion: 6 as const,
    workspaceId: "workspace-a",
    workspaceName: "Workspace A",
  }));

  async subscribeOutput(listener: (event: PiWorkspaceAgentOutputEvent) => void) {
    this.outputListeners.add(listener);
    return () => this.outputListeners.delete(listener);
  }

  async subscribeStatus(listener: (event: PiWorkspaceAgentStatusEvent) => void) {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  emitOutput(workspaceId: string, text: string, sequence: number): void {
    const session = this.ensureSession(workspaceId, workspaceId);
    const event: PiWorkspaceAgentOutputEvent = {
      protocolVersion: 6,
      workspaceId,
      processGeneration: session.processGeneration,
      sequence,
      dataBase64: encode(text),
    };
    for (const listener of this.outputListeners) listener(event);
  }

  emitStatus(session: PiWorkspaceAgentSessionSnapshot): void {
    const event: PiWorkspaceAgentStatusEvent = {
      protocolVersion: 6,
      session,
    };
    for (const listener of this.statusListeners) listener(event);
  }

  private ensureSession(
    workspaceId: string,
    workspaceName: string,
  ): PiWorkspaceAgentSessionSnapshot {
    const existing = this.sessions.get(workspaceId);
    if (existing) return existing;
    const session: PiWorkspaceAgentSessionSnapshot = {
      workspaceId,
      workspaceName,
      rootPath: workspaceId === "workspace-a" ? "/workspace/a" : "/workspace/b",
      sessionId: `ide-${workspaceId}`,
      processState: "running",
      processGeneration: 1,
      processId: workspaceId === "workspace-a" ? 101 : 202,
      startedAt: "2026-08-09T00:00:00.000Z",
      lastActivityAt: "2026-08-09T00:00:00.000Z",
      attachedViewCount: 1,
    };
    this.sessions.set(workspaceId, session);
    return session;
  }

  private summary(
    session: PiWorkspaceAgentSessionSnapshot,
  ): PiWorkspaceAgentAttachment["sessions"][number] {
    return {
      workspaceId: session.workspaceId,
      workspaceName: session.workspaceName,
      sessionId: session.sessionId,
      processState: session.processState,
      processGeneration: session.processGeneration,
      lastActivityAt: session.lastActivityAt,
      attachedViewCount: session.attachedViewCount,
    };
  }

  private attachment(current: PiWorkspaceAgentSessionSnapshot): PiWorkspaceAgentAttachment {
    return {
      protocolVersion: 6,
      session: { ...current },
      attachmentGeneration: 1,
      transcriptBase64: encode(this.transcripts.get(current.workspaceId) ?? ""),
      transcriptSequence: 1,
      transcriptTruncated: false,
      activities: [],
      sessions: [...this.sessions.values()].map((session) => this.summary(session)),
    };
  }
}

describe("usePiWorkspaceAgentController", () => {
  let port: FakePiWorkspaceAgentPort;

  beforeEach(() => {
    port = new FakePiWorkspaceAgentPort();
  });

  it("isolates output while switching A to B to A and only detaches renderers", async () => {
    const { result, rerender, unmount } = renderHook(
      ({ workspace }) => usePiWorkspaceAgentController({ port, workspace, viewKind: "docked" }),
      { initialProps: { workspace: WORKSPACE_A } },
    );
    const feedEvents: Array<{ workspaceId: string; text: string }> = [];
    const record = (event: { workspaceId: string; data: Uint8Array }) => {
      feedEvents.push({
        workspaceId: event.workspaceId,
        text: new TextDecoder().decode(event.data),
      });
    };
    let unsubscribeFeed = result.current.terminalFeed.subscribe(record);

    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    act(() => port.emitOutput("workspace-a", "A-live", 2));
    expect(feedEvents.at(-1)).toEqual({ workspaceId: "workspace-a", text: "A-live" });
    const processA = result.current.session?.processId;

    rerender({ workspace: WORKSPACE_B });
    unsubscribeFeed();
    unsubscribeFeed = result.current.terminalFeed.subscribe(record);
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-b"));
    act(() => {
      port.emitOutput("workspace-a", "A-must-not-leak", 3);
      port.emitOutput("workspace-b", "B-live", 2);
    });
    expect(feedEvents.at(-1)).toEqual({ workspaceId: "workspace-b", text: "B-live" });
    expect(feedEvents.map((event) => event.text)).not.toContain("A-must-not-leak");

    rerender({ workspace: WORKSPACE_A });
    unsubscribeFeed();
    unsubscribeFeed = result.current.terminalFeed.subscribe(record);
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    expect(result.current.session?.processId).toBe(processA);
    expect(result.current.session?.sessionId).toBe("ide-workspace-a");
    expect(feedEvents.at(-1)).toEqual({ workspaceId: "workspace-a", text: "A-initial\r\n" });

    unmount();
    unsubscribeFeed();
    await waitFor(() => expect(port.detach).toHaveBeenCalledTimes(3));
    expect(port.stop).not.toHaveBeenCalled();
    expect(port.detach.mock.calls.map(([request]) => request.workspaceId)).toEqual([
      "workspace-a",
      "workspace-b",
      "workspace-a",
    ]);
  });

  it("does not replay the previous workspace while a new attachment is pending", async () => {
    const { result, rerender, unmount } = renderHook(
      ({ workspace }) => usePiWorkspaceAgentController({ port, workspace, viewKind: "docked" }),
      { initialProps: { workspace: WORKSPACE_A } },
    );
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    const oldFeed = result.current.terminalFeed;
    port.attach.mockImplementationOnce(() => new Promise<PiWorkspaceAgentAttachment>(() => {}));
    rerender({ workspace: WORKSPACE_B });
    const nextFeed = result.current.terminalFeed;
    const received = vi.fn();
    const unsubscribe = nextFeed.subscribe(received);
    expect(nextFeed === oldFeed).toBe(false);
    expect(received).not.toHaveBeenCalled();
    act(() => port.emitOutput("workspace-a", "old workspace", 2));
    expect(received).not.toHaveBeenCalled();
    unsubscribe();
    unmount();
  });

  it("replays output received before a terminal view mounts", async () => {
    const { result } = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }),
    );
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    act(() => port.emitOutput("workspace-a", "later", 2));
    const received = vi.fn();
    const unsubscribe = result.current.terminalFeed.subscribe(received);
    expect(new TextDecoder().decode(received.mock.calls[0]![0].data)).toBe("A-initial\r\nlater");
    unsubscribe();
  });

  it("replaces the feed when a provider or workspace root changes", async () => {
    const nextPort = new FakePiWorkspaceAgentPort();
    const { result, rerender, unmount } = renderHook(
      ({ provider, workspace }) => usePiWorkspaceAgentController({ port: provider, workspace, viewKind: "docked" }),
      { initialProps: { provider: port, workspace: WORKSPACE_A } },
    );
    await waitFor(() => expect(result.current.session).not.toBeNull());
    const first = result.current.terminalFeed;
    nextPort.attach.mockImplementationOnce(() => new Promise<PiWorkspaceAgentAttachment>(() => {}));
    rerender({ provider: nextPort, workspace: WORKSPACE_A });
    const second = result.current.terminalFeed;
    expect(second === first).toBe(false);
    const received = vi.fn();
    const unsubscribe = second.subscribe(received);
    expect(received).not.toHaveBeenCalled();
    nextPort.attach.mockImplementationOnce(() => new Promise<PiWorkspaceAgentAttachment>(() => {}));
    rerender({ provider: nextPort, workspace: { ...WORKSPACE_A, rootPath: "/workspace/replaced" } });
    expect(result.current.terminalFeed === second).toBe(false);
    const rootReceived = vi.fn();
    const unsubscribeRoot = result.current.terminalFeed.subscribe(rootReceived);
    expect(rootReceived).not.toHaveBeenCalled();
    unsubscribe();
    unsubscribeRoot();
    unmount();
  });

  it.each(["workspace", "root", "provider", "closed"] as const)(
    "does not expose the old attachment during the first %s render",
    async (change) => {
      const nextPort = new FakePiWorkspaceAgentPort();
      const observed: Array<{ session: string | null; attaching: boolean }> = [];
      const { result, rerender, unmount } = renderHook(
        ({ provider, workspace }: { provider: FakePiWorkspaceAgentPort; workspace: WorkspaceInfo | null }) => {
          const value = usePiWorkspaceAgentController({ port: provider, workspace, viewKind: "docked" });
          observed.push({ session: value.session?.workspaceId ?? null, attaching: value.isAttaching });
          return value;
        },
        { initialProps: { provider: port, workspace: WORKSPACE_A as WorkspaceInfo | null } },
      );
      await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
      const start = observed.length;
      const provider = change === "provider" ? nextPort : port;
      const workspace = change === "closed" ? null : change === "workspace" ? WORKSPACE_B :
        change === "root" ? { ...WORKSPACE_A, rootPath: "/workspace/replaced" } : WORKSPACE_A;
      provider.attach.mockImplementationOnce(() => new Promise<PiWorkspaceAgentAttachment>(() => {}));
      rerender({ provider, workspace });
      expect(observed[start]).toEqual({ session: null, attaching: workspace !== null });
      unmount();
    },
  );

  it("does not run captured terminal actions after the renderer unmounts", async () => {
    const { result, unmount } = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }),
    );
    await waitFor(() => expect(result.current.session).not.toBeNull());
    const old = result.current;
    port.start.mockClear(); port.stop.mockClear(); port.snapshot.mockClear();
    port.write.mockClear(); port.resize.mockClear(); port.openDetached.mockClear();
    unmount();
    await act(async () => {
      old.write("obsolete");
      old.resize(120, 40);
      await Promise.all([old.start(), old.stop({ workspaceId: "workspace-a", processGeneration: 1, attachmentGeneration: 1 }), old.refresh(), old.openDetached()]);
    });
    expect(port.write).not.toHaveBeenCalled();
    expect(port.resize).not.toHaveBeenCalled();
    expect(port.start).not.toHaveBeenCalled();
    expect(port.stop).not.toHaveBeenCalled();
    expect(port.snapshot).not.toHaveBeenCalled();
    expect(port.openDetached).not.toHaveBeenCalled();
  });

  it("starts only from the displayed stopped session and sends its authority", async () => {
    const { result } = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }),
    );
    await waitFor(() => expect(result.current.session?.processState).toBe("running"));
    const stopped = { ...port.sessions.get("workspace-a")!, processState: "stopped" as const, processGeneration: 2 };
    port.sessions.set("workspace-a", stopped);
    act(() => port.emitStatus(stopped));
    await waitFor(() => expect(result.current.session?.processState).toBe("stopped"));
    await act(async () => { await result.current.start(); });
    expect(port.start).toHaveBeenCalledWith({ workspaceId: "workspace-a", processGeneration: 2,
      attachmentGeneration: 1, processState: "stopped" }, expect.any(Number), expect.any(Number));
    await act(async () => { await result.current.start(); });
    expect(port.start).toHaveBeenCalledTimes(1);
  });

  it("keeps the active attachment usable through StrictMode's effect replay", async () => {
    const wrapper = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
    const { result, unmount } = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }), { wrapper });
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    const received = vi.fn();
    const unsubscribe = result.current.terminalFeed.subscribe(received);
    act(() => port.emitOutput("workspace-a", "live", 2));
    expect(new TextDecoder().decode(received.mock.calls.at(-1)![0].data)).toBe("live");
    act(() => result.current.write("input"));
    await waitFor(() => expect(port.write).toHaveBeenCalledOnce());
    unsubscribe();
    unmount();
    await waitFor(() => expect(port.detach).toHaveBeenCalledOnce());
    expect(port.stop).not.toHaveBeenCalled();
  });

  it("does not leave an older size when resize completions are reordered", async () => {
    const pending: Array<() => void> = [];
    let applied = 0;
    port.resize.mockImplementation((request) => new Promise((resolve) => {
      pending.push(() => { applied = request.cols; resolve(undefined); });
    }));
    const { result } = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }),
    );
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    act(() => { result.current.resize(90, 30); result.current.resize(120, 40); });
    const concurrent = pending.length > 1;
    await act(async () => { if (concurrent) pending[1](); pending[0](); });
    if (!concurrent) {
      await waitFor(() => expect(pending).toHaveLength(2));
      await act(async () => pending[1]());
    }
    expect(applied).toBe(120);
  });

  it("sends the latest pending size after an earlier resize finishes", async () => {
    const pending: Array<() => void> = [];
    let applied = 0;
    port.resize.mockImplementation((request) => new Promise((resolve) => {
      pending.push(() => { applied = request.cols; resolve(undefined); });
    }));
    const { result } = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }),
    );
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    act(() => { result.current.resize(90, 30); result.current.resize(100, 30); result.current.resize(120, 40); });
    expect(port.resize).toHaveBeenCalledTimes(1);
    await act(async () => pending.shift()?.());
    await waitFor(() => expect(port.resize).toHaveBeenCalledTimes(2));
    expect(port.resize.mock.lastCall?.[0].cols).toBe(120);
    await act(async () => pending.shift()?.());
    expect(applied).toBe(120);
  });

  it("does not hold a new process behind a pending resize from the previous process", async () => {
    let finish!: () => void;
    port.resize.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(undefined); }));
    const { result } = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }),
    );
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    act(() => { result.current.resize(90, 30); result.current.resize(100, 30); });
    const restarted = { ...port.sessions.get("workspace-a")!, processGeneration: 2 };
    act(() => port.emitStatus(restarted));
    act(() => result.current.resize(120, 40));
    expect(port.resize).toHaveBeenCalledTimes(2);
    expect(port.resize.mock.lastCall?.[0]).toMatchObject({ cols: 120, processGeneration: 2 });
    await act(async () => finish());
    expect(port.resize).toHaveBeenCalledTimes(2);
  });

  it("does not hold a different workspace behind a pending resize", async () => {
    let finish!: () => void;
    port.resize.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(undefined); }));
    const { result, rerender } = renderHook(
      ({ workspace }) => usePiWorkspaceAgentController({ port, workspace, viewKind: "docked" }),
      { initialProps: { workspace: WORKSPACE_A } },
    );
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    act(() => { result.current.resize(90, 30); result.current.resize(100, 30); });
    rerender({ workspace: WORKSPACE_B });
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-b"));
    act(() => result.current.resize(120, 40));
    expect(port.resize).toHaveBeenCalledTimes(2);
    expect(port.resize.mock.lastCall?.[0]).toMatchObject({ workspaceId: "workspace-b", cols: 120 });
    await act(async () => finish());
    expect(port.resize).toHaveBeenCalledTimes(2);
  });

  it("drops a queued size when its view is unmounted", async () => {
    let finish!: () => void;
    port.resize.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(undefined); }));
    const { result, unmount } = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }),
    );
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    act(() => { result.current.resize(90, 30); result.current.resize(120, 40); });
    unmount();
    await act(async () => finish());
    expect(port.resize).toHaveBeenCalledTimes(1);
  });

  it.each(["resize failed", "resize cancelled"])("continues with the latest size after %s", async (message) => {
    let fail!: (error: Error) => void;
    port.resize.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    const { result } = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }),
    );
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    act(() => { result.current.resize(90, 30); result.current.resize(120, 40); });
    await act(async () => fail(new Error(message)));
    await waitFor(() => expect(port.resize).toHaveBeenCalledTimes(2));
    expect(port.resize.mock.lastCall?.[0].cols).toBe(120);
  });

  it("sends resize with the current process and attachment authority", async () => {
    const { result } = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }),
    );
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    act(() => result.current.resize(120, 40));
    expect(port.resize).toHaveBeenCalledWith({ workspaceId: "workspace-a", cols: 120, rows: 40,
      processGeneration: 1, attachmentGeneration: 1 });
    const restarted = { ...port.sessions.get("workspace-a")!, processGeneration: 2 };
    act(() => port.emitStatus(restarted));
    act(() => result.current.resize(100, 30));
    expect(port.resize).toHaveBeenLastCalledWith({ workspaceId: "workspace-a", cols: 100, rows: 30,
      processGeneration: 2, attachmentGeneration: 1 });
  });

  it("does not apply an obsolete resize to a later workspace attachment", async () => {
    const { result, rerender } = renderHook(
      ({ workspace }) => usePiWorkspaceAgentController({ port, workspace, viewKind: "docked" }),
      { initialProps: { workspace: WORKSPACE_A } },
    );
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    const oldResize = result.current.resize;
    const originalAttach = port.attach.getMockImplementation()!;
    let finish!: () => void;
    port.attach.mockImplementationOnce((request) => new Promise((resolve) => {
      finish = () => { void originalAttach(request).then(resolve); };
    }));
    port.resize.mockClear();
    rerender({ workspace: WORKSPACE_B });
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    act(() => oldResize(120, 40));
    await act(async () => finish());
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-b"));
    expect(port.resize).not.toHaveBeenCalled();
  });

  it("keeps the active attachment when an earlier attach finishes after A to B to A", async () => {
    const attached = new Set<string>();
    const originalAttach = port.attach.getMockImplementation()!;
    let finishFirst!: () => void;
    port.attach.mockImplementationOnce((request) => new Promise((resolve) => {
      finishFirst = () => { void originalAttach(request).then((value) => {
        attached.add(request.workspaceId);
        resolve(value);
      }); };
    }));
    port.attach.mockImplementation(async (request) => {
      const value = await originalAttach(request);
      attached.add(request.workspaceId);
      return value;
    });
    port.detach.mockImplementation(async (request) => { attached.delete(request.workspaceId); });
    const { result, rerender, unmount } = renderHook(
      ({ workspace }) => usePiWorkspaceAgentController({ port, workspace, viewKind: "docked" }),
      { initialProps: { workspace: WORKSPACE_A } },
    );
    await waitFor(() => expect(finishFirst).toBeTypeOf("function"));
    rerender({ workspace: WORKSPACE_B });
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-b"));
    rerender({ workspace: WORKSPACE_A });
    expect(result.current.session).toBeNull();
    expect(result.current.isAttaching).toBe(true);
    await act(async () => finishFirst());
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    await waitFor(() => expect(attached.has("workspace-a")).toBe(true));
    unmount();
  });

  it("orders an old attachment cleanup before a remounted view reattaches", async () => {
    const attached = new Set<string>();
    const originalAttach = port.attach.getMockImplementation()!;
    let finishFirst!: () => void;
    port.attach.mockImplementationOnce((request) => new Promise((resolve) => {
      finishFirst = () => { void originalAttach(request).then((value) => {
        attached.add(request.workspaceId);
        resolve({ ...value, attachmentGeneration: 23 });
      }); };
    }));
    port.attach.mockImplementation(async (request) => {
      const value = await originalAttach(request);
      attached.add(request.workspaceId);
      return value;
    });
    port.detach.mockImplementation(async (request) => { attached.delete(request.workspaceId); });
    const first = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }));
    await waitFor(() => expect(finishFirst).toBeTypeOf("function"));
    first.unmount();
    const reopened = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }));
    expect(reopened.result.current.session).toBeNull();
    await act(async () => finishFirst());
    await waitFor(() => expect(reopened.result.current.session?.workspaceId).toBe("workspace-a"));
    expect(port.detach).toHaveBeenCalledWith(expect.objectContaining({ attachmentGeneration: 23 }));
    expect(attached.has("workspace-a")).toBe(true);
    reopened.unmount();
  });

  it("detaches the exact generation returned to the current view", async () => {
    const originalAttach = port.attach.getMockImplementation()!;
    port.attach.mockImplementationOnce(async (request) => ({
      ...await originalAttach(request), attachmentGeneration: 17,
    }));
    const { result, unmount } = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }));
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    unmount();
    await waitFor(() => expect(port.detach).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: "workspace-a", attachmentGeneration: 17,
    })));
  });

  it("does not block a detached view behind a delayed docked attachment", async () => {
    let finishFirst!: () => void;
    const originalAttach = port.attach.getMockImplementation()!;
    port.attach.mockImplementationOnce((request) => new Promise((resolve) => {
      finishFirst = () => { void originalAttach(request).then(resolve); };
    }));
    const docked = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }));
    await waitFor(() => expect(finishFirst).toBeTypeOf("function"));
    const detached = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "detached" }));
    await waitFor(() => expect(detached.result.current.session?.workspaceId).toBe("workspace-a"));
    await act(async () => finishFirst());
    await waitFor(() => expect(docked.result.current.session?.workspaceId).toBe("workspace-a"));
    docked.unmount();
    detached.unmount();
  });

  it("can attach again after a failed attachment or cleanup", async () => {
    port.attach.mockRejectedValueOnce(new Error("first attach failed"));
    const { result, rerender, unmount } = renderHook(
      ({ workspace }) => usePiWorkspaceAgentController({ port, workspace, viewKind: "docked" }),
      { initialProps: { workspace: WORKSPACE_A } },
    );
    await waitFor(() => expect(result.current.error).toBe("first attach failed"));
    expect(result.current.attachmentFailure).toBe("Could not open the agent terminal.");
    const retry = result.current.retryAttachment;
    act(() => {
      retry();
      retry();
    });
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    expect(port.attach).toHaveBeenCalledTimes(2);
    expect(result.current.attachmentFailure).toBeNull();
    act(() => retry());
    expect(port.attach).toHaveBeenCalledTimes(2);
    port.detach.mockRejectedValueOnce(new Error("cleanup failed"));
    rerender({ workspace: WORKSPACE_B });
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-b"));
    rerender({ workspace: WORKSPACE_A });
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    unmount();
  });

  it("writes to the new workspace while input from the retired workspace is still pending", async () => {
    const { result, rerender } = renderHook(
      ({ workspace }) => usePiWorkspaceAgentController({ port, workspace, viewKind: "docked" }),
      { initialProps: { workspace: WORKSPACE_A } },
    );
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    let finishWrite!: () => void;
    port.write.mockReturnValueOnce(new Promise<undefined>((resolve) => {
      finishWrite = () => resolve(undefined);
    }));
    act(() => {
      result.current.write("A-first");
      result.current.write("A-queued");
    });
    await waitFor(() => expect(port.write).toHaveBeenCalledOnce());
    rerender({ workspace: WORKSPACE_B });
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-b"));
    act(() => result.current.write("B-current"));
    await waitFor(() => expect(port.write).toHaveBeenLastCalledWith(
      "workspace-b", new TextEncoder().encode("B-current"), 1, 1,
    ));
    expect(port.write).toHaveBeenCalledTimes(2);
    await act(async () => finishWrite());
    expect(port.write).toHaveBeenCalledTimes(2);
  });

  it("lets the restarted process accept input and ignores the retired process write failure", async () => {
    const { result } = renderHook(() => usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }));
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    let failWrite!: (error: Error) => void;
    port.write.mockReturnValueOnce(new Promise<undefined>((_resolve, reject) => { failWrite = reject; }));
    act(() => { result.current.write("old"); result.current.write("queued old"); });
    await waitFor(() => expect(port.write).toHaveBeenCalledWith("workspace-a", new TextEncoder().encode("old"), 1, 1));
    act(() => port.emitStatus({ ...result.current.session!, processGeneration: 3 }));
    act(() => result.current.write("new"));
    await waitFor(() => expect(port.write).toHaveBeenLastCalledWith("workspace-a", new TextEncoder().encode("new"), 3, 1));
    await act(async () => failWrite(new Error("Old Pi write failed")));
    expect(port.write).toHaveBeenCalledTimes(2);
    expect(result.current.error).toBeNull();
  });

  it("keeps input in order and refuses a queue overflow without dropping accepted input", async () => {
    const { result } = renderHook(() => usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }));
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    let finishWrite!: () => void;
    port.write.mockReturnValueOnce(new Promise<undefined>((resolve) => { finishWrite = () => resolve(undefined); }));
    const prefix = "é".repeat(32_767);
    act(() => { result.current.write(prefix); result.current.write("ab"); result.current.write("c"); });
    await waitFor(() => expect(port.write).toHaveBeenCalledOnce());
    expect(result.current.error).toContain("64 KiB");
    await act(async () => finishWrite());
    await waitFor(() => expect(port.write).toHaveBeenCalledTimes(2));
    expect(port.write.mock.calls.map(([, bytes]) => new TextDecoder().decode(bytes))).toEqual([prefix, "ab"]);
    act(() => result.current.write("next"));
    await waitFor(() => expect(port.write).toHaveBeenCalledTimes(3));
    expect(port.write).toHaveBeenLastCalledWith("workspace-a", new TextEncoder().encode("next"), 1, 1);
  });

  it("drops queued input after a partially delivered write fails", async () => {
    const { result } = renderHook(() => usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }));
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    let failWrite!: (error: Error) => void;
    port.write.mockReturnValueOnce(new Promise<undefined>((_resolve, reject) => { failWrite = reject; }));
    act(() => { result.current.write("pasted request"); result.current.write("\r"); });
    await waitFor(() => expect(port.write).toHaveBeenCalledOnce());
    await act(async () => failWrite(new Error("The PTY accepted 4 of 14 bytes.")));
    expect(result.current.error).toContain("The PTY accepted 4 of 14 bytes.");
    expect(port.write).toHaveBeenCalledOnce();
    act(() => result.current.write("new input"));
    await waitFor(() => expect(port.write).toHaveBeenCalledTimes(2));
    expect(port.write).toHaveBeenLastCalledWith("workspace-a", new TextEncoder().encode("new input"), 1, 1);
  });

  it("rejects a snapshot from a replaced terminal provider in the same workspace", async () => {
    const nextPort = new FakePiWorkspaceAgentPort();
    nextPort.transcripts.set("workspace-a", "replacement");
    const { result, rerender } = renderHook(
      ({ provider }) => usePiWorkspaceAgentController({ port: provider, workspace: WORKSPACE_A, viewKind: "docked" }),
      { initialProps: { provider: port } },
    );
    await waitFor(() => expect(result.current.session).not.toBeNull());
    const previous = result.current.attachment!;
    let finish!: (value: PiWorkspaceAgentAttachment) => void;
    port.snapshot.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const refresh = result.current.refresh();
    rerender({ provider: nextPort });
    await waitFor(() => expect(result.current.attachment?.transcriptBase64).toBe(encode("replacement")));
    await act(async () => {
      finish({ ...previous, transcriptSequence: previous.transcriptSequence + 1 });
      await refresh;
    });
    expect(result.current.attachment?.transcriptBase64).toBe(encode("replacement"));
  });

  it("releases the other event subscription when attachment setup fails", async () => {
    vi.spyOn(port, "subscribeStatus").mockRejectedValueOnce(new Error("status unavailable"));
    const { result } = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }),
    );
    await waitFor(() => expect(result.current.error).toBe("status unavailable"));
    expect(port.attach).not.toHaveBeenCalled();
    expect(port.outputListeners.size).toBe(0);
  });

  it("retains exactly seven rootless summary fields after a full status event", async () => {
    const { result, unmount } = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }),
    );
    await waitFor(() => expect(result.current.session?.workspaceId).toBe("workspace-a"));
    const attachmentBeforeStatus = result.current.attachment;
    expect(attachmentBeforeStatus).not.toBeNull();

    let resolveSnapshotRefresh!: (attachment: PiWorkspaceAgentAttachment) => void;
    const snapshotRefresh = new Promise<PiWorkspaceAgentAttachment>((resolve) => {
      resolveSnapshotRefresh = resolve;
    });
    port.snapshot.mockReturnValueOnce(snapshotRefresh);

    const callerAuthorizedStatusSession: PiWorkspaceAgentSessionSnapshot = {
      workspaceId: "workspace-a",
      workspaceName: "Workspace A",
      rootPath: "/workspace/a",
      sessionId: "ide-workspace-a",
      processState: "running",
      processGeneration: 2,
      processId: 303,
      lastActivityAt: "2026-08-09T00:01:00.000Z",
      attachedViewCount: 2,
      lastError: "Previous process generation exited unexpectedly",
    };
    act(() => port.emitStatus(callerAuthorizedStatusSession));

    expect(port.snapshot).toHaveBeenCalledExactlyOnceWith("workspace-a");
    expect(result.current.session).toEqual(callerAuthorizedStatusSession);
    const retainedSession = result.current.attachment?.sessions.find(
      (session) => session.workspaceId === "workspace-a",
    );
    expect(retainedSession).toBeDefined();
    expect.soft(retainedSession).toEqual({
      workspaceId: "workspace-a",
      workspaceName: "Workspace A",
      sessionId: "ide-workspace-a",
      processState: "running",
      processGeneration: 2,
      lastActivityAt: "2026-08-09T00:01:00.000Z",
      attachedViewCount: 2,
    });
    expect
      .soft(Object.keys(retainedSession!).sort())
      .toEqual(
        [
          "workspaceId",
          "workspaceName",
          "sessionId",
          "processState",
          "processGeneration",
          "lastActivityAt",
          "attachedViewCount",
        ].sort(),
      );
    expect.soft(retainedSession).not.toHaveProperty("rootPath");
    expect.soft(retainedSession).not.toHaveProperty("processId");
    expect.soft(retainedSession).not.toHaveProperty("lastError");

    unmount();
    await act(async () => {
      resolveSnapshotRefresh(attachmentBeforeStatus!);
      await snapshotRefresh;
    });
  });

  it("forwards raw modified Enter bytes and requires the controller's explicit stop action", async () => {
    const { result } = renderHook(() =>
      usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }),
    );
    await waitFor(() => expect(result.current.session?.processState).toBe("running"));

    act(() => result.current.write("\u001b[13;2u"));
    await waitFor(() => expect(port.write).toHaveBeenCalledOnce());
    expect(port.write.mock.calls[0]?.[0]).toBe("workspace-a");
    expect([...port.write.mock.calls[0]![1]]).toEqual([
      ...new TextEncoder().encode("\u001b[13;2u"),
    ]);

    await act(async () => result.current.openDetached());
    expect(port.openDetached).toHaveBeenCalledWith("workspace-a");
    expect(port.stop).not.toHaveBeenCalled();

    await act(async () => result.current.stop({ workspaceId: "workspace-a", processGeneration: 1, attachmentGeneration: 1 }));
    expect(port.stop).toHaveBeenCalledExactlyOnceWith({ workspaceId: "workspace-a", processGeneration: 1, attachmentGeneration: 1 }, true);
    expect(result.current.session?.processState).toBe("stopped");
  });

  it("refuses an older stop confirmation after a process generation changes", async () => {
    const { result } = renderHook(() => usePiWorkspaceAgentController({ port, workspace: WORKSPACE_A, viewKind: "docked" }));
    await waitFor(() => expect(result.current.session?.processState).toBe("running"));
    act(() => port.emitStatus({ ...result.current.session!, processGeneration: 3 }));
    await act(async () => result.current.stop({ workspaceId: "workspace-a", processGeneration: 1, attachmentGeneration: 1 }));
    expect(port.stop).not.toHaveBeenCalled();
    expect(result.current.error).toContain("session changed");
  });
});
