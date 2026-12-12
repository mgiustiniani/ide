import { describe, expect, it, vi } from "vitest";
import type { WorkspaceTerminalPort } from "../ports/workspace-terminal-port";
import { WorkspaceTerminalController } from "./WorkspaceTerminalController";
import { WorkspaceTerminalHarnessLauncher } from "./WorkspaceTerminalHarnessLauncher";

describe("workspace terminal harness launch capability", () => {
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
        trusted: true, cwd: ".", harness: "local-agent" }));
      terminal.setContext({ workspaceId: "second", generation: 2 });
      await launcher.start("local-agent", authorized);
      expect(port.start).toHaveBeenCalledOnce();
    } finally { terminal.dispose(); }
  });
});
