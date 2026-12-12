import type { JavaNavigationRequest, JavaNavigationResult } from "@ide/contracts";
import { createEditorStore } from "@ide/web-core/state";
import { describe, expect, it, vi } from "vitest";
import { queryJavaPositionAtCursor } from "./queryJavaPositionAtCursor";

const request: JavaNavigationRequest = {
  workspaceId: "workspace",
  generation: 1,
  requestId: "query-1",
  kind: "references",
  document: { path: "Main.java", text: "class Main {}", version: 1 },
  position: { line: 1, character: 2 },
  includeDeclaration: false,
  limit: 50,
};
const ready: JavaNavigationResult = {
  workspaceId: "workspace", generation: 1, requestId: "query-1", kind: "references",
  documentPath: "Main.java", documentVersion: 1, status: "ready", locations: [], items: [],
  returned: 0, total: 0, truncated: false, complete: true, warningCount: 0, sourceFiles: [],
  snapshotHash: "a".repeat(64), sourceHash: "b".repeat(64), indexGeneration: 1,
  provider: { name: "RefactorKit", version: "test", backend: "eclipse-jdt-3.44-bindings-v1", evidence: "compiler" },
};

function fixture() {
  const editor = createEditorStore();
  editor.setState({ activeFilePath: "Main.java", cursorPositions: { "Main.java": { line: 2, column: 3 } } });
  let resolve!: (value: JavaNavigationResult) => void;
  const response = new Promise<JavaNavigationResult>((done) => { resolve = done; });
  const navigation = { query: vi.fn(() => response), cancel: vi.fn() };
  return { editor, navigation, resolve };
}

describe("Java panel cursor authority", () => {
  it("retires an in-flight query immediately when the cursor moves, including a return to the original position", async () => {
    const h = fixture();
    const pending = queryJavaPositionAtCursor(h.navigation, request, h.editor);
    h.editor.getState().setCursorPosition("Main.java", { line: 2, column: 4 });
    h.editor.getState().setCursorPosition("Main.java", { line: 2, column: 3 });
    expect(h.navigation.cancel).toHaveBeenCalledOnce();
    expect(h.navigation.cancel).toHaveBeenCalledWith(request.requestId);
    expect(await pending).toMatchObject({ status: "refused", requestId: request.requestId });
    h.resolve(ready);
  });

  it("does not start a query if its captured cursor is already stale", async () => {
    const h = fixture();
    h.editor.getState().setCursorPosition("Main.java", { line: 3, column: 3 });
    expect(await queryJavaPositionAtCursor(h.navigation, request, h.editor)).toMatchObject({ status: "refused" });
    expect(h.navigation.query).not.toHaveBeenCalled();
  });

  it("keeps a completed response when the cursor later moves", async () => {
    const h = fixture();
    const pending = queryJavaPositionAtCursor(h.navigation, request, h.editor);
    h.editor.getState().setCursorPosition("Other.java", { line: 9, column: 8 });
    h.resolve(ready);
    expect(await pending).toEqual(ready);
    h.editor.getState().setCursorPosition("Main.java", { line: 2, column: 4 });
    expect(h.navigation.cancel).not.toHaveBeenCalled();
  });

  it("retires an in-flight query when the active editor changes", async () => {
    const h = fixture();
    const pending = queryJavaPositionAtCursor(h.navigation, request, h.editor);
    h.editor.setState({ activeFilePath: "Other.java" });
    expect(await pending).toMatchObject({ status: "refused", requestId: request.requestId });
    expect(h.navigation.cancel).toHaveBeenCalledOnce();
    h.resolve(ready);
  });

  it("keeps editor updates and local retirement safe when cancellation fails", async () => {
    const h = fixture();
    h.navigation.cancel.mockImplementation(() => { throw new Error("provider unavailable"); });
    const pending = queryJavaPositionAtCursor(h.navigation, request, h.editor);
    expect(() => h.editor.getState().setCursorPosition("Main.java", { line: 2, column: 4 })).not.toThrow();
    expect(await pending).toMatchObject({ status: "refused" });
    h.resolve(ready);
  });

  it("releases the cursor listener when the provider fails", async () => {
    const h = fixture();
    h.navigation.query.mockRejectedValueOnce(new Error("provider failed"));
    await expect(queryJavaPositionAtCursor(h.navigation, request, h.editor)).rejects.toThrow("provider failed");
    h.editor.getState().setCursorPosition("Main.java", { line: 2, column: 4 });
    expect(h.navigation.cancel).not.toHaveBeenCalled();
  });

  it("admits a new query before the retired provider request finishes", async () => {
    const h = fixture();
    const first = queryJavaPositionAtCursor(h.navigation, request, h.editor);
    h.editor.getState().setCursorPosition("Main.java", { line: 2, column: 4 });
    expect(await first).toMatchObject({ status: "refused" });
    const next = { ...request, requestId: "query-2", position: { line: 1, character: 3 } };
    let resolveSecond!: (value: JavaNavigationResult) => void;
    const secondResponse = new Promise<JavaNavigationResult>((resolve) => { resolveSecond = resolve; });
    h.navigation.query.mockReturnValueOnce(secondResponse);
    const second = queryJavaPositionAtCursor(h.navigation, next, h.editor);
    resolveSecond({ ...ready, requestId: "query-2" });
    expect(await second).toMatchObject({ status: "ready", requestId: "query-2" });
    h.resolve(ready);
    expect(h.navigation.cancel).toHaveBeenCalledTimes(1);
    expect(h.navigation.cancel).toHaveBeenCalledWith("query-1");
  });
});
