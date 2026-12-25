import type { JavaSemanticRequest } from "@ide/contracts";
import type { JavaEditorSemantics } from "@ide/ui";
import type { createEditorStore } from "@ide/web-core/state";
import type { WorkspaceContextSnapshot } from "../workspace/useWorkspaceController";

type EditorState = Pick<ReturnType<ReturnType<typeof createEditorStore>["getState"]>,
  "activeFilePath" | "bufferLifetimes" | "contents" | "cursorPositions">;
export type CursorPosition = { line: number; column: number };

export interface JavaLanguageServiceCursorInputs {
  getWorkspaceContext(): WorkspaceContextSnapshot;
  getEditorState(): EditorState;
  getSemantics(): JavaEditorSemantics | undefined;
}

function sameDocument(left: JavaEditorSemantics["context"], right: NonNullable<JavaEditorSemantics["context"]>) {
  return left?.workspaceId === right.workspaceId && left.generation === right.generation &&
    left.document.path === right.document.path && left.document.uri === right.document.uri &&
    left.document.version === right.document.version;
}

export function captureJavaLanguageServiceCursor(
  inputs: JavaLanguageServiceCursorInputs,
  requestId: string,
  requestedPosition?: CursorPosition,
) {
  const semantics = inputs.getSemantics();
  const context = semantics?.context;
  const workspace = inputs.getWorkspaceContext();
  const editor = inputs.getEditorState();
  const path = editor.activeFilePath;
  if (!semantics || !context || !path?.endsWith(".java") || path !== context.document.path ||
      context.workspaceId !== workspace.workspaceId || workspace.isSwitching || workspace.isMetadataLoading) return;

  const cursor = requestedPosition ?? editor.cursorPositions[path];
  const lifetime = editor.bufferLifetimes.get(path);
  const text = editor.contents[path];
  if (!cursor || !lifetime || text === undefined) return;

  const workspaceGeneration = workspace.generation;
  const position = { line: cursor.line - 1, character: cursor.column - 1 };
  const request: JavaSemanticRequest = {
    workspaceId: context.workspaceId,
    generation: context.generation,
    document: { ...context.document },
    position,
    requestId,
    cancellationId: `${requestId}-cancel`,
  };

  const isCurrent = (afterOpen: boolean) => {
    const currentWorkspace = inputs.getWorkspaceContext();
    const currentEditor = inputs.getEditorState();
    const currentCursor = currentEditor.cursorPositions[path];
    return currentWorkspace.workspaceId === request.workspaceId && currentWorkspace.generation === workspaceGeneration &&
      !currentWorkspace.isSwitching && !currentWorkspace.isMetadataLoading &&
      currentEditor.bufferLifetimes.get(path) === lifetime && currentEditor.contents[path] === text &&
      (afterOpen || (currentEditor.activeFilePath === path && currentCursor?.line === position.line + 1 &&
        currentCursor.column === position.character + 1 && sameDocument(inputs.getSemantics()?.context, request)));
  };

  return { semantics, request, isCurrent };
}
