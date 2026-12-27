import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { changeMenuBarStyle } from "@ide/ui/appearance";
import { DesktopWorkbenchHeader } from "./DesktopWorkbenchHeader";

describe("DesktopWorkbenchHeader", () => {
  beforeEach(() => {
    window.localStorage.clear();
    changeMenuBarStyle("compact");
  });

  function renderHeader(overrides: Partial<Parameters<typeof DesktopWorkbenchHeader>[0]> = {}) {
    return render(
      <DesktopWorkbenchHeader
        workspace={{ id: "ws-1", name: "sample", rootPath: "/tmp/sample" }}
        loading={false}
        ready={true}
        folderSupported={true}
        keymap={{ preset: "default", overrides: { default: {}, idea: {} } }}
        gitBranch="develop"
        openFolder={vi.fn()}
        onSaveAll={vi.fn()}
        xcomAvailable={true}
        openXcom={vi.fn()}
        openSettings={vi.fn()}
        openSearch={vi.fn()}
        openCommands={vi.fn()}
        openRefactoring={vi.fn()}
        openGit={vi.fn()}
        openStructure={vi.fn()}
        openExecution={vi.fn()}
        onToggleLeftSidebar={vi.fn()}
        onToggleBottomPanel={vi.fn()}
        history={{
          canGoBack: true,
          canGoForward: false,
          historyError: null,
          goBack: vi.fn(),
          goForward: vi.fn(),
        }}
        {...overrides}
      />,
    );
  }

  it("defaults to IntelliJ New UI compact menu and switches live to classic menu bar", () => {
    renderHeader();

    expect(screen.queryByRole("navigation", { name: "Main menu bar" })).toBeNull();
    const mainMenuBtn = screen.getByRole("button", { name: "Main Menu" });
    fireEvent.click(mainMenuBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "Show Classic Menu Bar" }));

    expect(screen.getByRole("navigation", { name: "Main menu bar" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Main Menu" })).toBeNull();

    // Open Classic File menu and verify Save All works.
    fireEvent.click(screen.getByRole("button", { name: "File" }));
    expect(screen.getByRole("menuitem", { name: /Save All/ })).toBeDefined();

    // Switch back to compact New UI mode from View menu.
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Switch to Compact Menu (New UI)" }));
    expect(screen.queryByRole("navigation", { name: "Main menu bar" })).toBeNull();
    expect(screen.getByRole("button", { name: "Main Menu" })).toBeDefined();
  });
});
