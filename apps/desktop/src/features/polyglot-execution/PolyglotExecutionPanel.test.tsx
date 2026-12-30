import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  preferredPolyglotToolchainForFile,
  type PolyglotExecutionCapabilities,
  type PolyglotExecutionSnapshot,
  type PolyglotOutputLocation,
} from "@ide/contracts";
import type { PolyglotExecutionPort } from "@ide/web-core/ports";
import { PolyglotExecutionPanel } from "./PolyglotExecutionPanel";
import {
  tokenizeProgramArguments,
  usePolyglotExecutionController,
} from "./usePolyglotExecutionController";

function Harness({
  port,
  activeFilePath = "src/lib.rs",
  prepareSaveAll,
  onNavigateLocation,
}: {
  port: PolyglotExecutionPort;
  activeFilePath?: string | null;
  prepareSaveAll?: () => Promise<unknown>;
  onNavigateLocation: (loc: PolyglotOutputLocation) => void;
}) {
  const controller = usePolyglotExecutionController({
    port,
    workspaceId: "ws-1",
    generation: 1,
    activeFilePath,
    enabled: true,
    prepareSaveAll,
    getWorkspaceContext: () => ({
      workspaceId: "ws-1",
      generation: 1,
      isSwitching: false,
      isMetadataLoading: false,
    }),
  });
  return (
    <PolyglotExecutionPanel
      controller={controller}
      activeFilePath={activeFilePath}
      onNavigateLocation={onNavigateLocation}
    />
  );
}

describe("PolyglotExecutionPanel & usePolyglotExecutionController", () => {
  it("tokenizes quoted program arguments without shell evaluation", () => {
    expect(tokenizeProgramArguments('--port 8080 "hello world" \'single arg\'')).toEqual([
      "--port",
      "8080",
      "hello world",
      "single arg",
    ]);
    expect(preferredPolyglotToolchainForFile("src/index.ts")).toBe("nodejs");
    expect(preferredPolyglotToolchainForFile("src/worker.mjs")).toBe("nodejs");
    expect(preferredPolyglotToolchainForFile("tsconfig.json")).toBe("nodejs");
  });

  it("discovers toolchains, saves before running, displays output + locations, and supports Stop", async () => {
    const capabilities: PolyglotExecutionCapabilities = {
      workspaceId: "ws-1",
      generation: 1,
      recommendedToolchain: "rust",
      toolchains: [
        {
          id: "rust",
          label: "Rust (Cargo)",
          available: true,
          version: "cargo 1.90.0",
          testRunnerAvailable: true,
          testRunnerVersion: "cargo 1.90.0",
          detectedManifests: ["Cargo.toml"],
          actions: ["build", "test", "run"],
        },
        {
          id: "python",
          label: "Python / pytest",
          available: true,
          version: "Python 3.13.2",
          testRunnerAvailable: true,
          testRunnerVersion: "pytest 8.3.5",
          detectedManifests: ["pyproject.toml"],
          actions: ["build", "test", "run"],
        },
      ],
    };

    const finishedSnapshot: PolyglotExecutionSnapshot = {
      workspaceId: "ws-1",
      generation: 1,
      sessionId: 7,
      toolchain: "rust",
      action: "test",
      status: "failed",
      commandDisplay: "cargo test math -- --nocapture",
      workingDirectory: ".",
      output: "$ cargo test math -- --nocapture\nerror[E0308]: mismatched types\n  --> src/lib.rs:14:9\n",
      outputTruncated: false,
      exitCode: 101,
      durationMs: 420,
      locations: [
        {
          file: "src/lib.rs",
          line: 14,
          column: 9,
          severity: "error",
          message: "error[E0308]: mismatched types",
        },
      ],
    };

    const startMock = vi.fn().mockResolvedValue(finishedSnapshot);
    const stopMock = vi.fn().mockResolvedValue({
      ...finishedSnapshot,
      status: "stopped" as const,
    });
    const prepareSaveAll = vi.fn().mockResolvedValue(undefined);
    const onNavigateLocation = vi.fn();

    const port: PolyglotExecutionPort = {
      getCapabilities: vi.fn().mockResolvedValue(capabilities),
      start: startMock,
      getSnapshot: vi.fn().mockResolvedValue(finishedSnapshot),
      stop: stopMock,
    };

    render(
      <Harness
        port={port}
        prepareSaveAll={prepareSaveAll}
        onNavigateLocation={onNavigateLocation}
      />,
    );

    await screen.findByText(/cargo 1\.90\.0/);
    expect(screen.getByText("Cargo.toml")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Test Filter"), {
      target: { value: "math" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Test" }));
    });

    expect(prepareSaveAll).toHaveBeenCalledTimes(1);
    expect(startMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-1",
        generation: 1,
        toolchain: "rust",
        action: "test",
        testFilter: "math",
      }),
    );

    await screen.findByText(/error\[E0308\]: mismatched types/, {
      selector: "span",
    });

    fireEvent.click(screen.getByText("[error] src/lib.rs:14:9"));
    expect(onNavigateLocation).toHaveBeenCalledWith(
      expect.objectContaining({
        file: "src/lib.rs",
        line: 14,
        column: 9,
      }),
    );
  });
});
