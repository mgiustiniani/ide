import { javaNavigationRefusal, type JavaNavigationRequest } from "@ide/contracts";
import type { JavaEditorNavigation } from "@ide/ui";
import type { createEditorStore } from "@ide/web-core/state";

type EditorStore = Pick<ReturnType<typeof createEditorStore>, "getState" | "subscribe">;

export async function queryJavaPositionAtCursor(
  navigation: Pick<JavaEditorNavigation, "query" | "cancel">,
  request: JavaNavigationRequest,
  editor: EditorStore,
) {
  const isCurrent = () => {
    const state = editor.getState();
    const cursor = state.cursorPositions[request.document.path];
    return state.activeFilePath === request.document.path &&
      cursor?.line === request.position.line + 1 &&
      cursor.column === request.position.character + 1;
  };
  const refusal = () => javaNavigationRefusal(request, "refused", "The Java editor cursor changed. Run the query again.");
  if (!isCurrent()) return refusal();

  let retire!: () => void;
  const changed = new Promise<ReturnType<typeof javaNavigationRefusal>>((resolve) => {
    retire = () => resolve(refusal());
  });
  let retired = false;
  const unsubscribe = editor.subscribe(() => {
    if (retired || isCurrent()) return;
    retired = true;
    retire();
    try {
      navigation.cancel(request.requestId);
    } catch {
      // Local retirement must not interrupt an editor update if provider cancellation fails.
    }
  });
  try {
    return await Promise.race([navigation.query(request), changed]);
  } finally {
    unsubscribe();
  }
}
