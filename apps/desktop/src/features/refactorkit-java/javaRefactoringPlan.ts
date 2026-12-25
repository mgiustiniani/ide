import type {
  JavaFormatterProfile,
  JavaProjectOperationContext,
  RefactorKitChangeIntent,
  RefactorPreviewRequest,
  RefactorPreviewResult,
  RefactoringOperation,
  RefactoringTarget,
} from "@ide/contracts";
import { javaProjectContextAttestationMatches } from "@ide/contracts";
import type { RefactorKitPort } from "@ide/web-core";

/** Workspace and request authority captured when a Java review starts. */
export interface JavaRefactoringSelection {
  expectedSelectionHash?: string;
  editorMutationMode?: "durable-editor-owned";
  editorDirtyPaths?: string[];
  editorOverlay?: RefactorPreviewRequest["editorOverlay"];
  projectContext?: JavaProjectOperationContext;
  formatterProfile?: JavaFormatterProfile;
  operation: RefactoringOperation;
  target: RefactoringTarget;
  workspaceId: string;
  workspaceGeneration: number;
  selectionGeneration: number;
  requestId: string;
  changeIntent?: RefactorKitChangeIntent;
}

export function javaRefactoringPreviewRequest(
  selection: JavaRefactoringSelection,
): RefactorPreviewRequest {
  return {
    operation: selection.operation,
    target: selection.target,
    authority: {
      workspaceId: selection.workspaceId,
      workspaceGeneration: selection.workspaceGeneration,
    },
    selectionGeneration: selection.selectionGeneration,
    requestId: selection.requestId,
    ...(selection.changeIntent ? { changeIntent: structuredClone(selection.changeIntent) } : {}),
    ...(selection.projectContext ? { projectContext: selection.projectContext } : {}),
    ...(selection.formatterProfile ? { formatterProfile: selection.formatterProfile } : {}),
    ...(selection.editorOverlay ? { editorOverlay: selection.editorOverlay } : {}),
    ...(selection.editorMutationMode ? { editorMutationMode: selection.editorMutationMode } : {}),
    ...(selection.expectedSelectionHash
      ? { expectedSelectionHash: selection.expectedSelectionHash }
      : {}),
  };
}

export function discardJavaRefactoringPlan(provider: RefactorKitPort, plan: RefactorPreviewResult) {
  return provider.discardRefactoring({
    planId: plan.planId,
    workspaceId: plan.authority.workspaceId,
    workspaceGeneration: plan.authority.workspaceGeneration,
    selectionGeneration: plan.selectionGeneration,
    requestId: plan.requestId,
  });
}

function sameTarget(expected: RefactoringTarget, actual: RefactoringTarget) {
  return (
    expected.kind === actual.kind &&
    expected.path === actual.path &&
    expected.identity === actual.identity &&
    expected.selection?.start === actual.selection?.start &&
    expected.selection?.end === actual.selection?.end
  );
}

function matchesEditorPreview(selection: JavaRefactoringSelection, plan: RefactorPreviewResult) {
  const { editorPreview } = plan;
  const overlay = selection.editorOverlay;
  if (!overlay) return editorPreview === undefined;
  if (!editorPreview) return false;
  return (
    (!plan.applyEligibility.eligible || selection.editorMutationMode === "durable-editor-owned") &&
    editorPreview.mutationMode === selection.editorMutationMode &&
    editorPreview.baseSnapshotHash === selection.projectContext?.snapshotHash &&
    editorPreview.documents.length === overlay.documents.length &&
    overlay.documents.every(({ path, version }) =>
      editorPreview.documents.some(
        (document) => document.path === path && document.version === version,
      ),
    )
  );
}

export function matchesJavaRefactoringPreview(
  selection: JavaRefactoringSelection,
  plan: RefactorPreviewResult,
) {
  return (
    plan.authority.workspaceId === selection.workspaceId &&
    plan.authority.workspaceGeneration === selection.workspaceGeneration &&
    plan.selectionGeneration === selection.selectionGeneration &&
    plan.requestId === selection.requestId &&
    plan.operation === selection.operation &&
    sameTarget(selection.target, plan.target) &&
    javaProjectContextAttestationMatches(selection.projectContext, plan.projectContext) &&
    matchesEditorPreview(selection, plan) &&
    (!selection.projectContext ||
      (typeof plan.diffTruncated === "boolean" &&
        (!plan.diffTruncated || !plan.applyEligibility.eligible)))
  );
}
