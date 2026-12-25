import type { JavaSignatureQueryResult } from "@ide/contracts";

export function JavaSignatureNotice({ notice, dismiss, openJavaProject }: {
  notice: { status: "loading" } | JavaSignatureQueryResult;
  dismiss(): void;
  openJavaProject?(): void;
}) {
  const active = notice.status === "ready" ? notice.activeParameter : null;
  return (
    <div className="flex items-start gap-3 px-3 py-2 text-xs text-[var(--text-secondary)]">
      <div role="status" aria-label="Java Signature Help" className="min-w-0 flex-1">
        {notice.status === "loading" ? "Resolving Java signature…" : notice.status !== "ready" ? notice.message : (
          <code className="break-all text-[var(--text-primary)]">
            {active ? <>
              {notice.label.slice(0, active.start)}
              <strong aria-label="Active parameter" className="underline">{notice.label.slice(active.start, active.end)}</strong>
              {notice.label.slice(active.end)}
            </> : notice.label}
          </code>
        )}
      </div>
      <button type="button" className="underline" onClick={dismiss}>
        {notice.status === "loading" ? "Cancel" : "Dismiss"}
      </button>
      {openJavaProject && <button type="button" className="shrink-0 underline" onClick={() => {
        dismiss();
        openJavaProject();
      }}>Open Java Project</button>}
    </div>
  );
}
