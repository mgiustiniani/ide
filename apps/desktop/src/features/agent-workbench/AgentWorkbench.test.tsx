import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentHarnessLaunchPort, AgentHarnessLaunchSnapshot, WorkspaceTerminalPort } from "@ide/web-core/ports";
import { WorkspaceTerminalController } from "@ide/web-core/terminal/WorkspaceTerminalController";
import { WorkspaceTerminalHarnessLauncher } from "@ide/web-core/terminal/WorkspaceTerminalHarnessLauncher";
import { AgentWorkbench } from "./AgentWorkbench";

function setup(harnesses = [{ id: "codex", label: "Codex" }]) {
  const port: WorkspaceTerminalPort = {
    capabilities: vi.fn(async (context) => ({
      ...context, available: true, defaultShell: "/bin/bash", harnesses, reason: null,
    })),
    start: vi.fn(async (request) => ({
      ...request, sessionId: "terminal-1", cursor: 0, state: "running", pid: 42,
      shell: "/tools/codex", cwd: "/workspace", dataBase64: "", firstCursor: 0,
      nextCursor: 0, endCursor: 0, reset: false, exitCode: null, error: null,
    })),
    read: vi.fn(), write: vi.fn(), resize: vi.fn(), stop: vi.fn(), close: vi.fn().mockResolvedValue(undefined),
  };
  const controller = new WorkspaceTerminalController(port);
  controller.setContext({ workspaceId: "one", generation: 1 });
  const openTerminal = vi.fn();
  const isWorkspaceCurrent = vi.fn(() => true);
  const launcher = new WorkspaceTerminalHarnessLauncher(controller);
  const view = render(<AgentWorkbench launcher={launcher} workspaceId="one" generation={1}
    enabled isWorkspaceCurrent={isWorkspaceCurrent} openTerminal={openTerminal}>
    <div>Pi workspace agent</div>
  </AgentWorkbench>);
  return { controller, port, openTerminal, isWorkspaceCurrent, view };
}

function independentHarness() {
  const original: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
    availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
    harnesses: [{ id: "other", label: "Other agent" }] };
  let current = original;
  let reject!: (reason: Error) => void;
  const listeners = new Set<() => void>();
  const launcher: AgentHarnessLaunchPort = {
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: () => current,
    start: () => new Promise((_resolve, fail) => { reject = fail; }),
  };
  render(<AgentWorkbench launcher={launcher} workspaceId="one" generation={1} enabled
    isWorkspaceCurrent={() => true} openTerminal={() => undefined}>Agent</AgentWorkbench>);
  return {
    original,
    update: (next: AgentHarnessLaunchSnapshot) => { current = next; listeners.forEach((listener) => listener()); },
    reject: () => reject(new Error("launch failure")),
  };
}

describe("AI Workbench terminal contributions", () => {
  let controller: WorkspaceTerminalController | undefined;
  afterEach(() => { cleanup(); controller?.dispose(); controller = undefined; });

  it("opens the trust control before starting a discovered harness and keeps Pi visible", async () => {
    const item = setup(); controller = item.controller;
    fireEvent.click(await screen.findByRole("button", { name: "Open terminal to trust Codex" }));
    expect(item.openTerminal).toHaveBeenCalledOnce();
    expect(item.port.start).not.toHaveBeenCalled();
    expect(screen.getByText("Pi workspace agent")).toBeTruthy();
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("button", { name: "Start Codex" }));
    await waitFor(() => expect(item.port.start).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: "one", generation: 1, cwd: ".", harness: "codex", trusted: true,
    }), expect.any(AbortSignal)));
    expect(screen.getByText("Pi workspace agent")).toBeTruthy();
  });

  it("refuses an action after workspace authority changes, including while opening the terminal", async () => {
    const item = setup(); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Codex" });
    act(() => item.controller.trust(true));
    item.isWorkspaceCurrent.mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Start Codex" }));
    expect(item.openTerminal).not.toHaveBeenCalled();
    item.isWorkspaceCurrent.mockReturnValue(true);
    item.openTerminal.mockImplementation(() => item.isWorkspaceCurrent.mockReturnValue(false));
    fireEvent.click(screen.getByRole("button", { name: "Start Codex" }));
    expect(item.openTerminal).toHaveBeenCalledOnce();
    expect(item.port.start).not.toHaveBeenCalled();
  });

  it("starts an agent when opening the terminal only refreshes its current selection", async () => {
    const item = setup(); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Codex" });
    act(() => item.controller.trust(true));
    await act(async () => { await item.controller.startHarness(".", "codex"); });
    expect(item.port.start).toHaveBeenCalledOnce();
    vi.mocked(item.port.read).mockResolvedValue(item.controller.getState().sessions[0].snapshot);
    item.openTerminal.mockImplementation(() => item.controller.select("terminal-1"));
    fireEvent.click(screen.getByRole("button", { name: "Start Codex" }));
    await waitFor(() => expect(item.port.start).toHaveBeenCalledTimes(2));
  });

  it("refuses an old launch when trust changes and is restored while opening the terminal", async () => {
    const item = setup(); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Codex" });
    act(() => item.controller.trust(true));
    item.openTerminal.mockImplementation(() => {
      item.controller.trust(false);
      item.controller.trust(true);
    });
    fireEvent.click(screen.getByRole("button", { name: "Start Codex" }));
    expect(item.port.start).not.toHaveBeenCalled();
  });

  it("reports when no additional harness is discovered", async () => {
    const item = setup([]); controller = item.controller;
    expect(await screen.findByText("No additional terminal agents were found.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Start Codex/ })).toBeNull();
  });

  it("uses an independently discovered harness without a Pi or Codex-specific branch", async () => {
    const item = setup([{ id: "local-agent", label: "Local agent" }]); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Local agent" });
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("button", { name: "Start Local agent" }));
    await waitFor(() => expect(item.port.start).toHaveBeenCalledWith(expect.objectContaining({
      harness: "local-agent", trusted: true,
    }), expect.any(AbortSignal)));
  });

  it("accepts a separate launch provider without requiring a workspace terminal controller", () => {
    const snapshot: AgentHarnessLaunchSnapshot = Object.freeze({ workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "other", label: "Other agent" }] });
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot, start: vi.fn(),
    };
    const openTerminal = vi.fn();
    render(<AgentWorkbench launcher={launcher} workspaceId="one" generation={1} enabled
      isWorkspaceCurrent={() => true} openTerminal={openTerminal}><div>Existing agent</div></AgentWorkbench>);
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    expect(openTerminal).toHaveBeenCalledOnce();
    expect(launcher.start).toHaveBeenCalledWith("other", snapshot);
    expect(screen.getByText("Existing agent")).toBeTruthy();
  });

  it("keeps an independent provider in its checking state until discovery finishes", () => {
    const snapshot: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "checking", authorized: false, busy: false, atCapacity: false, error: null,
      harnesses: [] };
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot, start: vi.fn(),
    };
    render(<AgentWorkbench launcher={launcher} workspaceId="one" generation={1} enabled
      isWorkspaceCurrent={() => true} openTerminal={() => undefined}><div>Existing agent</div></AgentWorkbench>);
    expect(screen.getByText("Terminal agent availability is not ready for this workspace.")).toBeTruthy();
    expect(screen.queryByText("Workspace terminals are unavailable.")).toBeNull();
  });

  it("does not start an agent when its discovered capability changes while opening the terminal", () => {
    const original: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "other", label: "Other agent" }] };
    let current = original;
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => current, start: vi.fn(),
    };
    render(<AgentWorkbench launcher={launcher} workspaceId="one" generation={1} enabled
      isWorkspaceCurrent={() => true} openTerminal={() => { current = { ...original, authorized: false }; }}>
      <div>Existing agent</div>
    </AgentWorkbench>);
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    expect(launcher.start).not.toHaveBeenCalled();
  });

  it("reports a provider failure without carrying it into another workspace", async () => {
    const snapshot: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "other", label: "Other agent" }] };
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: vi.fn().mockRejectedValue(new Error("unavailable")),
    };
    const view = render(<AgentWorkbench launcher={launcher} workspaceId="one" generation={1} enabled
      isWorkspaceCurrent={() => true} openTerminal={() => undefined}><div>Existing agent</div></AgentWorkbench>);
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Could not start this agent.");
    view.rerender(<AgentWorkbench launcher={launcher} workspaceId="two" generation={2} enabled
      isWorkspaceCurrent={() => true} openTerminal={() => undefined}><div>Existing agent</div></AgentWorkbench>);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ignores a late failure after a newer launch attempt", async () => {
    const snapshot: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "other", label: "Other agent" }] };
    let rejectOld!: (reason: Error) => void;
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: vi.fn().mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject; }))
        .mockResolvedValue(undefined),
    };
    render(<AgentWorkbench launcher={launcher} workspaceId="one" generation={1} enabled
      isWorkspaceCurrent={() => true} openTerminal={() => undefined}><div>Existing agent</div></AgentWorkbench>);
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    await act(async () => { rejectOld(new Error("old failure")); });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps a newer failure when an earlier launch completes", async () => {
    const snapshot: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "other", label: "Other agent" }] };
    let resolveOld!: () => void;
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: vi.fn().mockImplementationOnce(() => new Promise<void>((resolve) => { resolveOld = resolve; }))
        .mockRejectedValue(new Error("new failure")),
    };
    render(<AgentWorkbench launcher={launcher} workspaceId="one" generation={1} enabled
      isWorkspaceCurrent={() => true} openTerminal={() => undefined}>Agent</AgentWorkbench>);
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    await act(async () => { resolveOld(); });
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("does not revive a pending launch failure after the workbench is disabled and enabled", async () => {
    const snapshot: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "other", label: "Other agent" }] };
    let reject!: (reason: Error) => void;
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: () => new Promise((_resolve, fail) => { reject = fail; }),
    };
    const workbench = (enabled: boolean) => <AgentWorkbench launcher={launcher} workspaceId="one" generation={1}
      enabled={enabled} isWorkspaceCurrent={() => true} openTerminal={() => undefined}>Agent</AgentWorkbench>;
    const view = render(workbench(true));
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    view.rerender(workbench(false));
    view.rerender(workbench(true));
    await act(async () => { reject(new Error("obsolete failure")); });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ignores a pending launch failure after leaving and returning to a workspace", async () => {
    const snapshot: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "other", label: "Other agent" }] };
    let reject!: (reason: Error) => void;
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: () => new Promise((_resolve, fail) => { reject = fail; }),
    };
    const workbench = (workspaceId: string, generation: number) => <AgentWorkbench launcher={launcher}
      workspaceId={workspaceId} generation={generation} enabled isWorkspaceCurrent={() => true}
      openTerminal={() => undefined}>Agent</AgentWorkbench>;
    const view = render(workbench("one", 1));
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    view.rerender(workbench("two", 2));
    view.rerender(workbench("one", 1));
    await act(async () => { reject(new Error("obsolete failure")); });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retires an in-flight failure if trust is revoked and restored", async () => {
    const item = independentHarness();
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    act(() => {
      item.update({ ...item.original, authorized: false });
      item.update(item.original);
    });
    await act(async () => { item.reject(); });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retires a displayed failure when the discovered agents change and return", async () => {
    const item = independentHarness();
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    await act(async () => { item.reject(); });
    expect(await screen.findByRole("alert")).toBeTruthy();
    act(() => {
      item.update({ ...item.original, harnesses: [{ id: "new", label: "New agent" }] });
      item.update(item.original);
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retires an in-flight failure when provider availability changes and returns", async () => {
    const item = independentHarness();
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    act(() => {
      item.update({ ...item.original, availability: "unavailable" });
      item.update(item.original);
    });
    await act(async () => { item.reject(); });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reports a current failure after normal busy state changes", async () => {
    const item = independentHarness();
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    act(() => {
      item.update({ ...item.original, busy: true, error: "Provider is starting" });
      item.update(item.original);
    });
    await act(async () => { item.reject(); });
    expect(screen.getByRole("alert").textContent).toContain("Could not start this agent.");
  });

  it("does not revive an old provider error after switching providers and returning", async () => {
    const snapshot: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "other", label: "Other agent" }] };
    const first: AgentHarnessLaunchPort = { subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: vi.fn().mockRejectedValue(new Error("failure")) };
    const second: AgentHarnessLaunchPort = { subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: vi.fn() };
    const workbench = (launcher: AgentHarnessLaunchPort) => <AgentWorkbench launcher={launcher} workspaceId="one" generation={1}
      enabled isWorkspaceCurrent={() => true} openTerminal={() => undefined}>Agent</AgentWorkbench>;
    const view = render(workbench(first));
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    view.rerender(workbench(second));
    view.rerender(workbench(first));
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("explains why another harness cannot start when the terminal limit is reached", async () => {
    const item = setup(); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Codex" });
    act(() => item.controller.trust(true));
    const start = vi.mocked(item.port.start).getMockImplementation()!;
    let sequence = 0;
    vi.mocked(item.port.start).mockImplementation(async (request) => ({
      ...await start(request), sessionId: `terminal-${++sequence}`,
    }));
    await act(async () => {
      for (let index = 0; index < 8; index += 1) await item.controller.startHarness(".", "codex");
    });
    expect(screen.getByText("Close a terminal before starting another agent.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Start Codex" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
