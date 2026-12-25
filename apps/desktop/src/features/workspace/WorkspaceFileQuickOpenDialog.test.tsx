import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WorkspaceFileSearchResult } from "@ide/contracts";
import { WorkspaceFileQuickOpenDialog } from "./WorkspaceFileQuickOpenDialog";

const result: WorkspaceFileSearchResult = {
  files: [
    { name: "Main.java", path: "src/main/java/example/Main.java" },
    { name: "MainTest.java", path: "src/test/java/example/MainTest.java" },
  ],
  truncated: false,
  partial: false,
};

describe("WorkspaceFileQuickOpenDialog", () => {
  it("searches by file path and opens the keyboard-selected result for its workspace generation", async () => {
    const search = vi.fn(async () => result);
    const onOpenFile = vi.fn(async () => undefined);
    const onClose = vi.fn();
    render(
      <WorkspaceFileQuickOpenDialog
        enabled
        onClose={onClose}
        onOpenFile={onOpenFile}
        open
        search={search}
        workspaceGeneration={7}
      />,
    );

    const input = screen.getByRole("combobox", { name: "Search workspace files" });
    fireEvent.change(input, { target: { value: "MainTest" } });
    await waitFor(() => expect(search).toHaveBeenCalledWith("MainTest", 7));
    await screen.findByRole("option", { name: /MainTest\.java/ });
    expect(input.getAttribute("aria-activedescendant")).toBe(
      screen.getByRole("option", { name: /Main\.java/ }).id,
    );

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe(
      screen.getByRole("option", { name: /MainTest\.java/ }).id,
    );
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(onOpenFile).toHaveBeenCalledWith("src/test/java/example/MainTest.java", 7, expect.any(AbortSignal)),
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("cancels the selected open when the workspace changes and leaves the new dialog open", async () => {
    let finish!: () => void;
    const onOpenFile = vi.fn((_path: string, _generation: number, _signal: AbortSignal) =>
      new Promise<void>(resolve => { finish = resolve; }));
    const props = {
      enabled: true, onClose: vi.fn(), onOpenFile, open: true,
      search: vi.fn(async () => result), workspaceGeneration: 7,
    };
    const { rerender } = render(<WorkspaceFileQuickOpenDialog {...props} />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Main" } });
    fireEvent.click(await screen.findByRole("option", { name: /Main\.java/ }));
    expect(onOpenFile).toHaveBeenCalledOnce();
    rerender(<WorkspaceFileQuickOpenDialog {...props} workspaceGeneration={8} />);
    expect(onOpenFile.mock.calls[0][2].aborted).toBe(true);
    await act(async () => finish());

    expect(props.onClose).not.toHaveBeenCalled();
    expect((await screen.findByRole("option", { name: /Main\.java/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("does not render results from a previous workspace generation", async () => {
    let resolveSearch!: (value: WorkspaceFileSearchResult) => void;
    const search = vi.fn(
      () =>
        new Promise<WorkspaceFileSearchResult>((resolve) => {
          resolveSearch = resolve;
        }),
    );
    const { rerender } = render(
      <WorkspaceFileQuickOpenDialog
        enabled
        onClose={vi.fn()}
        onOpenFile={vi.fn(async () => undefined)}
        open
        search={search}
        workspaceGeneration={7}
      />,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Search workspace files" }), {
      target: { value: "Main" },
    });
    await waitFor(() => expect(search).toHaveBeenCalledOnce());

    rerender(
      <WorkspaceFileQuickOpenDialog
        enabled
        onClose={vi.fn()}
        onOpenFile={vi.fn(async () => undefined)}
        open
        search={search}
        workspaceGeneration={8}
      />,
    );
    resolveSearch(result);

    await waitFor(() => expect(screen.queryByRole("option", { name: /Main\.java/ })).toBeNull());
  });
});
