import type { CursorPosition } from "@ide/contracts";

interface EditorReviewCommand {
  readonly input: "document" | "cursor" | "selection";
  readonly editorLabel?: string;
  readonly paletteLabel?: string;
  readonly shortcut?: "Shift+Alt+O" | "Shift+F6" | "F2";
}

export const javaReviewCommands = {
  "format-file": { input: "document", editorLabel: "Review Java formatting", paletteLabel: "Review Java Formatting" },
  "organize-imports": { input: "document", editorLabel: "Review Java imports", paletteLabel: "Review Java Imports", shortcut: "Shift+Alt+O" },
  "cleanup-file": { input: "document", editorLabel: "Review Java file cleanup", paletteLabel: "Review Java File Cleanup" },
  "rename-class": { input: "cursor", editorLabel: "Review type rename at cursor", paletteLabel: "Review Java Type Rename", shortcut: "Shift+F6" },
  "rename-member": { input: "cursor", editorLabel: "Review member rename at cursor", paletteLabel: "Review Java Member Rename", shortcut: "F2" },
  "rename-symbol": { input: "cursor", editorLabel: "Review Java rename at cursor", paletteLabel: "Review Java Rename", shortcut: "F2" },
  "rename-local-variable": { input: "cursor", editorLabel: "Review local variable rename at cursor", paletteLabel: "Review Java Local Variable Rename" },
  "add-method-parameter": { input: "cursor", editorLabel: "Review adding a Java method parameter", paletteLabel: "Review Java Add Parameter" },
  "remove-method-parameter": { input: "cursor", editorLabel: "Review removing a Java method parameter", paletteLabel: "Review Java Remove Parameter" },
  "change-method-signature": { input: "cursor", editorLabel: "Review Java Parameter Rename", paletteLabel: "Review Java Parameter Rename" },
  "reorder-method-parameters": { input: "cursor", editorLabel: "Review Java method parameter order", paletteLabel: "Review Java Parameter Order" },
  "make-static": { input: "cursor", editorLabel: "Review making the Java method static", paletteLabel: "Review Make Method Static" },
  "make-public": { input: "cursor", editorLabel: "Review making the Java method public", paletteLabel: "Review Make Method Public" },
  "change-field-type": { input: "cursor", editorLabel: "Review Java field type", paletteLabel: "Review Java Field Type" },
  "change-method-parameter-type": { input: "cursor", editorLabel: "Review Java parameter type", paletteLabel: "Review Java Parameter Type" },
  "inline-variable": { input: "selection", editorLabel: "Review inlining the selected Java local" },
  "inline-method": { input: "cursor", editorLabel: "Review Java Inline Method at cursor", paletteLabel: "Review Java Inline Method" },
  "introduce-parameter-object": { input: "cursor", editorLabel: "Review Java Introduce Parameter Object at cursor", paletteLabel: "Review Java Introduce Parameter Object" },
  "extract-delegate": { input: "cursor", editorLabel: "Review Java Extract Delegate at cursor", paletteLabel: "Review Java Extract Delegate" },
  "inline-constant": { input: "selection", editorLabel: "Review inlining the selected Java constant" },
  "extract-constant": { input: "selection", editorLabel: "Review Java constant extraction" },
  "extract-variable": { input: "selection", editorLabel: "Review Java variable extraction" },
  "extract-method": { input: "selection", editorLabel: "Review Java method extraction" },
  "extract-parameter": { input: "selection", editorLabel: "Review Java parameter extraction" },
  "extract-field": { input: "selection", editorLabel: "Review Java field extraction" },
  "extract-interface": { input: "cursor", editorLabel: "Review Java interface extraction at cursor", paletteLabel: "Review Java Interface Extraction" },
  "extract-superclass": { input: "cursor", editorLabel: "Review Java superclass extraction at cursor", paletteLabel: "Review Java Superclass Extraction" },
  "pull-up-member": { input: "cursor", paletteLabel: "Review Pull Up Method" },
  "push-down-member": { input: "cursor", paletteLabel: "Review Push Down Method" },
  "move-member": { input: "cursor", editorLabel: "Review Java Move Member at cursor", paletteLabel: "Review Move Member" },
  "lsp-change-visibility": { input: "cursor", editorLabel: "Review Java visibility change at cursor", paletteLabel: "Review Java Visibility Change" },
  "lsp-change-field-type": { input: "cursor", editorLabel: "Review Java field widening in editor", paletteLabel: "Review Java Field Widening in Editor" },
  "lsp-encapsulate-field": { input: "cursor", editorLabel: "Review Java field encapsulation in editor", paletteLabel: "Review Java Field Encapsulation in Editor" },
  "lsp-extract-parameter": { input: "selection", editorLabel: "Review Java Extract Parameter" },
  "lsp-extract-superclass": { input: "cursor", editorLabel: "Review Java Extract Superclass at cursor", paletteLabel: "Review Java Extract Superclass" },
} as const satisfies Readonly<Record<string, EditorReviewCommand>>;

type Operation = keyof typeof javaReviewCommands;
type ClientPreview = Extract<Operation, `lsp-${string}`>;
type ReviewTarget = [document: { path: string; text: string; version?: number },
  cursor?: CursorPosition, selection?: { start: number; end: number }];

export interface JavaEditorFileActions {
  readonly context: { workspaceId: string; generation: number };
  readonly operations: readonly Operation[];
  review(operation: Exclude<Operation, ClientPreview>, ...target: ReviewTarget): void | Promise<void>;
  reviewLsp?(operation: ClientPreview, ...target: ReviewTarget): void;
}

export function javaReviewCommand(operation: Operation, actions?: JavaEditorFileActions): EditorReviewCommand {
  if (operation === "rename-member" && actions?.operations.includes("rename-symbol"))
    return { ...javaReviewCommands[operation], shortcut: undefined };
  return javaReviewCommands[operation];
}

function isClientPreview(operation: Operation): operation is ClientPreview {
  return operation.startsWith("lsp-");
}

export function reviewJavaEditorCommand(
  actions: JavaEditorFileActions,
  operation: Operation,
  ...target: ReviewTarget
): void | Promise<void> {
  if (!isClientPreview(operation)) return actions.review(operation, ...target);
  if (!actions.reviewLsp) throw new Error("RefactorKit's client-managed Java preview is unavailable.");
  actions.reviewLsp(operation, ...target);
}
