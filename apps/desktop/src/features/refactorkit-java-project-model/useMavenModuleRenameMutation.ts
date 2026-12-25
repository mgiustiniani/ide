import { useRef, useState } from "react";
import type {
  MavenModuleRenameApplyRequest,
  MavenModuleRenameRollbackRequest,
  RefactorKitAffectedFile,
} from "@ide/contracts";
import type { RefactorKitPort } from "@ide/web-core/ports";

export interface MavenModuleRenameWorkspace {
  workspaceId: string | null;
  generation: number;
  isSwitching: boolean;
  isMetadataLoading: boolean;
}

interface WorkspaceOwner {
  workspaceId: string;
  workspaceGeneration: number;
}

export interface MavenModuleRenameTransaction extends WorkspaceOwner {
  transactionId: string;
}

export interface MavenModuleRenameTransactionState {
  transaction: MavenModuleRenameTransaction | null;
  setTransaction(transaction: MavenModuleRenameTransaction | null): void;
}

interface MutationNotice extends WorkspaceOwner {
  message: string;
  details?: string;
}

type Mutation =
  | { kind: "apply"; request: MavenModuleRenameApplyRequest }
  | { kind: "rollback"; request: MavenModuleRenameRollbackRequest };

type MutationPort = Pick<RefactorKitPort, "applyMavenModuleRename" | "rollbackMavenModuleRename">;

interface MutationOptions {
  port: MutationPort;
  getWorkspaceContext(): MavenModuleRenameWorkspace;
  beginWorkspaceWrite(): () => void;
  onSourceChanged(): void;
  reconcileChanges(
    changes: readonly RefactorKitAffectedFile[],
    isCurrent: () => boolean,
  ): Promise<string | undefined>;
  retireReview(): void;
  setError(message: string | null): void;
  setTransaction(transaction: MavenModuleRenameTransaction | null): void;
}

async function submit(port: MutationPort, mutation: Mutation) {
  if (mutation.kind === "apply") {
    const result = await port.applyMavenModuleRename(mutation.request);
    if (
      result.planId !== mutation.request.planId ||
      !result.transactionId ||
      !/^[a-f0-9]{64}$/u.test(result.snapshotHash)
    ) {
      throw new Error("RefactorKit returned an Apply result for another Maven module plan.");
    }
    return { transactionId: result.transactionId, changedFiles: result.changedFiles };
  }
  const result = await port.rollbackMavenModuleRename(mutation.request);
  if (result.transactionId !== mutation.request.transactionId || !result.rolledBack) {
    throw new Error("RefactorKit did not confirm rollback of this Maven module rename.");
  }
  return { transactionId: null, changedFiles: result.changedFiles };
}

export function useMavenModuleRenameMutation(options: MutationOptions) {
  const pending = useRef(false);
  const submittedApply = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<MutationNotice | null>(null);

  function ownsWorkspace(owner: WorkspaceOwner) {
    const active = options.getWorkspaceContext();
    return active.workspaceId === owner.workspaceId && active.generation === owner.workspaceGeneration &&
      !active.isSwitching && !active.isMetadataLoading;
  }

  async function run(mutation: Mutation) {
    const { workspaceId, workspaceGeneration } = mutation.request;
    const owner = { workspaceId, workspaceGeneration };
    const current = () => ownsWorkspace(owner);
    if (pending.current || !current()) return;

    pending.current = true;
    setBusy(true);
    setNotice(null);
    options.setError(null);
    let release: (() => void) | undefined;
    let phase: "admission" | "provider" | "editor" = "admission";
    try {
      release = options.beginWorkspaceWrite();
      if (!current()) return;
      phase = "provider";
      if (mutation.kind === "apply") submittedApply.current = mutation.request.requestId;
      const { transactionId, changedFiles } = await submit(options.port, mutation);
      if (!current()) return;

      phase = "editor";
      options.setTransaction(transactionId ? { ...owner, transactionId } : null);
      if (mutation.kind === "apply") options.retireReview();
      options.onSourceChanged();
      const warning = await options.reconcileChanges(changedFiles, current);
      if (warning && current()) setNotice({ ...owner, message: warning });
    } catch (cause) {
      if (!current()) return;
      const details = cause instanceof Error ? cause.message : undefined;
      if (phase === "editor") {
        const outcome = mutation.kind === "apply" ? "applied" : "rolled back";
        setNotice({
          ...owner,
          message: `Maven module rename ${outcome}. The editor could not refresh the affected files.`,
          details,
        });
      } else if (phase === "provider" && mutation.kind === "apply") {
        options.retireReview();
        let contextFailure: string | undefined;
        try {
          options.onSourceChanged();
        } catch (error) {
          contextFailure = error instanceof Error ? error.message : "The Java project context could not be retired.";
        }
        setNotice({
          ...owner,
          message: "Maven module rename Apply failed or could not be confirmed. Inspect the project before retrying.",
          details: [details, contextFailure].filter(Boolean).join("\n") || undefined,
        });
      } else if (mutation.kind === "rollback") {
        setNotice({
          ...owner,
          message: details ?? "The Maven module rename could not be rolled back. Inspect the project before continuing.",
        });
      } else {
        options.setError(details ?? "The editor could not prepare the workspace for a Maven module rename.");
      }
    } finally {
      try {
        release?.();
      } finally {
        submittedApply.current = null;
        pending.current = false;
        setBusy(false);
      }
    }
  }

  return {
    busy,
    notice,
    clearNotice: () => setNotice(null),
    ownsWorkspace,
    isPending: () => pending.current,
    isApplySubmitted: (requestId: string) => submittedApply.current === requestId,
    run,
  };
}
