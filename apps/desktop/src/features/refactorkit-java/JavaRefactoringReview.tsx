import { javaEditorMutationOffered, type RefactorKitCapabilities } from "@ide/contracts";
import {
  JavaRefactoringPreviewDialog,
  type JavaRefactoringPreviewDialogProps,
} from "./JavaRefactoringPreviewDialog";
import {
  savedJavaRefactoringApplyOffered,
  savedJavaRefactoringRollbackOffered,
  savedJavaSafeDeletePlanQualified,
} from "./javaSavedRefactoringAvailability";
import type { JavaRefactoringController } from "./useJavaRefactoringController";

interface JavaRefactoringReviewProps extends Pick<
  JavaRefactoringPreviewDialogProps,
  | "projectContext" | "projectPath" | "workspaceGeneration"
  | "searchJavaTypes" | "searchCleanupFiles" | "availableOperations" | "applicableOperations"
> {
  controller: JavaRefactoringController;
  capabilities: RefactorKitCapabilities | null;
  navigateReference: Parameters<JavaRefactoringController["openPreviewReference"]>[2];
}

export function JavaRefactoringReview({
  controller, capabilities, navigateReference, ...view
}: JavaRefactoringReviewProps) {
  const { dialog } = controller;
  if (!dialog) return null;

  const usesProjectContext = Boolean(dialog.selection?.projectContext);
  const editorPreview = dialog.plan?.editorPreview;
  const applyAuthorityAvailable = editorPreview
    ? editorPreview.mutationMode === "durable-editor-owned" &&
      javaEditorMutationOffered(capabilities, dialog.operation)
    : savedJavaRefactoringApplyOffered(capabilities, dialog.operation, usesProjectContext) &&
      (dialog.operation !== "safe-delete" || !dialog.plan ||
        savedJavaSafeDeletePlanQualified(capabilities, dialog.plan, dialog.selection?.projectContext));

  return (
    <JavaRefactoringPreviewDialog
      {...view}
      dialog={dialog}
      capabilities={capabilities}
      applyAuthorityAvailable={applyAuthorityAvailable}
      rollbackAdvertised={savedJavaRefactoringRollbackOffered(
        capabilities, dialog.operation, usesProjectContext, dialog.result?.appliedSnapshotHash,
      )}
      onSetOperation={controller.setOperation}
      onSetTarget={controller.setTarget}
      onSetChangeIntent={controller.setChangeIntent}
      onPreview={() => { void controller.preview(); }}
      onOpenReference={(plan, location) => {
        void controller.openPreviewReference(plan, location, navigateReference);
      }}
      onApply={(plan) => { void controller.applyDisplayedPlan(plan); }}
      onRollback={(result) => { void controller.rollback(result); }}
      onUndoEditor={() => { void controller.undoEditorTransaction(); }}
      onRecoverEditor={() => { void controller.recoverEditorTransaction(); }}
      onDiscard={controller.discardDisplayedPlan}
      onCancel={controller.cancel}
    />
  );
}
