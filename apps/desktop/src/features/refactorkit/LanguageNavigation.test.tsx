import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LanguageLocationsDialog } from "./LanguageLocationsDialog";
import {
  supportsManagedNavigation,
  useMultiLanguageNavigationController,
} from "./useMultiLanguageNavigationController";

beforeAll(() => {
  if (typeof HTMLDialogElement !== "undefined") {
    HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
  }
});

describe("Multi-language F12 / Shift+F12 navigation controller & locations dialog", () => {
  it("jumps directly when goToDefinition returns a single location and blocks dirty buffers", async () => {
    expect(supportsManagedNavigation("go")).toBe(true);
    expect(supportsManagedNavigation("python")).toBe(true);
    expect(supportsManagedNavigation("groovy")).toBe(false);

    const queryDefinition = vi.fn().mockResolvedValue({
      languageId: "go",
      provider: "gopls",
      locations: [
        {
          file: "math.go",
          line: 2,
          character: 5,
          endLine: 2,
          endCharacter: 15,
          preview: "func ComputeSum(a int, b int) int {",
        },
      ],
    });
    const navigateToLocation = vi.fn().mockResolvedValue(true);
    let dirty = false;

    const { result } = renderHook(() =>
      useMultiLanguageNavigationController({
        queryDefinition,
        navigateToLocation,
        isFileDirty: () => dirty,
        workspaceId: "ws-1",
        workspaceGeneration: 1,
        getWorkspaceContext: () => ({
          workspaceId: "ws-1",
          generation: 1,
          isSwitching: false,
          isMetadataLoading: false,
        }),
      }),
    );

    await act(async () => {
      await result.current.goToDefinition("go", "app.go", { lineNumber: 4, column: 11 });
    });

    expect(queryDefinition).toHaveBeenCalledWith({
      languageId: "go",
      file: "app.go",
      line: 3,
      character: 10,
      standard: undefined,
    });
    expect(navigateToLocation).toHaveBeenCalledWith(
      "math.go",
      {
        kind: "range",
        range: {
          start: { line: 2, character: 5 },
          end: { line: 2, character: 15 },
        },
        select: true,
      },
      expect.any(Function),
    );
    expect(result.current.dialog).toBeNull();

    dirty = true;
    await act(async () => {
      await result.current.goToDefinition("go", "app.go", { lineNumber: 4, column: 11 });
    });
    expect(result.current.dialog?.error).toContain("Save app.go before resolving Go definitions");
  });

  it("opens filterable References dialog on Shift+F12 and navigates via Enter or click", async () => {
    const queryReferences = vi.fn().mockResolvedValue({
      languageId: "python",
      provider: "pyright-langserver",
      locations: [
        {
          file: "math_utils.py",
          line: 0,
          character: 4,
          endLine: 0,
          endCharacter: 17,
          preview: "def compute_total(a: int, b: int) -> int:",
        },
        {
          file: "main.py",
          line: 2,
          character: 9,
          endLine: 2,
          endCharacter: 22,
          preview: "result = compute_total(10, 32)",
        },
      ],
    });
    const navigateToLocation = vi.fn().mockResolvedValue(true);

    const { result } = renderHook(() =>
      useMultiLanguageNavigationController({
        queryReferences,
        navigateToLocation,
        isFileDirty: () => false,
        workspaceId: "ws-1",
        workspaceGeneration: 1,
        getWorkspaceContext: () => ({
          workspaceId: "ws-1",
          generation: 1,
          isSwitching: false,
          isMetadataLoading: false,
        }),
      }),
    );

    await act(async () => {
      await result.current.findReferences("python", "math_utils.py", { lineNumber: 1, column: 5 });
    });

    expect(result.current.dialog?.kind).toBe("references");
    expect(result.current.dialog?.locations).toHaveLength(2);

    render(
      <LanguageLocationsDialog
        state={result.current.dialog!}
        onSelectLocation={result.current.selectLocation}
        onClose={result.current.closeDialog}
      />,
    );

    expect(screen.getByText("Python References")).toBeTruthy();
    expect(screen.getByText("pyright-langserver")).toBeTruthy();

    const filterInput = screen.getByLabelText("Filter locations");
    fireEvent.change(filterInput, { target: { value: "main.py" } });
    expect(screen.queryByText("math_utils.py:1:5")).toBeNull();
    expect(screen.getByText("main.py:3:10")).toBeTruthy();

    fireEvent.keyDown(filterInput, { key: "Enter" });
    expect(navigateToLocation).toHaveBeenCalledWith(
      "main.py",
      {
        kind: "range",
        range: {
          start: { line: 2, character: 9 },
          end: { line: 2, character: 22 },
        },
        select: true,
      },
      expect.any(Function),
    );
  });
});
