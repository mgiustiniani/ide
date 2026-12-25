import { expect, it, vi } from "vitest";
import { createEditorStore } from "@ide/web-core/state";
import type { SavedCSymbolAction } from "@ide/contracts";
import { cCursorCommands } from "./cEditorCursorNavigation";
import type { EditorCursorOrigin } from "./useSavedCSymbolQueries";

it("retires the captured C cursor when the user moves away and back", () => {
  const editor = createEditorStore();
  const path = "source.c";
  const text = "int f(void) { return 0; }\n";
  const cursor = { line: 1, column: 5 };
  editor.getState().openFile({ filePath: path, name: path, language: "c", openedAt: 0 });
  editor.getState().setContent(path, text);
  editor.getState().acknowledgeSavedContent(path, text, editor.getState().bufferLifetimes.get(path)!);
  editor.getState().setCursorPosition(path, cursor);

  const retired = vi.fn();
  let subscription: (() => void) | undefined;
  const submit = vi.fn(async (_operation: SavedCSymbolAction, source?: EditorCursorOrigin) => {
    subscription = source?.subscribe(retired);
    expect(source?.isCurrent()).toBe(true);
  });
  const [definition] = cCursorCommands(editor, submit);
  void definition!.run(path, cursor);
  const [operation, origin] = submit.mock.calls[0]!;
  expect(operation).toEqual({ kind: "definitionAtCursor", source: { path, text, position: { line: 0, character: 4 } } });
  editor.getState().setCursorPosition(path, { line: 1, column: 6 });
  editor.getState().setCursorPosition(path, cursor);
  expect(retired).toHaveBeenCalledTimes(1);
  expect(origin?.isCurrent()).toBe(false);
  subscription?.();
});
