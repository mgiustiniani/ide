import type { CursorPosition } from "@ide/contracts";
import type { createEditorStore } from "@ide/web-core/state";
import type { EditorCursorCommand } from "@ide/ui";
import type { EditorCursorOrigin, useSavedCSymbolQueries } from "./useSavedCSymbolQueries";

type Submit = ReturnType<typeof useSavedCSymbolQueries>["submit"];
type EditorStore = Pick<ReturnType<typeof createEditorStore>, "getState" | "subscribe">;

export function hasUnsavedCInputs(editor: EditorStore): boolean {
  return editor.getState().tabs.some(({ filePath, isDirty, isNew }) =>
    (isDirty || isNew) && /(?:\.[ch]|(?:^|\/)compile_commands\.json)$/iu.test(filePath));
}

export function captureSavedCCursor(editor: EditorStore, path: string, cursor: CursorPosition) {
  const snapshot = editor.getState();
  const text = snapshot.lastSavedContents[path];
  const lifetime = snapshot.bufferLifetimes.get(path);
  if (!lifetime || text === undefined || !path.endsWith(".c")) return;
  let retired = false;
  const isCurrent = () => {
    const current = editor.getState();
    const point = current.cursorPositions[path];
    return !retired && current.activeFilePath === path && current.bufferLifetimes.get(path) === lifetime &&
      current.contents[path] === text && current.lastSavedContents[path] === text &&
      point?.line === cursor.line && point.column === cursor.column && !hasUnsavedCInputs(editor);
  };
  if (!isCurrent()) return;

  const origin: EditorCursorOrigin = {
    isCurrent,
    subscribe: onRetired => editor.subscribe(() => {
      if (retired || isCurrent()) return;
      retired = true;
      onRetired();
    }),
  };
  return { source: { path, text, position: { line: cursor.line - 1, character: cursor.column - 1 } }, origin };
}

function goToCursor(
  editor: EditorStore, submit: Submit, kind: "definitionAtCursor" | "referencesAtCursor",
  path: string, cursor: CursorPosition,
) {
  const capture = captureSavedCCursor(editor, path, cursor);
  if (capture) return submit({ kind, source: capture.source }, capture.origin);
}

export function cCursorCommands(editor: EditorStore, submit: Submit): readonly EditorCursorCommand[] {
  return [{
    id: "c.go-to-definition", label: "Go to C Definition", kind: "definition",
    run: (path, cursor) => goToCursor(editor, submit, "definitionAtCursor", path, cursor),
  }, {
    id: "c.find-references", label: "Find C References", kind: "references",
    run: (path, cursor) => goToCursor(editor, submit, "referencesAtCursor", path, cursor),
  }];
}
