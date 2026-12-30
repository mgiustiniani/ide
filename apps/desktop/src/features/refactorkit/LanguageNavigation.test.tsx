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
    expect(supportsManagedNavigation("groovy")).toBe(true);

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

  it("supports Groovy Go to Implementation and interactive Incoming/Outgoing Call Hierarchy", async () => {
    const queryImplementation = vi.fn().mockResolvedValue({
      languageId: "groovy",
      provider: "groovy-ast",
      locations: [
        {
          file: "PriceCalculator.groovy",
          line: 4,
          character: 6,
          endLine: 4,
          endCharacter: 21,
          preview: "class PriceCalculator implements Calculator",
        },
        {
          file: "TaxCalculator.groovy",
          line: 2,
          character: 6,
          endLine: 2,
          endCharacter: 19,
          preview: "class TaxCalculator implements Calculator",
        },
      ],
    });
    const queryCallHierarchy = vi.fn().mockResolvedValue({
      languageId: "groovy",
      provider: "groovy-ast",
      target: {
        name: "computeTotal",
        kind: "method",
        detail: "(int a, int b) : int",
        file: "PriceCalculator.groovy",
        range: { startLine: 5, startCharacter: 4, endLine: 8, endCharacter: 5 },
        selectionRange: { startLine: 5, startCharacter: 8, endLine: 5, endCharacter: 20 },
      },
      incoming: [
        {
          node: {
            name: "checkout",
            kind: "method",
            detail: "() : int",
            file: "OrderService.groovy",
            range: { startLine: 3, startCharacter: 4, endLine: 6, endCharacter: 5 },
            selectionRange: { startLine: 3, startCharacter: 8, endLine: 3, endCharacter: 16 },
          },
          fromRanges: [{ startLine: 4, startCharacter: 15, endLine: 4, endCharacter: 27 }],
        },
      ],
      outgoing: [
        {
          node: {
            name: "applyTax",
            kind: "method",
            detail: "(int subtotal) : int",
            file: "TaxHelper.groovy",
            range: { startLine: 1, startCharacter: 4, endLine: 3, endCharacter: 5 },
            selectionRange: { startLine: 1, startCharacter: 8, endLine: 1, endCharacter: 16 },
          },
          fromRanges: [{ startLine: 6, startCharacter: 15, endLine: 6, endCharacter: 23 }],
        },
      ],
    });
    const navigateToLocation = vi.fn().mockResolvedValue(true);

    const { result } = renderHook(() =>
      useMultiLanguageNavigationController({
        queryImplementation,
        queryCallHierarchy,
        navigateToLocation,
        isFileDirty: () => false,
        getUnsavedOverlays: () => ({ unsavedContent: "interface Calculator { int computeTotal(int a, int b) }" }),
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
      await result.current.goToImplementation("groovy", "Calculator.groovy", {
        lineNumber: 1,
        column: 12,
      });
    });
    expect(result.current.dialog?.kind).toBe("implementations");
    expect(result.current.dialog?.locations).toHaveLength(2);

    await act(async () => {
      await result.current.showCallHierarchy("groovy", "PriceCalculator.groovy", {
        lineNumber: 6,
        column: 10,
      });
    });
    expect(result.current.dialog?.kind).toBe("callHierarchy");

    render(
      <LanguageLocationsDialog
        state={result.current.dialog!}
        onSelectLocation={result.current.selectLocation}
        onClose={result.current.closeDialog}
      />,
    );

    expect(screen.getByText("Groovy Call Hierarchy")).toBeTruthy();
    expect(screen.getByText("groovy-ast")).toBeTruthy();
    expect(screen.getByText("OrderService.groovy:5:16")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Outgoing Calls \/ Callees \(1\)/ }));
    expect(screen.getByText("TaxHelper.groovy:2:9")).toBeTruthy();

    fireEvent.click(screen.getByText("TaxHelper.groovy:2:9"));
    expect(navigateToLocation).toHaveBeenCalledWith(
      "TaxHelper.groovy",
      {
        kind: "range",
        range: {
          start: { line: 1, character: 8 },
          end: { line: 1, character: 16 },
        },
        select: true,
      },
      expect.any(Function),
    );
  });
});
