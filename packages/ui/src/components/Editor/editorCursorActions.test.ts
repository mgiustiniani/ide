import { describe, expect, it, vi } from "vitest";
import { registerEditorCursorActions, type EditorCursorCommand } from "./editorCursorActions";

describe("registerEditorCursorActions", () => {
  it("registers definition, rename, format, and diagnostics actions with cursor coordinates and disposes cleanly", () => {
    const added: Array<{
      id: string;
      label: string;
      contextMenuGroupId: string;
      run(): unknown;
    }> = [];
    const disposed: string[] = [];
    const model = { isDisposed: () => false };
    const editor = {
      getModel: () => model,
      getPosition: () => ({ lineNumber: 12, column: 7 }),
      addAction: (descriptor: (typeof added)[number]) => {
        added.push(descriptor);
        return { dispose: () => disposed.push(descriptor.id) };
      },
    };
    const api = {
      KeyCode: {
        F12: 70,
        F2: 60,
        KeyF: 36,
        KeyD: 34,
        KeyH: 38,
        KeyO: 45,
        KeyV: 52,
        KeyM: 43,
      },
      KeyMod: { Shift: 1024, Alt: 512, CtrlCmd: 2048 },
    };

    const runRename = vi.fn();
    const runFormat = vi.fn();
    const runDiagnostics = vi.fn();
    const commands: EditorCursorCommand[] = [
      { id: "test.rename", label: "Rename Symbol…", kind: "rename", run: runRename },
      { id: "test.format", label: "Format File…", kind: "format", run: runFormat },
      { id: "test.diag", label: "Check Diagnostics", kind: "diagnostics", run: runDiagnostics },
    ];

    const reg = registerEditorCursorActions(
      api as never,
      editor as never,
      model as never,
      "src/lib.rs",
      commands,
    );

    expect(added.map((a) => [a.id, a.contextMenuGroupId])).toEqual([
      ["test.rename", "navigation"],
      ["test.format", "1_modification"],
      ["test.diag", "1_modification"],
    ]);

    added[0]!.run();
    added[1]!.run();
    added[2]!.run();
    expect(runRename).toHaveBeenCalledWith("src/lib.rs", { line: 12, column: 7 });
    expect(runFormat).toHaveBeenCalledWith("src/lib.rs", { line: 12, column: 7 });
    expect(runDiagnostics).toHaveBeenCalledWith("src/lib.rs", { line: 12, column: 7 });

    reg.dispose();
    expect(disposed).toEqual(["test.rename", "test.format", "test.diag"]);
  });

  it("registers hierarchy and advanced refactoring actions and forwards non-empty Monaco selections", () => {
    const added: Array<{
      id: string;
      contextMenuGroupId: string;
      run(): unknown;
    }> = [];
    const model = { isDisposed: () => false };
    const editor = {
      getModel: () => model,
      getPosition: () => ({ lineNumber: 5, column: 10 }),
      getSelection: () => ({
        startLineNumber: 5,
        startColumn: 10,
        endLineNumber: 5,
        endColumn: 24,
      }),
      addAction: (descriptor: (typeof added)[number]) => {
        added.push(descriptor);
        return { dispose: () => {} };
      },
    };
    const api = {
      KeyCode: {
        F12: 70,
        F6: 64,
        F2: 60,
        Delete: 20,
        KeyF: 36,
        KeyD: 34,
        KeyH: 38,
        KeyO: 45,
        KeyV: 52,
        KeyM: 43,
        KeyN: 44,
      },
      KeyMod: { Shift: 1024, Alt: 512, CtrlCmd: 2048 },
    };
    const runImpl = vi.fn();
    const runCalls = vi.fn();
    const runExtract = vi.fn();
    const runInline = vi.fn();
    const runSafeDelete = vi.fn();
    const runChangeSig = vi.fn();
    registerEditorCursorActions(api as never, editor as never, model as never, "Service.groovy", [
      { id: "groovy.impl", label: "Go to Groovy Implementation", kind: "implementation", run: runImpl },
      { id: "groovy.calls", label: "Show Groovy Call Hierarchy", kind: "callHierarchy", run: runCalls },
      { id: "groovy.extract", label: "Extract Groovy Function…", kind: "extractFunction", run: runExtract },
      { id: "groovy.inline", label: "Inline Groovy Symbol…", kind: "inline", run: runInline },
      { id: "groovy.safeDelete", label: "Safe Delete Groovy Symbol…", kind: "safeDelete", run: runSafeDelete },
      { id: "groovy.changeSig", label: "Change Groovy Signature…", kind: "changeSignature", run: runChangeSig },
    ]);

    expect(added.map((a) => [a.id, a.contextMenuGroupId])).toEqual([
      ["groovy.impl", "navigation"],
      ["groovy.calls", "navigation"],
      ["groovy.extract", "1_modification"],
      ["groovy.inline", "1_modification"],
      ["groovy.safeDelete", "1_modification"],
      ["groovy.changeSig", "1_modification"],
    ]);

    added.forEach((a) => a.run());

    const expectedSpan = {
      startLine: 4,
      startCharacter: 9,
      endLine: 4,
      endCharacter: 23,
      isEmpty: false,
    };
    expect(runImpl).toHaveBeenCalledWith("Service.groovy", { line: 5, column: 10 }, expectedSpan);
    expect(runCalls).toHaveBeenCalledWith("Service.groovy", { line: 5, column: 10 }, expectedSpan);
    expect(runExtract).toHaveBeenCalledWith("Service.groovy", { line: 5, column: 10 }, expectedSpan);
    expect(runInline).toHaveBeenCalledWith("Service.groovy", { line: 5, column: 10 }, expectedSpan);
    expect(runSafeDelete).toHaveBeenCalledWith("Service.groovy", { line: 5, column: 10 }, expectedSpan);
    expect(runChangeSig).toHaveBeenCalledWith("Service.groovy", { line: 5, column: 10 }, expectedSpan);
  });
});
