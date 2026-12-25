import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DesktopWorkbenchLayout, useDesktopPanelControls } from "./DesktopWorkbenchLayout";

it("updates the workbench dimensions without rendering the feature composition again", () => {
  const renderFeatures = vi.fn();

  function WorkbenchComposition() {
    renderFeatures();
    const panels = useDesktopPanelControls();
    const actions = panels.getPanelActions();
    return (
      <DesktopWorkbenchLayout
        leftSidebar={<p>Workspace files</p>}
        mainContent={<textarea aria-label="Source draft" defaultValue="class Draft {}" />}
        bottomContent={<p>Terminal</p>}
        onResizeLeft={actions.setLeftSidebarWidth}
        onResizeBottom={actions.setBottomPanelHeight}
      />
    );
  }

  render(<WorkbenchComposition />);
  const separator = screen.getByRole("separator", { name: "Resize file explorer" });
  const draft = screen.getByRole("textbox", { name: "Source draft" });
  const previousWidth = Number(separator.getAttribute("aria-valuenow"));

  fireEvent.keyDown(separator, { key: "ArrowRight" });

  expect(Number(separator.getAttribute("aria-valuenow"))).toBe(previousWidth + 10);
  expect(renderFeatures).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("textbox", { name: "Source draft" })).toBe(draft);
});
