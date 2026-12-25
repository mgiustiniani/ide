import type {
  JavaEditorDocument,
  JavaLspRefactoringCapabilities,
  JavaLspRefactoringPreviewRequest,
} from "@ide/contracts";

export type JavaLspEditorOperation =
  | "lsp-change-visibility"
  | "lsp-change-field-type"
  | "lsp-encapsulate-field"
  | "lsp-extract-parameter"
  | "lsp-extract-superclass";
type Cursor = { line: number; column: number };
export type JavaLspRefactoringIntent = {
  operation: JavaLspEditorOperation;
  document: { path: string; text: string };
  cursor?: Cursor;
  selection?: { start: number; end: number };
};
export interface JavaLspReviewAuthority {
  workspaceId: string;
  generation: number;
  projectPath: string;
  sdkHome: string;
  contextRevision: number;
}

export const javaLspReviewCapability = {
  "lsp-change-visibility": "changeVisibility",
  "lsp-change-field-type": "changeType",
  "lsp-encapsulate-field": "encapsulateField",
  "lsp-extract-parameter": "extractParameter",
  "lsp-extract-superclass": "extractSuperclass",
} as const satisfies Record<JavaLspEditorOperation, keyof JavaLspRefactoringCapabilities>;

export const javaLspProjectReviews = [
  { operation: "lsp-change-field-type", capability: javaLspReviewCapability["lsp-change-field-type"], purpose: "Field Widening" },
  { operation: "lsp-encapsulate-field", capability: javaLspReviewCapability["lsp-encapsulate-field"], purpose: "Field Encapsulation" },
] as const satisfies readonly {
  operation: JavaLspEditorOperation;
  capability: keyof JavaLspRefactoringCapabilities;
  purpose: string;
}[];

export function requiresSynchronizedJavaProject(operation: JavaLspEditorOperation) {
  return javaLspProjectReviews.some(review => review.operation === operation);
}

function positionAt(text: string, offset: number) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > text.length)
    throw new Error("The Java selection is obsolete.");
  const lines = text.slice(0, offset).split("\n");
  const last = lines.at(-1) ?? "";
  if (last.endsWith("\r")) throw new Error("The Java selection ends inside a line ending.");
  return { line: lines.length - 1, character: last.length };
}

function cursorPosition(cursor: Cursor | undefined) {
  if (
    !cursor ||
    !Number.isSafeInteger(cursor.line) ||
    !Number.isSafeInteger(cursor.column) ||
    cursor.line < 1 ||
    cursor.column < 1
  )
    throw new Error("Place the cursor on the Java declaration before previewing.");
  return { line: cursor.line - 1, character: cursor.column - 1 };
}

export function javaLspReviewRequest(
  intent: JavaLspRefactoringIntent,
  authority: JavaLspReviewAuthority,
  documents: JavaEditorDocument[],
  names: { parameter: string; superclass: string; method: string },
): JavaLspRefactoringPreviewRequest {
  const source = documents.find(document => document.path === intent.document.path);
  if (!source) throw new Error("Save the selected Java source before requesting a RefactorKit LSP preview.");
  if (source.text !== intent.document.text)
    throw new Error("The Java source changed; repeat the operation from the editor.");
  const base = {
    workspaceId: authority.workspaceId,
    generation: authority.generation,
    projectPath: authority.projectPath,
    sdkHome: authority.sdkHome,
    file: intent.document.path,
    documents,
  };
  if (intent.operation === "lsp-change-visibility")
    return {
      ...base,
      operation: "changeVisibility",
      position: cursorPosition(intent.cursor),
      visibility: "public",
    };
  if (intent.operation === "lsp-change-field-type")
    return {
      ...base,
      operation: "changeType",
      position: cursorPosition(intent.cursor),
      newType: "long",
    };
  if (intent.operation === "lsp-encapsulate-field")
    return { ...base, operation: "encapsulateField", position: cursorPosition(intent.cursor) };
  if (intent.operation === "lsp-extract-parameter") {
    const selection = intent.selection;
    if (!selection || selection.end <= selection.start)
      throw new Error("Select a Java expression before previewing Extract Parameter.");
    return {
      ...base,
      operation: "extractParameter",
      range: {
        start: positionAt(source.text, selection.start),
        end: positionAt(source.text, selection.end),
      },
      name: names.parameter.trim(),
    };
  }
  return {
    ...base,
    operation: "extractSuperclass",
    position: cursorPosition(intent.cursor),
    superclassName: names.superclass.trim(),
    methodName: names.method.trim(),
  };
}
