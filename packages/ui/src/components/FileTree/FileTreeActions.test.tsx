// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FileNode } from "@ide/contracts";
import { FileTree } from "./FileTree";

afterEach(() => {
  cleanup();
});

const SAMPLE_NODES: FileNode[] = [
  {
    id: "src",
    name: "src",
    path: "src",
    type: "folder",
    children: [
      {
        id: "src/App.java",
        name: "App.java",
        path: "src/App.java",
        type: "file",
      },
    ],
  },
];

describe("FileTree Rename, Delete, and Copy Path actions", () => {
  it("renames a file from the context menu, blocks invalid names, and surfaces unsaved-tab refusals inline", async () => {
    const onRenameNode = vi
      .fn()
      .mockRejectedValueOnce(new Error("Save or discard unsaved changes in src/App.java before renaming."))
      .mockResolvedValueOnce(undefined);

    render(
      <FileTree
        nodes={SAMPLE_NODES}
        expandedPaths={new Set(["src"])}
        selectedFilePath="src/App.java"
        onSelect={vi.fn()}
        onToggle={vi.fn()}
        onRenameNode={onRenameNode}
      />,
    );

    const fileRow = screen.getByTitle("src/App.java");
    fireEvent.contextMenu(fileRow);

    const menu = screen.getByRole("menu", { name: "Actions for App.java" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Rename…/ }));

    const dialog = screen.getByRole("dialog", { name: "Rename file" });
    const input = within(dialog).getByLabelText("New name") as HTMLInputElement;
    expect(input.value).toBe("App.java");

    // Path separator must be rejected client-side
    fireEvent.change(input, { target: { value: "../Evil.java" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "Enter a single valid name without directory separators.",
    );
    expect(onRenameNode).not.toHaveBeenCalled();

    // Dirty-buffer refusal from host is shown inline without losing dialog
    fireEvent.change(input, { target: { value: "Main.java" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "Save or discard unsaved changes in src/App.java before renaming.",
    );
    expect(onRenameNode).toHaveBeenCalledWith(SAMPLE_NODES[0]!.children![0], "Main.java");

    // Second submit succeeds and closes dialog
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Rename file" })).toBeNull();
    });
  });

  it("confirms deletion via modal dialog and supports F2 / Delete keyboard shortcuts plus Copy Full Path", async () => {
    const onRenameNode = vi.fn().mockResolvedValue(undefined);
    const onDeleteNode = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(
      <FileTree
        nodes={SAMPLE_NODES}
        expandedPaths={new Set(["src"])}
        selectedFilePath="src/App.java"
        workspaceRootPath="/home/user/demo"
        onSelect={vi.fn()}
        onToggle={vi.fn()}
        onRenameNode={onRenameNode}
        onDeleteNode={onDeleteNode}
      />,
    );

    const fileRow = screen.getByTitle("src/App.java");

    // Copy Full Path from context menu
    fireEvent.contextMenu(fileRow);
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy Full Path" }));
    expect(writeText).toHaveBeenCalledWith("/home/user/demo/src/App.java");

    // F2 opens Rename dialog on focused treeitem
    fileRow.focus();
    fireEvent.keyDown(fileRow, { key: "F2" });
    expect(screen.getByRole("dialog", { name: "Rename file" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // Delete key opens Delete confirmation dialog
    fireEvent.keyDown(fileRow, { key: "Delete" });
    const deleteDialog = screen.getByRole("dialog", { name: "Delete file?" });
    expect(deleteDialog.textContent).toContain("src/App.java");
    fireEvent.click(within(deleteDialog).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => {
      expect(onDeleteNode).toHaveBeenCalledWith(SAMPLE_NODES[0]!.children![0]);
      expect(screen.queryByRole("dialog", { name: "Delete file?" })).toBeNull();
    });
  });
});
