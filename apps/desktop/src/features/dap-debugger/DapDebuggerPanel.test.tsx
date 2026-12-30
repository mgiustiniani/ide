import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  preferredDapAdapterForFile,
  type DapDebuggerCapabilities,
  type DapSessionSnapshot,
} from "@ide/contracts";
import type { DapDebuggerPort } from "@ide/web-core/ports";
import { DapDebuggerPanel } from "./DapDebuggerPanel";
import { useDapDebuggerController } from "./useDapDebuggerController";

function Harness({
  port,
  onRevealSourceLocation,
}: {
  port: DapDebuggerPort;
  onRevealSourceLocation: (file: string, line: number, col?: number) => void;
}) {
  const controller = useDapDebuggerController({
    port,
    workspaceId: "ws-1",
    generation: 1,
    activeFilePath: "src/demo.c",
    activeCursorLine: 3,
    enabled: true,
    onRevealSourceLocation,
    getWorkspaceContext: () => ({
      workspaceId: "ws-1",
      generation: 1,
      isSwitching: false,
      isMetadataLoading: false,
    }),
  });
  return (
    <DapDebuggerPanel
      controller={controller}
      activeFilePath="src/demo.c"
      activeCursorLine={3}
      onOpenLocation={(f, l) => onRevealSourceLocation(f, l, 1)}
    />
  );
}

describe("DapDebuggerPanel & useDapDebuggerController", () => {
  it("selects nodejs-inspector for TS/JS and browser-chromium-cdp for HTML, Vue, and Svelte files", () => {
    expect(preferredDapAdapterForFile("src/index.ts")).toBe("nodejs-inspector");
    expect(preferredDapAdapterForFile("src/app.tsx")).toBe("nodejs-inspector");
    expect(preferredDapAdapterForFile("src/worker.mjs")).toBe("nodejs-inspector");
    expect(preferredDapAdapterForFile("public/index.html")).toBe("browser-chromium-cdp");
    expect(preferredDapAdapterForFile("src/Counter.vue")).toBe("browser-chromium-cdp");
    expect(preferredDapAdapterForFile("src/Widget.svelte")).toBe("browser-chromium-cdp");
  });

  it("toggles breakpoints, launches DAP session, reveals suspended frame, inspects locals, evaluates, and steps", async () => {
    const caps: DapDebuggerCapabilities = {
      workspaceId: "ws-1",
      generation: 1,
      recommendedAdapter: "native-lldb-gdb",
      adapters: [
        {
          id: "native-lldb-gdb",
          label: "Rust / C / C++ (LLDB / GDB DAP)",
          languages: ["rust", "c", "cpp"],
          available: true,
          adapterBinary: "gdb -i dap",
          version: "GNU gdb (GDB) 18.1",
          installHint: null,
        },
      ],
    };

    const suspendedSnap: DapSessionSnapshot = {
      workspaceId: "ws-1",
      generation: 1,
      sessionId: 1,
      adapter: "native-lldb-gdb",
      adapterName: "gdb -i dap",
      program: "build/demo",
      status: "suspended",
      stoppedReason: "breakpoint",
      activeThreadId: 1,
      selectedFrameId: 0,
      threads: [{ id: 1, name: "main" }],
      frames: [
        { id: 0, name: "compute_sum", file: "src/demo.c", line: 3, column: 1 },
      ],
      variables: [
        { scope: "Locals", name: "a", type: "int", value: "20", variablesReference: 0 },
        { scope: "Locals", name: "b", type: "int", value: "22", variablesReference: 0 },
      ],
      breakpoints: [
        { file: "src/demo.c", line: 3, verified: true, message: null },
      ],
      output: "",
      outputTruncated: false,
      exitCode: null,
      error: null,
      lastEvaluation: null,
    };

    const launchMock = vi.fn().mockResolvedValue(suspendedSnap);
    const controlMock = vi.fn().mockResolvedValue({
      ...suspendedSnap,
      status: "terminated" as const,
      exitCode: 0,
    });
    const evaluateMock = vi.fn().mockResolvedValue({
      ...suspendedSnap,
      lastEvaluation: { expression: "a + b", result: "42", error: null },
    });
    const onReveal = vi.fn();

    const port: DapDebuggerPort = {
      getCapabilities: vi.fn().mockResolvedValue(caps),
      launch: launchMock,
      getSnapshot: vi.fn().mockResolvedValue(suspendedSnap),
      control: controlMock,
      selectFrame: vi.fn().mockResolvedValue(suspendedSnap),
      setBreakpoints: vi.fn().mockResolvedValue(suspendedSnap),
      evaluate: evaluateMock,
      stop: vi.fn().mockResolvedValue(null),
    };

    render(<Harness port={port} onRevealSourceLocation={onReveal} />);

    await screen.findByText(/GNU gdb \(GDB\) 18\.1/);

    // Toggle breakpoint at cursor (src/demo.c:3)
    fireEvent.click(screen.getByRole("button", { name: "Toggle demo.c:3" }));
    expect(screen.getByText("src/demo.c:3")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Program / Binary / Script"), {
      target: { value: "build/demo" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Start Debugging" }));
    });

    expect(launchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        adapter: "native-lldb-gdb",
        program: "build/demo",
        breakpoints: [{ file: "src/demo.c", line: 3 }],
      }),
    );
    expect(onReveal).toHaveBeenCalledWith("src/demo.c", 3, 1);

    expect(screen.getByText("#0 compute_sum")).toBeTruthy();
    expect(screen.getByText("20")).toBeTruthy();
    expect(screen.getByText("22")).toBeTruthy();

    // Evaluate `a + b`
    const evalInput = screen.getByLabelText("Evaluate debugger expression");
    fireEvent.change(evalInput, { target: { value: "a + b" } });
    await act(async () => {
      fireEvent.keyDown(evalInput, { key: "Enter" });
    });
    expect(evaluateMock).toHaveBeenCalledWith(
      { workspaceId: "ws-1", generation: 1 },
      1,
      "a + b",
    );
    expect(screen.getByText("42")).toBeTruthy();

    // Continue execution
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    });
    expect(controlMock).toHaveBeenCalledWith(
      { workspaceId: "ws-1", generation: 1 },
      1,
      "continue",
    );
  });

  it("launches Browser Chromium CDP-DAP session with quick-fill localhost:5173 target URL", async () => {
    const caps: DapDebuggerCapabilities = {
      workspaceId: "ws-1",
      generation: 1,
      recommendedAdapter: "browser-chromium-cdp",
      adapters: [
        {
          id: "browser-chromium-cdp",
          label: "Browser Chromium / Chrome / Edge (CDP → DAP)",
          languages: ["html", "vue", "svelte", "typescript", "javascript"],
          available: true,
          adapterBinary: "chromium (CDP → DAP)",
          version: "Chromium 135.0 · Node v22.23.0",
          installHint: null,
        },
      ],
    };

    const browserSnap: DapSessionSnapshot = {
      workspaceId: "ws-1",
      generation: 1,
      sessionId: 7,
      adapter: "browser-chromium-cdp",
      adapterName: "chromium (CDP → DAP)",
      program: "http://localhost:5173/",
      status: "suspended",
      stoppedReason: "breakpoint",
      activeThreadId: 1,
      selectedFrameId: 1,
      threads: [{ id: 1, name: "Browser Main Thread (CDP)" }],
      frames: [
        { id: 1, name: "increment", file: "src/Counter.vue", line: 6, column: 5 },
      ],
      variables: [
        { scope: "Local", name: "count", type: "number", value: "3", variablesReference: 0 },
      ],
      breakpoints: [
        { file: "src/Counter.vue", line: 6, verified: true, message: null },
      ],
      output: "[CDP attached] Navigating isolated browser session to http://localhost:5173/\n",
      outputTruncated: false,
      exitCode: null,
      error: null,
      lastEvaluation: null,
    };

    const launchMock = vi.fn().mockResolvedValue(browserSnap);
    const onReveal = vi.fn();
    const port: DapDebuggerPort = {
      getCapabilities: vi.fn().mockResolvedValue(caps),
      launch: launchMock,
      getSnapshot: vi.fn().mockResolvedValue(browserSnap),
      control: vi.fn().mockResolvedValue(browserSnap),
      selectFrame: vi.fn().mockResolvedValue(browserSnap),
      setBreakpoints: vi.fn().mockResolvedValue(browserSnap),
      evaluate: vi.fn().mockResolvedValue(browserSnap),
      stop: vi.fn().mockResolvedValue(null),
    };

    render(<Harness port={port} onRevealSourceLocation={onReveal} />);
    await screen.findByText(/Polyglot DAP Debugger/);

    fireEvent.change(screen.getByLabelText("Debug Adapter"), {
      target: { value: "browser-chromium-cdp" },
    });

    expect(screen.getByLabelText("Loopback URL or Workspace HTML")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "localhost:5173" }));

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Start Debugging" }));
    });

    expect(launchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        adapter: "browser-chromium-cdp",
        program: "http://localhost:5173",
      }),
    );
    expect(onReveal).toHaveBeenCalledWith("src/Counter.vue", 6, 5);
  });
});
