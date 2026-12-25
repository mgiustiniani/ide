import type { CursorPosition, RefactorKitChangeIntent, RefactoringTarget } from "@ide/contracts";
import type { JavaFileReview } from "./javaFileActionAdmission";

type ManagedOperation = Exclude<JavaFileReview, "rename-symbol">;
type TextSelection = { start: number; end: number };

export function workspaceJavaReviewPath(path: string, rootPath: string): string {
  const root = rootPath.replace(/\\/g, "/").replace(/\/$/u, "");
  const normalized = path.replace(/\\/g, "/");
  const relative = normalized.startsWith(root + "/") ? normalized.slice(root.length + 1) : normalized;
  if (relative.startsWith("/") || /^[A-Za-z]:/u.test(relative) ||
      relative.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new Error("The Java file must be inside the current workspace.");
  }
  return relative;
}

function cursorOffset(text: string, { line, column }: CursorPosition): number {
  let start = 0;
  for (let current = 1; current < line; current += 1) {
    const newline = text.indexOf("\n", start);
    if (newline < 0) throw new Error("The Java cursor position is outside the saved source.");
    start = newline + 1;
  }
  const newline = text.indexOf("\n", start);
  const end = newline < 0 ? text.length : newline - (text[newline - 1] === "\r" ? 1 : 0);
  const offset = start + column - 1;
  if (offset > end) throw new Error("The Java cursor position is outside the saved source.");
  return offset;
}

export function javaCursorReviewTarget(operation: ManagedOperation, path: string, text: string,
  cursor: CursorPosition, needsOffset: boolean): RefactoringTarget {
  const kind = operation === "rename-class" || operation === "extract-interface" || operation === "extract-superclass"
    ? "class" : "member";
  if (!needsOffset) return { kind, path, identity: "@cursor" };
  const offset = cursorOffset(text, cursor);
  return { kind, path, identity: "@cursor", selection: { start: offset, end: offset } };
}

export function javaCursorReviewIntent(operation: ManagedOperation): RefactorKitChangeIntent | undefined {
  switch (operation) {
    case "extract-interface": return { operation, interfaceName: "", methodName: "" };
    case "extract-superclass": return { operation, superclassName: "", methodName: "" };
    case "pull-up-member":
    case "push-down-member": return { operation, targetType: "" };
    case "move-member": return { operation, targetType: "", targetPath: "", targetPosition: { line: 0, character: 0 } };
    default: return undefined;
  }
}

function splitsSurrogatePair(text: string, offset: number): boolean {
  const prior = text.charCodeAt(offset - 1);
  const next = text.charCodeAt(offset);
  return prior >= 0xd800 && prior <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
}

export function javaSelectionReview(operation: ManagedOperation, path: string, text: string, selection?: TextSelection):
  { target: RefactoringTarget; intent: RefactorKitChangeIntent | undefined } {
  const inline = operation === "inline-variable" || operation === "inline-constant";
  if (!selection || !Number.isSafeInteger(selection.start) || !Number.isSafeInteger(selection.end) ||
      selection.start < 0 || selection.end <= selection.start || selection.end > text.length) {
    if (inline) throw new Error("Select a Java identifier in the synchronized project before review.");
    if (operation === "extract-method")
      throw new Error("Select Java statements in the synchronized project before reviewing Extract Method.");
    throw new Error("Select a Java expression in the synchronized project before review.");
  }
  if (splitsSurrogatePair(text, selection.start) || splitsSurrogatePair(text, selection.end))
    throw new Error("The selected range splits a Unicode character.");
  if (inline) return {
    target: { kind: operation === "inline-variable" ? "local-binding" : "member", path,
      identity: text.slice(selection.start, selection.end), selection: { ...selection } },
    intent: undefined,
  };
  const target: RefactoringTarget = { kind: "file", path, identity: path, selection: { ...selection } };
  switch (operation) {
    case "extract-method": return { target, intent: { operation, methodName: "" } };
    case "extract-constant":
    case "extract-variable":
    case "extract-parameter":
    case "extract-field": return { target, intent: { operation, name: "" } };
    default: throw new Error("This Java review does not take a selected range.");
  }
}
