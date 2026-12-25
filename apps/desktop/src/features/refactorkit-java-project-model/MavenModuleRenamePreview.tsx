import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  JavaEffectiveProjectContext,
  JavaProjectModule,
  MavenModuleRenameDiscardRequest,
  MavenModuleRenameApplyRequest,
  MavenModuleRenameRollbackRequest,
  RefactorKitAffectedFile,
  MavenModuleRenamePreview,
  MavenModuleRenamePreviewRequest,
  RefactorKitCapabilities,
} from "@ide/contracts";
import { mavenModuleRenameApplyOffered, mavenModuleRenamePreviewOffered } from "@ide/contracts";
import { Button, Input, ModalDialog } from "@ide/ui";
import type { RefactorKitPort } from "@ide/web-core/ports";
import {
  useMavenModuleRenameMutation,
  type MavenModuleRenameTransactionState,
  type MavenModuleRenameWorkspace,
} from "./useMavenModuleRenameMutation";
export type {
  MavenModuleRenameTransaction,
  MavenModuleRenameTransactionState,
} from "./useMavenModuleRenameMutation";

export interface MavenModuleRenamePreviewProps {
  context: JavaEffectiveProjectContext | null;
  workspaceId: string | null;
  generation: number;
  isWriting: boolean;
  capabilities: RefactorKitCapabilities | null;
  port: RefactorKitPort;
  getWorkspaceContext(): MavenModuleRenameWorkspace;
  beginWorkspaceWrite(): () => void;
  reconcileChanges(
    changes: readonly RefactorKitAffectedFile[],
    isCurrent: () => boolean,
  ): Promise<string | undefined>;
  onSourceChanged(): void;
  transactionState: MavenModuleRenameTransactionState;
}

function mavenModules(context: JavaEffectiveProjectContext | null): JavaProjectModule[] {
  if (!context) return [];
  const availableProviders = new Set(
    context.providers
      .filter(
        (provider) =>
          provider.providerId === "maven-effective-v1" && provider.status === "available",
      )
      .map((provider) => provider.providerId),
  );
  if (!availableProviders.has("maven-effective-v1")) return [];
  return context.modules.filter((module) => module.providerId === "maven-effective-v1");
}

function projectModuleDirectory(moduleRoot: string): string | null {
  if (!moduleRoot || moduleRoot.includes("\\") || moduleRoot.includes(":")) return null;
  const pieces = moduleRoot.split("/");
  if (pieces.some((piece) => !piece || piece === "." || piece === "..")) return null;
  return moduleRoot;
}

function requestId(sequence: number): string {
  return `maven-module-rename-${Date.now()}-${sequence}`;
}

export function MavenModuleRenamePreview({
  context,
  workspaceId,
  generation,
  isWriting,
  capabilities,
  port,
  getWorkspaceContext,
  beginWorkspaceWrite,
  reconcileChanges,
  onSourceChanged,
  transactionState,
}: MavenModuleRenamePreviewProps): JSX.Element | null {
  const supportsNestedMove = mavenModuleRenamePreviewOffered(capabilities, true);
  const modules = useMemo(
    () => mavenModules(context).filter(
      (module) => projectModuleDirectory(module.root) !== null && (supportsNestedMove || !module.root.includes("/")),
    ),
    [context, supportsNestedMove],
  );
  const [open, setOpen] = useState(false);
  const [selectedModuleId, setSelectedModuleId] = useState("");
  const [newModuleDir, setNewModuleDir] = useState("");
  const [newArtifactId, setNewArtifactId] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<MavenModuleRenamePreview | null>(null);
  const errorAlert = useRef<HTMLParagraphElement>(null);
  const reviewSummary = useRef<HTMLParagraphElement>(null);
  const { transaction: retainedTransaction, setTransaction } = transactionState;
  const transaction =
    retainedTransaction?.workspaceId === workspaceId && retainedTransaction.workspaceGeneration === generation
      ? retainedTransaction
      : null;
  const sequence = useRef(0);
  const activeRequest = useRef<MavenModuleRenamePreviewRequest | null>(null);
  const currentPreview = useRef<MavenModuleRenamePreview | null>(null);
  const currentContext = useRef(context);
  currentContext.current = context;
  currentPreview.current = preview;
  const mutation = useMavenModuleRenameMutation({
    port,
    getWorkspaceContext,
    beginWorkspaceWrite,
    reconcileChanges,
    onSourceChanged,
    retireReview,
    setError,
    setTransaction,
  });
  const isBusy = previewing || mutation.busy;
  const operationNotice = mutation.notice;

  const selectedModule =
    modules.find((module) => module.id === selectedModuleId) ?? modules[0] ?? null;
  const oldModuleDir = selectedModule ? projectModuleDirectory(selectedModule.root) : null;
  const canOfferPreview = Boolean(
    mavenModuleRenamePreviewOffered(capabilities) && modules.length > 0 && workspaceId,
  );
  const canApply = mavenModuleRenameApplyOffered(capabilities);
  const visibleOperationNotice =
    operationNotice?.workspaceId === workspaceId &&
    operationNotice.workspaceGeneration === generation
      ? operationNotice.message
      : null;

  const isCurrent = (request: MavenModuleRenamePreviewRequest): boolean => {
    const active = getWorkspaceContext();
    return (
      active.workspaceId === request.workspaceId &&
      active.generation === request.workspaceGeneration &&
      currentContext.current?.snapshotHash === request.expectedSnapshotHash &&
      currentContext.current.contextHash === request.expectedContextHash &&
      !active.isSwitching &&
      !active.isMetadataLoading
    );
  };

  const discardPreview = async (
    current: MavenModuleRenamePreview | null,
    request: MavenModuleRenamePreviewRequest | null,
  ) => {
    if (!current || !request || mutation.isApplySubmitted(request.requestId)) return;
    const discard: MavenModuleRenameDiscardRequest = {
      planId: current.planId,
      workspaceId: request.workspaceId,
      workspaceGeneration: request.workspaceGeneration,
      selectionGeneration: request.selectionGeneration,
      requestId: request.requestId,
    };
    try {
      await port.discardMavenModuleRenamePreview(discard);
    } catch {
      // Workspace changes retire the daemon session and its plans. A rejected
      // best-effort discard must not keep an obsolete preview visible.
    }
  };

  useEffect(() => {
    setPreview(null);
    setError(null);
    setOpen(false);
    setPreviewing(false);
    activeRequest.current = null;
    return () => {
      void discardPreview(currentPreview.current, activeRequest.current);
      currentPreview.current = null;
    };
    // The workspace and provider snapshot own every displayed preview.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, generation, context?.snapshotHash, context?.contextHash]);

  useLayoutEffect(() => {
    if (error) errorAlert.current?.focus({ preventScroll: true });
    else if (preview) reviewSummary.current?.focus({ preventScroll: true });
  }, [error, preview]);

  if (!workspaceId || (!canOfferPreview && !transaction && !error && !visibleOperationNotice))
    return null;

  function retireReview() {
    currentPreview.current = null;
    activeRequest.current = null;
    setPreview(null);
    setOpen(false);
  }

  const close = () => {
    if (mutation.isPending()) return;
    const current = currentPreview.current;
    const request = activeRequest.current;
    retireReview();
    setError(null);
    mutation.clearNotice();
    setPreviewing(false);
    void discardPreview(current, request);
  };

  const previewRename = async () => {
    if (!selectedModule || !oldModuleDir || !workspaceId || !newModuleDir.trim()) return;
    if (!supportsNestedMove && newModuleDir.includes("/")) {
      setError("This RefactorKit runtime supports Maven module renames between direct children of the reactor root.");
      return;
    }
    const active = getWorkspaceContext();
    if (
      active.workspaceId !== workspaceId ||
      active.generation !== generation ||
      active.isSwitching ||
      active.isMetadataLoading
    ) {
      setError("The workspace changed. Synchronize the active project before previewing a rename.");
      return;
    }
    const sequenceNumber = ++sequence.current;
    const request: MavenModuleRenamePreviewRequest = {
      oldModuleDir,
      newModuleDir: newModuleDir.trim(),
      ...(newArtifactId.trim() ? { newArtifactId: newArtifactId.trim() } : {}),
      expectedSnapshotHash: context?.snapshotHash ?? "",
      expectedContextHash: context?.contextHash ?? "",
      workspaceId,
      workspaceGeneration: generation,
      selectionGeneration: sequenceNumber,
      requestId: requestId(sequenceNumber),
    };
    const priorPreview = currentPreview.current;
    const priorRequest = activeRequest.current;
    currentPreview.current = null;
    activeRequest.current = request;
    setPreview(null);
    setPreviewing(true);
    setError(null);
    mutation.clearNotice();
    await discardPreview(priorPreview, priorRequest);
    try {
      if (!isCurrent(request) || activeRequest.current?.requestId !== request.requestId) return;
      const result = await port.previewMavenModuleRename(request);
      if (!isCurrent(request) || activeRequest.current?.requestId !== request.requestId) {
        await discardPreview(result, request);
        return;
      }
      if (
        result.planId.length === 0 ||
        result.operation !== "java.renameMavenModule" ||
        result.status !== "preview"
      ) {
        await discardPreview(result, request);
        setError("RefactorKit returned a preview that does not match this Maven module request.");
        return;
      }
      currentPreview.current = result;
      setPreview(result);
    } catch (cause) {
      if (isCurrent(request) && activeRequest.current?.requestId === request.requestId)
        setError(
          cause instanceof Error
            ? cause.message
            : "The Maven module rename preview could not be completed.",
        );
    } finally {
      if (activeRequest.current?.requestId === request.requestId) setPreviewing(false);
    }
  };

  const applyRename = () => {
    const current = currentPreview.current;
    const request = activeRequest.current;
    if (!current || !request || !canApply || current.diffTruncated || transaction) return;
    if (!isCurrent(request)) {
      setError("The synchronized Maven project changed. Discard this preview and create a new one.");
      return;
    }
    const apply: MavenModuleRenameApplyRequest = {
      planId: current.planId,
      workspaceId: request.workspaceId,
      workspaceGeneration: request.workspaceGeneration,
      selectionGeneration: request.selectionGeneration,
      requestId: request.requestId,
      approval: {
        approvalId: `desktop-maven-module-rename-approval-${request.requestId}`,
        approvedPlanId: current.planId,
        approvedAt: new Date().toISOString(),
      },
    };
    return mutation.run({ kind: "apply", request: apply });
  };

  const rollbackRename = () => {
    if (!transaction || !mutation.ownsWorkspace(transaction)) {
      setError("The Maven module rename transaction belongs to another workspace revision.");
      return;
    }
    const rollback: MavenModuleRenameRollbackRequest = {
      transactionId: transaction.transactionId,
      workspaceId: transaction.workspaceId,
      workspaceGeneration: transaction.workspaceGeneration,
      requestId: requestId(++sequence.current),
    };
    return mutation.run({ kind: "rollback", request: rollback });
  };

  return (
    <div className="mt-3">
      {error && !open ? (
        <p role="alert" className="mb-2 text-sm text-[var(--accent-red)]">
          {error}
        </p>
      ) : null}
      {visibleOperationNotice ? (
        <div role="alert" className="mb-2 text-sm text-[var(--accent-red)]">
          <p>{visibleOperationNotice}</p>
          {operationNotice?.details && (
            <details className="mt-1 text-xs text-[var(--text-secondary)]">
              <summary className="cursor-pointer">Technical details</summary>
              <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-[var(--surface-background)] p-2 font-mono">
                {operationNotice.details}
              </pre>
            </details>
          )}
        </div>
      ) : null}
      {canOfferPreview ? (
        <button
          type="button"
          className="rounded border border-[var(--border-default)] px-2 py-1 underline disabled:opacity-50"
          disabled={isWriting || isBusy || !oldModuleDir}
          onClick={() => {
            setOpen(true);
            setError(null);
            mutation.clearNotice();
          }}
        >
          Review Maven module rename
        </button>
      ) : null}
      {transaction ? (
        <div className="mt-2 flex items-center gap-2 text-sm" role="status">
          <span>Maven module rename applied. Rollback remains available for this transaction.</span>
          <button
            type="button"
            className="rounded border border-[var(--border-default)] px-2 py-1 underline disabled:opacity-50"
            disabled={isWriting || isBusy}
            onClick={() => void rollbackRename()}
          >
            {isBusy ? "Working…" : "Rollback Maven rename"}
          </button>
        </div>
      ) : null}
      {open ? (
        <ModalDialog
          labelledBy="maven-module-rename-title"
          describedBy="maven-module-rename-description"
          initialFocusSelector="select"
          onDismiss={close}
        >
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!preview && !isBusy && !isWriting) void previewRename();
            }}
          >
            <h3 id="maven-module-rename-title" className="text-lg font-semibold">Maven module rename preview</h3>
            <p id="maven-module-rename-description" className="text-sm text-[var(--text-secondary)]">
              RefactorKit analyzes saved project files. This preview does not modify the workspace.
              The provider marks this operation experimental. Apply requires all editor buffers to
              be saved.
            </p>
            <label className="block text-sm">
              Module
              <select
                className="mt-1 w-full rounded border border-[var(--border-default)] bg-[var(--input-bg)] px-2 py-1"
                value={selectedModule?.id ?? ""}
                disabled={isBusy || preview !== null}
                onChange={(event) => {
                  setSelectedModuleId(event.target.value);
                  currentPreview.current = null;
                  activeRequest.current = null;
                  setPreview(null);
                }}
              >
                {modules.map((module, index) => (
                  <option key={`${module.id}:${index}`} value={module.id}>
                    {module.name} · {module.root || "Project root"}
                  </option>
                ))}
              </select>
            </label>
            <p className="break-all text-xs text-[var(--text-muted)]">
              Current directory: {oldModuleDir ?? "This root module cannot be renamed here."}
            </p>
            <label className="block text-sm">
              New module directory, relative to the selected Java project
              <Input
                className="mt-1"
                value={newModuleDir}
                disabled={isBusy || preview !== null}
                placeholder="catalog-domain"
                onChange={(event) => setNewModuleDir(event.target.value)}
              />
            </label>
            {supportsNestedMove ? (
              <p className="text-xs text-[var(--text-muted)]">
                For a nested move, use an existing parent directory and leave the artifact ID empty to keep the Maven coordinates.
              </p>
            ) : null}
            <label className="block text-sm">
              New Maven artifact ID (optional)
              <Input
                className="mt-1"
                value={newArtifactId}
                disabled={isBusy || preview !== null}
                placeholder="catalog-domain"
                onChange={(event) => setNewArtifactId(event.target.value)}
              />
            </label>
            {error ? (
              <p
                ref={errorAlert}
                role="alert"
                tabIndex={-1}
                className="rounded border border-[var(--danger-text)] bg-[var(--danger-bg)] p-2 text-sm text-[var(--danger-text)]"
              >
                {error}
              </p>
            ) : null}
            {preview ? (
              <div className="space-y-3" aria-label="Reviewed Maven module rename plan">
                <p ref={reviewSummary} tabIndex={-1} className="text-sm">{preview.summary}</p>
                <div>
                  <h4 className="font-medium">Affected files</h4>
                  <ul className="list-disc break-all pl-5 text-xs">
                    {preview.affectedFiles.map((path) => (
                      <li key={path}>{path}</li>
                    ))}
                  </ul>
                </div>
                {preview.diffTruncated ? (
                  <p role="status" className="text-sm text-[var(--accent-yellow)]">
                    The rendered diff is incomplete and cannot be used as a complete review.
                    {preview.diffTruncationReasons.length
                      ? ` ${preview.diffTruncationReasons.join(", ")}`
                      : ""}
                  </p>
                ) : null}
                <pre className="max-h-80 overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-editor)] p-2 text-xs">
                  {preview.renderedDiff || "The provider returned no text diff."}
                </pre>
                <p className="break-all text-xs text-[var(--text-muted)]">
                  RefactorKit {preview.providerVersion} · snapshot {preview.snapshotHash}
                </p>
              </div>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={mutation.busy}
                onClick={close}
              >
                Close and discard preview
              </Button>
              {!preview ? (
                <Button
                  type="submit"
                  disabled={isBusy || isWriting || !oldModuleDir || !newModuleDir.trim()}
                >
                  {previewing ? "Previewing…" : "Preview rename"}
                </Button>
              ) : (
                <Button
                  type="button"
                  disabled={
                    isBusy ||
                    isWriting ||
                    !canApply ||
                    preview.diffTruncated ||
                    transaction !== null
                  }
                  onClick={() => void applyRename()}
                >
                  {isBusy ? "Applying…" : "Apply reviewed rename"}
                </Button>
              )}
            </div>
          </form>
        </ModalDialog>
      ) : null}
    </div>
  );
}
