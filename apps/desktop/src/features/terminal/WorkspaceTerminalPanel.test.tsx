import { act, fireEvent, render, screen } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vitest";
import type { WorkspaceTerminalSnapshot } from "@ide/contracts";
import type { WorkspaceTerminalPort } from "@ide/web-core/ports/workspace-terminal-port";
import { WorkspaceTerminalController, type WorkspaceTerminalView } from "@ide/web-core/terminal/WorkspaceTerminalController";
import { WorkspaceTerminalPanel } from "./WorkspaceTerminalPanel";

vi.mock("@ide/ui", () => ({ RawTerminal: () => <div>Terminal display</div> }));

function session(id: string, readError: string | null, error: string | null = null) {
  const snapshot: WorkspaceTerminalSnapshot = {
    workspaceId: "one", generation: 1, clientId: "client", sessionId: id,
    state: "running", pid: id === "first" ? 1 : 2, shell: "/bin/bash", cwd: "/workspace",
    cols: 80, rows: 24, cursor: 0, dataBase64: "", firstCursor: 0, nextCursor: 0,
    endCursor: 0, reset: false, exitCode: null, error,
  };
  return { snapshot, readError, actionError: null, busy: false, feed: { subscribe: () => () => {} } };
}

describe("workspace terminal error presentation", () => {
  it("identifies a failing session while keeping a command failure dismissible", () => {
    const select = vi.fn();
    const dismissError = vi.fn();
    const controller = { select, dismissError } as unknown as WorkspaceTerminalController;
    const state: WorkspaceTerminalView = {
      capabilities: null, trusted: true, pending: false, error: "Input delivery failed",
      activeSessionId: "second", sessions: [session("first", "Read failed"), session("second", null)],
    };
    const { rerender } = render(<WorkspaceTerminalPanel controller={controller} state={state} />);
    const first = screen.getByRole("tab", { name: /bash · 1 · running · error/ });
    expect(screen.getByRole("tab", { name: /bash · 2 · running/ }).textContent).not.toContain("error");
    expect(screen.queryByText(/Terminal output unavailable/)).toBeNull();
    fireEvent.click(first);
    expect(select).toHaveBeenCalledWith("first");
    rerender(<WorkspaceTerminalPanel controller={controller} state={{ ...state, activeSessionId: "first" }} />);
    expect(screen.getByText("Terminal output unavailable: Read failed")).toBeTruthy();
    expect(screen.getByText(/Input delivery failed/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(dismissError).toHaveBeenCalledOnce();
  });

  it("shows a provider-reported failure on its session", () => {
    const controller = {} as WorkspaceTerminalController;
    const state: WorkspaceTerminalView = {
      capabilities: null, trusted: true, pending: false, error: null,
      activeSessionId: "first", sessions: [session("first", null, "Terminal process failed")],
    };
    render(<WorkspaceTerminalPanel controller={controller} state={state} />);
    expect(screen.getByRole("tab", { name: /running · error/ })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("Terminal process failed");
  });

  it("keeps the provider recovery instruction visible beside an existing terminal", () => {
    const controller = {} as WorkspaceTerminalController;
    const state: WorkspaceTerminalView = {
      capabilities: { workspaceId: "one", generation: 1, clientId: "client", available: false,
        defaultShell: "/bin/bash", reason: "Reopen the workspace to restore terminal launch." },
      trusted: true, pending: false, error: null,
      activeSessionId: "first", sessions: [session("first", null)],
    };
    render(<WorkspaceTerminalPanel controller={controller} state={state} />);
    expect(screen.getByRole("status").textContent).toBe("Reopen the workspace to restore terminal launch.");
    expect((screen.getByRole("button", { name: "New terminal" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("updates the selected session's read error after the real controller retries", async () => {
    vi.useFakeTimers();
    let recover = false;
    let started = 0;
    const port: WorkspaceTerminalPort = {
      capabilities: async (context) => ({ ...context, available: true, defaultShell: "/bin/bash", reason: null }),
      start: async (request) => ({ ...session(++started === 1 ? "first" : "second", null).snapshot,
        workspaceId: request.workspaceId, generation: request.generation, clientId: request.clientId }),
      read: async (request) => {
        if (request.sessionId === "first" && !recover) throw new Error("Read failed");
        return { ...session(request.sessionId, null).snapshot, ...request,
          firstCursor: request.cursor, nextCursor: request.cursor, endCursor: request.cursor };
      },
      write: vi.fn(), resize: vi.fn(), stop: vi.fn(), close: vi.fn().mockResolvedValue(undefined),
    };
    const controller = new WorkspaceTerminalController(port);
    try {
      controller.setContext({ workspaceId: "one", generation: 1 });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      controller.trust(true);
      await controller.start(".");
      await controller.start(".");
      function Panel() {
        const state = useSyncExternalStore(controller.subscribe, controller.getState);
        return <WorkspaceTerminalPanel controller={controller} state={state} />;
      }
      const { unmount } = render(<Panel />);
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      fireEvent.click(screen.getByRole("tab", { name: /bash · 1 · running · error/ }));
      expect(screen.getByText("Terminal output unavailable: Read failed")).toBeTruthy();
      recover = true;
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(screen.queryByText("Terminal output unavailable: Read failed")).toBeNull();
      expect(screen.getByRole("tab", { name: /bash · 1 · running/ }).textContent).not.toContain("error");
      unmount();
    } finally {
      controller.dispose();
      vi.useRealTimers();
    }
  });
});
