import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import type { JavaEditorKotlinRenameActions } from "./Editor";
import { javaReviewCommand, javaReviewCommands, reviewJavaEditorCommand, type JavaEditorFileActions } from "./javaReviewCommands";

type Operation = JavaEditorFileActions["operations"][number];

function binding(api: typeof Monaco, shortcut: ReturnType<typeof javaReviewCommand>["shortcut"]) {
  switch (shortcut) {
    case "Shift+Alt+O": return api.KeyMod.Shift | api.KeyMod.Alt | api.KeyCode.KeyO;
    case "Shift+F6": return api.KeyMod.Shift | api.KeyCode.F6;
    case "F2": return api.KeyCode.F2;
  }
}

function selectionHint(operation: Operation) {
  switch (operation) {
    case "inline-variable":
    case "inline-constant": return "Select the Java identifier to inline.";
    case "extract-method": return "Select Java statements before reviewing Extract Method.";
    case "lsp-extract-parameter": return "Select a Java expression before reviewing Extract Parameter.";
    default: return "Select a Java expression before reviewing extraction.";
  }
}

export function registerJavaFileActions(options: {
  api: typeof Monaco;
  editor: Monaco.editor.IStandaloneCodeEditor;
  model: Monaco.editor.ITextModel;
  filePath: string;
  actions: JavaEditorFileActions;
  getCurrentActions(): JavaEditorFileActions | undefined;
  onStatus(message: string | null): void;
}): Monaco.IDisposable {
  let disposed = false;
  const { api, editor, model, actions } = options;
  const operations = Object.keys(javaReviewCommands) as Operation[];
  const registrations = operations
    .filter((operation) => actions.operations.includes(operation) && javaReviewCommand(operation).editorLabel)
    .map((operation, index) => {
      const command = javaReviewCommand(operation, actions);
      const keybinding = binding(api, command.shortcut);
      return editor.addAction({
        id: `ide.java.${operation}`,
        label: command.editorLabel!,
        ...(keybinding ? { keybindings: [keybinding], keybindingContext: "editorTextFocus" } : {}),
        precondition: "editorLangId == java && !editorReadonly",
        contextMenuGroupId: "1_modification",
        contextMenuOrder: 2 + index,
        async run() {
          const current = options.getCurrentActions();
          if (disposed || model.isDisposed() || editor.getModel() !== model) return;
          if (
            !current ||
            current.context.workspaceId !== actions.context.workspaceId ||
            current.context.generation !== actions.context.generation ||
            !current.operations.includes(operation)
          ) {
            options.onStatus("This Java file action is stale or no longer available.");
            return;
          }
          try {
            const document = {
              path: options.filePath,
              text: model.getValue(),
              version: model.getVersionId(),
            };
            if (command.input === "selection") {
              const selection = editor.getSelection();
              if (!selection || selection.isEmpty()) return options.onStatus(selectionHint(operation));
              await reviewJavaEditorCommand(current, operation, document, undefined, {
                start: model.getOffsetAt(selection.getStartPosition()),
                end: model.getOffsetAt(selection.getEndPosition()),
              });
            } else if (command.input === "cursor") {
              const position = editor.getPosition();
              const cursor = position ? { line: position.lineNumber, column: position.column } : undefined;
              await reviewJavaEditorCommand(current, operation, document, cursor);
            } else await reviewJavaEditorCommand(current, operation, document);
            if (!disposed) options.onStatus(null);
          } catch (cause) {
            if (!disposed) options.onStatus(
              cause instanceof Error ? cause.message : "Java file review is unavailable.",
            );
          }
        },
      });
    });
  return {
    dispose() {
      disposed = true;
      registrations.forEach((registration) => registration.dispose());
    },
  };
}

export function registerJavaKotlinRenameActions(options: {
  editor: Monaco.editor.IStandaloneCodeEditor;
  model: Monaco.editor.ITextModel;
  filePath: string;
  actions: JavaEditorKotlinRenameActions;
  getCurrentActions(): JavaEditorKotlinRenameActions | undefined;
  onStatus(message: string | null): void;
}): Monaco.IDisposable {
  const { editor, model, actions } = options;
  let disposed = false;
  const registrations = actions.items.map(({ kind, label }, index) =>
    editor.addAction({
      id: kind === "return-type" ? "ide.java.review-kotlin-return-type" : `ide.java.review-kotlin-${kind}-rename`,
      label,
      precondition: "editorLangId == java && !editorReadonly",
      contextMenuGroupId: "1_modification",
      contextMenuOrder: 50 + index,
      run() {
        if (disposed || model.isDisposed() || editor.getModel() !== model) return;
        const current = options.getCurrentActions();
        if (!current || current.context.workspaceId !== actions.context.workspaceId ||
            current.context.generation !== actions.context.generation ||
            !current.items.some(item => item.kind === kind)) {
          options.onStatus(kind === "return-type"
            ? "This Kotlin return type review is stale or no longer available."
            : "This Kotlin rename action is stale or no longer available.");
          return;
        }
        const position = editor.getPosition();
        if (!position) return;
        options.onStatus(null);
        current.review(kind, options.filePath, { line: position.lineNumber, column: position.column });
      },
    }),
  );
  return {
    dispose() {
      disposed = true;
      registrations.forEach(registration => registration.dispose());
    },
  };
}
