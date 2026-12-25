import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useWorkbenchShortcuts } from "./useWorkbenchShortcuts";
import { readKeymap, type KeymapPreference } from "./workbenchKeymap";

const idea = readKeymap('{"version":1,"preset":"idea"}');
const defaults = readKeymap(null);
function key(target: Element | Window, code: string, modifiers: KeyboardEventInit = {}, type = "keydown") {
  const event = new KeyboardEvent(type, { key: code, bubbles: true, cancelable: true, ...modifiers });
  fireEvent(target, event);
  return event;
}

it("routes the selected preset and retires the previous shortcuts", () => {
  const commands = vi.fn();
  const files = vi.fn();
  const search = vi.fn();
  const back = vi.fn();
  const forward = vi.fn();
  const targets = {
    "workbench.commands": { run: commands },
    "workspace.go-to-file": { run: files },
    "workbench.search-everywhere": { run: search },
    "workbench.navigate-back": { run: back },
    "workbench.navigate-forward": { run: forward },
  };
  const hook = renderHook((preference) => useWorkbenchShortcuts({ preference, targets }), { initialProps: defaults });
  expect(key(window, "p", { ctrlKey: true }).defaultPrevented).toBe(true);
  expect(key(window, "e", { metaKey: true, shiftKey: true }).defaultPrevented).toBe(true);
  expect(key(window, "ArrowLeft", { ctrlKey: true, altKey: true }).defaultPrevented).toBe(true);
  expect(key(window, "ArrowRight", { metaKey: true, altKey: true }).defaultPrevented).toBe(true);
  expect(back).toHaveBeenCalledOnce();
  expect(forward).toHaveBeenCalledOnce();
  expect(files).toHaveBeenCalledOnce();
  expect(search).toHaveBeenCalledOnce();
  hook.rerender(idea);
  expect(key(window, "p", { ctrlKey: true }).defaultPrevented).toBe(false);
  expect(key(window, "e", { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(false);
  expect(key(window, "p", { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(false);
  key(window, "n", { ctrlKey: true, shiftKey: true });
  key(window, "a", { ctrlKey: true, shiftKey: true });
  expect(files).toHaveBeenCalledTimes(2);
  expect(commands).toHaveBeenCalledOnce();
  hook.unmount();
  key(window, "a", { ctrlKey: true, shiftKey: true });
  expect(commands).toHaveBeenCalledOnce();
});

it("uses Monaco focus while protecting ordinary inputs, terminals, dialogs and composing keys", () => {
  const open = vi.fn();
  const view = render(<>
    <input aria-label="Ordinary field" />
    <div className="monaco-editor"><textarea aria-label="Editor" /></div>
    <div className="xterm"><textarea aria-label="Shell" /></div>
  </>);
  const hook = renderHook<void, Parameters<typeof useWorkbenchShortcuts>[0]["targets"]>((targets) =>
    useWorkbenchShortcuts({ preference: defaults, targets }), {
    initialProps: {
      "workspace.go-to-file": { run: open, dialog: "[data-workspace-file-quick-open]" },
      "workbench.navigate-back": { run: open },
    },
  });
  const editor = screen.getByLabelText("Editor");
  const shortcut = { ctrlKey: true };
  expect(key(screen.getByLabelText("Ordinary field"), "p", shortcut).defaultPrevented).toBe(false);
  expect(key(screen.getByLabelText("Shell"), "p", shortcut).defaultPrevented).toBe(false);
  expect(key(editor, "p", { ...shortcut, isComposing: true }).defaultPrevented).toBe(false);
  expect(key(editor, "p", { ...shortcut, repeat: true }).defaultPrevented).toBe(false);
  expect(key(editor, "p", shortcut).defaultPrevented).toBe(true);
  view.rerender(<div role="dialog" aria-label="Settings"><input aria-label="Choose a value" /></div>);
  expect(key(window, "p", shortcut).defaultPrevented).toBe(false);
  expect(key(window, "ArrowLeft", { ctrlKey: true, altKey: true }).defaultPrevented).toBe(false);
  view.rerender(<div role="dialog" data-workspace-file-quick-open><input aria-label="File query" /></div>);
  expect(key(screen.getByLabelText("File query"), "p", shortcut).defaultPrevented).toBe(true);
  expect(open).toHaveBeenCalledTimes(2);
  hook.rerender({});
  expect(key(window, "p", shortcut).defaultPrevented).toBe(false);
});

it("searches on two isolated Shift taps and ignores interrupted and stale gestures", () => {
  const run = vi.fn();
  const hook = renderHook((preference) => useWorkbenchShortcuts({
    preference, targets: { "workbench.search-everywhere": { run } },
  }), { initialProps: idea });
  const now = vi.spyOn(performance, "now").mockReturnValue(0);
  const tap = () => {
    expect(key(window, "Shift", { shiftKey: true }).defaultPrevented).toBe(false);
    return key(window, "Shift", {}, "keyup");
  };
  expect(tap().defaultPrevented).toBe(false);
  now.mockReturnValue(200);
  expect(tap().defaultPrevented).toBe(true);
  expect(run).toHaveBeenCalledOnce();
  tap();
  key(window, "A", { shiftKey: true });
  tap();
  fireEvent.pointerDown(document.body);
  tap();
  now.mockReturnValue(1000);
  tap();
  hook.rerender(defaults);
  tap();
  expect(run).toHaveBeenCalledOnce();
  now.mockRestore();
});

it("leaves an editor-owned stroke in the editor even when it matches a custom shortcut", () => {
  const run = vi.fn();
  const preference: KeymapPreference = { ...idea,
    overrides: { default: {}, idea: { "workbench.commands": "Control+Alt+Shift+K" } } };
  renderHook(() => useWorkbenchShortcuts({ preference, targets: { "workbench.commands": { run } } }));
  render(<div className="monaco-editor"><textarea aria-label="Editor" onKeyDown={(event) => event.preventDefault()} /></div>);
  const modifiers = { ctrlKey: true, altKey: true, shiftKey: true };
  key(screen.getByLabelText("Editor"), "K", modifiers);
  expect(run).not.toHaveBeenCalled();
  expect(key(window, "K", modifiers).defaultPrevented).toBe(true);
  expect(run).toHaveBeenCalledOnce();
});
