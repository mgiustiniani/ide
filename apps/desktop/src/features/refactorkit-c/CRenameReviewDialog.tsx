import { useId } from "react";
import { Button, Input, ModalDialog, RefactorKitPatchDiff } from "@ide/ui";
import type { useSavedCRename } from "./useSavedCRename";

export function CRenameReviewDialog({ controller }: { controller: ReturnType<typeof useSavedCRename> }) {
  const title = useId();
  const description = useId();
  const { dialog } = controller;
  if (!dialog) return null;
  const { phase, review, capture } = dialog;
  const writing = phase === "applying" || phase === "rollingBack";
  const canEdit = phase === "edit" || phase === "review" || phase === "previewing";
  return (
    <ModalDialog labelledBy={title} describedBy={description} initialFocusSelector="input" onDismiss={controller.close}>
      <h2 id={title} className="text-lg font-semibold">Rename C Symbol</h2>
      <p id={description} className="my-2 text-sm"><code>{capture.source.path}</code></p>
      {canEdit && (
        <label className="block space-y-1 text-sm">
          New name
          <Input value={dialog.newName} onChange={(event) => controller.changeName(event.target.value)}
            maxLength={128} autoComplete="off" disabled={phase === "previewing"} />
        </label>
      )}
      {dialog.notice && <p role="alert" className="my-2 text-sm">{dialog.notice}</p>}
      {dialog.reconciliation && <p role="status" className="my-2 text-sm">{dialog.reconciliation}</p>}
      {phase === "applied" && <p role="status" className="my-2 text-sm">C rename applied.</p>}
      {phase === "rolledBack" && <p role="status" className="my-2 text-sm">C rename undone.</p>}
      {review && (
        <section aria-label="C rename preview" className="mt-3 space-y-2">
          {phase === "review" && !review.applyEligible &&
            <p role="status" className="text-sm">RefactorKit has not authorized Apply for this preview.</p>}
          {review.warnings.map((warning, index) => <p key={index} className="text-sm">{warning}</p>)}
          {review.diagnostics.map(({ severity, message }, index) =>
            <p key={index} className="text-sm">{severity}: {message}</p>)}
          <RefactorKitPatchDiff renderedDiff={review.renderedDiff} structuredDiff={[]} />
        </section>
      )}
      <footer className="mt-4 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" disabled={writing} onClick={controller.close}>Close</Button>
        {canEdit && <Button type="button" disabled={!controller.canPreview}
          onClick={() => void controller.preview()}>{phase === "previewing" ? "Previewing…" : "Preview"}</Button>}
        {(phase === "review" || phase === "applying") && <Button type="button" disabled={!review?.applyEligible || writing}
          onClick={() => void controller.apply()}>{writing ? "Applying…" : "Apply"}</Button>}
        {(phase === "applied" || phase === "rollingBack") && <Button type="button" disabled={writing}
          onClick={() => void controller.undo()}>{writing ? "Undoing…" : "Undo"}</Button>}
      </footer>
    </ModalDialog>
  );
}
