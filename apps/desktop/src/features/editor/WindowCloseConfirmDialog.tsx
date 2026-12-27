import { useId, useState } from "react";
import { Button, ModalDialog } from "@ide/ui";

export interface WindowCloseConfirmDialogProps {
  reason: string;
  dirtyFiles: readonly string[];
  hasNonEditorBlock: boolean;
  onSaveAllAndClose(): Promise<void>;
  onDiscardAndClose(): Promise<void>;
  onCancel(): void;
}

/**
 * Explicit confirmation dialog shown when native window close is intercepted
 * by unsaved editor buffers or an active Git/database transition.
 */
export function WindowCloseConfirmDialog({
  reason,
  dirtyFiles,
  hasNonEditorBlock,
  onSaveAllAndClose,
  onDiscardAndClose,
  onCancel,
}: WindowCloseConfirmDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const [busy, setBusy] = useState<"save" | "discard" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canSaveAll = dirtyFiles.length > 0 && !hasNonEditorBlock;

  const handleSaveAll = async () => {
    setBusy("save");
    setError(null);
    try {
      await onSaveAllAndClose();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
          : "Could not save all modified files before closing.",
      );
      setBusy(null);
    }
  };

  const handleDiscard = async () => {
    setBusy("discard");
    setError(null);
    try {
      await onDiscardAndClose();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
          : "Could not close the IDE window.",
      );
      setBusy(null);
    }
  };

  return (
    <ModalDialog
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocusSelector="button"
      onDismiss={() => {
        if (!busy) onCancel();
      }}
    >
      <div className="flex w-[min(480px,92vw)] flex-col gap-4">
        <header className="border-b border-[var(--border-default)] pb-3">
          <h2 id={titleId} className="text-base font-semibold text-[var(--text-primary)]">
            Close IDE?
          </h2>
          <p id={descriptionId} className="mt-1 text-xs text-[var(--text-secondary)]">
            {reason}
          </p>
        </header>

        {dirtyFiles.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-[var(--text-primary)]">
              Modified files ({dirtyFiles.length}):
            </p>
            <ul className="max-h-36 space-y-1 overflow-y-auto rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2.5 py-2 font-mono text-xs text-[var(--text-secondary)]">
              {dirtyFiles.map((filePath) => (
                <li key={filePath} className="truncate" title={filePath}>
                  {filePath}
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="rounded border border-[var(--accent-red)]/40 bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger-text)]"
          >
            {error}
          </p>
        )}

        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-default)] pt-3">
          <Button type="button" variant="secondary" size="sm" disabled={busy !== null} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={busy !== null}
            onClick={() => {
              void handleDiscard();
            }}
          >
            {busy === "discard"
              ? "Closing…"
              : dirtyFiles.length > 0
                ? "Discard Changes & Close"
                : "Force Close"}
          </Button>
          {canSaveAll && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={busy !== null}
              onClick={() => {
                void handleSaveAll();
              }}
            >
              {busy === "save" ? "Saving…" : "Save All & Close"}
            </Button>
          )}
        </footer>
      </div>
    </ModalDialog>
  );
}
