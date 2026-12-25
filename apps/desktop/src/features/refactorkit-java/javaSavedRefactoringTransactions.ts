import type {
  RefactorApplyRequest,
  RefactorKitAffectedFile,
  RefactorRollbackRequest,
} from "@ide/contracts";
import type { RefactorKitPort } from "@ide/web-core";

/** Publishes a completed provider write only in the activation that submitted it. */
export interface SavedJavaRefactoringEffects {
  isCurrent(): boolean;
  retireProjectContext(): void;
  reconcileChanges(
    changes: readonly RefactorKitAffectedFile[],
    isCurrent: () => boolean,
  ): Promise<string | undefined> | undefined;
}

async function reconcileSavedFiles(
  effects: SavedJavaRefactoringEffects,
  changes: readonly RefactorKitAffectedFile[],
  refreshFailure: string,
) {
  if (!effects.isCurrent()) return;
  try {
    return await effects.reconcileChanges(changes, effects.isCurrent);
  } catch {
    return refreshFailure;
  }
}

export async function applySavedJavaRefactoring(
  provider: RefactorKitPort,
  request: RefactorApplyRequest,
  effects: SavedJavaRefactoringEffects,
) {
  try {
    const result = await provider.applyRefactoring(request);
    const applied = result.outcome === "applied";
    const correlated =
      result.planId === request.planId &&
      result.operation === request.operation &&
      (!applied ||
        !request.projectContext ||
        result.appliedContextHash === request.projectContext.contextHash);
    let reconciliationMessage: string | undefined;
    if (applied && correlated) {
      reconciliationMessage = await reconcileSavedFiles(
        effects,
        result.changedFiles,
        "The refactoring was applied, but some editor views could not be refreshed. Compare open buffers with disk before saving.",
      );
    }
    if ((applied || result.outcome === "indeterminate") && effects.isCurrent()) {
      effects.retireProjectContext();
    }
    return { result, correlated, reconciliationMessage };
  } catch (error) {
    if (effects.isCurrent()) effects.retireProjectContext();
    throw error;
  }
}

export async function rollbackSavedJavaRefactoring(
  provider: RefactorKitPort,
  request: RefactorRollbackRequest,
  effects: SavedJavaRefactoringEffects,
) {
  try {
    const result = await provider.rollbackRefactoring(request);
    const context = request.projectContext;
    if (
      context &&
      result.rolledBack &&
      (result.rolledBackContextHash !== context.contextHash ||
        result.restoredSnapshotHash !== context.snapshotHash)
    ) {
      throw new Error(
        "Rollback write outcome is unknown: the original Java authority was not confirmed.",
      );
    }
    let reconciliationMessage: string | undefined;
    if (result.rolledBack && result.transactionId === request.transactionId && effects.isCurrent()) {
      effects.retireProjectContext();
      reconciliationMessage = await reconcileSavedFiles(
        effects,
        result.changedFiles,
        "Rollback completed, but some editor views could not be refreshed. Compare open buffers with disk before saving.",
      );
    }
    return { result, reconciliationMessage };
  } catch (error) {
    if (effects.isCurrent()) effects.retireProjectContext();
    throw error;
  }
}
