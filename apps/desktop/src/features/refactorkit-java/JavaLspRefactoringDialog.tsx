import type { JavaEditorDocument, JavaLspRefactoringPreview } from "@ide/contracts";
import { Button, Input, ModalDialog } from "@ide/ui";
import type { EditorViewModel, JavaLspRefactoringPort } from "@ide/web-core";
import { useLayoutEffect, useRef, useState } from "react";
import { stageEditorTransaction } from "@ide/web-core/view-models/editor-transaction";
import {
  javaLspReviewRequest, requiresSynchronizedJavaProject,
  type JavaLspRefactoringIntent, type JavaLspReviewAuthority,
} from "./javaLspReviewRequest";

function sameDocuments(
  left: readonly JavaEditorDocument[],
  right: readonly JavaEditorDocument[],
) {
  return (
    left.length === right.length &&
    left.every((document, index) => {
      const other = right[index];
      return (
        document.path === other.path &&
        document.text === other.text &&
        document.version === other.version
      );
    })
  );
}

export function JavaLspRefactoringDialog(props: {
  intent: JavaLspRefactoringIntent;
  authority: JavaLspReviewAuthority;
  verifyTarget(): void;
  port: JavaLspRefactoringPort;
  editor: Pick<EditorViewModel, "captureEditorBuffers" | "beginEditorTransaction">;
  getContext(): {
    workspaceId: string | null;
    generation: number;
    isSwitching: boolean;
    isWriting?: boolean;
    projectPath: string;
    sdkHome: string;
    contextRevision: number;
    contextAvailable: boolean;
  };
  onCancel(): void;
  onApplied(): void;
}) {
  const active = useRef(false);
  const operation = useRef<"preview" | "apply" | null>(null);
  const reviewTitle = useRef<HTMLParagraphElement>(null);
  const errorAlert = useRef<HTMLParagraphElement>(null);
  const [parameterName, setParameterName] = useState("value");
  const [superclassName, setSuperclassName] = useState("");
  const [methodName, setMethodName] = useState("");
  const [finished, setFinished] = useState(false);
  const [operationInProgress, setOperationInProgress] = useState<typeof operation.current>(null);
  const busy = operationInProgress !== null;
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<{
    preview: JavaLspRefactoringPreview;
    projectPath: string;
    sdkHome: string;
    sourceDocuments: readonly JavaEditorDocument[];
    verifyBuffers(): void;
    changes: ReturnType<typeof stageEditorTransaction>["changes"];
  } | null>(null);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    if (error) errorAlert.current?.focus({ preventScroll: true });
    else if (review) reviewTitle.current?.focus({ preventScroll: true });
  }, [error, review]);

  const finish = (callback: () => void) => {
    if (!active.current) return;
    active.current = false;
    setFinished(true);
    callback();
  };
  const cancel = () => {
    if (operation.current !== "apply") finish(props.onCancel);
  };
  const current = () => {
    const context = props.getContext();
    return (
      active.current && !context.isSwitching && !context.isWriting &&
      context.workspaceId === props.authority.workspaceId &&
      context.generation === props.authority.generation &&
      context.projectPath === props.authority.projectPath &&
      context.sdkHome === props.authority.sdkHome &&
      context.contextRevision === props.authority.contextRevision &&
      (context.contextAvailable || !requiresSynchronizedJavaProject(props.intent.operation))
    );
  };
  const preview = async () => {
    if (!active.current || operation.current) return;
    operation.current = "preview";
    setOperationInProgress("preview");
    setError(null);
    setReview(null);
    try {
      if (!current()) throw new Error("The Java workspace, project context, or project JDK changed; reopen this operation.");
      props.verifyTarget();
      const projectPath = props.authority.projectPath;
      const sdkHome = props.authority.sdkHome;
      const capture = props.editor.captureEditorBuffers();
      const requestDocuments = capture.documents
        .filter(
          (document) =>
            document.path.toLowerCase().endsWith(".java") &&
            !("isNew" in document && document.isNew),
        )
        .map(({ path, text, version }) => ({ path, text, version }));
      const request = javaLspReviewRequest(props.intent, props.authority, requestDocuments, {
        parameter: parameterName, superclass: superclassName, method: methodName,
      });
      const proposal = await props.port.preview(request);
      if (!active.current) return;
      capture.verify();
      if (
        !current() ||
        props.authority.projectPath !== projectPath ||
        props.authority.sdkHome !== sdkHome
      )
        throw new Error(
          "The Java workspace, project context, or project JDK changed while RefactorKit was preparing the preview.",
        );
      props.verifyTarget();
      const staged = stageEditorTransaction(
        capture.documents,
        proposal.workspaceEdit,
      );
      if (!staged.changes.length)
        throw new Error("RefactorKit returned no editor changes to review.");
      setReview({
        preview: proposal,
        projectPath,
        sdkHome,
        sourceDocuments: capture.documents,
        verifyBuffers: capture.verify,
        changes: staged.changes,
      });
    } catch (cause) {
      if (active.current)
        setError(cause instanceof Error ? cause.message : "RefactorKit could not preview this Java refactoring.");
    } finally {
      operation.current = null;
      if (active.current) setOperationInProgress(null);
    }
  };

  const apply = () => {
    if (!review || !active.current || operation.current) return;
    operation.current = "apply";
    setOperationInProgress("apply");
    setError(null);
    let transaction: ReturnType<EditorViewModel["beginEditorTransaction"]> | undefined;
    let applied = false;
    try {
      if (
        !current() ||
        review.projectPath !== props.authority.projectPath ||
        review.sdkHome !== props.authority.sdkHome
      )
        throw new Error(
          "The workspace, project context, or project JDK changed after review; reopen this operation.",
        );
      props.verifyTarget();
      review.verifyBuffers();
      transaction = props.editor.beginEditorTransaction();
      if (!sameDocuments(transaction.documents, review.sourceDocuments))
        throw new Error("Editor buffers changed after review; preview the refactoring again.");
      const staged = transaction.stage(review.preview.workspaceEdit);
      if (!staged.changes.length)
        throw new Error("The reviewed Java edit is no longer applicable.");
      transaction.commit(staged);
      applied = true;
    } catch (cause) {
      applied = transaction?.committed === true;
      if (!applied) {
        setReview(null);
        setError(
          cause instanceof Error ? cause.message : "The reviewed Java edit could not be applied.",
        );
      }
    } finally {
      transaction?.release();
      operation.current = null;
      if (applied) finish(props.onApplied);
      else if (active.current) setOperationInProgress(null);
    }
  };

  const inputChanged = (change: () => void) => {
    change();
    setReview(null);
    setError(null);
  };

  if (finished) return null;

  return (
    <ModalDialog
      labelledBy="java-lsp-refactoring-title"
      describedBy="java-lsp-refactoring-description"
      initialFocusSelector="input, button"
      onDismiss={cancel}
    >
      <form onSubmit={event => {
        event.preventDefault();
        if (!review) void preview();
      }}>
        <h2 id="java-lsp-refactoring-title" className="text-lg font-semibold">
          Review RefactorKit Java refactoring
        </h2>
        <p id="java-lsp-refactoring-description" className="mt-1 text-sm text-[var(--text-secondary)]">
          Apply changes the open editor buffers. Saving remains a separate editor action.
        </p>
        {props.intent.operation === "lsp-change-visibility" ? (
          <p className="mt-4 text-sm">Promote the selected method to public.</p>
        ) : null}
        {props.intent.operation === "lsp-change-field-type" ? (
          <p className="mt-4 text-sm">Widen the selected field from int to long.</p>
        ) : null}
        {props.intent.operation === "lsp-encapsulate-field" ? (
          <p className="mt-4 text-sm">
            Make the selected field private, add a getter and review the affected open Java files.
          </p>
        ) : null}
        {props.intent.operation === "lsp-extract-parameter" ? (
          <label className="mt-4 block text-sm">
            Parameter name
            <Input
              className="mt-1"
              value={parameterName}
              disabled={busy || !!review}
              onChange={(event) => inputChanged(() => setParameterName(event.target.value))}
              maxLength={128}
            />
          </label>
        ) : null}
        {props.intent.operation === "lsp-extract-superclass" ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              Superclass name
              <Input
                className="mt-1"
                value={superclassName}
                disabled={busy || !!review}
                onChange={(event) => inputChanged(() => setSuperclassName(event.target.value))}
                maxLength={128}
              />
            </label>
            <label className="text-sm">
              Method name to move
              <Input
                className="mt-1"
                value={methodName}
                disabled={busy || !!review}
                onChange={(event) => inputChanged(() => setMethodName(event.target.value))}
                maxLength={128}
              />
            </label>
          </div>
        ) : null}
        {error ? (
          <p
            role="alert"
            ref={errorAlert}
            tabIndex={-1}
            className="mt-3 rounded border border-[var(--danger-text)] bg-[var(--danger-bg)] p-2 text-sm text-[var(--danger-text)]"
          >
            {error}
          </p>
        ) : null}
        {review ? (
          <div className="mt-4 space-y-3">
            <p ref={reviewTitle} tabIndex={-1} className="text-sm">
              {review.preview.summary} · RefactorKit {review.preview.providerVersion}
            </p>
            {review.changes.map((change) => (
              <details key={change.path} open className="rounded border border-[var(--border-default)] p-3">
                <summary className="cursor-pointer font-medium">
                  {change.created ? `Create ${change.path}` : change.path}
                </summary>
                {change.created ? (
                  <pre className="mt-2 max-h-64 overflow-auto rounded bg-[var(--surface-editor)] p-3 text-xs">
                    {change.after}
                  </pre>
                ) : (
                  <div className="mt-2 grid gap-2 md:grid-cols-2">
                    <div>
                      <h3 className="text-xs font-semibold uppercase text-[var(--text-secondary)]">Before</h3>
                      <pre className="max-h-64 overflow-auto rounded bg-[var(--surface-editor)] p-3 text-xs">
                        {change.before}
                      </pre>
                    </div>
                    <div>
                      <h3 className="text-xs font-semibold uppercase text-[var(--text-secondary)]">After</h3>
                      <pre className="max-h-64 overflow-auto rounded bg-[var(--surface-editor)] p-3 text-xs">
                        {change.after}
                      </pre>
                    </div>
                  </div>
                )}
              </details>
            ))}
          </div>
        ) : null}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" disabled={operationInProgress === "apply"} onClick={cancel}>
            Cancel
          </Button>
          {!review ? (
            <Button type="submit" disabled={busy}>
              {busy ? "Preparing preview…" : "Preview changes"}
            </Button>
          ) : (
            <>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setReview(null)}>
                Edit request
              </Button>
              <Button type="button" disabled={busy} onClick={apply}>
                {busy ? "Applying…" : "Apply to editor buffers"}
              </Button>
            </>
          )}
        </div>
      </form>
    </ModalDialog>
  );
}
