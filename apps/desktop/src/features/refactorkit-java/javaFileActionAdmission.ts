import type { JavaLspRefactoringCapabilities, RefactorKitCapabilities } from "@ide/contracts";
import {
  javaContextRefactoringOffered,
  javaEditorMutationOffered,
  javaEditorRefactoringPreviewOffered,
  javaMutationSelectionOffered,
  javaUnifiedEditorRenameOffered,
} from "@ide/contracts";
import { javaReviewCommand, type CommandPaletteCommand, type JavaEditorFileActions } from "@ide/ui";
import { javaLspProjectReviews } from "./javaLspReviewRequest";

export type JavaFileReview = Parameters<JavaEditorFileActions["review"]>[0];
type JavaFileAction = JavaEditorFileActions["operations"][number];
type Admission = "file" | "editor-rename" | "unified-rename" | "local-rename" | "saved-cursor" | "saved-selection";

export interface JavaFileActionAvailability {
  capabilities: RefactorKitCapabilities | null;
  lspCapabilities?: JavaLspRefactoringCapabilities | null;
  sdkSelected?: boolean;
  projectContextAvailable?: boolean;
  javaWorkspaceSymbolsAvailable?: boolean;
}

const admission = {
  "format-file": "file",
  "organize-imports": "file",
  "cleanup-file": "file",
  "rename-class": "editor-rename",
  "rename-member": "editor-rename",
  "rename-symbol": "unified-rename",
  "rename-local-variable": "local-rename",
  "add-method-parameter": "saved-cursor",
  "remove-method-parameter": "saved-cursor",
  "change-method-signature": "saved-cursor",
  "reorder-method-parameters": "saved-cursor",
  "change-method-parameter-type": "saved-cursor",
  "make-static": "saved-cursor",
  "make-public": "saved-cursor",
  "change-field-type": "saved-cursor",
  "inline-method": "saved-cursor",
  "introduce-parameter-object": "saved-cursor",
  "extract-delegate": "saved-cursor",
  "extract-interface": "saved-cursor",
  "extract-superclass": "saved-cursor",
  "pull-up-member": "saved-cursor",
  "push-down-member": "saved-cursor",
  "move-member": "saved-cursor",
  "extract-constant": "saved-selection",
  "extract-variable": "saved-selection",
  "extract-method": "saved-selection",
  "extract-parameter": "saved-selection",
  "extract-field": "saved-selection",
  "inline-variable": "saved-selection",
  "inline-constant": "saved-selection",
} as const satisfies Record<JavaFileReview, Admission>;

type ReviewRoute = Exclude<Admission, "file"> | "legacy-file" | "context-file";

export function javaFileReviewRoute(state: JavaFileActionAvailability, operation: JavaFileReview): ReviewRoute | null {
  const { capabilities, sdkSelected, projectContextAvailable } = state;
  const synchronized = sdkSelected && projectContextAvailable;
  if (operation === "rename-symbol") {
    return synchronized && javaUnifiedEditorRenameOffered(capabilities) ? "unified-rename" : null;
  }
  const kind = admission[operation];
  if (kind === "file") {
    if (synchronized && javaContextRefactoringOffered(capabilities, operation, "preview")) return "context-file";
    if (operation === "cleanup-file") return null;
    const general = capabilities?.generalRefactoring;
    return general?.supported && general.preview && general.operations.includes(operation) ? "legacy-file" : null;
  }
  if (!synchronized) return null;
  if (kind === "local-rename") return javaEditorMutationOffered(capabilities, "rename-local-variable") ? kind : null;
  if (kind === "editor-rename") return javaEditorRefactoringPreviewOffered(capabilities, operation) ? kind : null;
  if (kind === "saved-cursor" &&
      (!javaMutationSelectionOffered(capabilities) || (operation === "move-member" && !state.javaWorkspaceSymbolsAvailable)))
    return null;
  return javaContextRefactoringOffered(capabilities, operation, "preview") ? kind : null;
}

export function offeredJavaFileActions(state: JavaFileActionAvailability): JavaFileAction[] {
  const managed = (Object.keys(admission) as JavaFileReview[])
    .filter((operation) => javaFileReviewRoute(state, operation) !== null);
  const capabilities = state.lspCapabilities;
  if (!state.sdkSelected || !capabilities) return managed;
  return [
    ...managed,
    ...(capabilities.changeVisibility ? ["lsp-change-visibility" as const] : []),
    ...(state.projectContextAvailable
      ? javaLspProjectReviews.filter(review => capabilities[review.capability]).map(review => review.operation)
      : []),
    ...(capabilities.extractParameter ? ["lsp-extract-parameter" as const] : []),
    ...(capabilities.extractSuperclass ? ["lsp-extract-superclass" as const] : []),
  ];
}

export function javaLspProjectRecoveryCommands(
  state: Pick<JavaFileActionAvailability, "lspCapabilities" | "projectContextAvailable">,
  synchronize: CommandPaletteCommand | undefined,
): CommandPaletteCommand[] {
  const { lspCapabilities, projectContextAvailable } = state;
  if (!synchronize || projectContextAvailable || !lspCapabilities?.available) return [];
  return javaLspProjectReviews.filter(review => lspCapabilities[review.capability]).map(review => ({
    ...synchronize,
    id: `${synchronize.id}.${review.operation}`,
    label: `Synchronize Java Project for ${review.purpose}`,
    description: [javaReviewCommand(review.operation).paletteLabel, synchronize.description].filter(Boolean).join(". "),
  }));
}
