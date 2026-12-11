import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KotlinWorkspaceSymbol, KotlinWorkspaceSymbolResult } from "@ide/contracts";
import { KotlinToolchainRecoveryActions } from "./KotlinToolchainRecovery";

interface Props {
  focusSearch: boolean;
  search(query: string, signal: AbortSignal): Promise<KotlinWorkspaceSymbolResult | null>;
  open(symbol: KotlinWorkspaceSymbol, signal: AbortSignal): Promise<void>;
  recover(target: "compiler" | "jdk"): void;
}

export function KotlinWorkspaceSymbolsPanel({ focusSearch, search, open, recover }: Props) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<KotlinWorkspaceSymbolResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error>();
  const current = useRef<AbortController>();
  const opening = useRef<AbortController>();
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);
  const resultsId = useId();

  useLayoutEffect(() => () => {
    current.current?.abort();
    opening.current?.abort();
  }, []);
  useEffect(() => {
    if (focusSearch) input.current?.focus();
  }, [focusSearch]);

  const reset = () => {
    current.current?.abort();
    opening.current?.abort();
    current.current = undefined;
    opening.current = undefined;
    setResult(undefined);
    setBusy(false);
    setError(undefined);
  };
  const submit = async () => {
    const name = query.trim();
    if (!name || busy) return;
    reset();
    const cancellation = new AbortController();
    current.current = cancellation;
    setBusy(true);
    try {
      const result = await search(name, cancellation.signal);
      if (!cancellation.signal.aborted) setResult(result ?? undefined);
    } catch (reason) {
      if (!cancellation.signal.aborted)
        setError(reason instanceof Error ? reason : new Error("Kotlin symbol search failed."));
    } finally {
      if (!cancellation.signal.aborted) setBusy(false);
    }
  };
  const selected = async (symbol: KotlinWorkspaceSymbol) => {
    if (!current.current || current.current.signal.aborted) return;
    opening.current?.abort();
    const cancellation = new AbortController();
    opening.current = cancellation;
    setError(undefined);
    try {
      await open(symbol, cancellation.signal);
    } catch (reason) {
      if (!cancellation.signal.aborted)
        setError(reason instanceof Error ? reason : new Error("The Kotlin declaration could not be opened."));
    } finally {
      if (opening.current === cancellation) opening.current = undefined;
    }
  };

  return <section aria-label="Kotlin Project Symbols" className="h-full overflow-y-auto space-y-2 p-3 text-sm">
    <form className="flex items-center gap-2" onSubmit={event => { event.preventDefault(); void submit(); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
            (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
        const buttons = results.current?.querySelectorAll("button");
        if (!buttons?.length) return;
        event.preventDefault();
        buttons[event.key === "ArrowDown" ? 0 : buttons.length - 1].focus();
      }}>
      <input ref={input} aria-label="Kotlin symbol name" aria-controls={result ? resultsId : undefined}
        type="search" maxLength={512} value={query} spellCheck={false}
        className="min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-editor)] px-2 py-1"
        placeholder="Symbol name"
        onChange={event => { reset(); setQuery(event.target.value); }} />
      <button type="submit" className="rounded border px-2 py-1 disabled:opacity-50" disabled={busy || !query.trim()}>
        Search
      </button>
    </form>
    {busy && <div className="flex items-center gap-2">
      <span role="status">Searching Kotlin source sets…</span>
      <button type="button" className="underline" onClick={() => { reset(); input.current?.focus(); }}>Cancel</button>
    </div>}
    {error && <>
      <p role="alert">{error.message}</p>
      <KotlinToolchainRecoveryActions error={error} open={recover} />
    </>}
    {result && <>
      <p role="status">{result.symbols.length === 0 ? "No matching Kotlin symbols." :
        `Showing ${result.symbols.length} of ${result.total} Kotlin symbols.`}{
          !result.complete && " Results are partial."
        }{result.omittedSourceSets.length > 0 && ` ${result.omittedSourceSets.length} source sets omitted.`
        }{result.unownedFiles > 0 && ` ${result.unownedFiles} files have no qualified source set.`}</p>
      <ul ref={results} id={resultsId} aria-label="Kotlin project symbol results" className="space-y-1"
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
              !["ArrowDown", "ArrowUp", "Home", "End", "Escape"].includes(event.key)) return;
          const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
          const index = buttons.findIndex(button => button === event.target);
          if (index < 0) return;
          event.preventDefault();
          if (event.key === "Escape" || (event.key === "ArrowUp" && index === 0)) input.current?.focus();
          else if (event.key === "Home") buttons[0]?.focus();
          else if (event.key === "End") buttons.at(-1)?.focus();
          else buttons[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
        }}>
        {result.symbols.map(symbol => <li key={JSON.stringify([symbol.id, symbol.location.path, symbol.location.range.start])}>
          <button type="button" className="w-full rounded px-1 text-left hover:bg-[var(--highlight-bg)] focus-visible:bg-[var(--highlight-bg)]"
            onClick={() => { void selected(symbol); }}>
            {symbol.name}
            <span className="block break-all text-xs text-[var(--text-secondary)]">
              {symbol.sourceSet.moduleId} · {symbol.sourceSet.sourceSetKind.toUpperCase()} · {symbol.location.path}:{symbol.location.range.start.line + 1}
            </span>
          </button>
        </li>)}
      </ul>
    </>}
  </section>;
}
