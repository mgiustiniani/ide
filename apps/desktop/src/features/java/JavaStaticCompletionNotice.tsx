import { useEffect, useRef } from "react";
import type { JavaStaticCompletionItem, JavaStaticCompletionResult } from "@ide/contracts";

type Props = {
  notice: { status: "loading" } | JavaStaticCompletionResult;
  select(result: Extract<JavaStaticCompletionResult, { status: "ready" }>, item: JavaStaticCompletionItem): void;
  dismiss(): void;
  openJavaProject?(): void;
};

export function JavaStaticCompletionNotice({ notice, select, dismiss, openJavaProject }: Props) {
  const region = useRef<HTMLElement>(null);
  const entered = useRef(false);
  const hasSuggestions = notice.status === "ready" && notice.items.length > 0;
  useEffect(() => {
    const section = region.current;
    if (!section || entered.current && !section.contains(section.ownerDocument.activeElement)) return;
    entered.current = true;
    section.querySelector<HTMLButtonElement>(hasSuggestions ? "li button" : "button")?.focus({ preventScroll: true });
  }, [hasSuggestions]);

  return (
    <section
      ref={region}
      aria-label="Java static method completion"
      className="flex items-start gap-3 px-3 py-2 text-xs text-[var(--text-secondary)]"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }}
    >
      {notice.status === "ready" && notice.items.length > 0 ? (
        <ul className="min-w-0 flex-1 max-h-40 overflow-auto">
          {notice.items.map((item, index) => (
            <li key={index}>
              <button type="button" className="block w-full break-all rounded px-2 py-1 text-left text-[var(--text-primary)] hover:bg-[var(--surface-hover)] focus-visible:ring-1" onClick={() => select(notice, item)}>
                <code>{item.detail}</code>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p role="status" className="min-w-0 flex-1">
          {notice.status === "loading" ? "Resolving Java static methods…"
            : notice.status === "ready" ? "No qualified static methods for this prefix."
            : notice.message}
        </p>
      )}
      <button type="button" className="underline" onClick={dismiss}>
        {notice.status === "loading" ? "Cancel" : "Dismiss"}
      </button>
      {openJavaProject && <button type="button" className="shrink-0 underline" onClick={() => {
        dismiss();
        openJavaProject();
      }}>Open Java Project</button>}
    </section>
  );
}
