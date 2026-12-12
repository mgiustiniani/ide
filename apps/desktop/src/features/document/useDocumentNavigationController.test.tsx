import type { LanguageRange } from "@ide/contracts";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  useDocumentNavigationController,
  type UseDocumentNavigationControllerDependencies,
} from "./useDocumentNavigationController";

const range: LanguageRange = {
  start: { line: 4, character: 7 },
  end: { line: 4, character: 9 },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useDocumentNavigationController", () => {
  it("does not publish a reveal when a guarded file open is declined", async () => {
    const openFileProgrammatically = vi.fn(async () => false);
    const { result } = renderHook(() =>
      useDocumentNavigationController({ displayedFilePath: null, openFileProgrammatically }),
    );
    await act(async () =>
      expect(await result.current.navigateToLocation("Main.java", { kind: "range", range })).toBe(
        false,
      ),
    );
    expect(result.current.editorRevealRequest).toBeNull();
  });

  it("checks navigation authority before opening and after an asynchronous open", async () => {
    let current = false;
    const openFileProgrammatically = vi.fn(async () => {
      current = false;
      return true;
    });
    const canReveal = vi.fn(() => current);
    const { result } = renderHook(() =>
      useDocumentNavigationController({ displayedFilePath: null, openFileProgrammatically }),
    );
    await act(async () =>
      expect(
        await result.current.navigateToLocation("Main.java", { kind: "range", range }, canReveal),
      ).toBe(false),
    );
    expect(openFileProgrammatically).not.toHaveBeenCalled();
    current = true;
    await act(async () =>
      expect(
        await result.current.navigateToLocation("Main.java", { kind: "range", range }, canReveal),
      ).toBe(false),
    );
    expect(canReveal).toHaveBeenLastCalledWith(true);
    expect(result.current.editorRevealRequest).toBeNull();
  });

  it("revalidates asynchronous authority before revealing an opened file", async () => {
    let resolve!: (value: boolean) => void;
    const beforeReveal = vi.fn(() => new Promise<boolean>((done) => { resolve = done; }));
    const openFileProgrammatically = vi.fn(async () => true);
    const { result } = renderHook(() =>
      useDocumentNavigationController({ displayedFilePath: null, openFileProgrammatically }),
    );
    let navigation!: Promise<boolean>;
    act(() => { navigation = result.current.navigateToLocation("Main.java", { kind: "range", range },
      () => true, undefined, undefined, beforeReveal); });
    await act(async () => { await Promise.resolve(); });
    expect(beforeReveal).toHaveBeenCalledOnce();
    expect(result.current.editorRevealRequest).toBeNull();
    await act(async () => resolve(false));
    expect(await navigation).toBe(false);
    expect(result.current.editorRevealRequest).toBeNull();
  });

  it("withholds the reveal if the workspace changes during final revalidation", async () => {
    let current = true;
    let resolve!: (value: boolean) => void;
    const beforeReveal = () => new Promise<boolean>((done) => { resolve = done; });
    const { result } = renderHook(() => useDocumentNavigationController({
      displayedFilePath: null, openFileProgrammatically: vi.fn(async () => true),
    }));
    let navigation!: Promise<boolean>;
    act(() => { navigation = result.current.navigateToLocation("Main.java", { kind: "range", range },
      () => current, undefined, undefined, beforeReveal); });
    await act(async () => { await Promise.resolve(); });
    current = false;
    await act(async () => resolve(true));
    expect(await navigation).toBe(false);
    expect(result.current.editorRevealRequest).toBeNull();
  });

  it("passes current authority to a file open that has a final revalidation", async () => {
    let current = true;
    let resume!: () => void;
    const beforeReveal = vi.fn(async () => true);
    const openFileProgrammatically: UseDocumentNavigationControllerDependencies["openFileProgrammatically"] =
      (_node, _reject, _signal, _expected, canOpen) => new Promise((resolve) => {
        resume = () => resolve(canOpen?.() ?? true);
      });
    const { result } = renderHook(() => useDocumentNavigationController({ displayedFilePath: null, openFileProgrammatically }));
    let navigation!: Promise<boolean>;
    act(() => { navigation = result.current.navigateToLocation("Main.java", { kind: "range", range },
      () => current, undefined, undefined, beforeReveal); });
    current = false;
    await act(async () => resume());
    expect(await navigation).toBe(false);
    expect(beforeReveal).not.toHaveBeenCalled();
    expect(result.current.editorRevealRequest).toBeNull();
  });
  it("derives supported previews and keeps closed state scoped to each document", () => {
    const openFileProgrammatically = vi.fn(async () => true);
    const initial: UseDocumentNavigationControllerDependencies = {
      displayedFilePath: "docs/README.md",
      openFileProgrammatically,
    };
    const { result, rerender } = renderHook(
      (dependencies: UseDocumentNavigationControllerDependencies) =>
        useDocumentNavigationController(dependencies),
      { initialProps: initial },
    );

    expect(result.current.preview).toEqual({
      filePath: "docs/README.md",
      kind: "markdown",
      isVisible: true,
    });

    act(() => result.current.closeDisplayedPreview());
    expect(result.current.preview.isVisible).toBe(false);

    rerender({ ...initial, displayedFilePath: "docs/guide.adoc" });
    expect(result.current.preview).toEqual({
      filePath: "docs/guide.adoc",
      kind: "asciidoc",
      isVisible: true,
    });

    rerender({ ...initial, displayedFilePath: "docs/README.md" });
    expect(result.current.preview.isVisible).toBe(false);
    act(() => result.current.clearClosedPreviews());
    expect(result.current.preview.isVisible).toBe(true);
  });

  it("does not expose a preview for absent or unsupported documents", () => {
    const openFileProgrammatically = vi.fn(async () => true);
    const initial: UseDocumentNavigationControllerDependencies = {
      displayedFilePath: null,
      openFileProgrammatically,
    };
    const { result, rerender } = renderHook(
      (dependencies: UseDocumentNavigationControllerDependencies) =>
        useDocumentNavigationController(dependencies),
      { initialProps: initial },
    );

    expect(result.current.preview).toEqual({
      filePath: null,
      kind: "unknown",
      isVisible: false,
    });
    act(() => result.current.closeDisplayedPreview());

    rerender({ ...initial, displayedFilePath: "src/main.ts" });
    expect(result.current.preview).toEqual({
      filePath: "src/main.ts",
      kind: "unknown",
      isVisible: false,
    });
  });

  it("preserves the source range when navigation requests an editor selection", async () => {
    const { result } = renderHook(() =>
      useDocumentNavigationController({
        displayedFilePath: null,
        openFileProgrammatically: vi.fn(async () => true),
      }),
    );

    await act(() =>
      result.current.navigateToLocation("src/Main.java", { kind: "range", range, select: true }),
    );

    expect(result.current.editorRevealRequest).toEqual({
      filePath: "src/Main.java",
      line: 5,
      column: 8,
      selection: range,
      requestId: 1,
    });
  });

  it("opens a diagnostic document and publishes one-based, nonnegative reveal coordinates", async () => {
    const openFileProgrammatically = vi.fn(async () => true);
    const { result } = renderHook(() =>
      useDocumentNavigationController({ displayedFilePath: null, openFileProgrammatically }),
    );

    await act(() => result.current.navigateToProblem("src/Main.java", range));

    expect(openFileProgrammatically).toHaveBeenCalledWith(
      {
        id: "src/Main.java",
        name: "Main.java",
        path: "src/Main.java",
        type: "file",
      },
      true,
    );
    expect(result.current.editorRevealRequest).toEqual({
      filePath: "src/Main.java",
      line: 5,
      column: 8,
      requestId: 1,
    });

    await act(() =>
      result.current.navigateToProblem("src/Negative.java", {
        start: { line: -4, character: -2 },
        end: { line: 0, character: 0 },
      }),
    );
    expect(result.current.editorRevealRequest).toEqual({
      filePath: "src/Negative.java",
      line: 1,
      column: 1,
      requestId: 2,
    });
    act(() => result.current.onRevealHandled(1));
    expect(result.current.editorRevealRequest?.requestId).toBe(2);
    act(() => result.current.onRevealHandled(2));
    expect(result.current.editorRevealRequest).toBeNull();
    expect(result.current.lastEditorRevealRequest).toEqual({
      filePath: "src/Negative.java",
      line: 1,
      column: 1,
      requestId: 2,
    });
  });

  it("preserves an already normalized semantic point without a second coordinate conversion", async () => {
    const openFileProgrammatically = vi.fn(async () => true);
    const { result } = renderHook(() =>
      useDocumentNavigationController({ displayedFilePath: null, openFileProgrammatically }),
    );

    await act(() =>
      result.current.navigateToLocation("src/SemanticTarget.ts", {
        kind: "point",
        point: { lineNumber: 13, column: 8 },
      }),
    );

    expect(openFileProgrammatically).toHaveBeenCalledWith(
      {
        id: "src/SemanticTarget.ts",
        name: "SemanticTarget.ts",
        path: "src/SemanticTarget.ts",
        type: "file",
      },
      true,
    );
    expect(result.current.editorRevealRequest).toEqual({
      filePath: "src/SemanticTarget.ts",
      line: 13,
      column: 8,
      requestId: 1,
    });
  });

  it("keeps the previous reveal on failure and logs no path or provider detail", async () => {
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const openFileProgrammatically = vi
      .fn<
        (
          node: Parameters<
            UseDocumentNavigationControllerDependencies["openFileProgrammatically"]
          >[0],
          rejectOnError?: boolean,
        ) => Promise<boolean>
      >()
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error("provider leaked /private/project/Secret.java"));
    const { result } = renderHook(() =>
      useDocumentNavigationController({ displayedFilePath: null, openFileProgrammatically }),
    );

    await act(() => result.current.navigateToProblem("src/First.java", range));
    const previousReveal = result.current.editorRevealRequest;
    await act(() => result.current.navigateToProblem("private/Secret.java", range));

    expect(result.current.editorRevealRequest).toEqual(previousReveal);
    expect(consoleWarn).toHaveBeenCalledWith(
      "[DocumentNavigation] Diagnostic location could not be opened",
      { errorType: "Error" },
    );
    const logged = JSON.stringify(consoleWarn.mock.calls);
    expect(logged).not.toContain("private/Secret.java");
    expect(logged).not.toContain("provider leaked");
  });
});

it("reveals an authorized position in the current document without reopening its language context", () => {
  const openFileProgrammatically = vi.fn(async () => true);
  const initialProps = { displayedFilePath: "Main.java", openFileProgrammatically };
  const hook = renderHook((props) => useDocumentNavigationController(props), { initialProps });
  const reveal = hook.result.current.revealCurrentLocation;
  act(() => { expect(reveal("Main.java", { kind: "range", range }, () => false)).toBe(false); });
  expect(hook.result.current.editorRevealRequest).toBeNull();
  act(() => { expect(reveal("Main.java", { kind: "range", range }, () => true)).toBe(true); });
  expect(hook.result.current.editorRevealRequest).toMatchObject({ filePath: "Main.java", line: 5, column: 8 });
  const request = hook.result.current.editorRevealRequest;
  hook.rerender({ ...initialProps, displayedFilePath: "Other.java" });
  act(() => { expect(reveal("Main.java", { kind: "range", range }, () => true)).toBe(false); });
  expect(hook.result.current.editorRevealRequest).toBe(request);
  expect(openFileProgrammatically).not.toHaveBeenCalled();
});
