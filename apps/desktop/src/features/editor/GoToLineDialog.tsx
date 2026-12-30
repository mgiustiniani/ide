import { useId, useState, type FormEvent } from "react";
import { Button, ModalDialog } from "@ide/ui";

export interface GoToLineDialogProps {
  filePath: string;
  currentLine: number;
  currentColumn: number;
  onGoTo(line: number, column: number): void;
  onClose(): void;
}

export function parseGoToLineSpec(raw: string): { line: number; column: number } | null {
  const trimmed = raw.trim();
  const match = /^(\d+)(?:\s*[: ,]\s*(\d+))?$/.exec(trimmed);
  if (!match) return null;
  const line = Number.parseInt(match[1]!, 10);
  const column = match[2] ? Number.parseInt(match[2], 10) : 1;
  if (!Number.isSafeInteger(line) || line < 1 || !Number.isSafeInteger(column) || column < 1) {
    return null;
  }
  return { line, column };
}

export function GoToLineDialog({
  filePath,
  currentLine,
  currentColumn,
  onGoTo,
  onClose,
}: GoToLineDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const inputId = useId();
  const [value, setValue] = useState(`${currentLine}:${currentColumn}`);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = parseGoToLineSpec(value);
    if (!parsed) {
      setError("Enter a positive line number or line:column (for example 42 or 42:8).");
      return;
    }
    onGoTo(parsed.line, parsed.column);
    onClose();
  };

  return (
    <ModalDialog
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocusSelector="input"
      onDismiss={onClose}
    >
      <form onSubmit={handleSubmit} className="w-[min(420px,92vw)] space-y-3">
        <header>
          <h2 id={titleId} className="text-base font-semibold text-[var(--text-primary)]">
            Go to Line:Column
          </h2>
          <p id={descriptionId} className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
            {filePath} · Current: Ln {currentLine}, Col {currentColumn}
          </p>
        </header>

        <div className="space-y-1">
          <label htmlFor={inputId} className="block text-xs text-[var(--text-secondary)]">
            Line[:Column]
          </label>
          <input
            id={inputId}
            type="text"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              if (error) setError(null);
            }}
            placeholder="42 or 42:8"
            className="w-full rounded border border-[var(--border-default)] bg-[var(--surface-background)] px-3 py-1.5 font-mono text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
          />
          {error ? (
            <p role="alert" className="text-xs text-[var(--accent-red)]">
              {error}
            </p>
          ) : null}
        </div>

        <footer className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm">
            Go
          </Button>
        </footer>
      </form>
    </ModalDialog>
  );
}
