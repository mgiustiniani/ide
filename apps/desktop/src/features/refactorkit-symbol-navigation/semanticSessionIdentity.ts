import type { SavedSnapshotSemanticSessionStartResult } from "@ide/contracts";

/** Compare the authority of two captured sessions without depending on object identity. */
export function sameSemanticSession(
  left: Readonly<SavedSnapshotSemanticSessionStartResult> | null,
  right: Readonly<SavedSnapshotSemanticSessionStartResult> | null,
): boolean {
  if (!left || !right) return left === right;
  return (
    left.languageId === right.languageId && left.workspaceRoot === right.workspaceRoot &&
    left.workspaceId === right.workspaceId && left.workspaceGeneration === right.workspaceGeneration &&
    left.sessionId === right.sessionId && left.semanticLease === right.semanticLease &&
    left.startSnapshotHash === right.startSnapshotHash &&
    left.providerProjectSnapshotIdentity === right.providerProjectSnapshotIdentity &&
    left.provider === right.provider && left.providerVersion === right.providerVersion &&
    left.backend === right.backend
  );
}
