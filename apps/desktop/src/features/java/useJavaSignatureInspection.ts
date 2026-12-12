import { useCallback, useLayoutEffect, useRef, useState } from "react";
import {
  captureJavaProjectOperationContext,
  type JavaEffectiveProjectContext,
  type JavaProjectContextSettings,
  type JavaSignatureQuery,
  type JavaSignatureQueryResult,
} from "@ide/contracts";
import type { EditorViewModel } from "@ide/web-core";

type Notice = { status: "loading" } | JavaSignatureQueryResult;
type Cursor = { line: number; column: number };
interface Dependencies {
  enabled: boolean;
  runtimeIdentity: string;
  port: {
    querySignatureHelp(query: JavaSignatureQuery): Promise<JavaSignatureQueryResult>;
    cancel(requestId: string): Promise<void>;
  };
  editor: Pick<EditorViewModel, "captureEditorBuffers" | "cursorPosition">;
  getActivePath(): string | null;
  getWorkspace(): { workspaceId: string | null; generation: number; isSwitching: boolean };
  getProject(): { settings: JavaProjectContextSettings; context: JavaEffectiveProjectContext | null };
  getProjectRevision(): number;
  projectBlock(): string | undefined;
  captureBuildInputs(): () => boolean;
  subscribeEditor(listener: () => void): () => void;
  retireContext(message: string): void;
}
interface Inspection {
  request: JavaSignatureQuery;
  runtimeIdentity: string;
  cursor: Cursor;
  revision: number;
  verifyBuffers(): void;
  buildInputsCurrent(): boolean;
  cancel(): void;
}

function capture(d: Dependencies): Inspection {
  const { workspaceId, generation, isSwitching } = d.getWorkspace();
  const path = d.getActivePath();
  const cursor = path && d.editor.cursorPosition(path);
  if (!workspaceId || isSwitching || !path?.endsWith(".java") || !cursor)
    throw new Error("Place the cursor inside a Java method call.");
  const block = d.projectBlock();
  if (block) throw new Error(block);
  const projectContext = captureJavaProjectOperationContext(d.getProject());
  if (!projectContext) throw new Error("Select a project JDK and synchronize in Java Project.");
  const buffers = d.editor.captureEditorBuffers();
  const prefix = projectContext.projectPath;
  const documents = buffers.documents.filter(row => row.path.endsWith(".java") &&
    (!prefix || row.path.startsWith(`${prefix}/`)));
  const selected = documents.find(row => row.path === path);
  if (!selected) throw new Error("The active Java buffer is outside the synchronized project.");
  const requestId = `java-signature-${crypto.randomUUID()}`;
  return {
    request: {
      workspaceId, generation, requestId, projectContext,
      document: { path, text: selected.text, version: selected.version },
      position: { line: cursor.line - 1, character: cursor.column - 1 },
      editorOverlay: { documents: documents.map(({ path, text, version }) => ({ path, text, version })) },
    },
    runtimeIdentity: d.runtimeIdentity, revision: d.getProjectRevision(), cursor, verifyBuffers: buffers.verify,
    buildInputsCurrent: d.captureBuildInputs(),
    cancel: () => { void d.port.cancel(requestId).catch(() => undefined); },
  };
}

function isCurrent(d: Dependencies, inspection: Inspection): boolean {
  const { workspaceId, generation, isSwitching } = d.getWorkspace();
  const { request, revision, cursor } = inspection;
  const currentCursor = d.editor.cursorPosition(request.document.path);
  if (!d.enabled || d.runtimeIdentity !== inspection.runtimeIdentity || isSwitching || workspaceId !== request.workspaceId ||
      generation !== request.generation || d.getActivePath() !== request.document.path ||
      currentCursor?.line !== cursor.line || currentCursor.column !== cursor.column ||
      revision !== d.getProjectRevision() || d.projectBlock() || !inspection.buildInputsCurrent())
    return false;
  try {
    inspection.verifyBuffers();
    return true;
  } catch {
    return false;
  }
}

export function useJavaSignatureInspection(dependencies: Dependencies) {
  const latest = useRef(dependencies);
  latest.current = dependencies;
  const current = useRef<Inspection | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const dismiss = useCallback(() => {
    current.current?.cancel();
    current.current = null;
    setNotice(null);
  }, []);
  const { workspaceId, generation } = dependencies.getWorkspace();
  const path = dependencies.getActivePath();
  useLayoutEffect(dismiss, [dependencies.enabled, workspaceId, generation, path, dismiss]);
  useLayoutEffect(() => dependencies.subscribeEditor(() => {
    if (current.current && !isCurrent(latest.current, current.current)) dismiss();
  }), [dependencies.subscribeEditor, dismiss]);
  useLayoutEffect(() => {
    if (current.current && !isCurrent(dependencies, current.current)) dismiss();
  });
  useLayoutEffect(() => () => {
    current.current?.cancel();
    current.current = null;
  }, []);

  const inspect = async () => {
    dismiss();
    const d = latest.current;
    if (!d.enabled) return;
    let inspection: Inspection;
    try {
      inspection = capture(d);
    } catch (error) {
      setNotice({ status: "unavailable", message: error instanceof Error ? error.message : "The Java editor is unavailable." });
      return;
    }
    current.current = inspection;
    setNotice({ status: "loading" });
    try {
      const result = await d.port.querySignatureHelp(inspection.request);
      if (current.current !== inspection) return;
      if (!isCurrent(latest.current, inspection)) { dismiss(); return; }
      setNotice(result);
      if (result.status !== "ready" && result.projectContextRetired) {
        current.current = null;
        d.retireContext(result.message);
      }
    } catch (error) {
      if (current.current !== inspection) return;
      if (!isCurrent(latest.current, inspection)) { dismiss(); return; }
      setNotice({ status: "unavailable", message: error instanceof Error ? error.message : "Java Signature Help is unavailable." });
    }
  };

  return { notice, inspect, dismiss };
}
