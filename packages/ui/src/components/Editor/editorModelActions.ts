import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";

/** Bind commands to the model displayed by a reused editor. */
export function registerEditorModelActions(
  editor: Monaco.editor.IStandaloneCodeEditor,
  expectedUri: string,
  register: (model: Monaco.editor.ITextModel) => Monaco.IDisposable[],
): () => void {
  let actions: Monaco.IDisposable[] = [];
  const retire = () => actions.splice(0).forEach(action => action.dispose());
  const update = () => {
    retire();
    const model = editor.getModel();
    if (model && !model.isDisposed() && model.uri.toString() === expectedUri) actions = register(model);
  };
  const subscription = editor.onDidChangeModel(update);
  update();
  return () => {
    subscription.dispose();
    retire();
  };
}
