import { useCallback, useEffect, useRef, useState } from "react";
import type { RefactorKitAffectedFile, SavedCRenameMutation, SavedCRenameReview } from "@ide/contracts";
import type { RefactorKitPort } from "@ide/web-core/ports";
import type { captureSavedCCursor } from "../refactorkit-symbol-navigation/cEditorCursorNavigation";
import type { CSavedApproval } from "../refactorkit-symbol-navigation/useSavedCSymbolQueries";
import { isNavigationWorkspaceCurrent, type SemanticNavigationWorkspaceContext } from "../refactorkit-symbol-navigation/symbolNavigationWorkspace";

type Capture = NonNullable<ReturnType<typeof captureSavedCCursor>>;
type Phase = "edit" | "previewing" | "review" | "applying" | "applied" | "rollingBack" | "rolledBack" | "uncertain";
type RenamePort = Pick<RefactorKitPort, "previewSavedCRename" | "discardSavedCRename" | "applySavedCRename" | "rollbackSavedCRename">;

interface Options {
  port: RenamePort;
  workspaceId: string | null;
  workspaceGeneration: number;
  getWorkspaceContext(): SemanticNavigationWorkspaceContext;
  captureApproval(): CSavedApproval | undefined;
  beginWorkspaceWrite(): () => void;
  reconcile(changes: readonly RefactorKitAffectedFile[], isCurrent: () => boolean): Promise<string | undefined>;
}

interface Dialog {
  capture: Capture;
  approval: CSavedApproval;
  workspaceId: string;
  generation: number;
  phase: Phase;
  newName: string;
  requestId?: string;
  review?: SavedCRenameReview;
  transactionId?: string;
  notice?: string;
  reconciliation?: string;
}

const busy = (phase: Phase) => phase === "previewing" || phase === "applying" || phase === "rollingBack";
const writing = (phase: Phase) => phase === "applying" || phase === "rollingBack";
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function useSavedCRename(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [lastApplied, setLastApplied] = useState<Dialog | null>(null);
  const current = useRef<Dialog | null>(null);
  const releaseOrigin = useRef<() => void>();
  const mounted = useRef(false);

  const update = useCallback((value: Dialog | null) => {
    current.current = value;
    if (mounted.current) setDialog(value);
  }, []);

  const discard = useCallback((value: Dialog) => {
    if (value.requestId) void latest.current.port.discardSavedCRename?.(value.requestId).catch(() => undefined);
  }, []);

  const close = useCallback(() => {
    if (current.current && writing(current.current.phase)) return;
    if (current.current) discard(current.current);
    releaseOrigin.current?.();
    releaseOrigin.current = undefined;
    update(null);
  }, [discard, update]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      releaseOrigin.current?.();
      releaseOrigin.current = undefined;
      close();
    };
  }, [close]);

  useEffect(() => {
    const value = current.current;
    if (value && (value.workspaceId !== options.workspaceId || value.generation !== options.workspaceGeneration)) close();
    setLastApplied(previous => previous?.workspaceId === options.workspaceId &&
      previous.generation === options.workspaceGeneration ? previous : null);
  }, [options.workspaceId, options.workspaceGeneration, close]);

  const workspaceCurrent = (value: Dialog) => mounted.current && current.current === value &&
    isNavigationWorkspaceCurrent(latest.current.getWorkspaceContext(), value.workspaceId, value.generation);

  const open = useCallback((capture: Capture) => {
    const deps = latest.current;
    const context = deps.getWorkspaceContext();
    const approval = deps.captureApproval();
    if (!approval || !context.workspaceId || context.isSwitching || context.isMetadataLoading ||
      !capture.origin.isCurrent() || (current.current && writing(current.current.phase))) return;
    close();
    const initial: Dialog = {
      capture, approval, workspaceId: context.workspaceId, generation: context.generation,
      phase: "edit", newName: "",
    };
    update(initial);
    releaseOrigin.current = capture.origin.subscribe(() => {
      const value = current.current;
      if (!value || value.capture !== capture || (value.phase !== "edit" && value.phase !== "previewing" && value.phase !== "review")) return;
      discard(value);
      update({ ...value, phase: "edit", review: undefined, requestId: undefined, notice: "The saved C cursor changed. Close this review and select the symbol again." });
    });
  }, [close, discard, update]);

  const changeName = (newName: string) => {
    const value = current.current;
    if (!value || busy(value.phase) || (value.phase !== "edit" && value.phase !== "review")) return;
    discard(value);
    update({ ...value, newName, phase: "edit", requestId: undefined, review: undefined, notice: undefined });
  };

  const preview = async () => {
    const entry = current.current;
    const previewRename = latest.current.port.previewSavedCRename;
    if (!entry || !previewRename || (entry.phase !== "edit" && entry.phase !== "review") ||
      !entry.capture.origin.isCurrent() || !entry.approval.isCurrent() || !workspaceCurrent(entry)) return;
    discard(entry);
    const pending: Dialog = { ...entry, phase: "previewing", requestId: crypto.randomUUID(), review: undefined, notice: undefined };
    update(pending);
    try {
      const review = await previewRename({
        reviewId: pending.requestId!, approvalId: pending.approval.id, source: pending.capture.source, newName: pending.newName,
      });
      if (!workspaceCurrent(pending) || !pending.approval.isCurrent() || !pending.capture.origin.isCurrent()) {
        discard(pending);
        if (workspaceCurrent(pending)) update({ ...pending, phase: "edit", requestId: undefined, notice: "The C review lost its toolchain or editor authority." });
        return;
      }
      if (review.reviewId !== pending.requestId) throw new Error("RefactorKit returned an unrelated C review.");
      update({ ...pending, phase: "review", review });
    } catch (error) {
      discard(pending);
      if (workspaceCurrent(pending)) update({ ...pending, phase: "edit", requestId: undefined, notice: message(error) });
    }
  };

  const mutate = async (undo: boolean) => {
    const entry = current.current;
    const deps = latest.current;
    if (!entry || !workspaceCurrent(entry)) return;
    const operation = undo
      ? entry.phase === "applied" && entry.transactionId && deps.port.rollbackSavedCRename
        ? () => deps.port.rollbackSavedCRename!(entry.transactionId!) : undefined
      : entry.phase === "review" && entry.review?.applyEligible && entry.approval.isCurrent() &&
        entry.capture.origin.isCurrent() && deps.port.applySavedCRename
        ? () => deps.port.applySavedCRename!(entry.review!.reviewId) : undefined;
    if (!operation) return;
    let release: () => void;
    try {
      release = deps.beginWorkspaceWrite();
    } catch (error) {
      update({ ...entry, notice: message(error) });
      return;
    }
    const pending: Dialog = { ...entry, phase: undo ? "rollingBack" : "applying", notice: undefined, reconciliation: undefined };
    try {
      if (!workspaceCurrent(entry) || (!undo && (!entry.approval.isCurrent() || !entry.capture.origin.isCurrent()))) return;
      update(pending);
      let result: SavedCRenameMutation;
      try {
        result = await operation();
      } catch {
        result = { kind: "uncertain", message: "RefactorKit did not confirm the C workspace change. Compare the saved source with the review." };
      }
      if (!workspaceCurrent(pending)) return;
      if (result.kind === "refused") {
        update({ ...entry, phase: undo ? "applied" : "edit", review: undo ? entry.review : undefined, notice: result.message });
        return;
      }
      const path = entry.capture.source.path;
      const confirmed = result.kind === (undo ? "rolledBack" : "applied") && "path" in result && result.path === path;
      let reconciliation: string | undefined;
      try {
        reconciliation = await deps.reconcile([{ change: "edit", path, primary: false }], () => workspaceCurrent(pending));
      } catch {
        reconciliation = "The open buffer could not be refreshed. Compare it with the saved source.";
      }
      if (!workspaceCurrent(pending)) return;
      const completed: Dialog = {
        ...pending, phase: confirmed ? (undo ? "rolledBack" : "applied") : "uncertain",
        transactionId: confirmed && result.kind === "applied" ? result.transactionId : undefined,
        notice: confirmed ? undefined : result.kind === "uncertain" ? result.message : "The C mutation did not confirm the reviewed file.",
        reconciliation,
      };
      setLastApplied(completed.phase === "applied" ? completed : null);
      update(completed);
    } finally {
      release();
      if (current.current === pending && !workspaceCurrent(pending)) update(null);
    }
  };

  return {
    dialog, open, close, changeName, preview,
    canPreview: Boolean(dialog && (dialog.phase === "edit" || dialog.phase === "review") &&
      /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(dialog.newName) &&
      dialog.capture.origin.isCurrent() && dialog.approval.isCurrent()),
    apply: () => mutate(false),
    undo: () => mutate(true),
    canOpenUndo: !dialog && Boolean(lastApplied && isNavigationWorkspaceCurrent(
      options.getWorkspaceContext(), lastApplied.workspaceId, lastApplied.generation)),
    openUndo() {
      if (!current.current && lastApplied && isNavigationWorkspaceCurrent(
        latest.current.getWorkspaceContext(), lastApplied.workspaceId, lastApplied.generation,
      )) update(lastApplied);
    },
  };
}
