import type { JavaSignatureQuery, JavaSignatureQueryResult } from "@ide/contracts";
import { useJavaEditorInspection, type JavaEditorInspectionDependencies } from "./useJavaEditorInspection";

type Dependencies = Omit<JavaEditorInspectionDependencies<JavaSignatureQueryResult>,
  "queryName" | "cursorMessage" | "unavailableMessage" | "port"> & {
  port: {
    querySignatureHelp(query: JavaSignatureQuery): Promise<JavaSignatureQueryResult>;
    cancel(requestId: string): Promise<void>;
  };
};

export function useJavaSignatureInspection(dependencies: Dependencies) {
  return useJavaEditorInspection({
    ...dependencies,
    queryName: "signature",
    cursorMessage: "Place the cursor inside a Java method call.",
    unavailableMessage: "Java Signature Help is unavailable.",
    port: {
      query: (query) => dependencies.port.querySignatureHelp(query),
      cancel: (requestId) => dependencies.port.cancel(requestId),
    },
  });
}
