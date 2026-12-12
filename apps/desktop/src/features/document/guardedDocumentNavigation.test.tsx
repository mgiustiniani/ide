import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { EditorContent } from "@ide/contracts";
import type { EditorPort } from "@ide/web-core/ports";
import { createEditorStore } from "@ide/web-core/state";
import { EditorViewModel } from "@ide/web-core/view-models";
import { useDesktopEditorController } from "../editor/useDesktopEditorController";
import { useDocumentNavigationController } from "./useDocumentNavigationController";

it("does not open a stale navigation target after its source read finishes", async () => {
  let finishRead!: (value: EditorContent) => void;
  const pending = new Promise<EditorContent>((resolve) => { finishRead = resolve; });
  const port: EditorPort = {
    loadContent: vi.fn(async (path) => path === "Target.java" ? pending :
      { filePath: path, content: "saved", language: "java" }),
    saveContent: vi.fn(async () => []), getOpenFiles: vi.fn(async () => []),
    closeFile: vi.fn(async () => []),
  };
  const store = createEditorStore();
  const editor = new EditorViewModel(store.getState, port);
  await editor.openFile("Draft.java");
  editor.updateContent("Draft.java", "unsaved");
  const tree = { selectFile: vi.fn(), createFile: vi.fn(), createFolder: vi.fn(),
    subscribeToFileSelection: () => () => undefined };
  const workspace = { workspaceId: "one", generation: 1, isSwitching: false, isMetadataLoading: false };
  const { result } = renderHook(() => {
    const desktop = useDesktopEditorController({ editorViewModel: editor, fileTreeViewModel: tree,
      editorState: store.getState(), getEditorState: store.getState, getWorkspaceContext: () => workspace,
      clearFileTreeSelection: vi.fn(), resetEditorBuffers: vi.fn(), deferSessionRestore: true });
    return useDocumentNavigationController({ displayedFilePath: "Draft.java",
      openFileProgrammatically: desktop.openFileProgrammatically });
  });
  let current = true;
  let navigation!: Promise<boolean>;
  act(() => { navigation = result.current.navigateToLocation("Target.java",
    { kind: "point", point: { lineNumber: 1, column: 1 } }, () => current); });
  current = false;
  await act(async () => {
    finishRead({ filePath: "Target.java", content: "target", language: "java" });
    expect(await navigation).toBe(false);
  });
  expect(store.getState().activeFilePath).toBe("Draft.java");
  expect(store.getState().contents).toEqual({ "Draft.java": "unsaved" });
  expect(store.getState().tabs).toMatchObject([{ filePath: "Draft.java", isDirty: true }]);
  expect(tree.selectFile).not.toHaveBeenCalled();
  expect(port.saveContent).not.toHaveBeenCalled();
  expect(result.current.editorRevealRequest).toBeNull();

  current = true;
  await act(async () => {
    expect(await result.current.navigateToLocation("Target.java",
      { kind: "point", point: { lineNumber: 1, column: 1 } }, () => current)).toBe(true);
  });
  expect(store.getState().activeFilePath).toBe("Target.java");
  expect(store.getState().contents["Draft.java"]).toBe("unsaved");
  expect(store.getState().tabs).toContainEqual(expect.objectContaining({ filePath: "Draft.java", isDirty: true }));
  expect(tree.selectFile).toHaveBeenCalledWith("Target.java");
  expect(result.current.editorRevealRequest?.filePath).toBe("Target.java");
});
