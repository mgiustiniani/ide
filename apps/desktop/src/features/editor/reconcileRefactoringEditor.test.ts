import type { EditorDiskStatus } from "@ide/contracts";
import type { EditorPort } from "@ide/web-core";
import { createEditorStore, EditorViewModel } from "@ide/web-core";
import { describe, expect, it, vi } from "vitest";
import { DesktopEditorController } from "./useDesktopEditorController";
import { reconcileRefactoringEditor } from "./reconcileRefactoringEditor";

async function harness() {
  const store = createEditorStore();
  const port: EditorPort = {
    loadContent: vi.fn(async (filePath) => ({
      filePath,
      content: "before",
      language: "java" as const,
    })),
    getOpenFiles: vi.fn(async () => []),
    closeFile: vi.fn(() => []),
    saveContent: vi.fn(async () => []),
    inspectContent: vi.fn(async (filePath) => ({
      filePath,
      content: "actual saved contents",
      language: "java" as const,
      revision: "revision",
      changedSinceRead: true,
    })),
    inspectDiskStatus: vi.fn(async (_context, filePath): Promise<EditorDiskStatus | null> => ({
      filePath, status: "missing",
    })),
    acceptDiskSnapshot: vi.fn(),
  };
  const editor = new EditorViewModel(store.getState, port);
  await editor.openFile("src/A.java");
  const documents = {
    queueChange: vi.fn(),
    flush: vi.fn(async (): Promise<void> => undefined),
    notifySaved: vi.fn(async (): Promise<void> => undefined),
    closeDocument: vi.fn(async (): Promise<void> => undefined),
    activate: vi.fn(async (): Promise<void> => undefined),
  };
  const fileTree = {
    loadRoot: vi.fn(async () => undefined),
    refreshDirectory: vi.fn(async () => undefined),
    selectedFilePath: "src/A.java" as string | null,
    selectFile: vi.fn((path: string | null) => {
      fileTree.selectedFilePath = path;
    }),
  };
  const navigation = new DesktopEditorController({
    editorViewModel: editor,
    fileTreeViewModel: {
      ...fileTree,
      createFile: vi.fn(),
      createFolder: vi.fn(),
      subscribeToFileSelection: () => () => {},
    },
    getEditorState: store.getState,
    getWorkspaceContext: () => ({
      workspaceId: "one",
      generation: 1,
      isSwitching: false,
      isMetadataLoading: false,
    }),
    clearFileTreeSelection: vi.fn(),
    resetEditorBuffers: vi.fn(),
  });
  await navigation.openPath("src/A.java");
  const release = editor.beginExternalWrite();
  const refreshProjectModel = vi.fn(async () => undefined);
  return {
    store,
    port,
    release,
    navigation,
    dependencies: {
      editor, navigation, documents, fileTree, refreshProjectModel,
      getDiskContext: () => ({ workspaceId: "one", generation: 1 }),
    },
  };
}

const changes = [{ path: "src/A.java", change: "edit" as const, primary: true }];
const deleted = [{ path: "src/A.java", change: "delete" as const, primary: true }];

describe("post-refactoring editor reconciliation", () => {
  it("closes a clean tab after a reviewed deletion and a confirmed missing file", async () => {
    const h = await harness();
    const closed = vi.spyOn(h.navigation, "fileClosed");
    const message = await reconcileRefactoringEditor(h.dependencies, deleted, () => true);
    expect(message).toBeUndefined();
    expect(h.port.inspectDiskStatus).toHaveBeenCalledWith(
      { workspaceId: "one", generation: 1 }, "src/A.java",
    );
    expect(h.store.getState().tabs).toHaveLength(0);
    expect(h.port.closeFile).toHaveBeenCalledWith("src/A.java");
    expect(h.dependencies.documents.closeDocument).toHaveBeenCalledWith("src/A.java");
    expect(closed).toHaveBeenCalledWith("src/A.java");
    expect(h.dependencies.fileTree.selectedFilePath).toBeNull();
    expect(h.dependencies.fileTree.loadRoot).toHaveBeenCalledOnce();
    expect(h.port.inspectContent).not.toHaveBeenCalled();
    expect(h.port.saveContent).not.toHaveBeenCalled();
    h.release();
  });

  it.each(["changed", "unchanged", "unavailable", null] as const)(
    "retains the saved buffer when deletion inspection returns %s",
    async (status) => {
      const h = await harness();
      vi.mocked(h.port.inspectDiskStatus!).mockResolvedValueOnce(
        status ? { filePath: "src/A.java", status } : null,
      );
      const warning = await reconcileRefactoringEditor(h.dependencies, deleted, () => true);
      expect(warning).toContain("The open buffer for src/A.java was retained.");
      expect(h.store.getState().contents["src/A.java"]).toBe("before");
      expect(h.port.inspectContent).not.toHaveBeenCalled();
      expect(h.port.closeFile).not.toHaveBeenCalled();
      expect(h.dependencies.documents.closeDocument).not.toHaveBeenCalled();
      expect(h.dependencies.fileTree.loadRoot).toHaveBeenCalledOnce();
      h.release();
    },
  );

  it("preserves dirty source even when the provider reports deletion", async () => {
    const h = await harness();
    h.store.getState().editContent("src/A.java", "unsaved draft");
    const warning = await reconcileRefactoringEditor(h.dependencies, deleted, () => true);
    expect(warning).toContain("was retained");
    expect(h.store.getState().contents["src/A.java"]).toBe("unsaved draft");
    expect(h.port.inspectDiskStatus).not.toHaveBeenCalled();
    expect(h.port.closeFile).not.toHaveBeenCalled();
    h.release();
  });

  it("preserves a replacement tab while deletion inspection is pending", async () => {
    const h = await harness();
    let finish!: (status: EditorDiskStatus) => void;
    vi.mocked(h.port.inspectDiskStatus!).mockImplementationOnce(() => new Promise((resolve) => {
      finish = resolve;
    }));
    const pending = reconcileRefactoringEditor(h.dependencies, deleted, () => true);
    const state = h.store.getState();
    state.closeFile("src/A.java");
    state.openFile({ filePath: "src/A.java", name: "A.java", language: "java", openedAt: 2 });
    h.store.getState().setContent("src/A.java", "before");
    finish({ filePath: "src/A.java", status: "missing" });
    expect(await pending).toContain("was retained");
    expect(h.store.getState().contents["src/A.java"]).toBe("before");
    expect(h.port.closeFile).not.toHaveBeenCalled();
    expect(h.dependencies.documents.closeDocument).not.toHaveBeenCalled();
    h.release();
  });

  it("refuses a late missing-file observation after the workspace retires", async () => {
    const h = await harness();
    let current = true;
    vi.mocked(h.port.inspectDiskStatus!).mockImplementationOnce(async (_context, filePath) => {
      current = false;
      return { filePath, status: "missing" };
    });
    await reconcileRefactoringEditor(h.dependencies, deleted, () => current);
    expect(h.port.closeFile).not.toHaveBeenCalled();
    expect(h.dependencies.documents.closeDocument).not.toHaveBeenCalled();
    expect(h.dependencies.fileTree.loadRoot).not.toHaveBeenCalled();
    h.release();
  });

  it("preserves a newer explorer selection and stops when the language close retires the workspace", async () => {
    const h = await harness();
    let current = true;
    vi.mocked(h.port.inspectDiskStatus!).mockImplementationOnce(async (_context, filePath) => {
      h.dependencies.fileTree.selectedFilePath = "src/Other.java";
      return { filePath, status: "missing" };
    });
    h.dependencies.documents.closeDocument.mockImplementationOnce(async () => { current = false; });
    await reconcileRefactoringEditor(h.dependencies, deleted, () => current);
    expect(h.store.getState().tabs).toHaveLength(0);
    expect(h.dependencies.fileTree.selectedFilePath).toBe("src/Other.java");
    expect(h.dependencies.fileTree.loadRoot).not.toHaveBeenCalled();
    expect(h.dependencies.refreshProjectModel).not.toHaveBeenCalled();
    h.release();
  });

  it("reloads actual disk text, synchronizes the document and refreshes the affected directories and project view", async () => {
    const h = await harness();
    const message = await reconcileRefactoringEditor(h.dependencies, changes, () => true);
    expect(message).toBeUndefined();
    expect(h.store.getState().contents["src/A.java"]).toBe("actual saved contents");
    expect(h.dependencies.documents.queueChange).toHaveBeenCalledWith(
      "src/A.java",
      "actual saved contents",
    );
    expect(h.dependencies.documents.flush).toHaveBeenCalledWith("src/A.java");
    expect(h.dependencies.documents.notifySaved).toHaveBeenCalledWith("src/A.java");
    expect(h.dependencies.fileTree.loadRoot).toHaveBeenCalledOnce();
    expect(h.dependencies.fileTree.refreshDirectory).toHaveBeenCalledWith(
      "src",
      expect.any(Function),
    );
    expect(h.dependencies.refreshProjectModel).toHaveBeenCalledOnce();
    expect(h.port.saveContent).not.toHaveBeenCalled();
    expect(() => h.dependencies.editor.updateContent("src/A.java", "racing edit")).toThrow(
      "transformation",
    );
    h.release();
  });

  it("keeps the successful disk refresh visible when language synchronization fails", async () => {
    const h = await harness();
    h.dependencies.documents.flush.mockRejectedValueOnce(new Error("language unavailable"));
    const message = await reconcileRefactoringEditor(h.dependencies, changes, () => true);
    expect(message).toContain("language synchronization failed");
    expect(h.store.getState().contents["src/A.java"]).toBe("actual saved contents");
    expect(h.dependencies.documents.notifySaved).not.toHaveBeenCalled();
    expect(h.dependencies.fileTree.loadRoot).toHaveBeenCalledOnce();
    h.release();
  });

  it("moves an open tab and restarts its Java document at the provider-reported destination", async () => {
    const h = await harness();
    vi.mocked(h.port.loadContent).mockResolvedValueOnce({
      filePath: "src/Renamed.java",
      content: "class Renamed {}",
      language: "java",
    });
    const message = await reconcileRefactoringEditor(
      h.dependencies,
      [
        {
          path: "src/Renamed.java",
          previousPath: "src/A.java",
          change: "move",
          primary: true,
        },
      ],
      () => true,
    );

    expect(message).toBeUndefined();
    expect(h.store.getState().activeFilePath).toBe("src/Renamed.java");
    expect(h.navigation.presentation(h.store.getState()).readyActiveFilePath).toBe(
      "src/Renamed.java",
    );
    expect(h.store.getState().contents).toEqual({ "src/Renamed.java": "class Renamed {}" });
    expect(h.dependencies.documents.closeDocument).toHaveBeenCalledWith("src/A.java");
    expect(h.dependencies.fileTree.selectFile).toHaveBeenCalledWith("src/Renamed.java");
    expect(h.dependencies.documents.activate).toHaveBeenCalledWith(
      "src/Renamed.java",
      "class Renamed {}",
    );
    expect(h.dependencies.documents.queueChange).toHaveBeenCalledWith(
      "src/Renamed.java",
      "class Renamed {}",
    );
    expect(h.port.inspectContent).not.toHaveBeenCalled();
    expect(h.port.closeFile).toHaveBeenCalledWith("src/A.java");
    h.release();
  });

  it("stops subsequent collaborators when the workspace changes during document synchronization", async () => {
    const h = await harness();
    let current = true;
    h.dependencies.documents.flush.mockImplementationOnce(async () => {
      current = false;
    });
    await reconcileRefactoringEditor(h.dependencies, changes, () => current);
    expect(h.dependencies.documents.notifySaved).not.toHaveBeenCalled();
    expect(h.dependencies.fileTree.loadRoot).not.toHaveBeenCalled();
    expect(h.dependencies.refreshProjectModel).not.toHaveBeenCalled();
    h.release();
  });

  it("retains a visible language warning for a close failure while the workspace is still current", async () => {
    const h = await harness();
    h.dependencies.documents.closeDocument.mockRejectedValueOnce(new Error("language unavailable"));
    const message = await reconcileRefactoringEditor(h.dependencies, [{ path: "src/Renamed.java", previousPath: "src/A.java", change: "move", primary: true }], () => true);
    expect(message).toContain("language synchronization could not be restarted");
    expect(h.dependencies.refreshProjectModel).toHaveBeenCalledOnce();
    expect(h.store.getState().activeFilePath).toBe("src/Renamed.java");
    h.release();
  });

  it.each(["resolve", "reject"])("does not activate a moved document after its previous close settles %s in a retired workspace", async (outcome) => {
    const h = await harness();
    let current = true;
    let resolve!: () => void, reject!: (error: Error) => void;
    h.dependencies.documents.closeDocument.mockReturnValueOnce(new Promise<void>((done, fail) => { resolve = done; reject = fail; }));
    const refresh = vi.spyOn(h.dependencies.editor, "refreshCleanBuffers");
    const reconciling = reconcileRefactoringEditor(h.dependencies, [{ path: "src/Renamed.java", previousPath: "src/A.java", change: "move", primary: true }], () => current);
    await vi.waitFor(() => expect(h.dependencies.documents.closeDocument).toHaveBeenCalledOnce());
    current = false;
    if (outcome === "resolve") resolve(); else reject(new Error("retired close"));
    await expect(reconciling).resolves.toBeUndefined();
    expect(h.dependencies.documents.activate).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(h.dependencies.documents.queueChange).not.toHaveBeenCalled();
    expect(h.dependencies.documents.notifySaved).not.toHaveBeenCalled();
    expect(h.dependencies.fileTree.loadRoot).not.toHaveBeenCalled();
    expect(h.dependencies.refreshProjectModel).not.toHaveBeenCalled();
    h.release();
  });
  it.each(["resolve", "reject"])("does not refresh later buffers after moved-document activation settles %s in a retired workspace", async (outcome) => {
    const h = await harness();
    let current = true;
    let resolve!: () => void, reject!: (error: Error) => void;
    h.dependencies.documents.activate.mockReturnValueOnce(new Promise<void>((done, fail) => { resolve = done; reject = fail; }));
    const refresh = vi.spyOn(h.dependencies.editor, "refreshCleanBuffers");
    const reconciling = reconcileRefactoringEditor(h.dependencies, [{ path: "src/Renamed.java", previousPath: "src/A.java", change: "move", primary: true }], () => current);
    await vi.waitFor(() => expect(h.dependencies.documents.activate).toHaveBeenCalledOnce());
    current = false;
    if (outcome === "resolve") resolve(); else reject(new Error("retired activation"));
    await expect(reconciling).resolves.toBeUndefined();
    expect(refresh).not.toHaveBeenCalled();
    expect(h.dependencies.documents.queueChange).not.toHaveBeenCalled();
    expect(h.dependencies.documents.notifySaved).not.toHaveBeenCalled();
    expect(h.dependencies.fileTree.loadRoot).not.toHaveBeenCalled();
    expect(h.dependencies.refreshProjectModel).not.toHaveBeenCalled();
    h.release();
  });

  it("refuses invalid provider paths without inspecting files or updating views", async () => {
    const h = await harness();
    const message = await reconcileRefactoringEditor(
      h.dependencies,
      [{ ...changes[0], path: "../outside.java" }],
      () => true,
    );
    expect(message).toContain("invalid file paths");
    expect(h.port.inspectContent).not.toHaveBeenCalled();
    expect(h.dependencies.fileTree.loadRoot).not.toHaveBeenCalled();
    h.release();
  });
});
