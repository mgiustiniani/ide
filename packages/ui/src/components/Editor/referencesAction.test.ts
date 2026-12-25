import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import { describe, expect, it, vi } from "vitest";
import { registerKotlinCallHierarchyAction, registerKotlinImplementationsAction, registerKotlinTypeHierarchyAction, registerReferencesAction } from "./referencesAction";
import { registerKotlinInlineVariableAction } from "./kotlinReviewActions";

function harness(language: "java" | "kotlin" = "java") {
  const descriptors: Monaco.editor.IActionDescriptor[] = [];
  const dispose = vi.fn();
  let activeModel: Monaco.editor.ITextModel | null = null;
  let position: Monaco.Position | null = { lineNumber: 6, column: 15 } as Monaco.Position;
  const text = "fun example() { val local = 1 }";
  const model = { isDisposed: () => false, getValue: () => text } as unknown as Monaco.editor.ITextModel;
  activeModel = model;
  const editor = {
    getModel: () => activeModel,
    getPosition: () => position,
    addAction(action: Monaco.editor.IActionDescriptor) {
      descriptors.push(action);
      return { dispose };
    },
  } as unknown as Monaco.editor.IStandaloneCodeEditor;
  const onFindReferences = vi.fn();
  const filePath = language === "kotlin" ? "src/example/Main.kt" : "src/example/Main.java";
  const registration = registerReferencesAction({
    api: {
      KeyMod: { CtrlCmd: 2048, Alt: 512, Shift: 1024 },
      KeyCode: { KeyR: 31, F12: 70 },
    } as unknown as typeof Monaco,
    editor,
    model,
    filePath,
    language,
    onFindReferences,
  });
  return {
    descriptors,
    dispose,
    editor,
    filePath,
    model,
    text,
    onFindReferences,
    registration,
    retireModel() {
      activeModel = null;
    },
    removePosition() {
      position = null;
    },
  };
}

describe("Monaco Java JDT LS references action", () => {
  it("offers a separately named JDT LS query from the editor and context menu", () => {
    const h = harness();
    const [action] = h.descriptors;
    expect(action?.id).toBe("ide.java.find-references-jdtls");
    expect(action?.label).toBe("Find References with JDT LS");
    expect(action?.keybindings).toEqual([2048 | 512 | 31]);
    expect(action?.keybindingContext).toBe("editorTextFocus");
    expect(action?.contextMenuGroupId).toBe("1_modification");
    action?.run(h.editor);
    expect(h.onFindReferences).toHaveBeenCalledWith("src/example/Main.java", {
      line: 6,
      column: 15,
    });
  });

  it("offers Find Usages for the current Kotlin editor model", () => {
    const h = harness("kotlin");
    const [action] = h.descriptors;
    expect(action?.id).toBe("ide.kotlin.find-usages");
    expect(action?.label).toBe("Find Usages");
    expect(action?.precondition).toBe("editorLangId == kotlin && !editorReadonly");
    expect(action?.keybindings).toEqual([1024 | 70, 2048 | 512 | 31]);
    action?.run(h.editor);
    expect(h.onFindReferences).toHaveBeenCalledWith(h.filePath, { line: 6, column: 15 });
  });

  it("ignores stale editor models and missing cursor positions", () => {
    const h = harness();
    const [action] = h.descriptors;
    h.retireModel();
    action?.run(h.editor);
    h.removePosition();
    action?.run(h.editor);
    expect(h.onFindReferences).not.toHaveBeenCalled();
  });

  it("disposes the Monaco action and ignores a retained callback", () => {
    const h = harness();
    const [action] = h.descriptors;
    h.registration.dispose();
    action?.run(h.editor);
    expect(h.dispose).toHaveBeenCalledOnce();
    expect(h.onFindReferences).not.toHaveBeenCalled();
  });
});

it("binds Kotlin Inline Variable to the text of the current editor model", () => {
  const h = harness("kotlin");
  const onInline = vi.fn();
  const registration = registerKotlinInlineVariableAction({
    api: {} as typeof Monaco, editor: h.editor, model: h.model, filePath: h.filePath,
  }, onInline);
  const action = h.descriptors.find(action => action.id === "ide.kotlin.inline-variable");
  expect(action).toBeDefined();
  action?.run(h.editor);
  expect(onInline).toHaveBeenCalledExactlyOnceWith(h.filePath, { line: 6, column: 15 }, h.text);
  h.retireModel();
  action?.run(h.editor);
  expect(onInline).toHaveBeenCalledTimes(1);
  registration.dispose();
});

it("dispatches Kotlin Find Implementations only for the current editor model", () => {
  const h = harness("kotlin");
  const find = vi.fn();
  const registration = registerKotlinImplementationsAction({
    api: { KeyMod: { CtrlCmd: 2048 }, KeyCode: { F12: 70 } } as unknown as typeof Monaco,
    editor: h.editor, model: h.model, filePath: h.filePath,
  }, find);
  const action = h.descriptors.find(action => action.id === "ide.kotlin.find-implementations");
  if (!action) throw new Error("Find Implementations did not register");
  expect(action.precondition).toBe("editorLangId == kotlin && !editorReadonly");
  expect(action.keybindings).toEqual([2048 | 70]);
  action.run(h.editor);
  h.retireModel();
  action.run(h.editor);
  expect(find).toHaveBeenCalledExactlyOnceWith(h.filePath, { line: 6, column: 15 });
  registration.dispose();
});

it("binds Kotlin Type Hierarchy to the current cursor and retires the action with the editor", () => {
  const h = harness("kotlin");
  const show = vi.fn();
  const registration = registerKotlinTypeHierarchyAction({
    api: { KeyMod: { CtrlCmd: 2048, Shift: 1024 }, KeyCode: { F12: 70 } } as unknown as typeof Monaco,
    editor: h.editor, model: h.model, filePath: h.filePath,
  }, show);
  const action = h.descriptors.find(action => action.id === "ide.kotlin.type-hierarchy");
  if (!action) throw new Error("Type Hierarchy did not register");
  expect(action.keybindings).toEqual([2048 | 1024 | 70]);
  action.run(h.editor);
  registration.dispose();
  action.run(h.editor);
  expect(show).toHaveBeenCalledExactlyOnceWith(h.filePath, { line: 6, column: 15 });
});

it("dispatches Kotlin Call Hierarchy from the current editor cursor", () => {
  const h = harness("kotlin");
  const show = vi.fn();
  const registration = registerKotlinCallHierarchyAction({
    api: { KeyMod: { CtrlCmd: 2048, Shift: 1024 }, KeyCode: { F11: 69 } } as unknown as typeof Monaco,
    editor: h.editor, model: h.model, filePath: h.filePath,
  }, show);
  const action = h.descriptors.find(action => action.id === "ide.kotlin.call-hierarchy");
  if (!action) throw new Error("Call Hierarchy did not register");
  expect(action.label).toBe("Show Call Hierarchy");
  expect(action.keybindings).toEqual([2048 | 1024 | 69]);
  action.run(h.editor);
  h.retireModel();
  action.run(h.editor);
  expect(show).toHaveBeenCalledExactlyOnceWith(h.filePath, { line: 6, column: 15 });
  registration.dispose();
});
