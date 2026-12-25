import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EditorDiskComparisonDialog } from "./EditorDiskComparisonDialog";

const comparison = {
  filePath: "Main.java",
  bufferContent: "local edits <script>unsafe()</script>",
  diskSnapshot: {
    filePath: "Main.java",
    content: "external edits",
    language: "java",
    revision: "b".repeat(64),
    changedSinceRead: true,
  },
};

describe("EditorDiskComparisonDialog", () => {
  it("presents both versions read-only and requires an explicit discard choice", () => {
    const onCancel = vi.fn();
    const onUseDiskVersion = vi.fn();
    render(
      <EditorDiskComparisonDialog
        comparison={comparison}
        busy={false}
        onCancel={onCancel}
        onUseDiskVersion={onUseDiskVersion}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "Compare with disk" });
    expect(
      within(dialog).getByRole("region", { name: "Current editor buffer" }).textContent,
    ).toContain(comparison.bufferContent);
    expect(
      within(dialog).getByRole("region", { name: "Inspected disk version" }).textContent,
    ).toContain("external edits");
    expect(dialog.querySelector("script")).toBeNull();
    expect(onUseDiskVersion).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Discard buffer edits and use disk version" }),
    );
    expect(onUseDiskVersion).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Keep editor buffer" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("opens a native modal on the safe action and returns focus to the supplied opener", () => {
    const trigger = document.createElement("button");
    document.body.append(trigger);
    const onCancel = vi.fn();
    const view = render(
      <EditorDiskComparisonDialog
        comparison={comparison}
        busy={false}
        returnFocusRef={{ current: trigger }}
        onCancel={onCancel}
        onUseDiskVersion={vi.fn()}
      />,
    );
    const dialog = screen.getByRole("dialog") as HTMLDialogElement;
    const keep = screen.getByRole("button", { name: "Keep editor buffer" });
    expect(dialog.open).toBe(true);
    expect(document.activeElement).toBe(keep);
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(onCancel).toHaveBeenCalledOnce();
    view.unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it("disables repeated discard while an operation is pending", () => {
    render(
      <EditorDiskComparisonDialog
        comparison={comparison}
        busy
        onCancel={vi.fn()}
        onUseDiskVersion={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Discard buffer edits and use disk version" }),
    ).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Keep editor buffer" })).toHaveProperty(
      "disabled",
      false,
    );
  });

  it("wraps keyboard focus to the first pane and skips a disabled replacement", () => {
    render(
      <EditorDiskComparisonDialog
        comparison={comparison}
        busy
        onCancel={vi.fn()}
        onUseDiskVersion={vi.fn()}
      />,
    );
    const pane = screen.getByRole("region", { name: "Current editor buffer" }).querySelector("pre")!;
    const keep = screen.getByRole("button", { name: "Keep editor buffer" });
    fireEvent.keyDown(keep, { key: "Tab" });
    expect(document.activeElement).toBe(pane);
    fireEvent.keyDown(pane, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(keep);
  });

  it("announces refused adoption inside the open review", () => {
    const onCancel = vi.fn();
    const error = "The buffer changed. Compare again; no edits were discarded.";
    render(
      <EditorDiskComparisonDialog
        comparison={comparison}
        busy={false}
        error={error}
        onCancel={onCancel}
        onUseDiskVersion={vi.fn()}
      />,
    );
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("alert").textContent).toBe(error);
    expect(onCancel).not.toHaveBeenCalled();
  });
});
