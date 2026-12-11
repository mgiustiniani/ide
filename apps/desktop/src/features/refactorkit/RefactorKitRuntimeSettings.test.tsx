import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { RefactorKitRuntimePreference } from "@ide/contracts";
import { RefactorKitRuntimeSettings } from "./RefactorKitRuntimeSettings";

describe("RefactorKit runtime settings", () => {
  it("saves a selection while retaining the current runtime until restart", async () => {
    const read = async (): Promise<RefactorKitRuntimePreference> => ({
      activeRoot: null, savedRoot: null, restartRequired: false, error: null,
    });
    const save = vi.fn(async (root: string | null): Promise<RefactorKitRuntimePreference> => ({
      activeRoot: null, savedRoot: root, restartRequired: true, error: null,
    }));
    render(<RefactorKitRuntimeSettings read={read} save={save} />);
    await screen.findByText("Active runtime: Automatic discovery");
    fireEvent.change(screen.getByLabelText("Distribution directory"), {
      target: { value: " /tools/RefactorKit candidate " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save runtime" }));
    expect((await screen.findByRole("status")).textContent).toBe("Restart the IDE to use /tools/RefactorKit candidate.");
    expect(save).toHaveBeenCalledWith("/tools/RefactorKit candidate");
    expect(screen.getByText("Active runtime: Automatic discovery")).toBeTruthy();
  });

  it("clears an invalid selection without pretending the running provider changed", async () => {
    const read = async (): Promise<RefactorKitRuntimePreference> => ({
      activeRoot: null, savedRoot: "/tools/missing", restartRequired: false, error: "The selected directory is unavailable.",
    });
    const save = vi.fn(async (): Promise<RefactorKitRuntimePreference> => ({
      activeRoot: null, savedRoot: null, restartRequired: true, error: "The selected directory is unavailable.",
    }));
    render(<RefactorKitRuntimeSettings read={read} save={save} />);
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Use automatic discovery" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(null));
    expect((await screen.findByRole("status")).textContent).toBe("Restart the IDE to use automatic discovery.");
    expect(screen.getByText("Active runtime: Unavailable")).toBeTruthy();
  });
});
