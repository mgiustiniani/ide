import type { LanguageRange } from "@ide/contracts";
import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import { registerCursorAction, type CursorAction, type CursorActionOptions } from "./referencesAction";

export const kotlinReviewActions = {
  rename: { id: "ide.kotlin.rename", label: "Review Kotlin Rename" },
  extractVariable: { id: "ide.kotlin.extract-variable", label: "Review Kotlin Extract Variable", requiresSelection: true },
  extractMethod: { id: "ide.kotlin.extract-method", label: "Review Kotlin Extract Method", requiresSelection: true },
  inlineVariable: { id: "ide.kotlin.inline-variable", label: "Review Kotlin Inline Variable" },
  inlineMethod: { id: "ide.kotlin.inline-method", label: "Review Kotlin Inline Method" },
};

export function registerKotlinRenameAction(options: CursorActionOptions, onRename: CursorAction): Monaco.IDisposable {
  return registerCursorAction(options, "kotlin", {
    ...kotlinReviewActions.rename,
    keybindings: [options.api.KeyCode.F2],
    contextMenuOrder: 2,
  }, onRename);
}

export function registerKotlinInlineVariableAction(
  options: CursorActionOptions,
  onInline: (path: string, position: { line: number; column: number }, text: string) => void,
): Monaco.IDisposable {
  return registerCursorAction(options, "kotlin", {
    ...kotlinReviewActions.inlineVariable,
    contextMenuOrder: 4,
  }, (path, position) => onInline(path, position, options.model.getValue()));
}

export function registerKotlinInlineMethodAction(
  options: CursorActionOptions,
  onInline: (path: string, position: { line: number; column: number }, text: string) => void,
): Monaco.IDisposable {
  return registerCursorAction(options, "kotlin", {
    ...kotlinReviewActions.inlineMethod,
    contextMenuOrder: 5,
  }, (path, position) => onInline(path, position, options.model.getValue()));
}

type Extraction = "extractVariable" | "extractMethod";
type ReviewExtraction = (filePath: string, range: LanguageRange, text: string, selection: AbortSignal) => void | Promise<void>;

export function registerKotlinExtractionAction(
  { editor, model, filePath }: CursorActionOptions,
  operation: Extraction,
  review: ReviewExtraction,
): Monaco.IDisposable {
  const { id, label } = kotlinReviewActions[operation];
  let disposed = false;
  const registration = editor.addAction({
    id, label,
    contextMenuGroupId: "1_modification",
    precondition: "editorLangId == kotlin && editorHasSelection && !editorReadonly",
    async run() {
      if (disposed || model.isDisposed() || editor.getModel() !== model) return;
      const selection = editor.getSelection();
      if (!selection || selection.isEmpty()) return;
      await reviewKotlinSelection(editor, model, filePath, selection, review);
    },
  });
  return { dispose() { disposed = true; registration.dispose(); } };
}

async function reviewKotlinSelection(
  editor: Monaco.editor.IStandaloneCodeEditor,
  model: Monaco.editor.ITextModel,
  filePath: string,
  selection: Monaco.Selection,
  review: ReviewExtraction,
): Promise<void> {
  const range = {
    start: { line: selection.startLineNumber - 1, character: selection.startColumn - 1 },
    end: { line: selection.endLineNumber - 1, character: selection.endColumn - 1 },
  };
  const cancellation = new AbortController();
  const subscription = editor.onDidChangeCursorSelection(event => {
    if (!selection.equalsSelection(event.selection)) cancellation.abort();
  });
  try {
    await review(filePath, range, model.getValue(), cancellation.signal);
  } finally {
    subscription.dispose();
  }
}
