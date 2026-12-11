import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import { describe, expect, it, vi } from "vitest";

import { registerJavaDefinitionAction } from "./javaDefinitionAction";

describe("registerJavaDefinitionAction", () => {
  it.each(["ctrlKey", "metaKey"] as const)("navigates Kotlin on %s click at the clicked token", (modifier) => {
    let version = 1;
    const model = { isDisposed: () => false, getVersionId: () => version } as unknown as Monaco.editor.ITextModel;
    const getOption = vi.fn(() => false);
    const setPosition = vi.fn();
    const position = { lineNumber: 7, column: 16 };
    const dom = document.createElement("div");
    const editor = {
      addAction: vi.fn(() => ({ dispose: vi.fn() })),
      getModel: () => model,
      getOption,
      setPosition,
      getDomNode: () => dom,
      getTargetAtClientPoint: () => ({ type: 6, position }),
      focus: vi.fn(),
    } as unknown as Monaco.editor.IStandaloneCodeEditor;
    const api = {
      KeyCode: { F12: 70 },
      editor: { EditorOption: { readOnly: 1 }, MouseTargetType: { CONTENT_TEXT: 6 } },
    } as unknown as typeof Monaco;
    const onGoToDefinition = vi.fn();
    const registration = registerJavaDefinitionAction({
      api, editor, model, filePath: "src/Main.kt", language: "kotlin", onGoToDefinition,
    });
    const send = (kind: string, modified: boolean, x = 100) => {
      const event = new MouseEvent(kind, { button: 0, [modifier]: modified, clientX: x, clientY: 100, cancelable: true });
      dom.dispatchEvent(event);
      return event;
    };
    const click = (modified: boolean) => { send("mousedown", modified); send("mouseup", modified); };
    expect(send("mousedown", false).defaultPrevented).toBe(false);
    expect(send("mousedown", true).defaultPrevented).toBe(true);
    send("mousemove", true, 120);
    send("mousemove", true);
    send("mouseup", true);
    send("mousedown", true);
    send("mouseleave", true);
    send("mouseup", true);
    send("mousedown", true);
    version++;
    send("mouseup", true);
    send("mousedown", true);
    send("mouseup", false);
    send("mouseup", true);
    send("mousedown", true);
    expect(onGoToDefinition).not.toHaveBeenCalled();
    expect(send("mouseup", true).defaultPrevented).toBe(true);
    expect(onGoToDefinition).toHaveBeenCalledExactlyOnceWith("src/Main.kt", { line: 7, column: 16 });
    expect(setPosition).toHaveBeenCalledExactlyOnceWith(position);
    getOption.mockReturnValue(true);
    click(true);
    getOption.mockReturnValue(false);
    registration.dispose();
    click(true);
    expect(onGoToDefinition).toHaveBeenCalledTimes(1);
  });

  it("registers a separate JDT LS definition action and forwards the current cursor", () => {
    let action!: Monaco.editor.IActionDescriptor;
    const disposeAction = vi.fn();
    const model = { isDisposed: () => false } as unknown as Monaco.editor.ITextModel;
    const editor = {
      addAction: vi.fn((candidate: Monaco.editor.IActionDescriptor) => {
        action = candidate;
        return { dispose: disposeAction };
      }),
      getModel: () => model,
      getPosition: () => ({ lineNumber: 9, column: 14 }),
    } as unknown as Monaco.editor.IStandaloneCodeEditor;
    const api = {
      KeyMod: { CtrlCmd: 2048, Alt: 512 },
      KeyCode: { KeyJ: 40 },
    } as unknown as typeof Monaco;
    const onGoToDefinition = vi.fn();

    const registration = registerJavaDefinitionAction({
      api,
      editor,
      model,
      filePath: "src/Main.java",
      onGoToDefinition,
    });

    expect(action.id).toBe("ide.java.go-to-definition-jdtls");
    expect(action.label).toBe("Go to Definition with JDT LS");
    expect(action.precondition).toBe("editorLangId == java && !editorReadonly");
    expect(action.keybindings).toEqual([2048 | 512 | 40]);
    action.run(editor, "keyboard");
    expect(onGoToDefinition).toHaveBeenCalledWith("src/Main.java", { line: 9, column: 14 });

    registration.dispose();
    expect(disposeAction).toHaveBeenCalledOnce();
  });

  it("offers type definition without taking the Kotlin F12 shortcut or modified click", () => {
    let action!: Monaco.editor.IActionDescriptor;
    const model = { isDisposed: () => false } as unknown as Monaco.editor.ITextModel;
    const onMouseDown = vi.fn();
    const editor = {
      addAction(candidate: Monaco.editor.IActionDescriptor) {
        action = candidate;
        return { dispose() {} };
      },
      getModel: () => model,
      getPosition: () => ({ lineNumber: 4, column: 18 }),
      onMouseDown,
    } as unknown as Monaco.editor.IStandaloneCodeEditor;
    const navigate = vi.fn();
    const registration = registerJavaDefinitionAction({
      api: {} as typeof Monaco, editor, model, filePath: "src/Caller.kt", language: "kotlin",
      onGoToDefinition: navigate, typeDefinition: true,
    });
    expect(action.label).toBe("Go to Type Definition");
    expect(action.keybindings).toEqual([]);
    expect(onMouseDown).not.toHaveBeenCalled();
    action.run(editor);
    expect(navigate).toHaveBeenCalledExactlyOnceWith("src/Caller.kt", { line: 4, column: 18 });
    registration.dispose();
    action.run(editor);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("ignores disposed, replaced and positionless editor models", () => {
    const model = { isDisposed: () => false } as unknown as Monaco.editor.ITextModel;
    const replacedModel = {} as Monaco.editor.ITextModel;
    let action!: Monaco.editor.IActionDescriptor;
    const onGoToDefinition = vi.fn();
    const editor = {
      addAction: vi.fn((candidate: Monaco.editor.IActionDescriptor) => {
        action = candidate;
        return { dispose: vi.fn() };
      }),
      getModel: () => replacedModel,
      getPosition: () => ({ lineNumber: 1, column: 1 }),
    } as unknown as Monaco.editor.IStandaloneCodeEditor;
    const api = {
      KeyMod: { CtrlCmd: 2048, Alt: 512 },
      KeyCode: { KeyJ: 40 },
    } as unknown as typeof Monaco;
    const registration = registerJavaDefinitionAction({
      api,
      editor,
      model,
      filePath: "src/Main.java",
      onGoToDefinition,
    });

    action.run(editor, "keyboard");
    expect(onGoToDefinition).not.toHaveBeenCalled();

    (editor as unknown as { getModel: () => Monaco.editor.ITextModel }).getModel = () => model;
    (editor as unknown as { getPosition: () => null }).getPosition = () => null;
    action.run(editor, "keyboard");
    expect(onGoToDefinition).not.toHaveBeenCalled();

    registration.dispose();
    action.run(editor, "keyboard");
    expect(onGoToDefinition).not.toHaveBeenCalled();
  });
});
