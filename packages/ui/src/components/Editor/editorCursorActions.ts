import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import type { CursorPosition } from "@ide/contracts";

export interface EditorSelectionSpan {
  readonly startLine: number;
  readonly startCharacter: number;
  readonly endLine: number;
  readonly endCharacter: number;
  readonly isEmpty: boolean;
}

export type EditorCursorCommandKind =
  | "definition"
  | "typeDefinition"
  | "implementation"
  | "references"
  | "callHierarchy"
  | "rename"
  | "organizeImports"
  | "extractVariable"
  | "extractFunction"
  | "inline"
  | "safeDelete"
  | "changeSignature"
  | "format"
  | "diagnostics";

export interface EditorCursorCommand {
  id: string;
  label: string;
  kind: EditorCursorCommandKind;
  run(
    filePath: string,
    position: CursorPosition,
    selection?: EditorSelectionSpan,
  ): void | Promise<void>;
}

export function registerEditorCursorActions(
  api: typeof Monaco,
  editor: Monaco.editor.IStandaloneCodeEditor,
  model: Monaco.editor.ITextModel,
  filePath: string,
  commands: readonly EditorCursorCommand[],
): Monaco.IDisposable {
  const shortcuts: Record<EditorCursorCommandKind, number> = {
    definition: api.KeyCode.F12,
    typeDefinition: api.KeyMod.CtrlCmd | api.KeyMod.Shift | api.KeyCode.F12,
    implementation: api.KeyMod.CtrlCmd | api.KeyCode.F12,
    references: api.KeyMod.Shift | api.KeyCode.F12,
    callHierarchy: api.KeyMod.CtrlCmd | api.KeyMod.Alt | api.KeyCode.KeyH,
    rename: api.KeyCode.F2,
    organizeImports: api.KeyMod.Alt | api.KeyMod.Shift | api.KeyCode.KeyO,
    extractVariable: api.KeyMod.CtrlCmd | api.KeyMod.Alt | api.KeyCode.KeyV,
    extractFunction: api.KeyMod.CtrlCmd | api.KeyMod.Alt | api.KeyCode.KeyM,
    inline: api.KeyMod.CtrlCmd | api.KeyMod.Alt | api.KeyCode.KeyN,
    safeDelete: api.KeyMod.Alt | api.KeyCode.Delete,
    changeSignature: api.KeyMod.CtrlCmd | api.KeyCode.F6,
    format: api.KeyMod.Alt | api.KeyMod.Shift | api.KeyCode.KeyF,
    diagnostics: api.KeyMod.Alt | api.KeyMod.Shift | api.KeyCode.KeyD,
  };
  const groupFor = (kind: EditorCursorCommandKind): string => {
    switch (kind) {
      case "format":
      case "organizeImports":
      case "extractVariable":
      case "extractFunction":
      case "inline":
      case "safeDelete":
      case "changeSignature":
      case "diagnostics":
        return "1_modification";
      default:
        return "navigation";
    }
  };
  const orderFor = (kind: EditorCursorCommandKind): number => {
    switch (kind) {
      case "definition":
        return 1.35;
      case "typeDefinition":
        return 1.38;
      case "implementation":
        return 1.41;
      case "references":
        return 1.44;
      case "callHierarchy":
        return 1.47;
      case "rename":
        return 1.5;
      case "organizeImports":
        return 1.15;
      case "format":
        return 1.2;
      case "extractVariable":
        return 1.24;
      case "extractFunction":
        return 1.26;
      case "inline":
        return 1.27;
      case "safeDelete":
        return 1.28;
      case "changeSignature":
        return 1.29;
      case "diagnostics":
        return 1.3;
    }
  };
  const actions = commands.map((command) =>
    editor.addAction({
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
        if (!cursor) return;
        const sel = editor.getSelection?.() ?? null;
        const span: EditorSelectionSpan | undefined = sel
          ? {
              startLine: Math.max(0, sel.startLineNumber - 1),
              startCharacter: Math.max(0, sel.startColumn - 1),
              endLine: Math.max(0, sel.endLineNumber - 1),
              endCharacter: Math.max(0, sel.endColumn - 1),
              isEmpty:
                sel.startLineNumber === sel.endLineNumber &&
                sel.startColumn === sel.endColumn,
            }
          : undefined;
        return span
          ? command.run(filePath, { line: cursor.lineNumber, column: cursor.column }, span)
          : command.run(filePath, { line: cursor.lineNumber, column: cursor.column });
      },
    }),
  );
  return {
    dispose() {
      actions.forEach((action) => action.dispose());
    },
  };
}
