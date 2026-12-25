import {
  javaContextRefactoringOffered,
  javaRefactoringMutationAuthorized,
  javaSafeDeleteReferenceAnalysisAuthority,
  type JavaProjectOperationContext,
  type RefactorKitCapabilities,
  type RefactorPreviewResult,
  type RefactoringOperation,
} from "@ide/contracts";

export function savedJavaSafeDeletePlanQualified(
  capabilities: RefactorKitCapabilities | null,
  plan: RefactorPreviewResult,
  context: JavaProjectOperationContext | undefined,
): boolean {
  const authority = javaSafeDeleteReferenceAnalysisAuthority(capabilities);
  if (authority === "complete-project") return plan.referenceAnalysis === undefined;
  const analysis = plan.referenceAnalysis;
  const [file] = plan.affectedFiles;
  return authority === "conditional-snapshot-bound" && context !== undefined && !context.gradle &&
    analysis?.schemaVersion === "java-safe-delete-reference-analysis-v1" &&
    analysis.managedApplyAuthority === "snapshot-bound" && analysis.snapshotHash === context.snapshotHash &&
    plan.target.kind === "class" && plan.affectedFiles.length === 1 && file?.change === "delete" &&
    file.path === plan.target.path && plan.evidence.some(({ kind }) => kind === "JDT_BINDING");
}

export function savedJavaRefactoringApplyOffered(
  capabilities: RefactorKitCapabilities | null,
  operation: RefactoringOperation,
  usesProjectContext: boolean,
): boolean {
  if (usesProjectContext) {
    return javaContextRefactoringOffered(capabilities, operation, "apply");
  }
  const general = capabilities?.generalRefactoring;
  return Boolean(
    general?.supported &&
    general.apply &&
    general.operations.includes(operation) &&
    javaRefactoringMutationAuthorized(capabilities, operation),
  );
}

export function savedJavaRefactoringRollbackOffered(
  capabilities: RefactorKitCapabilities | null,
  operation: RefactoringOperation,
  usesProjectContext: boolean,
  appliedSnapshotHash: string | undefined,
): boolean {
  if (usesProjectContext) {
    return Boolean(
      appliedSnapshotHash && javaContextRefactoringOffered(capabilities, operation, "rollback"),
    );
  }
  const general = capabilities?.generalRefactoring;
  return Boolean(general?.supported && general.rollback);
}
