import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";

export interface CursorActionOptions {
  api: typeof Monaco;
  editor: Monaco.editor.IStandaloneCodeEditor;
  model: Monaco.editor.ITextModel;
  filePath: string;
}

export type CursorAction = (filePath: string, position: { line: number; column: number }) => void;

export function registerReferencesAction(options: CursorActionOptions & {
  language: "java" | "kotlin";
  onFindReferences: CursorAction;
}): Monaco.IDisposable {
  const { api, language, onFindReferences } = options;
  const alternateShortcut = api.KeyMod.CtrlCmd | api.KeyMod.Alt | api.KeyCode.KeyR;
  return registerCursorAction(options, language, {
    id: language === "java" ? "ide.java.find-references-jdtls" : "ide.kotlin.find-usages",
    label: language === "java" ? "Find References with JDT LS" : "Find Usages",
    keybindings: language === "kotlin" ? [api.KeyMod.Shift | api.KeyCode.F12, alternateShortcut] : [alternateShortcut],
    contextMenuOrder: 8,
  }, onFindReferences);
}

export function registerKotlinImplementationsAction(
  options: CursorActionOptions,
  onFindImplementations: CursorAction,
): Monaco.IDisposable {
  return registerCursorAction(options, "kotlin", {
    id: "ide.kotlin.find-implementations",
    label: "Find Implementations",
    keybindings: [options.api.KeyMod.CtrlCmd | options.api.KeyCode.F12],
    contextMenuOrder: 9,
  }, onFindImplementations);
}

export function registerKotlinDocumentSymbolsAction(options: CursorActionOptions, onSearch: () => void): Monaco.IDisposable {
  const { api } = options;
  return registerCursorAction(options, "kotlin", {
    id: "ide.kotlin.document-symbols",
    label: "Go to Kotlin Symbol in File",
    keybindings: [api.KeyMod.CtrlCmd | api.KeyMod.Shift | api.KeyCode.KeyO],
    contextMenuOrder: 12,
  }, onSearch);
}

export function registerKotlinTypeHierarchyAction(
  options: CursorActionOptions,
  onShowHierarchy: CursorAction,
): Monaco.IDisposable {
  const { api } = options;
  return registerCursorAction(options, "kotlin", {
    id: "ide.kotlin.type-hierarchy",
    label: "Show Type Hierarchy",
    keybindings: [api.KeyMod.CtrlCmd | api.KeyMod.Shift | api.KeyCode.F12],
    contextMenuOrder: 10,
  }, onShowHierarchy);
}

export function registerKotlinCallHierarchyAction(
  options: CursorActionOptions,
  onShowHierarchy: CursorAction,
): Monaco.IDisposable {
  const { api } = options;
  return registerCursorAction(options, "kotlin", {
    id: "ide.kotlin.call-hierarchy",
    label: "Show Call Hierarchy",
    keybindings: [api.KeyMod.CtrlCmd | api.KeyMod.Shift | api.KeyCode.F11],
    contextMenuOrder: 11,
  }, onShowHierarchy);
}

export function registerCursorAction(
  { editor, model, filePath }: CursorActionOptions,
  language: "java" | "kotlin",
  descriptor: Pick<Monaco.editor.IActionDescriptor, "id" | "label" | "keybindings" | "contextMenuOrder">,
  onRun: CursorAction,
): Monaco.IDisposable {
  let disposed = false;
  const registration = editor.addAction({
    ...descriptor,
    keybindingContext: "editorTextFocus",
    precondition: `editorLangId == ${language} && !editorReadonly`,
    contextMenuGroupId: "1_modification",
    run() {
      if (disposed || model.isDisposed() || editor.getModel() !== model) return;
      const position = editor.getPosition();
      if (!position) return;
      onRun(filePath, { line: position.lineNumber, column: position.column });
    },
  });
  return {
    dispose() {
      disposed = true;
      registration.dispose();
    },
  };
}
