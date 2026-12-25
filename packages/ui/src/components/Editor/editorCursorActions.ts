import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import type { CursorPosition } from "@ide/contracts";

export interface EditorCursorCommand {
  id: string;
  label: string;
  kind: "definition" | "references" | "rename";
  run(filePath: string, position: CursorPosition): void | Promise<void>;
}

export function registerEditorCursorActions(
  api: typeof Monaco,
  editor: Monaco.editor.IStandaloneCodeEditor,
  model: Monaco.editor.ITextModel,
  filePath: string,
  commands: readonly EditorCursorCommand[],
): Monaco.IDisposable {
  const shortcuts = {
    definition: api.KeyCode.F12,
    references: api.KeyMod.Shift | api.KeyCode.F12,
    rename: api.KeyCode.F2,
  };
  const actions = commands.map(command => editor.addAction({
    id: command.id,
    label: command.label,
    keybindings: [shortcuts[command.kind]],
    keybindingContext: "editorTextFocus",
    precondition: "!editorReadonly",
    contextMenuGroupId: "navigation",
    contextMenuOrder: command.kind === "definition" ? 1.35 : 1.46,
    run() {
      if (model.isDisposed() || editor.getModel() !== model) return;
      const cursor = editor.getPosition();
      if (cursor) return command.run(filePath, { line: cursor.lineNumber, column: cursor.column });
    },
  }));
  return { dispose() { actions.forEach(action => action.dispose()); } };
}
