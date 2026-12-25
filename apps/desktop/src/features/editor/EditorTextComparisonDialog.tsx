import { Button, ModalDialog } from "@ide/ui";
import { useId, type KeyboardEvent, type RefObject } from "react";

interface EditorTextComparisonDialogProps {
  title: string;
  filePath: string;
  before: string;
  after: string;
  selectedLabel: string;
  description: string;
  confirmLabel: string;
  disabled?: boolean;
  pending?: boolean;
  error?: string | null;
  returnFocusRef?: RefObject<HTMLElement>;
  onCancel(): void;
  onConfirm(): void;
}

function ReadOnlyVersion({ label, content }: { label: string; content: string }) {
  return (
    <section aria-label={label} className="min-w-0">
      <h3 className="mb-1 font-semibold">{label}</h3>
      <pre
        tabIndex={0}
        className="max-h-[34vh] overflow-auto whitespace-pre rounded border border-[var(--border-default)] bg-[var(--surface-editor)] p-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--border-focus)] md:max-h-[50vh]"
      >
        {content}
      </pre>
    </section>
  );
}

function wrapComparisonFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "Tab" || event.defaultPrevented) return;
  const stops = event.currentTarget.querySelectorAll<HTMLElement>(
    'pre[tabindex="0"], button:not(:disabled)',
  );
  const first = stops[0];
  const last = stops[stops.length - 1];
  const destination = event.shiftKey
    ? event.target === first && last
    : event.target === last && first;
  if (!destination) return;
  event.preventDefault();
  destination.focus({ preventScroll: true });
}

export function EditorTextComparisonDialog({
  title, filePath, before, after, selectedLabel, description, confirmLabel,
  disabled, pending, error, returnFocusRef, onCancel, onConfirm,
}: EditorTextComparisonDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  return (
    <ModalDialog
      wide
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocusSelector="[data-review-cancel]"
      returnFocusRef={returnFocusRef}
      onDismiss={onCancel}
    >
      <div onKeyDown={wrapComparisonFocus}>
        <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
        <p className="break-all font-mono text-sm">{filePath}</p>
        <p id={descriptionId} className="mt-2 text-sm text-[var(--text-secondary)]">{description}</p>
        <div className="my-3 grid grid-cols-1 gap-3 md:grid-cols-2">
          <ReadOnlyVersion label="Current editor buffer" content={before} />
          <ReadOnlyVersion label={selectedLabel} content={after} />
        </div>
        {pending && <p role="status" className="mb-2 text-sm">Preparing buffer replacement…</p>}
        {error && (
          <p role="alert" className="mb-2 whitespace-pre-wrap rounded bg-[var(--danger-bg)] p-2 text-sm text-[var(--danger-text)]">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="secondary" data-review-cancel="" onClick={onCancel}>
            Keep editor buffer
          </Button>
          <Button type="button" variant="danger" disabled={disabled || pending} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </ModalDialog>
  );
}
