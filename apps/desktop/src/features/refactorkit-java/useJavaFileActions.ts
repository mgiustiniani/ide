import { useLayoutEffect, useMemo, useRef } from "react";
import { javaContextRefactoringOffered, javaMutationSelectionOffered, type CursorPosition } from "@ide/contracts";
import type { JavaEditorFileActions } from "@ide/ui";
import type { EditorViewModel } from "@ide/web-core";
import type { JavaRefactoringController } from "./useJavaRefactoringController";
import { javaFileReviewRoute, offeredJavaFileActions, type JavaFileActionAvailability } from "./javaFileActionAdmission";
import { javaCursorReviewIntent, javaCursorReviewTarget, javaSelectionReview, workspaceJavaReviewPath } from "./javaFileReviewTarget";

type Document = Parameters<JavaEditorFileActions["review"]>[1];
type Workspace = JavaEditorFileActions["context"] & { rootPath: string };

interface Dependencies extends JavaFileActionAvailability {
  workspaceId: string | null;
  generation: number;
  rootPath: string | null;
  getCursorPosition(path: string): CursorPosition | null;
  getContext(): { workspaceId: string | null; generation: number; isSwitching: boolean };
  getEditorState(): { activeFilePath: string | null; contents: Record<string, string> };
  subscribeEditor(listener: () => void): () => void;
  editor: Pick<EditorViewModel, "reviewSavedBuffers">;
  refactoring: Pick<JavaRefactoringController, "open" | "isWriting" | "openRenameAtCursor">;
  reviewLsp?: JavaEditorFileActions["reviewLsp"];
}

function currentDocument(state: Dependencies, workspace: Workspace, document: Document): boolean {
  const context = state.getContext();
  const editor = state.getEditorState();
  return !context.isSwitching && context.workspaceId === workspace.workspaceId &&
    context.generation === workspace.generation && state.rootPath === workspace.rootPath &&
    editor.activeFilePath === document.path && editor.contents[document.path] === document.text;
}

function currentCursor(state: Dependencies, path: string, cursor?: CursorPosition): cursor is CursorPosition {
  if (!cursor || !Number.isInteger(cursor.line) || !Number.isInteger(cursor.column) ||
      cursor.line < 1 || cursor.column < 1) return false;
  const live = state.getCursorPosition(path);
  return live?.line === cursor.line && live.column === cursor.column;
}

function reviewUnifiedRename(state: Dependencies, path: string, text: string, cursor: CursorPosition,
  current: () => boolean): Promise<void> {
  let retired = false;
  const unsubscribe = state.subscribeEditor(() => { if (!current()) retired = true; });
  try {
    return Promise.resolve(state.refactoring.openRenameAtCursor(
      { path, text }, cursor, () => !retired && current(),
    )).finally(unsubscribe);
  } catch (error) {
    unsubscribe();
    throw error;
  }
}

export function useJavaFileActions(dependencies: Dependencies): JavaEditorFileActions | undefined {
  const { workspaceId, generation, rootPath } = dependencies;
  const operations = offeredJavaFileActions(dependencies);
  const key = operations.join(",");
  const canRename = operations.includes("rename-symbol");
  const renameAuthority = useMemo(() => canRename ? { workspaceId, generation, rootPath } : null,
    [canRename, workspaceId, generation, rootPath]);
  const latest = useRef<{ dependencies: Dependencies; renameAuthority: typeof renameAuthority } | null>(null);
  useLayoutEffect(() => {
    latest.current = { dependencies, renameAuthority };
    return () => { latest.current = null; };
  }, [dependencies, renameAuthority]);

  return useMemo(() => {
    if (!workspaceId || !rootPath || !key) return undefined;
    const context = { workspaceId, generation };
    const workspace = { ...context, rootPath };
    return {
      context,
      operations: key.split(",") as JavaEditorFileActions["operations"],
      review(operation, document, cursor, selection) {
        const captured = latest.current;
        const current = captured?.dependencies;
        if (!current || !currentDocument(current, workspace, document) ||
            current.refactoring.isWriting || !document.path.endsWith(".java"))
          throw new Error("The Java file action is obsolete or unavailable.");

        const path = workspaceJavaReviewPath(document.path, rootPath);
        const route = javaFileReviewRoute(current, operation);
        if (!route) throw new Error("RefactorKit does not advertise this Java file operation.");
        if (operation === "rename-symbol") {
          if (!currentCursor(current, document.path, cursor))
            throw new Error("The Java editor changed. Invoke Rename again.");
          return reviewUnifiedRename(current, path, document.text, cursor, () => {
            const live = latest.current;
            return live !== null && live.renameAuthority === captured.renameAuthority &&
              currentDocument(live.dependencies, workspace, document) &&
              currentCursor(live.dependencies, document.path, cursor);
          });
        }
        if (route === "legacy-file" || route === "context-file") {
          if (route === "legacy-file" || operation === "cleanup-file") current.editor.reviewSavedBuffers();
          current.refactoring.open(operation, { kind: "file", path, identity: path });
          return;
        }
        if (route === "saved-selection") {
          const { target, intent } = javaSelectionReview(operation, path, document.text, selection);
          current.editor.reviewSavedBuffers();
          current.refactoring.open(operation, target, undefined, intent, { path: document.path, text: document.text });
          return;
        }
        if (!currentCursor(current, document.path, cursor))
          throw new Error("RefactorKit cursor selection is unavailable or obsolete.");
        if (route === "local-rename") {
          current.refactoring.open(operation, { kind: "local-binding", path, identity: "@cursor" },
            { path, ...cursor }, undefined, { path, text: document.text });
          return;
        }
        const needsSavedSource = route === "saved-cursor";
        if (needsSavedSource) current.editor.reviewSavedBuffers();
        const withOffset = needsSavedSource || (operation === "rename-member" &&
          javaMutationSelectionOffered(current.capabilities) &&
          javaContextRefactoringOffered(current.capabilities, operation, "preview"));
        const target = javaCursorReviewTarget(operation, path, document.text, cursor, withOffset);
        const intent = javaCursorReviewIntent(operation);
        if (intent) current.refactoring.open(operation, target, { path, ...cursor }, intent);
        else current.refactoring.open(operation, target, { path, ...cursor });
      },
      reviewLsp: dependencies.reviewLsp,
    };
  }, [workspaceId, generation, rootPath, key, dependencies.reviewLsp]);
}
