import "@testing-library/jest-dom/vitest";
import type { JavaNavigationRequest, JavaNavigationResult, RefactorKitMethodCapability } from "@ide/contracts";
import { JavaIntelligencePanel } from "@ide/ui";
import { createEditorStore } from "@ide/web-core/state";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { resolveJavaNavigationCapabilities } from "./javaNavigationCapabilities";
import { queryJavaPositionAtCursor } from "./queryJavaPositionAtCursor";

it("keeps saved queries available but requires project and operation discovery for Java drafts", () => {
  const query: RefactorKitMethodCapability = {
    name: "intelligence.query", requiresProject: true, writesWorkspace: false, stability: "experimental",
    features: {
      snapshotBound: true, typedRefusal: true, bounded: true,
      javaSavedSnapshotReferences: true, referencesAtPosition: true,
      javaSavedLocalJavaMethodReferences: true, javaDraftLocalJavaOverlayReferences: true,
      javaSavedSnapshotTypeDefinition: true, typeDefinitionAtPosition: true, javaImmutableEditorOverlayTypeDefinition: true,
      javaSavedSnapshotTypeHierarchy: true, typeHierarchyAtPosition: true, javaImmutableEditorOverlayTypeHierarchy: true,
      javaSavedSnapshotCallHierarchy: true, callHierarchyAtPosition: true, javaImmutableEditorOverlayCallHierarchy: true,
      javaSavedSnapshotImplementations: true, implementationsAtPosition: true, javaImmutableEditorOverlayImplementations: true,
    },
  };
  const projectContext: RefactorKitMethodCapability = {
    name: "project.context", requiresProject: true, writesWorkspace: false, stability: "experimental",
    features: { immutableJavaEditorOverlays: true },
  };
  const names = ["Implementations (RefactorKit)", "Type definition", "Supertypes", "Subtypes", "Callers", "Calls made"];
  const onQueryJavaPosition = vi.fn(async () => null);
  const panel = (methods: RefactorKitMethodCapability[], path: string) => <JavaIntelligencePanel
    isJavaPositionAvailable
    javaPositionCapabilities={resolveJavaNavigationCapabilities({
      methods,
      tabs: [{ filePath: path, isDirty: true }],
      projectPath: "service",
      sdkHome: "/jdk",
      context: { status: "available" },
      needsSync: false,
    })}
    onQueryJavaPosition={onQueryJavaPosition}
  />;
  const { rerender } = render(panel([query], "service-other/Peer.java"));
  for (const name of names) expect(screen.getByRole("button", { name })).not.toBeDisabled();
  expect(screen.getByRole("button", { name: "Find JVM usages" })).not.toBeDisabled();

  rerender(panel([query], "service/Peer.java"));
  for (const name of names) {
    const button = screen.getByRole("button", { name });
    expect(button).toBeDisabled();
    fireEvent.click(button);
  }
  expect(screen.queryByRole("button", { name: "Find JVM usages" })).toBeNull();
  expect(onQueryJavaPosition).not.toHaveBeenCalled();

  rerender(panel([{ ...query, features: { ...query.features, javaImmutableEditorOverlayTypeDefinition: false } }, projectContext], "service/Peer.java"));
  expect(screen.getByRole("button", { name: "Type definition" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Supertypes" })).not.toBeDisabled();
  expect(screen.getByRole("button", { name: "Find JVM usages" })).not.toBeDisabled();

  rerender(panel([query, projectContext], "service/Peer.java"));
  for (const name of names) expect(screen.getByRole("button", { name })).not.toBeDisabled();
});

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
