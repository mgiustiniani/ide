import type { EditorDiskComparison } from "@ide/contracts";
import type { RefObject } from "react";
import { EditorTextComparisonDialog } from "./EditorTextComparisonDialog";

export interface EditorDiskComparisonDialogProps {
  comparison: EditorDiskComparison;
  busy: boolean;
  error?: string | null;
  returnFocusRef?: RefObject<HTMLElement>;
  onCancel(): void;
  onUseDiskVersion(): void;
}

export function EditorDiskComparisonDialog({
  comparison,
  busy,
  error,
  returnFocusRef,
  onCancel,
  onUseDiskVersion,
}: EditorDiskComparisonDialogProps) {
  return (
    <EditorTextComparisonDialog
      title="Compare with disk"
      filePath={comparison.filePath}
      before={comparison.bufferContent}
      after={comparison.diskSnapshot.content}
      selectedLabel="Inspected disk version"
      description={`${comparison.diskSnapshot.changedSinceRead ? "The disk file changed since it was loaded or saved. " : "No external disk change was detected. "}Inspection has not saved or discarded any edits. Using the inspected disk version replaces this buffer and discards its unsaved edits; other buffers remain unchanged.`}
      confirmLabel="Discard buffer edits and use disk version"
      pending={busy}
      error={error}
      returnFocusRef={returnFocusRef}
      onCancel={onCancel}
      onConfirm={onUseDiskVersion}
    />
  );
}
