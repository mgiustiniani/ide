import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { KeymapSettings } from "./KeymapSettings";
import { useKeymapPreference } from "./useKeymapPreference";
import { keymapStorageKey } from "./workbenchKeymap";

function Settings() {
  return <KeymapSettings {...useKeymapPreference()} />;
}

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.removeItem(keymapStorageKey);
});

it("keeps the assigned shortcut when restoring its preset binding would create a conflict", () => {
  render(<Settings />);
  const preset = screen.getByRole("combobox", { name: "Keymap preset" });
  fireEvent.change(preset, { target: { value: "idea" } });
  const files = within(screen.getByRole("listitem", { name: "Go to File shortcut" }));
  const commands = within(screen.getByRole("listitem", { name: "Open Commands shortcut" }));

  fireEvent.click(files.getByRole("button", { name: "Change" }));
  fireEvent.keyDown(files.getByRole("textbox", { name: "New shortcut" }), {
    key: "k", ctrlKey: true, altKey: true,
  });
  fireEvent.click(commands.getByRole("button", { name: "Change" }));
  fireEvent.keyDown(commands.getByRole("textbox", { name: "New shortcut" }), {
    key: "N", ctrlKey: true, shiftKey: true,
  });
  fireEvent.click(files.getByRole("button", { name: "Restore default" }));
  expect(files.getByRole("alert").textContent).toContain("already used by Open Commands");
  expect(files.getByText("Ctrl+Alt+K")).toBeTruthy();

  fireEvent.click(commands.getByRole("button", { name: "Remove" }));
  fireEvent.click(files.getByRole("button", { name: "Restore default" }));
  expect(files.getByText("Ctrl+Shift+N")).toBeTruthy();
  expect(files.queryByRole("alert")).toBeNull();
  fireEvent.change(preset, { target: { value: "default" } });
  expect(commands.getByText("Ctrl/Cmd+Shift+P")).toBeTruthy();
});

it("uses the current preset and reports when the preference cannot be written", () => {
  vi.spyOn(window.localStorage, "setItem").mockImplementationOnce(() => { throw new Error("Write refused"); });
  render(<Settings />);
  fireEvent.change(screen.getByRole("combobox", { name: "Keymap preset" }), { target: { value: "idea" } });
  expect(screen.getByText("Ctrl+Shift+A")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("The preference could not be saved.");
  expect(window.localStorage.getItem(keymapStorageKey)).toBeNull();
});
