import { expect, it } from "vitest";
import { ariaShortcut, assignmentError, readKeymap, shortcutLabel } from "./workbenchKeymap";

it("validates saved overrides by preset and keeps renderer shortcuts distinct from labels", () => {
  const keymap = readKeymap(JSON.stringify({ version: 1, preset: "idea", overrides: {
    default: { "workspace.go-to-file": null },
    idea: { "workbench.commands": "Meta+Alt+K" },
  } }));
  expect(shortcutLabel(keymap, "workbench.commands")).toBe("Cmd+Alt+K");
  expect(ariaShortcut(keymap, "workbench.commands")).toBe("Meta+Alt+K");
  expect(ariaShortcut(keymap, "workbench.search-everywhere")).toBeUndefined();
  expect(shortcutLabel({ ...keymap, preset: "default" }, "workspace.go-to-file")).toBeUndefined();
  expect(assignmentError(keymap, "workbench.commands", "Control+Shift+N")).toContain("Go to File");
  expect(assignmentError(keymap, "workbench.commands", "Control+Alt+J")).toContain("Definition");
  expect(assignmentError(keymap, "workbench.commands", "Control+C")).not.toBeNull();
});

it("falls back safely from malformed preferences and conflicting saved assignments", () => {
  expect(readKeymap("malformed").preset).toBe("default");
  const keymap = readKeymap(JSON.stringify({ version: 1, preset: "idea", overrides: {
    idea: { "workbench.commands": "Control+Shift+N" },
  } }));
  expect(ariaShortcut(keymap, "workbench.commands")).toBe("Control+Shift+A");
});
