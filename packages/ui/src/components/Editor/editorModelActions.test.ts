import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import { expect, it, vi } from "vitest";
import { registerEditorModelActions } from "./editorModelActions";
import { registerKotlinExtractionAction } from "./kotlinReviewActions";

it("retires an extraction command when a reused editor leaves and reopens its model", async () => {
  const uri = "file:///src/Main.kt";
  const text = "fun calculate() = 1 + 2";
  const model = { uri, isDisposed: () => false, getValue: () => text } as unknown as Monaco.editor.ITextModel;
  const other = { ...model, uri: "file:///src/Other.kt" } as unknown as Monaco.editor.ITextModel;
  const selection = {
    isEmpty: () => false,
    startLineNumber: 1, startColumn: 19, endLineNumber: 1, endColumn: 24,
  } as Monaco.Selection;
  let activeModel = model;
  let modelChanged = () => {};
  const descriptors: Monaco.editor.IActionDescriptor[] = [];
  const disposeCommand = vi.fn();
  const disposeModelSubscription = vi.fn();
  const disposeSelectionSubscription = vi.fn();
  const editor = {
    getModel: () => activeModel,
    onDidChangeModel(listener: () => void) {
      modelChanged = listener;
      return { dispose: disposeModelSubscription };
    },
    getSelection: () => selection,
    onDidChangeCursorSelection: () => ({ dispose: disposeSelectionSubscription }),
    addAction(descriptor: Monaco.editor.IActionDescriptor) {
      descriptors.push(descriptor);
      return { dispose: disposeCommand };
    },
  } as unknown as Monaco.editor.IStandaloneCodeEditor;
  const review = vi.fn();
  const unbind = registerEditorModelActions(editor, uri, active => [registerKotlinExtractionAction({
    api: {} as typeof Monaco, editor, model: active, filePath: "src/Main.kt",
  }, "extractMethod", review)]);
  const original = descriptors[0];

  activeModel = other;
  modelChanged();
  expect(disposeCommand).toHaveBeenCalledTimes(1);
  expect(descriptors).toHaveLength(1);
  activeModel = model;
  modelChanged();
  expect(descriptors).toHaveLength(2);

  await original.run(editor);
  expect(review).not.toHaveBeenCalled();
  await descriptors[1].run(editor);
  expect(review).toHaveBeenCalledExactlyOnceWith("src/Main.kt", {
    start: { line: 0, character: 18 }, end: { line: 0, character: 23 },
  }, text, expect.any(AbortSignal));
  expect(disposeSelectionSubscription).toHaveBeenCalledTimes(1);
  unbind();
  await descriptors[1].run(editor);
  expect(review).toHaveBeenCalledTimes(1);
  expect(disposeCommand).toHaveBeenCalledTimes(2);
  expect(disposeModelSubscription).toHaveBeenCalledTimes(1);
});
