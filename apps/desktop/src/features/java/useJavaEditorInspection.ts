import { useCallback, useLayoutEffect, useRef, useState } from "react";
import {
  captureJavaProjectOperationContext,
  type JavaEffectiveProjectContext,
  type JavaProjectContextSettings,
  type JavaEditorPositionQuery,
} from "@ide/contracts";
import type { EditorViewModel } from "@ide/web-core";

type Refusal = {
  status: "unavailable" | "refused";
  message: string;
  projectContextRetired?: true;
  projectContextRequired?: true;
};
type QueryResult = { status: "ready" } | Refusal;
type Notice<Result> = { status: "loading" } | Refusal | Result;
type Cursor = { line: number; column: number };

class JavaProjectContextRequired extends Error {}

export interface JavaEditorInspectionDependencies<Result extends QueryResult> {
  enabled: boolean;
  runtimeIdentity: string;
  queryName: "signature" | "static-completion";
  cursorMessage: string;
  unavailableMessage: string;
  port: {
    query(query: JavaEditorPositionQuery): Promise<Result>;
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
  request: JavaEditorPositionQuery;
  runtimeIdentity: string;
  cursor: Cursor;
  revision: number;
  verifyBuffers(): void;
  buildInputsCurrent(): boolean;
  cancel(): void;
}

function capture(d: JavaEditorInspectionDependencies<QueryResult>): Inspection {
  const { workspaceId, generation, isSwitching } = d.getWorkspace();
  const path = d.getActivePath();
  const cursor = path && d.editor.cursorPosition(path);
  if (!workspaceId || isSwitching || !path?.endsWith(".java") || !cursor)
    throw new Error(d.cursorMessage);
  const block = d.projectBlock();
  if (block) throw new Error(block);
  const project = d.getProject();
  if (project.settings.sdkHome.trim() && project.context?.status !== "available") {
    throw new JavaProjectContextRequired("Synchronize an effective Java project context before using the selected project JDK.");
  }
  const projectContext = captureJavaProjectOperationContext(project);
  if (!projectContext) throw new JavaProjectContextRequired("Select a project JDK and synchronize in Java Project.");
  const buffers = d.editor.captureEditorBuffers();
  const prefix = projectContext.projectPath;
  const documents = buffers.documents.filter(row => row.path.endsWith(".java") &&
    (!prefix || row.path.startsWith(`${prefix}/`)));
  const selected = documents.find(row => row.path === path);
  if (!selected) throw new Error("The active Java buffer is outside the synchronized project.");
  const requestId = `java-${d.queryName}-${crypto.randomUUID()}`;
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

function isCurrent(d: JavaEditorInspectionDependencies<QueryResult>, inspection: Inspection): boolean {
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

export function useJavaEditorInspection<Result extends QueryResult>(dependencies: JavaEditorInspectionDependencies<Result>) {
  const latest = useRef(dependencies);
  useLayoutEffect(() => { latest.current = dependencies; });
  const current = useRef<(Inspection & { result?: Result }) | null>(null);
  const [notice, setNotice] = useState<Notice<Result> | null>(null);
  const dismiss = useCallback(() => {
    current.current?.cancel();
    current.current = null;
    setNotice(null);
  }, []);
  const { workspaceId, generation, isSwitching } = dependencies.getWorkspace();
  const path = dependencies.getActivePath();
  useLayoutEffect(dismiss, [dependencies.enabled, dependencies.runtimeIdentity, workspaceId, generation, isSwitching, path, dismiss]);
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

  const inspect = async (dismissOtherInspection?: () => void) => {
    const d = latest.current;
    if (!d.enabled) return;
    dismissOtherInspection?.();
    dismiss();
    let inspection: Inspection & { result?: Result };
    try {
      inspection = capture(d);
    } catch (error) {
      setNotice({
        status: "unavailable",
        message: error instanceof Error ? error.message : d.unavailableMessage,
        ...(error instanceof JavaProjectContextRequired ? { projectContextRequired: true } : {}),
      });
      return;
    }
    current.current = inspection;
    setNotice({ status: "loading" });
    try {
      const result = await d.port.query(inspection.request);
      if (current.current !== inspection) return;
      if (!isCurrent(latest.current, inspection)) { dismiss(); return; }
      inspection.result = result;
      setNotice(result);
      if (result.status !== "ready" && result.projectContextRetired) {
        current.current = null;
        d.retireContext(result.message);
      }
    } catch (error) {
      if (current.current !== inspection) return;
      if (!isCurrent(latest.current, inspection)) { dismiss(); return; }
      setNotice({ status: "unavailable", message: error instanceof Error ? error.message : d.unavailableMessage });
    }
  };

  const accept = (result: Result, apply: (request: JavaEditorPositionQuery) => void) => {
    const inspection = current.current;
    if (!inspection || inspection.result !== result || result.status !== "ready") return;
    if (!isCurrent(latest.current, inspection)) { dismiss(); return; }
    dismiss();
    try { apply(inspection.request); }
    catch (error) {
      setNotice({ status: "refused", message: error instanceof Error ? error.message : "The editor buffer changed." });
    }
  };

  const needsJavaProject = (notice?.status === "unavailable" || notice?.status === "refused") &&
    (notice.projectContextRequired === true || notice.projectContextRetired === true);
  return { notice, needsJavaProject, inspect, dismiss, accept };
}
