import { Button } from "../ui/Button";

export function PiAttachmentUnavailable({ message, details, retry }: {
  message: string;
  details?: string | null;
  retry?(): void;
}) {
  return (
    <div className="absolute inset-0 flex items-center justify-center overflow-y-auto bg-[var(--surface-editor)] p-4 text-sm">
      <div className="w-full max-w-sm space-y-3">
        <div role="status">
          <h3 className="font-semibold">Pi is unavailable</h3>
          <p className="mt-1 text-[var(--text-secondary)]">{message}</p>
        </div>
        {retry && <Button type="button" variant="secondary" size="sm" onClick={retry}>Retry Pi attachment</Button>}
        {details && details !== message && (
          <details className="text-xs text-[var(--text-secondary)]">
            <summary>Technical details</summary>
            <p className="mt-1 break-words">{details}</p>
          </details>
        )}
      </div>
    </div>
  );
}
