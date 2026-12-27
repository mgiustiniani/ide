import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WindowCloseConfirmDialog } from "./WindowCloseConfirmDialog";

describe("WindowCloseConfirmDialog", () => {
  it("lists modified files and lets the user save all and close or discard and close", async () => {
    const onSaveAllAndClose = vi.fn().mockResolvedValue(undefined);
    const onDiscardAndClose = vi.fn().mockResolvedValue(undefined);
    const onCancel = vi.fn();

    render(
      <WindowCloseConfirmDialog
        reason="Save modified files before closing the IDE."
        dirtyFiles={["src/Main.java", "src/Helper.java"]}
        hasNonEditorBlock={false}
        onSaveAllAndClose={onSaveAllAndClose}
        onDiscardAndClose={onDiscardAndClose}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByText("src/Main.java")).toBeDefined();
    expect(screen.getByText("src/Helper.java")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Save All & Close" }));
    await waitFor(() => expect(onSaveAllAndClose).toHaveBeenCalledOnce());
  });

  it("hides Save All & Close when blocked by a non-editor transition and allows Force Close", async () => {
    const onDiscardAndClose = vi.fn().mockResolvedValue(undefined);
    render(
      <WindowCloseConfirmDialog
        reason="Commit or roll back the database transaction first."
        dirtyFiles={[]}
        hasNonEditorBlock={true}
        onSaveAllAndClose={vi.fn()}
        onDiscardAndClose={onDiscardAndClose}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: "Save All & Close" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Force Close" }));
    await waitFor(() => expect(onDiscardAndClose).toHaveBeenCalledOnce());
  });
});
