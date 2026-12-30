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
      KeyCode: { F12: 70, F2: 60, KeyF: 36, KeyD: 34 },
      KeyMod: { Shift: 1024, Alt: 512 },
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
});
