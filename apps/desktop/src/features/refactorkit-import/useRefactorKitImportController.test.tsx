import type {
  ApplyRefactorKitPlanResult,
  FileNode,
  PreviewExternalJavaImportRequest,
  RefactorKitCapabilities,
  RefactorKitPatchPlan,
} from "@ide/contracts";
import type { ClipboardPort, RefactorKitPort } from "@ide/web-core";
import { createFileTreeStore } from "@ide/web-core/state/file-tree-store";
import { createEditorStore } from "@ide/web-core/state/editor-store";
import { FileTreeViewModel } from "@ide/web-core/view-models/file-tree-view-model";
import { EditorViewModel } from "@ide/web-core/view-models/editor-view-model";
import type { FileTreePort } from "@ide/web-core/ports/file-tree-port";
import type { EditorPort } from "@ide/web-core/ports/editor-port";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopEditorController } from "../editor/useDesktopEditorController";
import {
  REFACTOR_KIT_IMPORT_UNAVAILABLE,
  useRefactorKitImportController,
} from "./useRefactorKitImportController";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

const folder = (path: string): FileNode => ({
  id: path,
  name: path.split("/").pop() ?? path,
  path,
  type: "folder",
  children: [],
});

const file = (path: string): FileNode => ({
  id: path,
  name: path.split("/").pop() ?? path,
  path,
  type: "file",
});

const capabilities: RefactorKitCapabilities = {
  api: "RefactorKit",
  apiVersion: "0.3",
  provider: "refactorkit",
  providerVersion: "0.3.0",
  javaImportExternalClass: {
    supported: true,
    targetDirectory: true,
    preview: true,
    apply: true,
    rollback: true,
    stability: "preview",
  },
};

function planFor(
  request: PreviewExternalJavaImportRequest,
  overrides: Partial<RefactorKitPatchPlan> = {},
): RefactorKitPatchPlan {
  return {
    planId: `plan-${request.requestId}`,
    status: "ready",
    summary: "Create Imported.java",
    confidence: 0.98,
    riskLevel: "low",
    evidence: [],
    affectedFiles: [
      { change: "create", path: `${request.targetDirectory}/Imported.java`, primary: true },
    ],
    placement: { packageName: null, sourceRoot: null, moduleName: null },
    packageChanges: [],
    renderedDiff: "reviewed diff",
    structuredDiff: [],
    warnings: [],
    diagnosticsAfterPreview: [],
    provenance: {
      sourceKind: "clipboard",
      sourceUrl: null,
      detectedLicense: null,
      licensePolicy: "warn",
      notices: [],
    },
    unresolvedDependencies: [],
    conflicts: [],
    refusalReasons: [],
    applyEligibility: { eligible: true, blockers: [] },
    staleness: { stale: false, reasons: [] },
    provider: "refactorkit",
    providerVersion: "0.3.0",
    workspaceId: request.workspaceId,
    workspaceGeneration: request.workspaceGeneration,
    selectionGeneration: request.selectionGeneration,
    requestId: request.requestId,
    ...overrides,
  };
}

function resultFor(
  patchPlan: RefactorKitPatchPlan,
  overrides: Partial<ApplyRefactorKitPlanResult> = {},
): ApplyRefactorKitPlanResult {
  return {
    transactionId: "tx-import-1",
    planId: patchPlan.planId,
    changedFiles: patchPlan.affectedFiles,
    primaryFile: patchPlan.affectedFiles.find((changed) => changed.primary)?.path ?? null,
    diagnostics: [],
    provider: "refactorkit",
    providerVersion: "0.3.0",
    ...overrides,
  };
}

function createHarness(source = "private clipboard Java source") {
  const order: string[] = [];
  const readText = vi.fn(async () => {
    order.push("clipboard");
    return source;
  });
  const getCapabilities = vi.fn(async () => {
    order.push("capability");
    return capabilities;
  });
  const previewExternalJavaImport = vi.fn(async (request: PreviewExternalJavaImportRequest) => {
    order.push("preview");
    return planFor(request);
  });
  const applyPlan = vi.fn(async (request: Parameters<RefactorKitPort["applyPlan"]>[0]) => {
    const previewRequest = previewExternalJavaImport.mock.calls
      .map(([candidate]) => candidate)
      .find((candidate) => `plan-${candidate.requestId}` === request.planId);
    if (!previewRequest) throw new Error("missing preview fixture");
    return resultFor(planFor(previewRequest));
  });
  const discardPlan = vi.fn(async (request: Parameters<RefactorKitPort["discardPlan"]>[0]) => ({
    planId: request.planId,
    discarded: true,
  }));
  const rollbackTransaction = vi.fn<RefactorKitPort["rollbackTransaction"]>(async (request) => ({
    transactionId: request.transactionId,
    rolledBack: true,
    changedFiles: [{ change: "delete" as const, path: "src/main/java/Imported.java", primary: false }],
    diagnostics: [],
  }));
  const refactorKit = {
    getCapabilities,
    previewExternalJavaImport,
    applyPlan,
    discardPlan,
    rollbackTransaction,
  } as unknown as RefactorKitPort;
  const clipboard: ClipboardPort = { readText };
  const refreshDirectory = vi.fn(async (_path: string, _isCurrent?: () => boolean): Promise<void> => undefined);
  const loadRoot = vi.fn(async (_isCurrent?: () => boolean): Promise<void> => undefined);
  const openResultFile = vi.fn(async (_node: FileNode, _isCurrent?: () => boolean): Promise<void> => undefined);
  const releaseWrite = vi.fn();
  const beginWorkspaceWrite = vi.fn<() => () => void>(() => releaseWrite);
  const reconcileRollback = vi.fn(async (_changes: readonly unknown[], _isCurrent: () => boolean) => undefined as string | undefined);

  return {
    source,
    order,
    clipboard,
    refactorKit,
    readText,
    getCapabilities,
    previewExternalJavaImport,
    applyPlan,
    discardPlan,
    rollbackTransaction,
    refreshDirectory,
    loadRoot,
    openResultFile,
    beginWorkspaceWrite,
    releaseWrite,
    reconcileRollback,
  };
}

function renderController(
  harness: ReturnType<typeof createHarness>,
  workspaceId = "workspace-one",
  getWorkspaceGeneration?: () => number,
) {
  return renderHook(
    ({ currentWorkspaceId }) =>
      useRefactorKitImportController({
        clipboard: harness.clipboard,
        refactorKit: harness.refactorKit,
        fileTree: {
          refreshDirectory: harness.refreshDirectory,
          loadRoot: harness.loadRoot,
        },
        workspaceId: currentWorkspaceId,
        getWorkspaceGeneration,
        openResultFile: harness.openResultFile,
        beginWorkspaceWrite: harness.beginWorkspaceWrite,
        reconcileRollback: harness.reconcileRollback,
      }),
    { initialProps: { currentWorkspaceId: workspaceId as string | null } },
  );
}

async function previewReady(
  controller: ReturnType<typeof renderController>,
  target = folder("src/main/java"),
) {
  let pending!: Promise<void>;
  act(() => {
    pending = controller.result.current.previewFromClipboard(target);
  });
  expect(controller.result.current.dialog).toMatchObject({
    status: "loading",
    targetDirectory: target.path,
  });
  await act(async () => pending);
  expect(controller.result.current.dialog).toMatchObject({ status: "preview" });
  return controller.result.current.dialog!.plan!;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useRefactorKitImportController", () => {
  it("refuses import Apply while a real editor buffer has unsaved changes", async () => {
    const harness = createHarness();
    const store = createEditorStore();
    const editor = new EditorViewModel(store.getState, {
      loadContent: vi.fn(), saveContent: vi.fn(), getOpenFiles: vi.fn(), closeFile: vi.fn(() => []),
    });
    harness.beginWorkspaceWrite.mockImplementation(() => editor.beginExternalWrite());
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    store.getState().openFile({ filePath: "src/Main.java", name: "Main.java", language: "java", openedAt: 1 });
    store.getState().setContent("src/Main.java", "saved");
    store.getState().acknowledgeSavedContent("src/Main.java", "saved", store.getState().bufferLifetimes.get("src/Main.java")!);
    editor.updateContent("src/Main.java", "unsaved draft");

    await act(() => controller.result.current.applyDisplayedPlan(plan));

    expect(harness.applyPlan).not.toHaveBeenCalled();
    expect(store.getState().contents["src/Main.java"]).toBe("unsaved draft");
    expect(controller.result.current.dialog).toMatchObject({ status: "preview", message: expect.stringContaining("Save all editor buffers") });
    editor.updateContent("src/Main.java", "saved");
    await act(() => controller.result.current.applyDisplayedPlan(plan));
    expect(harness.applyPlan).toHaveBeenCalledOnce();
    expect(controller.result.current.dialog?.status).toBe("applied");
  });

  it("holds the editor write lease until the admitted Apply settles", async () => {
    const harness = createHarness();
    const pending = deferred<ApplyRefactorKitPlanResult>();
    harness.applyPlan.mockReturnValueOnce(pending.promise);
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    let apply!: Promise<void>;
    act(() => { apply = controller.result.current.applyDisplayedPlan(plan); });
    expect(harness.beginWorkspaceWrite).toHaveBeenCalledOnce();
    expect(harness.releaseWrite).not.toHaveBeenCalled();
    pending.resolve(resultFor(plan));
    await act(async () => apply);
    expect(harness.releaseWrite).toHaveBeenCalledOnce();
    expect(controller.result.current.dialog?.status).toBe("applied");
  });

  it("blocks real editor edits until an admitted Apply returns", async () => {
    const harness = createHarness();
    const pending = deferred<ApplyRefactorKitPlanResult>();
    harness.applyPlan.mockReturnValueOnce(pending.promise);
    const store = createEditorStore();
    const editor = new EditorViewModel(store.getState, {
      loadContent: vi.fn(), saveContent: vi.fn(), getOpenFiles: vi.fn(), closeFile: vi.fn(() => []),
    });
    store.getState().openFile({ filePath: "src/Main.java", name: "Main.java", language: "java", openedAt: 1 });
    store.getState().setContent("src/Main.java", "saved");
    store.getState().acknowledgeSavedContent("src/Main.java", "saved", store.getState().bufferLifetimes.get("src/Main.java")!);
    harness.beginWorkspaceWrite.mockImplementation(() => editor.beginExternalWrite());
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    let apply!: Promise<void>;
    act(() => { apply = controller.result.current.applyDisplayedPlan(plan); });
    expect(() => editor.updateContent("src/Main.java", "draft")).toThrow("transformation is still running");
    expect(store.getState().contents["src/Main.java"]).toBe("saved");
    pending.resolve(resultFor(plan));
    await act(async () => apply);
    editor.updateContent("src/Main.java", "draft");
    expect(store.getState().contents["src/Main.java"]).toBe("draft");
  });

  it("does not send Apply if lease acquisition synchronously retires the review", async () => {
    const harness = createHarness();
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    harness.beginWorkspaceWrite.mockImplementation(() => {
      controller.result.current.cancel();
      return harness.releaseWrite;
    });
    await act(() => controller.result.current.applyDisplayedPlan(plan));
    expect(harness.applyPlan).not.toHaveBeenCalled();
    expect(harness.releaseWrite).toHaveBeenCalledOnce();
    expect(controller.result.current.dialog).toBeNull();
  });

  it("releases the editor write lease when Apply fails", async () => {
    const harness = createHarness();
    harness.applyPlan.mockRejectedValueOnce(new Error("provider failed"));
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    await act(() => controller.result.current.applyDisplayedPlan(plan));
    expect(harness.releaseWrite).toHaveBeenCalledOnce();
    expect(controller.result.current.dialog?.status).toBe("error");
    expect(controller.result.current.applyUncertain).toBe(true);
    expect(controller.result.current.dialog?.message).toContain("could not be confirmed");
  });

  it("undoes only the current imported transaction under an editor write lease", async () => {
    const harness = createHarness();
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    await act(() => controller.result.current.applyDisplayedPlan(plan));
    harness.beginWorkspaceWrite.mockClear();
    harness.releaseWrite.mockClear();
    expect(controller.result.current.dialog?.status).toBe("applied");

    await act(() => controller.result.current.rollbackDisplayedTransaction());

    expect(harness.beginWorkspaceWrite).toHaveBeenCalledOnce();
    expect(harness.rollbackTransaction).toHaveBeenCalledWith({
      transactionId: "tx-import-1",
      workspaceId: "workspace-one",
      workspaceGeneration: plan.workspaceGeneration,
      requestId: expect.any(String),
    });
    expect(harness.reconcileRollback).toHaveBeenCalledWith(
      [{ change: "delete", path: "src/main/java/Imported.java", primary: false }],
      expect.any(Function),
    );
    expect(harness.releaseWrite).toHaveBeenCalledOnce();
    expect(controller.result.current.dialog?.status).toBe("rolled-back");
  });

  it("refuses undo before contacting the provider when editor buffers cannot be protected", async () => {
    const harness = createHarness();
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    await act(() => controller.result.current.applyDisplayedPlan(plan));
    harness.beginWorkspaceWrite.mockImplementation(() => { throw new Error("Save all editor buffers first."); });
    await act(() => controller.result.current.rollbackDisplayedTransaction());
    expect(harness.rollbackTransaction).not.toHaveBeenCalled();
    expect(controller.result.current.dialog).toMatchObject({ status: "applied", message: "Save all editor buffers first." });
    act(() => controller.result.current.cancel());
    expect(controller.result.current.canReviewUndo).toBe(true);
    harness.beginWorkspaceWrite.mockImplementation(() => harness.releaseWrite);
    act(() => controller.result.current.reviewUndo());
    expect(controller.result.current.dialog?.status).toBe("applied");
    expect(controller.result.current.dialog?.plan).toBeNull();
    expect(JSON.stringify(controller.result.current.dialog)).not.toContain(harness.source);
    await act(() => controller.result.current.rollbackDisplayedTransaction());
    expect(controller.result.current.dialog?.status).toBe("rolled-back");
  });

  it("preserves a real dirty editor buffer and refuses provider undo", async () => {
    const harness = createHarness();
    const store = createEditorStore();
    const port: EditorPort = {
      loadContent: vi.fn(), saveContent: vi.fn(), getOpenFiles: vi.fn(), closeFile: vi.fn(() => []),
    };
    const editor = new EditorViewModel(store.getState, port);
    harness.beginWorkspaceWrite.mockImplementation(() => editor.beginExternalWrite());
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    await act(() => controller.result.current.applyDisplayedPlan(plan));
    store.getState().openFile({ filePath: "src/main/java/Imported.java", name: "Imported.java", language: "java", openedAt: 1 });
    store.getState().setContent("src/main/java/Imported.java", "saved imported source");
    editor.updateContent("src/main/java/Imported.java", "unsaved draft");
    await act(() => controller.result.current.rollbackDisplayedTransaction());
    expect(harness.rollbackTransaction).not.toHaveBeenCalled();
    expect(store.getState().contents["src/main/java/Imported.java"]).toBe("unsaved draft");
    expect(store.getState().tabs[0].isDirty).toBe(true);
    expect(controller.result.current.dialog?.message).toContain("Save all editor buffers");
  });

  it("reconciles an admitted undo after the dialog is cancelled without restoring it", async () => {
    const harness = createHarness();
    const pendingResult = deferred<Awaited<ReturnType<RefactorKitPort["rollbackTransaction"]>>>();
    harness.rollbackTransaction.mockReturnValueOnce(pendingResult.promise);
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    await act(() => controller.result.current.applyDisplayedPlan(plan));
    harness.releaseWrite.mockClear();
    let undo!: Promise<void>;
    act(() => { undo = controller.result.current.rollbackDisplayedTransaction(); });
    await act(() => controller.result.current.rollbackDisplayedTransaction());
    expect(harness.rollbackTransaction).toHaveBeenCalledOnce();
    act(() => controller.result.current.cancel());
    await act(() => controller.result.current.previewFromClipboard(folder("src/other")));
    expect(harness.previewExternalJavaImport).toHaveBeenCalledTimes(1);
    pendingResult.resolve({ transactionId: "tx-import-1", rolledBack: true,
      changedFiles: [{ change: "delete", path: "src/main/java/Imported.java", primary: false }], diagnostics: [] });
    await act(async () => undo);
    expect(controller.result.current.dialog).toBeNull();
    expect(harness.reconcileRollback).toHaveBeenCalledOnce();
    expect(harness.releaseWrite).toHaveBeenCalledOnce();
    expect(controller.result.current.canReviewUndo).toBe(false);
  });

  it("refuses an Undo callback retained from a dialog that has already closed", async () => {
    const harness = createHarness();
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    await act(() => controller.result.current.applyDisplayedPlan(plan));
    const oldUndo = controller.result.current.rollbackDisplayedTransaction;
    act(() => controller.result.current.cancel());
    await act(() => oldUndo());
    expect(harness.rollbackTransaction).not.toHaveBeenCalled();
    expect(controller.result.current.dialog).toBeNull();
    expect(controller.result.current.canReviewUndo).toBe(true);
    act(() => controller.result.current.reviewUndo());
    await act(() => oldUndo());
    expect(harness.rollbackTransaction).not.toHaveBeenCalled();
    expect(controller.result.current.dialog?.status).toBe("applied");
  });

  it("refuses an Undo callback retained after the controller unmounts", async () => {
    const harness = createHarness();
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    await act(() => controller.result.current.applyDisplayedPlan(plan));
    harness.beginWorkspaceWrite.mockClear();
    const oldUndo = controller.result.current.rollbackDisplayedTransaction;
    controller.unmount();
    await act(() => oldUndo());
    expect(harness.rollbackTransaction).not.toHaveBeenCalled();
    expect(harness.beginWorkspaceWrite).not.toHaveBeenCalled();
  });

  it("does not reconcile an old undo into a newly activated workspace", async () => {
    const harness = createHarness();
    const pendingResult = deferred<Awaited<ReturnType<RefactorKitPort["rollbackTransaction"]>>>();
    harness.rollbackTransaction.mockReturnValueOnce(pendingResult.promise);
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    await act(() => controller.result.current.applyDisplayedPlan(plan));
    harness.releaseWrite.mockClear();
    let undo!: Promise<void>;
    act(() => { undo = controller.result.current.rollbackDisplayedTransaction(); });
    controller.rerender({ currentWorkspaceId: "workspace-two" });
    await act(() => controller.result.current.previewFromClipboard(folder("src/other")));
    expect(controller.result.current.dialog).toMatchObject({ status: "preview", targetDirectory: "src/other" });
    pendingResult.resolve({ transactionId: "tx-import-1", rolledBack: true, changedFiles: [], diagnostics: [] });
    await act(async () => undo);
    expect(harness.reconcileRollback).not.toHaveBeenCalled();
    expect(controller.result.current.dialog).toMatchObject({ status: "preview", targetDirectory: "src/other" });
    expect(harness.releaseWrite).toHaveBeenCalledOnce();
  });

  it("rejects an old undo result after the same workspace is reactivated", async () => {
    const harness = createHarness();
    const pendingResult = deferred<Awaited<ReturnType<RefactorKitPort["rollbackTransaction"]>>>();
    harness.rollbackTransaction.mockReturnValueOnce(pendingResult.promise);
    let generation = 7;
    const controller = renderController(harness, "workspace-one", () => generation);
    const plan = await previewReady(controller);
    await act(() => controller.result.current.applyDisplayedPlan(plan));
    harness.releaseWrite.mockClear();
    let undo!: Promise<void>;
    act(() => { undo = controller.result.current.rollbackDisplayedTransaction(); });
    generation = 8;
    act(() => controller.result.current.resetWorkspace());
    pendingResult.resolve({ transactionId: "tx-import-1", rolledBack: true, changedFiles: [], diagnostics: [] });
    await act(async () => undo);
    expect(harness.reconcileRollback).not.toHaveBeenCalled();
    expect(controller.result.current.dialog).toBeNull();
    expect(controller.result.current.canReviewUndo).toBe(false);
    expect(harness.releaseWrite).toHaveBeenCalledOnce();
  });

  it("rechecks the review if acquiring the write lease synchronously retires it", async () => {
    const harness = createHarness();
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    await act(() => controller.result.current.applyDisplayedPlan(plan));
    harness.releaseWrite.mockClear();
    harness.beginWorkspaceWrite.mockImplementation(() => {
      controller.result.current.cancel();
      return harness.releaseWrite;
    });
    await act(() => controller.result.current.rollbackDisplayedTransaction());
    expect(harness.rollbackTransaction).not.toHaveBeenCalled();
    expect(harness.releaseWrite).toHaveBeenCalledOnce();
    expect(controller.result.current.dialog).toBeNull();
  });

  it("does not claim undo or offer a retry after an indeterminate provider failure", async () => {
    const harness = createHarness();
    harness.rollbackTransaction.mockRejectedValueOnce(new Error("untrusted provider details"));
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    await act(() => controller.result.current.applyDisplayedPlan(plan));
    harness.releaseWrite.mockClear();
    await act(() => controller.result.current.rollbackDisplayedTransaction());
    expect(controller.result.current.dialog).toMatchObject({ status: "rollback-error" });
    expect(controller.result.current.dialog?.message).toContain("could not be confirmed");
    expect(controller.result.current.undoUncertain).toBe(true);
    expect(controller.result.current.dialog?.message).not.toContain("untrusted provider details");
    await act(() => controller.result.current.rollbackDisplayedTransaction());
    expect(harness.rollbackTransaction).toHaveBeenCalledOnce();
    expect(harness.releaseWrite).toHaveBeenCalledOnce();
    await act(() => controller.result.current.previewFromClipboard(folder("src/other")));
    expect(controller.result.current.undoUncertain).toBe(true);
    act(() => controller.result.current.dismissUndoWarning());
    expect(controller.result.current.undoUncertain).toBe(false);
  });

  it("keeps the transaction available when the provider explicitly refuses undo", async () => {
    const harness = createHarness();
    harness.rollbackTransaction.mockResolvedValueOnce({
      transactionId: "tx-import-1", rolledBack: false, changedFiles: [],
      diagnostics: [{ severity: "warning", code: "rollback.conflict", message: "Resolve the conflicting changes before retrying." }],
    });
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    await act(() => controller.result.current.applyDisplayedPlan(plan));
    await act(() => controller.result.current.rollbackDisplayedTransaction());
    expect(controller.result.current.dialog?.status).toBe("rollback-refused");
    expect(controller.result.current.dialog?.message).toContain("Resolve the conflicting changes");
    expect(harness.reconcileRollback).not.toHaveBeenCalled();
    await act(() => controller.result.current.rollbackDisplayedTransaction());
    expect(harness.rollbackTransaction).toHaveBeenCalledTimes(2);
    expect(controller.result.current.dialog?.status).toBe("rolled-back");
  });
  it("maps capability unavailability before clipboard access at the desktop boundary", async () => {
    const harness = createHarness();
    harness.getCapabilities.mockResolvedValueOnce({
      ...capabilities,
      javaImportExternalClass: { ...capabilities.javaImportExternalClass, preview: false },
    });
    const controller = renderController(harness);

    await act(() => controller.result.current.previewFromClipboard(folder("src")));

    expect(controller.result.current.dialog).toEqual(
      expect.objectContaining({
        status: "unavailable",
        message: REFACTOR_KIT_IMPORT_UNAVAILABLE,
        plan: null,
      }),
    );
    expect(harness.getCapabilities).toHaveBeenCalledOnce();
    expect(harness.readText).not.toHaveBeenCalled();
    expect(harness.previewExternalJavaImport).not.toHaveBeenCalled();
    expect(JSON.stringify(controller.result.current.dialog)).not.toContain(harness.source);
  });

  it("reports a failed preview request without claiming that the provider needs an update", async () => {
    const harness = createHarness();
    harness.previewExternalJavaImport.mockRejectedValueOnce(new Error("private provider details"));
    const controller = renderController(harness);
    await act(() => controller.result.current.previewFromClipboard(folder("src")));
    expect(controller.result.current.dialog).toMatchObject({
      status: "unavailable",
      message: "The clipboard or RefactorKit request failed. Check both and try again.",
    });
    expect(JSON.stringify(controller.result.current.dialog)).not.toContain("private provider details");
    expect(harness.applyPlan).not.toHaveBeenCalled();
  });

  it("previews and applies only the displayed plan with source-free approval", async () => {
    const harness = createHarness();
    const refresh = deferred<void>();
    harness.refreshDirectory.mockReturnValueOnce(refresh.promise);
    const controller = renderController(harness);
    const displayedPlan = await previewReady(controller);

    expect(harness.order).toEqual(["capability", "clipboard", "preview"]);
    expect(harness.previewExternalJavaImport).toHaveBeenCalledWith(
      expect.objectContaining({
        code: harness.source,
        targetDirectory: "src/main/java",
        workspaceId: "workspace-one",
        sourceKind: "clipboard",
      }),
    );
    expect(controller.result.current.dialog).not.toHaveProperty("code");

    await act(() =>
      controller.result.current.applyDisplayedPlan({ ...displayedPlan, planId: "stale-plan" }),
    );
    expect(harness.applyPlan).not.toHaveBeenCalled();
    expect(controller.result.current.dialog?.status).toBe("preview");

    let applying!: Promise<void>;
    act(() => {
      applying = controller.result.current.applyDisplayedPlan(displayedPlan);
    });
    expect(controller.result.current.dialog?.status).toBe("applying");
    await waitFor(() => expect(controller.result.current.dialog?.status).toBe("applied"));
    expect(controller.result.current.successMessage).toContain("tx-import-1");

    const applyRequest = harness.applyPlan.mock.calls[0][0];
    expect(applyRequest).toEqual({
      planId: displayedPlan.planId,
      workspaceId: "workspace-one",
      workspaceGeneration: displayedPlan.workspaceGeneration,
      selectionGeneration: 1,
      requestId: displayedPlan.requestId,
      approval: {
        approvalId: `desktop-approval-${displayedPlan.requestId}`,
        approvedPlanId: displayedPlan.planId,
        approvedAt: expect.any(String),
      },
    });
    expect(applyRequest).not.toHaveProperty("code");
    expect(applyRequest).not.toHaveProperty("targetDirectory");
    expect(JSON.stringify(applyRequest)).not.toContain(harness.source);

    refresh.resolve();
    await act(async () => applying);
    expect(harness.openResultFile).toHaveBeenCalledWith(
      expect.objectContaining({ path: "src/main/java/Imported.java", type: "file" }),
      expect.any(Function),
    );
    expect(harness.discardPlan).not.toHaveBeenCalled();
  });

  it("cancels synchronously and discards the retained plan with exact source-free tokens", async () => {
    const harness = createHarness();
    const controller = renderController(harness);
    const displayedPlan = await previewReady(controller, folder("src"));

    act(() => controller.result.current.cancel());
    act(() => controller.result.current.cancel());

    expect(controller.result.current.dialog).toBeNull();
    expect(harness.discardPlan).toHaveBeenCalledOnce();
    const discardRequest = harness.discardPlan.mock.calls[0][0];
    expect(discardRequest).toEqual({
      planId: displayedPlan.planId,
      workspaceId: displayedPlan.workspaceId,
      workspaceGeneration: displayedPlan.workspaceGeneration,
      selectionGeneration: displayedPlan.selectionGeneration,
      requestId: displayedPlan.requestId,
    });
    expect(Object.keys(discardRequest).sort()).toEqual([
      "planId",
      "requestId",
      "selectionGeneration",
      "workspaceGeneration",
      "workspaceId",
    ]);
    expect(JSON.stringify(discardRequest)).not.toContain(harness.source);
    expect(harness.applyPlan).not.toHaveBeenCalled();
  });

  it("ignores a late preview after selection changes and discards its backend plan", async () => {
    const harness = createHarness();
    const backend = deferred<RefactorKitPatchPlan>();
    harness.previewExternalJavaImport.mockImplementationOnce(() => backend.promise);
    const controller = renderController(harness);

    let preview!: Promise<void>;
    act(() => {
      preview = controller.result.current.previewFromClipboard(folder("src"));
    });
    await waitFor(() => expect(harness.previewExternalJavaImport).toHaveBeenCalledOnce());
    const request = harness.previewExternalJavaImport.mock.calls[0][0];

    act(() => controller.result.current.selectDirectory(folder("lib")));
    expect(controller.result.current.selectedDirectoryPath).toBe("lib");
    expect(controller.result.current.dialog).toBeNull();

    backend.resolve(planFor(request));
    await act(async () => preview);

    expect(controller.result.current.dialog).toBeNull();
    expect(harness.discardPlan).toHaveBeenCalledWith({
      planId: `plan-${request.requestId}`,
      workspaceId: request.workspaceId,
      workspaceGeneration: request.workspaceGeneration,
      selectionGeneration: request.selectionGeneration,
      requestId: request.requestId,
    });
    expect(harness.applyPlan).not.toHaveBeenCalled();
  });

  it("starts native-valid, advances workspace generation monotonically, and suppresses stale completion", async () => {
    const harness = createHarness();
    const oldBackend = deferred<RefactorKitPatchPlan>();
    harness.previewExternalJavaImport.mockImplementationOnce(() => oldBackend.promise);
    const controller = renderController(harness);

    let oldPreview!: Promise<void>;
    act(() => {
      oldPreview = controller.result.current.previewFromClipboard(folder("src"));
    });
    await waitFor(() => expect(harness.previewExternalJavaImport).toHaveBeenCalledOnce());
    const oldRequest = harness.previewExternalJavaImport.mock.calls[0][0];
    expect(Number.isSafeInteger(oldRequest.workspaceGeneration)).toBe(true);
    expect(oldRequest.workspaceGeneration).toBeGreaterThan(0);

    act(() => {
      controller.result.current.resetWorkspace();
      controller.rerender({ currentWorkspaceId: "workspace-two" });
    });
    expect(controller.result.current.selectedDirectoryPath).toBeNull();
    expect(controller.result.current.focusedDirectoryPath).toBeNull();
    expect(controller.result.current.dialog).toBeNull();

    oldBackend.resolve(planFor(oldRequest));
    await act(async () => oldPreview);
    expect(controller.result.current.dialog).toBeNull();
    expect(harness.discardPlan).toHaveBeenCalledWith(
      expect.objectContaining({
        planId: `plan-${oldRequest.requestId}`,
        workspaceGeneration: oldRequest.workspaceGeneration,
        requestId: oldRequest.requestId,
      }),
    );

    await act(() => controller.result.current.previewFromClipboard(folder("next")));
    const nextRequest = harness.previewExternalJavaImport.mock.calls[1][0];
    expect(nextRequest).toMatchObject({
      workspaceId: "workspace-two",
      selectionGeneration: 3,
    });
    expect(nextRequest.workspaceGeneration).toBe(oldRequest.workspaceGeneration + 1);
    expect(nextRequest.requestId).not.toBe(oldRequest.requestId);
    expect(controller.result.current.dialog?.selection).toEqual(
      expect.objectContaining({ requestId: nextRequest.requestId }),
    );
  });

  it("rejects and discards a late preview when the shared workspace generation advances", async () => {
    const harness = createHarness();
    const backend = deferred<RefactorKitPatchPlan>();
    harness.previewExternalJavaImport.mockImplementationOnce(() => backend.promise);
    let workspaceGeneration = 17;
    const controller = renderController(harness, "workspace-one", () => workspaceGeneration);

    let preview!: Promise<void>;
    act(() => {
      preview = controller.result.current.previewFromClipboard(folder("src"));
    });
    await waitFor(() => expect(harness.previewExternalJavaImport).toHaveBeenCalledOnce());
    const request = harness.previewExternalJavaImport.mock.calls[0][0];
    expect(request.workspaceGeneration).toBe(17);

    workspaceGeneration = 18;
    backend.resolve(planFor(request));
    await act(async () => preview);

    expect(controller.result.current.dialog).toBeNull();
    expect(harness.discardPlan).toHaveBeenCalledWith(
      expect.objectContaining({
        planId: `plan-${request.requestId}`,
        workspaceGeneration: 17,
        requestId: request.requestId,
      }),
    );
    expect(harness.applyPlan).not.toHaveBeenCalled();
  });

  it("keeps only the newest operation and request when previews overlap", async () => {
    const harness = createHarness();
    const firstBackend = deferred<RefactorKitPatchPlan>();
    harness.previewExternalJavaImport.mockImplementationOnce(() => firstBackend.promise);
    const controller = renderController(harness);

    let firstPreview!: Promise<void>;
    act(() => {
      firstPreview = controller.result.current.previewFromClipboard(folder("src"));
    });
    await waitFor(() => expect(harness.previewExternalJavaImport).toHaveBeenCalledOnce());
    const firstRequest = harness.previewExternalJavaImport.mock.calls[0][0];

    await act(() => controller.result.current.previewFromClipboard(folder("src")));
    const secondRequest = harness.previewExternalJavaImport.mock.calls[1][0];
    expect(secondRequest.requestId).not.toBe(firstRequest.requestId);
    expect(controller.result.current.dialog).toMatchObject({
      status: "preview",
      plan: { planId: `plan-${secondRequest.requestId}` },
    });

    firstBackend.resolve(planFor(firstRequest));
    await act(async () => firstPreview);

    expect(controller.result.current.dialog).toMatchObject({
      status: "preview",
      selection: { requestId: secondRequest.requestId },
      plan: { planId: `plan-${secondRequest.requestId}` },
    });
    expect(harness.discardPlan).toHaveBeenCalledWith(
      expect.objectContaining({ planId: `plan-${firstRequest.requestId}` }),
    );
  });

  it("maps stale backend request evidence to a non-applicable refusal", async () => {
    const harness = createHarness();
    harness.previewExternalJavaImport.mockImplementationOnce(async (request) =>
      planFor(request, { requestId: "other-request" }),
    );
    const controller = renderController(harness);

    await act(() => controller.result.current.previewFromClipboard(folder("src")));

    expect(controller.result.current.dialog).toMatchObject({
      status: "refused",
      plan: null,
      message: "RefactorKit returned a plan for a stale workspace selection.",
    });
    const stalePlan = planFor(harness.previewExternalJavaImport.mock.calls[0][0]);
    await act(() => controller.result.current.applyDisplayedPlan(stalePlan));
    expect(harness.applyPlan).not.toHaveBeenCalled();
  });

  it("refreshes a late committed apply after cancellation without reopening its review or file", async () => {
    const harness = createHarness();
    const backendApply = deferred<ApplyRefactorKitPlanResult>();
    harness.applyPlan.mockImplementationOnce(() => backendApply.promise);
    const controller = renderController(harness);
    const displayedPlan = await previewReady(controller);

    let applying!: Promise<void>;
    act(() => {
      applying = controller.result.current.applyDisplayedPlan(displayedPlan);
    });
    expect(controller.result.current.dialog?.status).toBe("applying");
    act(() => controller.result.current.cancel());
    expect(controller.result.current.dialog).toBeNull();

    backendApply.resolve(resultFor(displayedPlan));
    await act(async () => applying);

    expect(controller.result.current.dialog).toBeNull();
    expect(controller.result.current.successMessage).toContain("tx-import-1");
    expect(controller.result.current.canReviewUndo).toBe(true);
    expect(harness.refreshDirectory).toHaveBeenCalledWith("src/main/java", expect.any(Function));
    expect(harness.loadRoot).not.toHaveBeenCalled();
    expect(harness.openResultFile).not.toHaveBeenCalled();
    act(() => controller.result.current.reviewUndo());
    await act(() => controller.result.current.rollbackDisplayedTransaction());
    expect(harness.rollbackTransaction).toHaveBeenCalledWith(expect.objectContaining({ transactionId: "tx-import-1" }));
  });

  it("keeps an uncertain Apply visible after the review was closed", async () => {
    const harness = createHarness();
    const backendApply = deferred<ApplyRefactorKitPlanResult>();
    harness.applyPlan.mockReturnValueOnce(backendApply.promise);
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    let applying!: Promise<void>;
    act(() => { applying = controller.result.current.applyDisplayedPlan(plan); });
    act(() => controller.result.current.cancel());
    backendApply.reject(new Error("private provider failure"));
    await act(async () => applying);
    expect(controller.result.current.dialog).toBeNull();
    expect(controller.result.current.applyUncertain).toBe(true);
    expect(JSON.stringify(controller.result.current)).not.toContain("private provider failure");
    expect(controller.result.current.canReviewUndo).toBe(false);
    await act(() => controller.result.current.previewFromClipboard(folder("src/other")));
    expect(controller.result.current.applyUncertain).toBe(true);
    act(() => controller.result.current.dismissApplyWarning());
    expect(controller.result.current.applyUncertain).toBe(false);
  });

  it("retains the completed transaction without replacing a newer preview", async () => {
    const harness = createHarness();
    const backendApply = deferred<ApplyRefactorKitPlanResult>();
    harness.applyPlan.mockReturnValueOnce(backendApply.promise);
    const controller = renderController(harness);
    const first = await previewReady(controller);
    let applying!: Promise<void>;
    act(() => { applying = controller.result.current.applyDisplayedPlan(first); });
    act(() => controller.result.current.cancel());
    const second = await previewReady(controller, folder("src/other"));
    backendApply.resolve(resultFor(first));
    await act(async () => applying);
    expect(controller.result.current.dialog?.plan?.planId).toBe(second.planId);
    expect(controller.result.current.canReviewUndo).toBe(true);
    act(() => controller.result.current.cancel());
    act(() => controller.result.current.reviewUndo());
    expect(controller.result.current.dialog?.result?.transactionId).toBe("tx-import-1");
  });

  it("offers Undo only after the retired Apply releases its editor lease", async () => {
    const harness = createHarness();
    const backendApply = deferred<ApplyRefactorKitPlanResult>();
    const refresh = deferred<void>();
    harness.applyPlan.mockReturnValueOnce(backendApply.promise);
    harness.refreshDirectory.mockReturnValueOnce(refresh.promise);
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    let applying!: Promise<void>;
    act(() => { applying = controller.result.current.applyDisplayedPlan(plan); });
    act(() => controller.result.current.cancel());
    backendApply.resolve(resultFor(plan));
    await waitFor(() => expect(harness.refreshDirectory).toHaveBeenCalledOnce());
    expect(controller.result.current.canReviewUndo).toBe(false);
    expect(harness.releaseWrite).not.toHaveBeenCalled();
    refresh.resolve();
    await act(async () => applying);
    expect(harness.releaseWrite).toHaveBeenCalledOnce();
    expect(controller.result.current.canReviewUndo).toBe(true);
  });

  it("does not show an old Apply failure in another workspace activation", async () => {
    const harness = createHarness();
    const backendApply = deferred<ApplyRefactorKitPlanResult>();
    harness.applyPlan.mockReturnValueOnce(backendApply.promise);
    let generation = 1;
    const controller = renderController(harness, "workspace-one", () => generation);
    const plan = await previewReady(controller);
    let applying!: Promise<void>;
    act(() => { applying = controller.result.current.applyDisplayedPlan(plan); });
    act(() => controller.result.current.cancel());
    generation = 2;
    act(() => controller.result.current.resetWorkspace());
    backendApply.reject(new Error("old workspace failure"));
    await act(async () => applying);
    expect(controller.result.current.applyUncertain).toBe(false);
    expect(harness.refreshDirectory).not.toHaveBeenCalled();
  });

  it("does not replace a newer transaction when an older retired Apply returns last", async () => {
    const harness = createHarness();
    const backendApply = deferred<ApplyRefactorKitPlanResult>();
    harness.applyPlan.mockReturnValueOnce(backendApply.promise);
    const controller = renderController(harness);
    const first = await previewReady(controller);
    let applying!: Promise<void>;
    act(() => { applying = controller.result.current.applyDisplayedPlan(first); });
    act(() => controller.result.current.cancel());
    const second = await previewReady(controller, folder("src/other"));
    harness.applyPlan.mockResolvedValueOnce(resultFor(second, { transactionId: "tx-new" }));
    await act(() => controller.result.current.applyDisplayedPlan(second));
    backendApply.resolve(resultFor(first, { transactionId: "tx-old" }));
    await act(async () => applying);
    expect(controller.result.current.dialog?.result?.transactionId).toBe("tx-new");
    await act(() => controller.result.current.rollbackDisplayedTransaction());
    expect(harness.rollbackTransaction).toHaveBeenCalledWith(expect.objectContaining({ transactionId: "tx-new" }));
  });

  it("preserves a newer transaction and warns if an older Apply fails late", async () => {
    const harness = createHarness();
    const backendApply = deferred<ApplyRefactorKitPlanResult>();
    harness.applyPlan.mockReturnValueOnce(backendApply.promise);
    const controller = renderController(harness);
    const first = await previewReady(controller);
    let applying!: Promise<void>;
    act(() => { applying = controller.result.current.applyDisplayedPlan(first); });
    act(() => controller.result.current.cancel());
    const second = await previewReady(controller, folder("src/other"));
    harness.applyPlan.mockResolvedValueOnce(resultFor(second, { transactionId: "tx-new" }));
    await act(() => controller.result.current.applyDisplayedPlan(second));
    backendApply.reject(new Error("lost old response"));
    await act(async () => applying);
    expect(controller.result.current.applyUncertain).toBe(true);
    expect(controller.result.current.dialog?.result?.transactionId).toBe("tx-new");
    await act(() => controller.result.current.rollbackDisplayedTransaction());
    expect(harness.rollbackTransaction).toHaveBeenCalledWith(expect.objectContaining({ transactionId: "tx-new" }));
  });

  it("does not refresh a late committed apply after cancellation and workspace reactivation", async () => {
    const harness = createHarness();
    const backendApply = deferred<ApplyRefactorKitPlanResult>();
    harness.applyPlan.mockImplementationOnce(() => backendApply.promise);
    let generation = 1;
    const controller = renderController(harness, "workspace-one", () => generation);
    const displayedPlan = await previewReady(controller);
    let applying!: Promise<void>;
    act(() => { applying = controller.result.current.applyDisplayedPlan(displayedPlan); });
    act(() => controller.result.current.cancel());
    generation = 3;
    backendApply.resolve(resultFor(displayedPlan));
    await act(async () => applying);
    expect(harness.refreshDirectory).not.toHaveBeenCalled();
    expect(harness.loadRoot).not.toHaveBeenCalled();
    expect(harness.openResultFile).not.toHaveBeenCalled();
    expect(controller.result.current.dialog).toBeNull();
  });

  it("does not reconcile a late committed apply after controller unmount", async () => {
    const harness = createHarness();
    const backendApply = deferred<ApplyRefactorKitPlanResult>();
    harness.applyPlan.mockImplementationOnce(() => backendApply.promise);
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    let applying!: Promise<void>;
    act(() => { applying = controller.result.current.applyDisplayedPlan(plan); });
    controller.unmount();
    backendApply.resolve(resultFor(plan));
    await act(async () => applying);
    expect(harness.refreshDirectory).not.toHaveBeenCalled();
    expect(harness.loadRoot).not.toHaveBeenCalled();
    expect(harness.openResultFile).not.toHaveBeenCalled();
  });

  it("reconciles an apply retired by selecting another folder without opening the result", async () => {
    const harness = createHarness();
    const backendApply = deferred<ApplyRefactorKitPlanResult>();
    harness.applyPlan.mockImplementationOnce(() => backendApply.promise);
    const store = createFileTreeStore();
    const port: FileTreePort = {
      getRoot: async () => [], getChildren: async () => [file("src/main/java/Imported.java")],
      createFile: async () => [], createFolder: async () => [],
      delete: async () => [], rename: async () => [], onFileSelect: () => () => undefined,
    };
    const tree = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([{ ...folder("src"), children: [
      { ...folder("src/main"), children: [folder("src/main/java")] },
    ] }, folder("other")]);
    harness.refreshDirectory.mockImplementation((path, current) => tree.refreshDirectory(path, current));
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    let applying!: Promise<void>;
    act(() => { applying = controller.result.current.applyDisplayedPlan(plan); });
    act(() => controller.result.current.selectDirectory(folder("other")));
    backendApply.resolve(resultFor(plan));
    await act(async () => applying);
    expect(store.getState().rootNodes[0].children?.[0].children?.[0].children)
      .toEqual([file("src/main/java/Imported.java")]);
    expect(controller.result.current.selectedDirectoryPath).toBe("other");
    expect(controller.result.current.dialog).toBeNull();
    expect(controller.result.current.canReviewUndo).toBe(true);
    expect(harness.openResultFile).not.toHaveBeenCalled();
  });

  it("does not publish a retired apply refresh if the workspace changes during its read", async () => {
    const harness = createHarness();
    const backendApply = deferred<ApplyRefactorKitPlanResult>();
    harness.applyPlan.mockImplementationOnce(() => backendApply.promise);
    const listing = deferred<FileNode[]>();
    const store = createFileTreeStore();
    const port: FileTreePort = {
      getRoot: async () => [], getChildren: () => listing.promise,
      createFile: async () => [], createFolder: async () => [],
      delete: async () => [], rename: async () => [], onFileSelect: () => () => undefined,
    };
    const tree = new FileTreeViewModel(store.getState, port);
    const root = (child: FileNode) => [{ ...folder("src"), children: [
      { ...folder("src/main"), children: [{ ...folder("src/main/java"), children: [child] }] },
    ] }];
    store.getState().setRootNodes(root(file("src/main/java/Old.java")));
    harness.refreshDirectory.mockImplementation((path, current) => tree.refreshDirectory(path, current));
    let generation = 1;
    const controller = renderController(harness, "workspace-one", () => generation);
    const plan = await previewReady(controller);
    let applying!: Promise<void>;
    act(() => { applying = controller.result.current.applyDisplayedPlan(plan); });
    act(() => controller.result.current.cancel());
    backendApply.resolve(resultFor(plan));
    await waitFor(() => expect(harness.refreshDirectory).toHaveBeenCalledOnce());
    generation = 3;
    store.getState().setRootNodes(root(file("src/main/java/Current.java")));
    listing.resolve([file("src/main/java/Imported.java")]);
    await act(async () => applying);
    expect(store.getState().rootNodes[0].children?.[0].children?.[0].children)
      .toEqual([file("src/main/java/Current.java")]);
    expect(harness.openResultFile).not.toHaveBeenCalled();
  });

  it("invalidates on unmount, discards a late plan, and does not continue collaborators", async () => {
    const harness = createHarness();
    const backend = deferred<RefactorKitPatchPlan>();
    harness.previewExternalJavaImport.mockImplementationOnce(() => backend.promise);
    const controller = renderController(harness);

    let preview!: Promise<void>;
    act(() => {
      preview = controller.result.current.previewFromClipboard(folder("src"));
    });
    await waitFor(() => expect(harness.previewExternalJavaImport).toHaveBeenCalledOnce());
    const request = harness.previewExternalJavaImport.mock.calls[0][0];
    controller.unmount();

    backend.resolve(planFor(request));
    await preview;

    expect(harness.discardPlan).toHaveBeenCalledWith(
      expect.objectContaining({
        planId: `plan-${request.requestId}`,
        requestId: request.requestId,
      }),
    );
    expect(harness.applyPlan).not.toHaveBeenCalled();
    expect(harness.refreshDirectory).not.toHaveBeenCalled();
    expect(harness.openResultFile).not.toHaveBeenCalled();
  });

  it("refreshes deduplicated changed parents and root, then opens only the primary result", async () => {
    const harness = createHarness();
    const controller = renderController(harness);
    const displayedPlan = await previewReady(controller);
    harness.applyPlan.mockResolvedValueOnce(
      resultFor(displayedPlan, {
        changedFiles: [
          { change: "create", path: "Root.java", primary: false },
          { change: "edit", path: "src/one/A.java", primary: false },
          { change: "edit", path: "src/one/B.java", primary: true },
          {
            change: "move",
            path: "generated/new/C.java",
            previousPath: "legacy/old/C.java",
            primary: false,
          },
        ],
        primaryFile: null,
      }),
    );

    await act(() => controller.result.current.applyDisplayedPlan(displayedPlan));

    expect(harness.refreshDirectory.mock.calls.map(([path]) => path)).toEqual([
      "src/one",
      "generated/new",
      "legacy/old",
    ]);
    expect(harness.loadRoot).toHaveBeenCalledOnce();
    expect(harness.openResultFile).toHaveBeenCalledOnce();
    expect(harness.openResultFile).toHaveBeenCalledWith({
      id: "src/one/B.java",
      name: "src/one/B.java",
      path: "src/one/B.java",
      type: "file",
    }, expect.any(Function));
  });

  it("falls back to a root refresh when a branch refresh fails", async () => {
    const harness = createHarness();
    harness.refreshDirectory.mockRejectedValueOnce(new Error("tree refresh failed"));
    const controller = renderController(harness);
    const displayedPlan = await previewReady(controller);

    await act(() => controller.result.current.applyDisplayedPlan(displayedPlan));

    expect(harness.refreshDirectory).toHaveBeenCalledWith("src/main/java", expect.any(Function));
    expect(harness.loadRoot).toHaveBeenCalledOnce();
    expect(harness.openResultFile).toHaveBeenCalledWith(
      expect.objectContaining({ path: "src/main/java/Imported.java" }),
      expect.any(Function),
    );
  });

  it("does not open the primary result when the operation becomes stale during refresh", async () => {
    const harness = createHarness();
    const refresh = deferred<void>();
    harness.refreshDirectory.mockReturnValueOnce(refresh.promise);
    const controller = renderController(harness);
    const displayedPlan = await previewReady(controller);

    let applying!: Promise<void>;
    act(() => {
      applying = controller.result.current.applyDisplayedPlan(displayedPlan);
    });
    await waitFor(() => expect(harness.refreshDirectory).toHaveBeenCalledOnce());
    expect(controller.result.current.dialog?.status).toBe("applied");

    act(() => controller.result.current.resetWorkspace());
    refresh.resolve();
    await act(async () => applying);

    expect(controller.result.current.dialog).toBeNull();
    expect(controller.result.current.successMessage).toBeNull();
    expect(harness.openResultFile).not.toHaveBeenCalled();
  });

  it("does not publish an old import refresh into a later workspace tree", async () => {
    const harness = createHarness();
    const store = createFileTreeStore();
    const listing = deferred<FileNode[]>();
    const port: FileTreePort = {
      getRoot: async () => [], getChildren: () => listing.promise,
      createFile: async () => [], createFolder: async () => [],
      delete: async () => [], rename: async () => [], onFileSelect: () => () => undefined,
    };
    const tree = new FileTreeViewModel(store.getState, port);
    const root = (child: FileNode) => [{ ...folder("src"), children: [
      { ...folder("src/main"), children: [{ ...folder("src/main/java"), children: [child] }] },
    ] }];
    store.getState().setRootNodes(root(file("src/main/java/Old.java")));
    harness.refreshDirectory.mockImplementation((path, current) => tree.refreshDirectory(path, current));
    let generation = 17;
    const controller = renderController(harness, "workspace-one", () => generation);
    const displayedPlan = await previewReady(controller);
    let applying!: Promise<void>;
    act(() => { applying = controller.result.current.applyDisplayedPlan(displayedPlan); });
    await waitFor(() => expect(harness.refreshDirectory).toHaveBeenCalledOnce());
    generation = 18;
    generation = 19; // The same workspace may be activated again with a newer generation.
    store.getState().setRootNodes(root(file("src/main/java/Current.java")));
    listing.resolve([file("src/main/java/Imported.java")]);
    await act(async () => applying);
    expect(store.getState().rootNodes[0].children?.[0].children?.[0].children)
      .toEqual([file("src/main/java/Current.java")]);
    expect(harness.openResultFile).not.toHaveBeenCalled();
    expect(controller.result.current.dialog).toBeNull();
    expect(controller.result.current.successMessage).toBeNull();
  });

  it("does not publish an old root refresh into a later workspace tree", async () => {
    const harness = createHarness();
    const store = createFileTreeStore();
    const listing = deferred<FileNode[]>();
    const port: FileTreePort = {
      getRoot: () => listing.promise, getChildren: async () => [],
      createFile: async () => [], createFolder: async () => [],
      delete: async () => [], rename: async () => [], onFileSelect: () => () => undefined,
    };
    const tree = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([file("Old.java")]);
    harness.loadRoot.mockImplementation(current => tree.loadRoot(current));
    let generation = 17;
    const controller = renderController(harness, "workspace-one", () => generation);
    const plan = await previewReady(controller);
    harness.applyPlan.mockResolvedValueOnce(resultFor(plan, {
      changedFiles: [{ change: "create", path: "Imported.java", primary: true }], primaryFile: "Imported.java",
    }));
    let applying!: Promise<void>;
    act(() => { applying = controller.result.current.applyDisplayedPlan(plan); });
    await waitFor(() => expect(harness.loadRoot).toHaveBeenCalledOnce());
    generation = 18;
    store.getState().setRootNodes([file("Current.java")]);
    listing.resolve([file("Imported.java")]);
    await act(async () => applying);
    expect(store.getState().rootNodes).toEqual([file("Current.java")]);
    expect(harness.openResultFile).not.toHaveBeenCalled();
    expect(controller.result.current.dialog).toBeNull();
  });

  it("finishes the applied tree refresh after a different folder is selected in the same workspace", async () => {
    const harness = createHarness();
    const store = createFileTreeStore();
    const listing = deferred<FileNode[]>();
    const port: FileTreePort = {
      getRoot: async () => [], getChildren: () => listing.promise,
      createFile: async () => [], createFolder: async () => [],
      delete: async () => [], rename: async () => [], onFileSelect: () => () => undefined,
    };
    const tree = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([{ ...folder("src"), children: [
      { ...folder("src/main"), children: [folder("src/main/java")] },
    ] }, folder("other")]);
    harness.refreshDirectory.mockImplementation((path, current) => tree.refreshDirectory(path, current));
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    let applying!: Promise<void>;
    act(() => { applying = controller.result.current.applyDisplayedPlan(plan); });
    await waitFor(() => expect(harness.refreshDirectory).toHaveBeenCalledOnce());
    act(() => controller.result.current.selectDirectory(folder("other")));
    listing.resolve([file("src/main/java/Imported.java")]);
    await act(async () => applying);
    expect(store.getState().rootNodes[0].children?.[0].children?.[0].children)
      .toEqual([file("src/main/java/Imported.java")]);
    expect(harness.openResultFile).not.toHaveBeenCalled();
    expect(harness.discardPlan).not.toHaveBeenCalled();
  });

  it("does not publish an applied refresh after the controller unmounts", async () => {
    const harness = createHarness();
    const store = createFileTreeStore();
    const listing = deferred<FileNode[]>();
    const port: FileTreePort = {
      getRoot: async () => [], getChildren: () => listing.promise,
      createFile: async () => [], createFolder: async () => [],
      delete: async () => [], rename: async () => [], onFileSelect: () => () => undefined,
    };
    const tree = new FileTreeViewModel(store.getState, port);
    store.getState().setRootNodes([{ ...folder("src"), children: [
      { ...folder("src/main"), children: [folder("src/main/java")] },
    ] }]);
    harness.refreshDirectory.mockImplementation((path, current) => tree.refreshDirectory(path, current));
    const controller = renderController(harness);
    const plan = await previewReady(controller);
    let applying!: Promise<void>;
    act(() => { applying = controller.result.current.applyDisplayedPlan(plan); });
    await waitFor(() => expect(harness.refreshDirectory).toHaveBeenCalledOnce());
    controller.unmount();
    listing.resolve([file("src/main/java/Imported.java")]);
    await act(async () => applying);
    expect(store.getState().rootNodes[0].children?.[0].children?.[0].children).toEqual([]);
    expect(harness.openResultFile).not.toHaveBeenCalled();
    expect(harness.discardPlan).not.toHaveBeenCalled();
  });

  it.each(["success", "failure"] as const)(
    "does not start a root refresh or open a result when a branch ends in %s after workspace change",
    async (outcome) => {
      const harness = createHarness();
      const refresh = deferred<void>();
      harness.refreshDirectory.mockReturnValueOnce(refresh.promise);
      let generation = 17;
      const controller = renderController(harness, "workspace-one", () => generation);
      const plan = await previewReady(controller);
      harness.applyPlan.mockResolvedValueOnce(resultFor(plan, {
        changedFiles: [
          { change: "create", path: "Root.java", primary: false },
          { change: "create", path: "src/main/java/Imported.java", primary: true },
        ],
      }));
      let applying!: Promise<void>;
      act(() => { applying = controller.result.current.applyDisplayedPlan(plan); });
      await waitFor(() => expect(harness.refreshDirectory).toHaveBeenCalledOnce());
      generation = 18;
      if (outcome === "success") refresh.resolve();
      else refresh.reject(new Error("old workspace unavailable"));
      await act(async () => applying);
      expect(harness.loadRoot).not.toHaveBeenCalled();
      expect(harness.openResultFile).not.toHaveBeenCalled();
      expect(controller.result.current.dialog).toBeNull();
      expect(controller.result.current.successMessage).toBeNull();
    },
  );

  it("does not start later branch reads after a synchronous workspace change", async () => {
    const harness = createHarness();
    let generation = 17;
    const controller = renderController(harness, "workspace-one", () => generation);
    const plan = await previewReady(controller);
    harness.applyPlan.mockResolvedValueOnce(resultFor(plan, {
      changedFiles: [
        { change: "edit", path: "src/one/A.java", primary: true },
        { change: "edit", path: "src/two/B.java", primary: false },
      ], primaryFile: "src/one/A.java",
    }));
    harness.refreshDirectory.mockImplementationOnce(async () => { generation = 18; });
    await act(() => controller.result.current.applyDisplayedPlan(plan));
    expect(harness.refreshDirectory).toHaveBeenCalledOnce();
    expect(harness.refreshDirectory.mock.calls[0][0]).toBe("src/one");
    expect(harness.loadRoot).not.toHaveBeenCalled();
    expect(harness.openResultFile).not.toHaveBeenCalled();
    expect(controller.result.current.dialog).toBeNull();
  });

  it.each(["workspace", "selection"] as const)(
    "keeps a dirty editor draft when the result read completes after %s changes",
    async (change) => {
      const harness = createHarness();
      const editorStore = createEditorStore();
      editorStore.getState().openFile({ filePath: "draft.java", name: "draft.java", language: "java", openedAt: 1 });
      editorStore.getState().editContent("draft.java", "unsaved draft");
      const listing = deferred<{ filePath: string; content: string; language: string }>();
      const port: EditorPort = {
        loadContent: vi.fn(() => listing.promise), saveContent: async () => [],
        getOpenFiles: async () => [], closeFile: () => [],
      };
      const editor = new EditorViewModel(editorStore.getState, port);
      let generation = 17;
      const selectFile = vi.fn();
      const desktop = new DesktopEditorController({
        editorViewModel: editor,
        fileTreeViewModel: {
          selectFile, createFile: async () => "", createFolder: async () => undefined,
          subscribeToFileSelection: () => () => undefined,
        },
        getEditorState: editorStore.getState,
        getWorkspaceContext: () => ({ workspaceId: "workspace-one", generation, isSwitching: false, isMetadataLoading: false }),
        clearFileTreeSelection: () => undefined,
        resetEditorBuffers: () => undefined,
      });
      harness.openResultFile.mockImplementation(async (node, current) => {
        await desktop.openPath(node.path, undefined, undefined, current);
      });
      const controller = renderController(harness, "workspace-one", () => generation);
      const plan = await previewReady(controller);
      let applying!: Promise<void>;
      act(() => { applying = controller.result.current.applyDisplayedPlan(plan); });
      await waitFor(() => expect(port.loadContent).toHaveBeenCalledOnce());
      if (change === "workspace") generation = 18;
      else act(() => controller.result.current.selectDirectory(folder("other")));
      listing.resolve({ filePath: "src/main/java/Imported.java", content: "class Imported {}", language: "java" });
      await act(async () => applying);
      expect(editorStore.getState().activeFilePath).toBe("draft.java");
      expect(editorStore.getState().contents["draft.java"]).toBe("unsaved draft");
      expect(editorStore.getState().tabs).toHaveLength(1);
      expect(editorStore.getState().tabs[0].isDirty).toBe(true);
      expect(selectFile).not.toHaveBeenCalled();
      expect(controller.result.current.dialog).toBeNull();
      if (change === "workspace") expect(controller.result.current.successMessage).toBeNull();
      else expect(controller.result.current.successMessage).toContain("tx-import-1");
    },
  );

  it("tracks folder selection and focus while ignoring file nodes", () => {
    const harness = createHarness();
    const controller = renderController(harness);

    act(() => {
      controller.result.current.selectDirectory(file("src/Main.java"));
      controller.result.current.focusDirectory(file("src/Main.java"));
    });
    expect(controller.result.current.selectedDirectoryPath).toBeNull();
    expect(controller.result.current.focusedDirectoryPath).toBeNull();

    act(() => {
      controller.result.current.selectDirectory(folder("src"));
      controller.result.current.focusDirectory(folder("lib"));
    });
    expect(controller.result.current.selectedDirectoryPath).toBe("src");
    expect(controller.result.current.getSelectedDirectoryPath()).toBe("src");
    expect(controller.result.current.focusedDirectoryPath).toBe("lib");
  });
});
