import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EditorSessionPort, EditorSessionSnapshot } from "@ide/web-core/ports";
import { useWorkspaceEditorSession } from "./useWorkspaceEditorSession";

afterEach(() => {
  vi.useRealTimers();
});

function createPort(initial: EditorSessionSnapshot): EditorSessionPort {
  return {
    readSession: vi.fn(async () => initial),
    saveSession: vi.fn(async (snapshot) => snapshot),
  };
}

describe("useWorkspaceEditorSession", () => {
  it("restores saved tabs without clobbering already-open buffers and persists changes after restore", async () => {
    const port = createPort({
      version: 1,
      openFiles: ["src/Main.java", "README.md"],
      activeFilePath: "src/Main.java",
    });
    let openPaths = ["src/Main.java"];
    const openFile = vi.fn(async (path: string) => {
      if (!openPaths.includes(path)) openPaths = [...openPaths, path];
      return true;
    });
    const activateTab = vi.fn();

    const { rerender } = renderHook(
      (props: { openFiles: { filePath: string }[]; activeFilePath: string | null }) =>
        useWorkspaceEditorSession({
          port,
          workspaceId: "ws-1",
          workspaceGeneration: 1,
          ready: true,
          isSwitching: false,
          openFiles: props.openFiles,
          activeFilePath: props.activeFilePath,
          getOpenFilePaths: () => openPaths,
          openFile,
          activateTab,
        }),
      {
        initialProps: {
          openFiles: [{ filePath: "src/Main.java" }],
          activeFilePath: "src/Main.java",
        },
      },
    );

    await waitFor(() => expect(openFile).toHaveBeenCalledTimes(1));
    expect(openFile).toHaveBeenCalledWith("README.md", expect.any(Function));
    expect(activateTab).toHaveBeenCalledWith("src/Main.java");

    rerender({
      openFiles: [{ filePath: "src/Main.java" }, { filePath: "README.md" }],
      activeFilePath: "README.md",
    });

    await waitFor(() =>
      expect(port.saveSession).toHaveBeenCalledWith({
        version: 1,
        openFiles: ["src/Main.java", "README.md"],
        activeFilePath: "README.md",
      }),
    );
  });

  it("ignores stale session reads after switching workspaces", async () => {
    let resolveFirst!: (snapshot: EditorSessionSnapshot) => void;
    const port: EditorSessionPort = {
      readSession: vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise<EditorSessionSnapshot>((resolve) => {
              resolveFirst = resolve;
            }),
        )
        .mockResolvedValueOnce({
          version: 1,
          openFiles: ["ws2.txt"],
          activeFilePath: "ws2.txt",
        }),
      saveSession: vi.fn(async (snapshot) => snapshot),
    };
    const openFile = vi.fn(async () => true);
    const activateTab = vi.fn();

    const { rerender } = renderHook(
      (props: { workspaceId: string; generation: number }) =>
        useWorkspaceEditorSession({
          port,
          workspaceId: props.workspaceId,
          workspaceGeneration: props.generation,
          ready: true,
          isSwitching: false,
          openFiles: [],
          activeFilePath: null,
          getOpenFilePaths: () => [],
          openFile,
          activateTab,
        }),
      { initialProps: { workspaceId: "ws-1", generation: 1 } },
    );

    rerender({ workspaceId: "ws-2", generation: 2 });
    await waitFor(() => expect(openFile).toHaveBeenCalledWith("ws2.txt", expect.any(Function)));

    await act(async () => {
      resolveFirst({
        version: 1,
        openFiles: ["ws1.txt"],
        activeFilePath: "ws1.txt",
      });
      await Promise.resolve();
    });

    expect(openFile).not.toHaveBeenCalledWith("ws1.txt", expect.any(Function));
  });
});
