import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  useDesktopShellController,
  type UseDesktopShellControllerDependencies,
} from "./useDesktopShellController";

function createDependencies(
  overrides: Partial<UseDesktopShellControllerDependencies> = {},
): UseDesktopShellControllerDependencies & {
  actions: {
    setLeftSidebarWidth: ReturnType<typeof vi.fn>;
    setRightSidebarWidth: ReturnType<typeof vi.fn>;
    setBottomPanelHeight: ReturnType<typeof vi.fn>;
    toggleVisibility: ReturnType<typeof vi.fn>;
    setActivePanel: ReturnType<typeof vi.fn>;
  };
} {
  const actions = {
    setLeftSidebarWidth: vi.fn(),
    setRightSidebarWidth: vi.fn(),
    setBottomPanelHeight: vi.fn(),
    toggleVisibility: vi.fn(),
    setActivePanel: vi.fn(),
  };
  return {
    actions,
    getPanelActions: () => actions,
    availableToolIds: ["terminal", "http-client", "database"],
    ...overrides,
  };
}

describe("useDesktopShellController", () => {
  it("resizes each panel and delegates visibility toggles to the current panel actions", () => {
    const dependencies = createDependencies();
    const { result, rerender } = renderHook(() => useDesktopShellController(dependencies));
    const toggleBottomPanel = result.current.toggleBottomPanel;

    rerender();
    expect(result.current.toggleBottomPanel).toBe(toggleBottomPanel);

    act(() => {
      result.current.resizeLeft(320);
      result.current.resizeRight(480);
      result.current.resizeBottom(240);
      result.current.toggleLeftSidebar();
      result.current.toggleBottomPanel();
    });

    expect(dependencies.actions.setLeftSidebarWidth).toHaveBeenCalledExactlyOnceWith(320);
    expect(dependencies.actions.setRightSidebarWidth).toHaveBeenCalledExactlyOnceWith(480);
    expect(dependencies.actions.setBottomPanelHeight).toHaveBeenCalledExactlyOnceWith(240);
    expect(dependencies.actions.toggleVisibility.mock.calls).toEqual([
      ["leftSidebar"],
      ["bottomPanel"],
    ]);
  });

  it("selects a contributed tool without a shell-specific identifier and ignores absent tools", () => {
    const dependencies = createDependencies({ availableToolIds: ["terminal", "schema-inspector"] });
    const { result } = renderHook(() => useDesktopShellController(dependencies));

    expect(result.current.activeBottomTab).toBe("terminal");
    act(() => result.current.activateBottomTab("schema-inspector"));
    expect(result.current.activeBottomTab).toBe("schema-inspector");
    expect(dependencies.actions.setActivePanel).toHaveBeenCalledExactlyOnceWith("bottomPanel");

    act(() => result.current.activateBottomTab("problems"));
    expect(result.current.activeBottomTab).toBe("schema-inspector");
    expect(dependencies.actions.setActivePanel).toHaveBeenCalledTimes(1);
  });

  it("falls back when the selected tool is withdrawn and keeps that selection when it returns", () => {
    const initial = createDependencies({ availableToolIds: ["terminal", "database", "problems"] });
    const { result, rerender } = renderHook(
      (dependencies: UseDesktopShellControllerDependencies) =>
        useDesktopShellController(dependencies),
      { initialProps: initial },
    );

    act(() => result.current.activateBottomTab("problems"));
    expect(result.current.activeBottomTab).toBe("problems");

    rerender({ ...initial, availableToolIds: ["terminal", "database"] });
    expect(result.current.activeBottomTab).toBe("terminal");
    rerender(initial);
    expect(result.current.activeBottomTab).toBe("terminal");
  });
});
