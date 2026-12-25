import type {
  JavaEditorPositionQuery,
  JavaSignatureQueryResult,
  JavaStaticCompletionItem,
  JavaStaticCompletionResult,
} from "@ide/contracts";
import type { EditorViewModel } from "@ide/web-core";
import { useJavaEditorInspection, type JavaEditorInspectionDependencies } from "./useJavaEditorInspection";
import { useJavaSignatureInspection } from "./useJavaSignatureInspection";

type StaticMethods = Extract<JavaStaticCompletionResult, { status: "ready" }>;
interface Options extends Omit<JavaEditorInspectionDependencies<JavaStaticCompletionResult>,
  "enabled" | "queryName" | "cursorMessage" | "unavailableMessage" | "editor" | "projectBlock" | "port"> {
  canShowSignature: boolean;
  canCompleteStaticMethod: boolean;
  editor: Pick<EditorViewModel, "captureEditorBuffers" | "cursorPosition" | "updateContent">;
  port: {
    querySignatureHelp(query: JavaEditorPositionQuery): Promise<JavaSignatureQueryResult>;
    queryStaticCompletion(query: JavaEditorPositionQuery): Promise<JavaStaticCompletionResult>;
    cancel(requestId: string): Promise<void>;
  };
  projectBlock(purpose: string): string | undefined;
  revealCaret(path: string, point: { lineNumber: number; column: number }): void;
}

export function useJavaEditorAssistance(options: Options) {
  const signature = useJavaSignatureInspection({
    ...options,
    enabled: options.canShowSignature,
    projectBlock: () => options.projectBlock("showing the signature"),
  });
  const completion = useJavaEditorInspection({
    ...options,
    enabled: options.canCompleteStaticMethod,
    queryName: "static-completion",
    cursorMessage: "Place the cursor after a Java static method prefix.",
    unavailableMessage: "Java static method completion is unavailable.",
    projectBlock: () => options.projectBlock("completing a static method"),
    port: {
      query: (query) => options.port.queryStaticCompletion(query),
      cancel: (requestId) => options.port.cancel(requestId),
    },
  });

  const showSignature = () => { void signature.inspect(completion.dismiss); };
  const completeStaticMethod = () => { void completion.inspect(signature.dismiss); };
  const dismissCompletion = () => {
    completion.dismiss();
    const path = options.getActivePath();
    const caret = path ? options.editor.cursorPosition(path) : undefined;
    if (path && caret) options.revealCaret(path, { lineNumber: caret.line, column: caret.column });
  };
  const acceptCompletion = (result: StaticMethods, item: JavaStaticCompletionItem) => {
    if (!result.items.includes(item)) return;
    completion.accept(result, ({ document, position }) => {
      const { start, end, label } = item;
      options.editor.updateContent(document.path, document.text.slice(0, start) + label + document.text.slice(end));
      options.revealCaret(document.path, {
        lineNumber: position.line + 1,
        column: position.character + label.length - (end - start) + 1,
      });
    });
  };
  return {
    signatureNotice: signature.notice, showSignature, dismissSignature: signature.dismiss,
    completionNotice: completion.notice, completeStaticMethod, dismissCompletion, acceptCompletion,
    signatureNeedsJavaProject: signature.needsJavaProject,
    completionNeedsJavaProject: completion.needsJavaProject,
  };
}
