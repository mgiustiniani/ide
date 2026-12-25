import type { ApplyRefactorKitPlanResult, FileNode, RefactorKitAffectedFile, RefactorKitPatchPlan } from "@ide/contracts";
import {
  PasteExternalJavaClass,
  type ClipboardPort,
  type PasteExternalJavaClassSelection,
  type PasteExternalJavaClassState,
  type RefactorKitPort,
} from "@ide/web-core";
import { useCallback, useEffect, useRef, useState } from "react";
import { refreshImportedFiles, type RefactorKitImportFileTree } from "./refreshImportedFiles";

export type { RefactorKitImportFileTree } from "./refreshImportedFiles";

export type RefactorKitImportDialogState = {
  status: "loading" | "unavailable" | "refused" | "preview" | "applying" | "applied" | "rolling-back" | "rolled-back" | "rollback-refused" | "rollback-error" | "error";
  targetDirectory: string;
  selection: PasteExternalJavaClassSelection;
  plan: RefactorKitPatchPlan | null;
  result: ApplyRefactorKitPlanResult | null;
  message?: string;
};

export const REFACTOR_KIT_IMPORT_UNAVAILABLE =
  "Update RefactorKit to a version that supports path-driven external Java import.";

type UndoFlight = { token: symbol; workspaceId: string; workspaceGeneration: number };
type UndoRecord = {
  targetDirectory: string;
  selection: PasteExternalJavaClassSelection;
  result: ApplyRefactorKitPlanResult;
};

function matchesUndoFlight(flight: UndoFlight | null, workspaceId: string | null, generation: number): boolean {
  return flight !== null && flight.workspaceId === workspaceId && flight.workspaceGeneration === generation;
}

export interface UseRefactorKitImportControllerDependencies {
  clipboard: ClipboardPort;
  refactorKit: RefactorKitPort;
  fileTree: RefactorKitImportFileTree;
  workspaceId: string | null;
  /** Uses the application workspace authority when supplied; standalone consumers keep a local generation. */
  getWorkspaceGeneration?: () => number;
  openResultFile(node: FileNode, isCurrent: () => boolean): Promise<unknown>;
  /** Locks saved buffers against edits and saves until a workspace write settles. */
  beginWorkspaceWrite(): () => void;
  /** Reconcile actual rollback results without replacing dirty or stale buffers. */
  reconcileRollback(changes: readonly RefactorKitAffectedFile[], isCurrent: () => boolean): Promise<string | undefined>;
}

export interface RefactorKitImportController {
  selectedDirectoryPath: string | null;
  focusedDirectoryPath: string | null;
  dialog: RefactorKitImportDialogState | null;
  successMessage: string | null;
  canReviewUndo: boolean;
  undoInProgress: boolean;
  undoUncertain: boolean;
  applyUncertain: boolean;
  selectDirectory(node: FileNode): void;
  focusDirectory(node: FileNode): void;
  previewFromClipboard(directoryNode: FileNode): Promise<void>;
  applyDisplayedPlan(displayedPlan: RefactorKitPatchPlan): Promise<void>;
  rollbackDisplayedTransaction(): Promise<void>;
  reviewUndo(): void;
  dismissUndoWarning(): void;
  dismissApplyWarning(): void;
  cancel(): void;
  resetWorkspace(): void;
  getSelectedDirectoryPath(): string | null;
}

/**
 * Desktop application orchestration for the capability-gated RefactorKit import flow.
 * Pure preview/apply policy remains in PasteExternalJavaClass; native access is injected.
 */
export function useRefactorKitImportController(
  dependencies: UseRefactorKitImportControllerDependencies,
): RefactorKitImportController {
  const workspaceIdRef = useRef(dependencies.workspaceId);
  workspaceIdRef.current = dependencies.workspaceId;
  const openResultFileRef = useRef(dependencies.openResultFile);
  openResultFileRef.current = dependencies.openResultFile;
  const workspaceGenerationAuthorityRef = useRef(dependencies.getWorkspaceGeneration);
  workspaceGenerationAuthorityRef.current = dependencies.getWorkspaceGeneration;

  const [workflow] = useState(
    () => new PasteExternalJavaClass(dependencies.clipboard, dependencies.refactorKit),
  );
  const localWorkspaceGenerationRef = useRef(1);
  const currentWorkspaceGeneration = useCallback(
    () => workspaceGenerationAuthorityRef.current?.() ?? localWorkspaceGenerationRef.current,
    [],
  );
  const selectionGenerationRef = useRef(0);
  const requestSequenceRef = useRef(0);
  const operationRef = useRef(0);
  const applySequenceRef = useRef(0);
  const lastReportedApplyRef = useRef(0);
  const rollbackInFlightRef = useRef<UndoFlight | null>(null);
  const undoRecordRef = useRef<UndoRecord | null>(null);
  const mountedRef = useRef(true);
  const lifecycleRef = useRef(Symbol("import-controller"));
  const selectedDirectoryPathRef = useRef<string | null>(null);

  const [selectedDirectoryPath, setSelectedDirectoryPath] = useState<string | null>(null);
  const [focusedDirectoryPath, setFocusedDirectoryPath] = useState<string | null>(null);
  const [dialog, setDialogState] = useState<RefactorKitImportDialogState | null>(null);
  const dialogRef = useRef<RefactorKitImportDialogState | null>(null);
  const setDialog = useCallback((next: RefactorKitImportDialogState | null) => {
    dialogRef.current = next;
    setDialogState(next);
  }, []);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [canReviewUndo, setCanReviewUndo] = useState(false);
  const [undoFlight, setUndoFlight] = useState<UndoFlight | null>(null);
  const [undoUncertain, setUndoUncertain] = useState(false);
  const [applyUncertain, setApplyUncertain] = useState(false);

  const invalidate = useCallback(
    (closeDialog: boolean) => {
      operationRef.current += 1;
      workflow.cancel();
      if (closeDialog) setDialog(null);
    },
    [setDialog, workflow],
  );

  const selectDirectory = useCallback(
    (node: FileNode) => {
      if (node.type !== "folder" || selectedDirectoryPathRef.current === node.path) return;
      selectedDirectoryPathRef.current = node.path;
      selectionGenerationRef.current += 1;
      setSelectedDirectoryPath(node.path);
      invalidate(true);
    },
    [invalidate],
  );

  const focusDirectory = useCallback((node: FileNode) => {
    if (node.type === "folder") setFocusedDirectoryPath(node.path);
  }, []);

  const previewFromClipboard = useCallback(
    async (directoryNode: FileNode): Promise<void> => {
      if (directoryNode.type !== "folder" || matchesUndoFlight(rollbackInFlightRef.current,
        workspaceIdRef.current, currentWorkspaceGeneration())) return;

      if (selectedDirectoryPathRef.current !== directoryNode.path) {
        selectedDirectoryPathRef.current = directoryNode.path;
        selectionGenerationRef.current += 1;
        setSelectedDirectoryPath(directoryNode.path);
        invalidate(true);
      }

      const workspaceId = workspaceIdRef.current;
      if (!workspaceId || selectedDirectoryPathRef.current !== directoryNode.path) return;

      const selection: PasteExternalJavaClassSelection = {
        targetDirectory: directoryNode.path,
        workspaceId,
        workspaceGeneration: currentWorkspaceGeneration(),
        selectionGeneration: selectionGenerationRef.current,
        requestId: `desktop-paste-java-${++requestSequenceRef.current}`,
      };
      const operation = ++operationRef.current;
      setSuccessMessage(null);
      setDialog({
        status: "loading",
        targetDirectory: directoryNode.path,
        selection,
        plan: null,
        result: null,
      });

      const state: PasteExternalJavaClassState = await workflow.preview(selection);
      const workspaceChanged = workspaceIdRef.current !== selection.workspaceId ||
        currentWorkspaceGeneration() !== selection.workspaceGeneration;
      if (
        operationRef.current !== operation ||
        selectedDirectoryPathRef.current !== selection.targetDirectory ||
        selectionGenerationRef.current !== selection.selectionGeneration ||
        workspaceChanged
      ) {
        if (operationRef.current === operation && workspaceChanged) {
          invalidate(true);
        }
        return;
      }

      if (state.status === "preview") {
        setDialog({
          status: "preview",
          targetDirectory: selection.targetDirectory,
          selection,
          plan: state.plan,
          result: null,
        });
      } else if (state.status === "refused") {
        setDialog({
          status: state.kind === "plan-error" ? "error" : "refused",
          targetDirectory: selection.targetDirectory,
          selection,
          plan: state.plan ?? null,
          result: null,
          message: state.reasons.join(" "),
        });
      } else {
        setDialog({
          status: "unavailable",
          targetDirectory: selection.targetDirectory,
          selection,
          plan: null,
          result: null,
          message: state.status === "unavailable" && state.reason === "request"
            ? state.message : REFACTOR_KIT_IMPORT_UNAVAILABLE,
        });
      }
    },
    [currentWorkspaceGeneration, invalidate, setDialog, workflow],
  );

  const applyDisplayedPlan = useCallback(
    async (displayedPlan: RefactorKitPatchPlan): Promise<void> => {
      const currentDialog = dialogRef.current;
      if (
        !currentDialog || currentDialog !== dialog || matchesUndoFlight(rollbackInFlightRef.current,
          workspaceIdRef.current, currentWorkspaceGeneration()) ||
        currentDialog.status !== "preview" ||
        currentDialog.plan?.status !== "ready" ||
        displayedPlan.planId !== currentDialog.plan.planId ||
        workspaceIdRef.current !== currentDialog.selection.workspaceId ||
        selectedDirectoryPathRef.current !== currentDialog.selection.targetDirectory ||
        selectionGenerationRef.current !== currentDialog.selection.selectionGeneration ||
        currentWorkspaceGeneration() !== currentDialog.selection.workspaceGeneration
      ) {
        return;
      }

      const operation = ++operationRef.current;
      const lifecycle = lifecycleRef.current;
      const workspaceCurrent = () => mountedRef.current && lifecycleRef.current === lifecycle &&
        workspaceIdRef.current === currentDialog.selection.workspaceId &&
        currentWorkspaceGeneration() === currentDialog.selection.workspaceGeneration;
      setDialog({ ...currentDialog, status: "applying" });
      let releaseWrite: () => void;
      try {
        releaseWrite = dependencies.beginWorkspaceWrite();
      } catch (error) {
        if (workspaceCurrent() && operationRef.current === operation)
          setDialog({ ...currentDialog, message: error instanceof Error ? error.message : "Editor buffers cannot be protected." });
        return;
      }
      let state: Awaited<ReturnType<typeof workflow.apply>>;
      let completed: ApplyRefactorKitPlanResult | undefined;
      let applySequence = 0;
      try {
        if (!workspaceCurrent() || operationRef.current !== operation || dialogRef.current?.status !== "applying") return;
        applySequence = ++applySequenceRef.current;
        state = await workflow.apply({
          workspaceId: currentDialog.selection.workspaceId,
          workspaceGeneration: currentDialog.selection.workspaceGeneration,
          selectionGeneration: currentDialog.selection.selectionGeneration,
          requestId: currentDialog.selection.requestId,
          approval: {
            approvalId: `desktop-approval-${currentDialog.selection.requestId}`,
            approvedPlanId: currentDialog.plan.planId,
            approvedAt: new Date().toISOString(),
          },
        }, async result => {
          await refreshImportedFiles(dependencies.fileTree, result.changedFiles, workspaceCurrent);
        }, {
          onFailure: async () => {
            if (!workspaceCurrent()) return;
            setApplyUncertain(true);
            if (applySequence >= lastReportedApplyRef.current) {
              lastReportedApplyRef.current = applySequence;
              undoRecordRef.current = null;
              setCanReviewUndo(false);
              setSuccessMessage(null);
            }
            await refreshImportedFiles(dependencies.fileTree, currentDialog.plan!.affectedFiles, workspaceCurrent);
          },
          onApplied: result => { completed = result; },
        });
      } finally {
        releaseWrite();
      }

      if (completed && workspaceCurrent() && applySequence >= lastReportedApplyRef.current) {
        lastReportedApplyRef.current = applySequence;
        undoRecordRef.current = {
          targetDirectory: currentDialog.targetDirectory,
          selection: currentDialog.selection,
          result: completed,
        };
        setCanReviewUndo(true);
        setSuccessMessage(`Java import applied successfully. Transaction ${completed.transactionId}.`);
      }

      const workspaceChanged = workspaceIdRef.current !== currentDialog.selection.workspaceId ||
        currentWorkspaceGeneration() !== currentDialog.selection.workspaceGeneration;
      if (
        operationRef.current !== operation ||
        selectedDirectoryPathRef.current !== currentDialog.selection.targetDirectory ||
        selectionGenerationRef.current !== currentDialog.selection.selectionGeneration ||
        workspaceChanged
      ) {
        if (operationRef.current === operation && workspaceChanged) {
          invalidate(true);
        }
        return;
      }

      if (state.status !== "applied") {
        setDialog({
          ...currentDialog,
          status: state.status === "refused" && state.kind === "plan-error" ? "error" : "refused",
          plan: state.status === "refused" ? (state.plan ?? null) : null,
          message: state.status === "refused" ? state.reasons.join(" ") : undefined,
        });
        return;
      }

      const appliedDialog: RefactorKitImportDialogState = { ...currentDialog, status: "applied", result: state.result };
      setDialog(appliedDialog);

      const operationCurrent = () => workspaceCurrent() && operationRef.current === operation &&
        selectedDirectoryPathRef.current === currentDialog.selection.targetDirectory &&
        selectionGenerationRef.current === currentDialog.selection.selectionGeneration;
      const retireStaleWorkspace = () => {
        if (operationRef.current === operation && !workspaceCurrent()) {
          invalidate(true);
          setSuccessMessage(null);
        }
      };

      await refreshImportedFiles(dependencies.fileTree, state.result.changedFiles, workspaceCurrent);

      if (!operationCurrent()) {
        retireStaleWorkspace();
        return;
      }
      const primaryFile =
        state.result.primaryFile ??
        state.result.changedFiles.find((file) => file.primary)?.path ??
        null;
      if (primaryFile) {
        await openResultFileRef.current({
          id: primaryFile,
          name: primaryFile,
          path: primaryFile,
          type: "file",
        }, operationCurrent);
        retireStaleWorkspace();
      }
    },
    [currentWorkspaceGeneration, dependencies.beginWorkspaceWrite, dependencies.fileTree, dialog, invalidate, setDialog, workflow],
  );

  const rollbackDisplayedTransaction = useCallback(async (): Promise<void> => {
    const current = dialogRef.current;
    const retained = undoRecordRef.current;
    if (!current || current !== dialog || (current.status !== "applied" && current.status !== "rollback-refused") ||
      !current.result || matchesUndoFlight(rollbackInFlightRef.current,
        current.selection.workspaceId, current.selection.workspaceGeneration) || !retained ||
      retained.result !== current.result || workspaceIdRef.current !== current.selection.workspaceId ||
      currentWorkspaceGeneration() !== current.selection.workspaceGeneration) return;

    const lifecycle = lifecycleRef.current;
    const workspaceCurrent = () => mountedRef.current && lifecycleRef.current === lifecycle &&
      workspaceIdRef.current === current.selection.workspaceId &&
      currentWorkspaceGeneration() === current.selection.workspaceGeneration;
    const operation = ++operationRef.current;
    const flight: UndoFlight = { token: Symbol("import-undo"), workspaceId: current.selection.workspaceId,
      workspaceGeneration: current.selection.workspaceGeneration };
    rollbackInFlightRef.current = flight;
    setUndoFlight(flight);
    let release: (() => void) | undefined;
    try {
      try {
        release = dependencies.beginWorkspaceWrite();
      } catch (error) {
        if (workspaceCurrent() && operationRef.current === operation)
          setDialog({ ...current, message: error instanceof Error ? error.message : "Editor buffers cannot be protected." });
        return;
      }
      if (!workspaceCurrent() || operationRef.current !== operation || undoRecordRef.current !== retained) return;
      setDialog({ ...current, status: "rolling-back", message: undefined });
      const result = await dependencies.refactorKit.rollbackTransaction({
        transactionId: current.result.transactionId,
        workspaceId: current.selection.workspaceId,
        workspaceGeneration: current.selection.workspaceGeneration,
        requestId: `desktop-import-rollback-${++requestSequenceRef.current}`,
      });
      if (result.transactionId !== current.result.transactionId)
        throw new Error("Uncorrelated rollback response.");
      if (!result.rolledBack) {
        if (workspaceCurrent() && operationRef.current === operation)
          setDialog({ ...current, status: "rollback-refused", message: result.diagnostics.map((item) => item.message).join(" ") || "RefactorKit did not roll back this import." });
        return;
      }
      let warning: string | undefined;
      if (workspaceCurrent()) {
        try {
          warning = await dependencies.reconcileRollback(result.changedFiles, workspaceCurrent);
        } catch {
          warning = "Import was undone, but some views could not be refreshed. Compare open buffers with disk.";
        }
      }
      if (workspaceCurrent() && undoRecordRef.current === retained) {
        undoRecordRef.current = null;
        setCanReviewUndo(false);
        setSuccessMessage("Java import was undone.");
        if (operationRef.current === operation) setDialog({ ...current, status: "rolled-back", message: warning });
      }
    } catch {
      if (workspaceCurrent()) {
        const sameRecord = undoRecordRef.current === retained;
        if (sameRecord) {
          undoRecordRef.current = null;
          setCanReviewUndo(false);
          setUndoUncertain(true);
          setSuccessMessage("Undo could not be confirmed. Refresh the workspace and compare open buffers with disk.");
        }
        await refreshImportedFiles(dependencies.fileTree, current.result.changedFiles, workspaceCurrent);
        if (sameRecord && operationRef.current === operation)
          setDialog({ ...current, status: "rollback-error", message: "Undo could not be confirmed. Refresh the workspace and compare open buffers with disk." });
      }
    } finally {
      release?.();
      if (rollbackInFlightRef.current?.token === flight.token) {
        rollbackInFlightRef.current = null;
        if (mountedRef.current) setUndoFlight(null);
      }
    }
  }, [currentWorkspaceGeneration, dependencies, dialog, setDialog]);

  const reviewUndo = useCallback(() => {
    const retained = undoRecordRef.current;
    if (!retained || matchesUndoFlight(rollbackInFlightRef.current,
      retained.selection.workspaceId, retained.selection.workspaceGeneration) || workspaceIdRef.current !== retained.selection.workspaceId ||
      currentWorkspaceGeneration() !== retained.selection.workspaceGeneration) return;
    invalidate(false);
    setDialog({ ...retained, status: "applied", plan: null });
  }, [currentWorkspaceGeneration, invalidate, setDialog]);

  const cancel = useCallback(() => invalidate(true), [invalidate]);

  const dismissUndoWarning = useCallback(() => {
    setUndoUncertain(false);
    setSuccessMessage(null);
  }, []);

  const dismissApplyWarning = useCallback(() => setApplyUncertain(false), []);

  const resetWorkspace = useCallback(() => {
    invalidate(true);
    if (!workspaceGenerationAuthorityRef.current) {
      localWorkspaceGenerationRef.current += 1;
    }
    selectionGenerationRef.current += 1;
    undoRecordRef.current = null;
    setCanReviewUndo(false);
    selectedDirectoryPathRef.current = null;
    setSelectedDirectoryPath(null);
    setFocusedDirectoryPath(null);
    setSuccessMessage(null);
    setUndoUncertain(false);
    setApplyUncertain(false);
  }, [invalidate]);

  const getSelectedDirectoryPath = useCallback(() => selectedDirectoryPathRef.current, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      lifecycleRef.current = Symbol("import-controller");
      undoRecordRef.current = null;
      dialogRef.current = null;
      invalidate(false);
    };
  }, [invalidate]);

  return {
    selectedDirectoryPath,
    focusedDirectoryPath,
    dialog,
    successMessage,
    canReviewUndo: Boolean(canReviewUndo && undoRecordRef.current &&
      undoRecordRef.current.selection.workspaceId === dependencies.workspaceId &&
      undoRecordRef.current.selection.workspaceGeneration === currentWorkspaceGeneration()),
    undoInProgress: matchesUndoFlight(undoFlight, dependencies.workspaceId, currentWorkspaceGeneration()),
    undoUncertain,
    applyUncertain,
    selectDirectory,
    focusDirectory,
    previewFromClipboard,
    applyDisplayedPlan,
    rollbackDisplayedTransaction,
    reviewUndo,
    dismissUndoWarning,
    dismissApplyWarning,
    cancel,
    resetWorkspace,
    getSelectedDirectoryPath,
  };
}
