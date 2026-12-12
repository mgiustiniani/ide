import type { JavaNavigationRequest, JavaNavigationResult } from "@ide/contracts";
import { JavaIntelligencePanel } from "@ide/ui";
import { createEditorStore } from "@ide/web-core/state";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { queryJavaPositionAtCursor } from "./queryJavaPositionAtCursor";

it("retires an old panel query without presenting its late result and allows a retry", async () => {
  const editor = createEditorStore();
  editor.setState({ activeFilePath: "Main.java", cursorPositions: { "Main.java": { line: 1, column: 7 } } });
  let resolveFirst!: (result: JavaNavigationResult) => void;
  const first = new Promise<JavaNavigationResult>((resolve) => { resolveFirst = resolve; });
  const result = (request: JavaNavigationRequest): JavaNavigationResult => ({
    workspaceId: request.workspaceId, generation: request.generation, requestId: request.requestId,
    kind: "references", documentPath: request.document.path, documentVersion: 1, status: "ready",
    locations: [], items: [], returned: 0, total: 0, truncated: false, complete: true,
    warningCount: 0, sourceFiles: [], snapshotHash: "a".repeat(64), sourceHash: "b".repeat(64),
    indexGeneration: 1, provider: { name: "RefactorKit", version: "test", backend: "eclipse-jdt-3.44-bindings-v1", evidence: "compiler" },
  });
  const query = vi.fn<(request: JavaNavigationRequest) => Promise<JavaNavigationResult>>()
    .mockReturnValueOnce(first).mockImplementation(async (request) => result(request));
  const navigation = { query, cancel: vi.fn() };
  let sequence = 0;
  render(<JavaIntelligencePanel
    isJavaPositionAvailable
    javaPositionCapabilities={{ references: true, typeDefinition: false, typeHierarchy: false, callHierarchy: false, implementations: false }}
    onQueryJavaPosition={() => {
      const cursor = editor.getState().cursorPositions["Main.java"];
      return queryJavaPositionAtCursor(navigation, {
        workspaceId: "workspace", generation: 1, requestId: `query-${++sequence}`,
        kind: "references", document: { path: "Main.java", text: "class Main {}", version: 1 },
        position: { line: cursor.line - 1, character: cursor.column - 1 }, includeDeclaration: false, limit: 50,
      }, editor);
    }}
  />);
  fireEvent.click(screen.getByRole("button", { name: "Find JVM usages" }));
  act(() => {
    editor.getState().setCursorPosition("Main.java", { line: 1, column: 8 });
    editor.getState().setCursorPosition("Main.java", { line: 1, column: 7 });
  });
  expect(await screen.findByText("The Java editor cursor changed. Run the query again.")).toBeDefined();
  expect(navigation.cancel).toHaveBeenCalledWith("query-1");
  await act(async () => { resolveFirst(result(query.mock.calls[0][0])); });
  expect(screen.queryByText("No workspace usages were found.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Find JVM usages" }));
  expect(await screen.findByText("No workspace usages were found.")).toBeDefined();
  act(() => editor.getState().setCursorPosition("Main.java", { line: 1, column: 8 }));
  expect(screen.getByText("No workspace usages were found.")).toBeDefined();
  expect(query).toHaveBeenCalledTimes(2);
  expect(navigation.cancel).toHaveBeenCalledTimes(1);
});
