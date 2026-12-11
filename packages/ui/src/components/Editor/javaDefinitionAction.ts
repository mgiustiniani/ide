import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";

export function registerJavaDefinitionAction(options: {
  api: typeof Monaco;
  editor: Monaco.editor.IStandaloneCodeEditor;
  model: Monaco.editor.ITextModel;
  filePath: string;
  language?: "java" | "kotlin";
  typeDefinition?: boolean;
  onGoToDefinition(
    filePath: string,
    position: { line: number; column: number },
  ): void | Promise<void>;
}): Monaco.IDisposable {
  const { api, editor, model, filePath, onGoToDefinition, language = "java", typeDefinition = false } = options;
  const kotlin = language === "kotlin";
  let disposed = false;
  const matchesModel = () => !disposed && !model.isDisposed() && editor.getModel() === model;
  const goToDefinition = (position: Monaco.IPosition) => {
    void onGoToDefinition(filePath, { line: position.lineNumber, column: position.column });
  };
  const registration = editor.addAction({
    id: typeDefinition ? "ide.kotlin.go-to-type-definition" : kotlin ? "ide.kotlin.go-to-definition" : "ide.java.go-to-definition-jdtls",
    label: typeDefinition ? "Go to Type Definition" : kotlin ? "Go to Kotlin Definition" : "Go to Definition with JDT LS",
    keybindings: typeDefinition ? [] : [kotlin ? api.KeyCode.F12 : api.KeyMod.CtrlCmd | api.KeyMod.Alt | api.KeyCode.KeyJ],
    keybindingContext: "editorTextFocus",
    precondition: `editorLangId == ${language} && !editorReadonly`,
    contextMenuGroupId: "navigation",
    contextMenuOrder: typeDefinition ? 1.36 : 1.35,
    run() {
      if (!matchesModel()) return;
      const position = editor.getPosition();
      if (position) goToDefinition(position);
    },
  });
  const dom = kotlin && !typeDefinition ? editor.getDomNode() : null;
  let pressed: { position: Monaco.IPosition; version: number; x: number; y: number } | undefined;
  const cancelClick = () => { pressed = undefined; };
  const clickPosition = (event: MouseEvent) => {
    if (!matchesModel() || editor.getOption(api.editor.EditorOption.readOnly) ||
        event.button !== 0 || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return null;
    const target = editor.getTargetAtClientPoint(event.clientX, event.clientY);
    return target?.type === api.editor.MouseTargetType.CONTENT_TEXT ? target.position : null;
  };
  const movedFromPress = (press: NonNullable<typeof pressed>, event: MouseEvent) =>
    Math.abs(event.clientX - press.x) > 4 || Math.abs(event.clientY - press.y) > 4;
  const startClick = (event: MouseEvent) => {
    cancelClick();
    const position = clickPosition(event);
    if (!position) return;
    // Own the navigation gesture before Monaco can select or drag text.
    event.preventDefault();
    event.stopPropagation();
    pressed = { position, version: model.getVersionId(), x: event.clientX, y: event.clientY };
  };
  const trackClick = (event: MouseEvent) => {
    if (pressed && movedFromPress(pressed, event)) cancelClick();
  };
  const finishClick = (event: MouseEvent) => {
    const press = pressed;
    cancelClick();
    if (!press || press.version !== model.getVersionId() || movedFromPress(press, event)) return;
    const position = clickPosition(event);
    if (!position || position.lineNumber !== press.position.lineNumber || position.column !== press.position.column) return;
    event.preventDefault();
    event.stopPropagation();
    editor.focus();
    editor.setPosition(position);
    goToDefinition(position);
  };
  dom?.addEventListener("mousedown", startClick, true);
  dom?.addEventListener("mousemove", trackClick, true);
  dom?.addEventListener("mouseup", finishClick, true);
  dom?.addEventListener("mouseleave", cancelClick);
  dom?.addEventListener("pointercancel", cancelClick, true);
  return {
    dispose() {
      disposed = true;
      cancelClick();
      dom?.removeEventListener("mousedown", startClick, true);
      dom?.removeEventListener("mousemove", trackClick, true);
      dom?.removeEventListener("mouseup", finishClick, true);
      dom?.removeEventListener("mouseleave", cancelClick);
      dom?.removeEventListener("pointercancel", cancelClick, true);
      registration.dispose();
    },
  };
}
