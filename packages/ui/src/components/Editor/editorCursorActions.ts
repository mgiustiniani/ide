import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import type { CursorPosition } from "@ide/contracts";

export interface EditorCursorCommand {
  id: string;
  label: string;
  kind: "definition" | "references" | "rename" | "format" | "diagnostics";
  run(filePath: string, position: CursorPosition): void | Promise<void>;
}

export function registerEditorCursorActions(
  api: typeof Monaco,
  editor: Monaco.editor.IStandaloneCodeEditor,
  model: Monaco.editor.ITextModel,
  filePath: string,
  commands: readonly EditorCursorCommand[],
): Monaco.IDisposable {
  const shortcuts: Record<EditorCursorCommand["kind"], number> = {
    definition: api.KeyCode.F12,
    references: api.KeyMod.Shift | api.KeyCode.F12,
    rename: api.KeyCode.F2,
    format: api.KeyMod.Alt | api.KeyMod.Shift | api.KeyCode.KeyF,
    diagnostics: api.KeyMod.Alt | api.KeyMod.Shift | api.KeyCode.KeyD,
  };
  const groupFor = (kind: EditorCursorCommand["kind"]): string =>
    kind === "format" || kind === "diagnostics" ? "1_modification" : "navigation";
  const orderFor = (kind: EditorCursorCommand["kind"]): number => {
    switch (kind) {
      case "definition":
        return 1.35;
      case "references":
      case "rename":
        return 1.46;
      case "format":
        return 1.2;
      case "diagnostics":
        return 1.3;
    }
  };
  const actions = commands.map(command => editor.addAction({
    id: command.id,
    label: command.label,
    keybindings: [shortcuts[command.kind]],
    keybindingContext: "editorTextFocus",
    precondition: "!editorReadonly",
    contextMenuGroupId: groupFor(command.kind),
    contextMenuOrder: orderFor(command.kind),
    run() {
      if (model.isDisposed() || editor.getModel() !== model) return;
      const cursor = editor.getPosition();
      if (cursor) return command.run(filePath, { line: cursor.lineNumber, column: cursor.column });
    },
  }));
  return { dispose() { actions.forEach(action => action.dispose()); } };
}
