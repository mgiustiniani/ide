import { describe, expect, it, vi } from "vitest";
import type { WorkspaceTerminalPort } from "../ports/workspace-terminal-port";
import { WorkspaceTerminalController } from "./WorkspaceTerminalController";
import { WorkspaceTerminalHarnessLauncher } from "./WorkspaceTerminalHarnessLauncher";

describe("workspace terminal harness launch capability", () => {
  it("refreshes the catalog without closing a retained session or accepting an older discovery", async () => {
    const port: WorkspaceTerminalPort = {
      capabilities: vi.fn(async (context, mode) => ({ ...context, available: true, defaultShell: "/bin/bash",
        harnesses: mode === "refresh"
          ? [{ id: "pi", label: "Pi", discoveryId: "1" }, { id: "codex", label: "Codex", discoveryId: "2" }]
          : [{ id: "pi", label: "Pi", discoveryId: "1" }], reason: null })),
      start: vi.fn(async (request) => ({ ...request, sessionId: request.harness!, cursor: 0, state: "running",
        pid: 1, shell: "/tools/agent", cwd: "/workspace", dataBase64: "", firstCursor: 0,
        nextCursor: 0, endCursor: 0, reset: false, exitCode: null, error: null })),
      read: vi.fn(), write: vi.fn(), resize: vi.fn(), stop: vi.fn(), close: vi.fn().mockResolvedValue(undefined),
    };
    const terminal = new WorkspaceTerminalController(port);
    const launcher = new WorkspaceTerminalHarnessLauncher(terminal);
    try {
      terminal.setContext({ workspaceId: "first", generation: 1 });
      await vi.waitFor(() => expect(launcher.getSnapshot().availability).toBe("available"));
      terminal.trust(true);
      await launcher.start("pi", launcher.getSnapshot());
      const previous = launcher.getSnapshot();
      const retained = terminal.getState().sessions[0].feed;
      const refresh = launcher.refresh(previous);
      expect(launcher.getSnapshot().refreshing).toBe(true);
      await launcher.refresh(previous);
      await terminal.start(".");
      expect(port.start).toHaveBeenCalledTimes(1);
      await refresh;
      expect(port.capabilities).toHaveBeenCalledTimes(2);
      expect(launcher.getSnapshot().harnesses.map(({ id }) => id)).toEqual(["pi", "codex"]);
      expect(launcher.getSnapshot().authorized).toBe(true);
      expect(terminal.getState().activeSessionId).toBe("pi");
      expect(terminal.getState().sessions[0].feed).toBe(retained);
      expect(port.stop).not.toHaveBeenCalled();
      expect(port.close).not.toHaveBeenCalled();
      await launcher.start("pi", previous);
      expect(port.start).toHaveBeenCalledTimes(1);
      await launcher.start("codex", launcher.getSnapshot());
      expect(port.start).toHaveBeenCalledTimes(2);
      expect(port.start).toHaveBeenLastCalledWith(expect.objectContaining({ harness: "codex", harnessDiscoveryId: "2" }),
        expect.any(AbortSignal));
    } finally { terminal.dispose(); }
  });

  it("keeps the previous discovery on failure and ignores a refresh from a retired workspace", async () => {
    let finishRefresh: (() => void) | undefined;
    let failNextRefresh = true;
    const port: WorkspaceTerminalPort = {
      capabilities: vi.fn(async (context, mode) => {
        const catalog = { ...context, available: true, defaultShell: "/bin/bash",
          harnesses: [{ id: "pi", label: "Pi" }], reason: null };
        if (mode !== "refresh") return catalog;
        if (failNextRefresh) {
          failNextRefresh = false;
          throw new Error("Could not refresh the agent discovery.");
        }
        return new Promise((resolve) => {
          finishRefresh = () => resolve({ ...catalog, harnesses: [{ id: "codex", label: "Codex" }] });
        });
      }),
      start: vi.fn(), read: vi.fn(), write: vi.fn(), resize: vi.fn(), stop: vi.fn(), close: vi.fn(),
    };
    const terminal = new WorkspaceTerminalController(port);
    const launcher = new WorkspaceTerminalHarnessLauncher(terminal);
    try {
      terminal.setContext({ workspaceId: "first", generation: 1 });
      await vi.waitFor(() => expect(launcher.getSnapshot().availability).toBe("available"));
      await launcher.refresh(launcher.getSnapshot());
      expect(launcher.getSnapshot()).toMatchObject({
        refreshing: false, error: "Could not refresh the agent discovery.", harnesses: [{ id: "pi", label: "Pi" }],
      });
      const late = launcher.refresh(launcher.getSnapshot());
      terminal.setContext({ workspaceId: "first", generation: 3 });
      expect(finishRefresh).toBeDefined();
      finishRefresh?.();
      await late;
      await vi.waitFor(() => expect(launcher.getSnapshot()).toMatchObject({
        generation: 3, refreshing: false, error: null, harnesses: [{ id: "pi", label: "Pi" }],
      }));
    } finally { terminal.dispose(); }
  });

  it("does not revive an old launch after trust is revoked and restored", async () => {
    const port: WorkspaceTerminalPort = {
      capabilities: vi.fn(async (context) => ({ ...context, available: true, defaultShell: "/bin/bash",
        harnesses: [{ id: "local-agent", label: "Local agent" }], reason: null })),
      start: vi.fn(), read: vi.fn(), write: vi.fn(), resize: vi.fn(), stop: vi.fn(), close: vi.fn(),
    };
    const terminal = new WorkspaceTerminalController(port);
    const launcher = new WorkspaceTerminalHarnessLauncher(terminal);
    try {
      terminal.setContext({ workspaceId: "first", generation: 1 });
      await vi.waitFor(() => expect(launcher.getSnapshot().availability).toBe("available"));
      terminal.trust(true);
      const original = launcher.getSnapshot();
      terminal.trust(false);
      terminal.trust(true);
      await launcher.start("local-agent", original);
      expect(port.start).not.toHaveBeenCalled();
    } finally { terminal.dispose(); }
  });

  it("keeps launch authority stable while an existing terminal produces output", async () => {
    const port: WorkspaceTerminalPort = {
      capabilities: vi.fn(async (context) => ({ ...context, available: true, defaultShell: "/bin/bash",
        harnesses: [{ id: "local-agent", label: "Local agent" }], reason: null })),
      start: vi.fn(async (request) => ({ ...request, sessionId: "one", cursor: 0, state: "running",
        pid: 1, shell: "/tools/agent", cwd: "/workspace", dataBase64: "", firstCursor: 0,
        nextCursor: 0, endCursor: 0, reset: false, exitCode: null, error: null })),
      read: vi.fn(async (request) => ({ ...request, state: "running", pid: 1, shell: "/tools/agent",
        harness: "local-agent",
        cwd: "/workspace", cols: 80, rows: 24, dataBase64: btoa("x"), firstCursor: request.cursor,
        nextCursor: request.cursor + 1, endCursor: request.cursor + 1, reset: false,
        exitCode: null, error: null })),
      write: vi.fn(), resize: vi.fn(), stop: vi.fn(), close: vi.fn().mockResolvedValue(undefined),
    };
    const terminal = new WorkspaceTerminalController(port);
    const launcher = new WorkspaceTerminalHarnessLauncher(terminal);
    try {
      terminal.setContext({ workspaceId: "first", generation: 1 });
      await vi.waitFor(() => expect(launcher.getSnapshot().availability).toBe("available"));
      terminal.trust(true);
      await launcher.start("local-agent", launcher.getSnapshot());
      const beforeOutput = launcher.getSnapshot();
      await vi.waitFor(() => expect(terminal.getState().sessions[0].snapshot.nextCursor).toBeGreaterThan(0),
        { timeout: 1_000 });
      expect(launcher.getSnapshot()).toBe(beforeOutput);
    } finally { terminal.dispose(); }
  });
  it("requires current discovery and authorization before starting a discovered harness", async () => {
    const port: WorkspaceTerminalPort = {
      capabilities: vi.fn(async (context) => ({ ...context, available: true, defaultShell: "/bin/bash",
        harnesses: [{ id: "local-agent", label: "Local agent" }], reason: null })),
      start: vi.fn(async (request) => ({ ...request, sessionId: "one", cursor: 0, state: "running",
        pid: 1, shell: "/tools/agent", cwd: "/workspace", dataBase64: "", firstCursor: 0,
        nextCursor: 0, endCursor: 0, reset: false, exitCode: null, error: null })),
      read: vi.fn(), write: vi.fn(), resize: vi.fn(), stop: vi.fn(), close: vi.fn().mockResolvedValue(undefined),
    };
    const terminal = new WorkspaceTerminalController(port);
    const launcher = new WorkspaceTerminalHarnessLauncher(terminal);
    try {
      terminal.setContext({ workspaceId: "first", generation: 1 });
      await vi.waitFor(() => expect(launcher.getSnapshot().availability).toBe("available"));
      const untrusted = launcher.getSnapshot();
      expect(launcher.getSnapshot()).toBe(untrusted);
      expect(Object.isFrozen(untrusted.harnesses[0])).toBe(true);
      await launcher.start("local-agent", untrusted);
      expect(port.start).not.toHaveBeenCalled();
      terminal.trust(true);
      const authorized = launcher.getSnapshot();
      await launcher.start("other", authorized);
      await launcher.start("local-agent", untrusted);
      expect(port.start).not.toHaveBeenCalled();
      await launcher.start("local-agent", authorized);
      expect(port.start).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: "first", generation: 1,
        trusted: true, cwd: ".", harness: "local-agent" }), expect.any(AbortSignal));
      terminal.setContext({ workspaceId: "second", generation: 2 });
      await launcher.start("local-agent", authorized);
      expect(port.start).toHaveBeenCalledOnce();
    } finally { terminal.dispose(); }
  });
});
