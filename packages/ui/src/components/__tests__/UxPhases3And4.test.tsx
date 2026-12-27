import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createRef } from "react";
import { InlineBanner } from "../ui/InlineBanner";
import { ActivityRail } from "../PanelLayout/ActivityRail";
import { SettingsPanel } from "../SettingsPanel/SettingsPanel";
import { FileTree } from "../FileTree/FileTree";
import type { FileNode } from "@ide/contracts";

describe("UX Phases 3 & 4 components", () => {
  it("filters SettingsPanel sections by search query and shows empty state", () => {
    render(<SettingsPanel isOpen />);

    const search = screen.getByRole("searchbox", { name: "Search settings" });
    fireEvent.change(search, { target: { value: "menu bar" } });
    expect(screen.getByRole("tab", { name: /Appearance/ })).toBeDefined();
    expect(screen.queryByRole("tab", { name: /XCOM 2/ })).toBeNull();

    fireEvent.change(search, { target: { value: "nonexistent-setting-xyz" } });
    expect(screen.getByRole("status").textContent).toContain("No matching settings");
  });

  it("renders InlineBanner with semantic role and dismiss action", () => {
    const onDismiss = vi.fn();
    render(
      <InlineBanner tone="error" onDismiss={onDismiss}>
        Save failed
      </InlineBanner>,
    );
    expect(screen.getByRole("alert").textContent).toContain("Save failed");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notice" }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("renders numeric badges and 99+ cap on ActivityRail tabs", () => {
    render(
      <ActivityRail
        elementRef={createRef<HTMLElement>()}
        tabs={[
          { id: "explorer", label: "Files" },
          { id: "git-source-control", label: "Git", badge: 4 },
          { id: "problems", label: "Problems", badge: 120 },
        ]}
        selectedId="explorer"
        idPrefix="rail"
        panelId="panel"
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByRole("tab", { name: "Git (4)" })).toBeDefined();
    expect(screen.getByText("4")).toBeDefined();
    expect(screen.getByRole("tab", { name: "Problems (120)" })).toBeDefined();
    expect(screen.getByText("99+")).toBeDefined();
  });

  it("creates a new file in the same folder from a file context menu", () => {
    const onCreateFile = vi.fn();
    const srcFolder: FileNode = {
      id: "folder:src",
      name: "src",
      path: "src",
      type: "folder",
      children: [{ id: "file:src/app.py", name: "app.py", path: "src/app.py", type: "file" }],
    };
    render(
      <FileTree
        nodes={[srcFolder]}
        expandedPaths={new Set(["src"])}
        selectedFilePath={null}
        onSelect={vi.fn()}
        onToggle={vi.fn()}
        onCreateFile={onCreateFile}
      />,
    );

    fireEvent.contextMenu(screen.getByText("app.py"));
    fireEvent.click(screen.getByRole("menuitem", { name: "New File in Same Folder…" }));
    fireEvent.change(screen.getByRole("textbox", { name: "File name" }), {
      target: { value: "helper.py" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(onCreateFile).toHaveBeenCalledWith(srcFolder, "helper.py");
  });
});
