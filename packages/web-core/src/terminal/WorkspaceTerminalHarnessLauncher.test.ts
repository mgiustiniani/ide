import { describe, expect, it, vi } from "vitest";
import type { WorkspaceTerminalPort } from "../ports/workspace-terminal-port";
import { WorkspaceTerminalController } from "./WorkspaceTerminalController";
import { WorkspaceTerminalHarnessLauncher } from "./WorkspaceTerminalHarnessLauncher";

describe("workspace terminal harness launch capability", () => {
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
