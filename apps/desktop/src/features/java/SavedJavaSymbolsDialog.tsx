import { useId, useLayoutEffect, useRef, useState } from "react";
import type { JavaSavedSymbol, JavaSavedSymbols } from "@ide/contracts";
import { Button, ModalDialog } from "@ide/ui";
import { useSearchResultAction } from "../workspace/useSearchResultAction";
import type { JavaSavedSymbolScopeOption } from "./useSavedJavaSymbolSearch";

interface Props {
  scopes: readonly JavaSavedSymbolScopeOption[];
  initialQuery: string;
  generation: number;
  search(query: string, scope: JavaSavedSymbolScopeOption, signal: AbortSignal): Promise<JavaSavedSymbols>;
  openSymbol(symbol: JavaSavedSymbol, signal: AbortSignal): Promise<void>;
  onClose(): void;
}

export function SavedJavaSymbolsDialog({ scopes, initialQuery, generation, search, openSymbol, onClose }: Props) {
  const title = useId();
  const description = useId();
  const [query, setQuery] = useState(initialQuery);
  const [scopeKey, setScopeKey] = useState(scopes[0]?.key);
  const scope = scopes.find(option => option.key === scopeKey);
  const [result, setResult] = useState<JavaSavedSymbols>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const task = useRef<AbortController>();
  const navigation = useSearchResultAction(true, generation, result, onClose);
  useLayoutEffect(() => () => task.current?.abort(), []);

  function clearSearch() {
    task.current?.abort();
    task.current = undefined;
    setPending(false);
    setResult(undefined);
    setError(undefined);
    navigation.clearError();
  }

  async function submit() {
    if (!scope || !query.trim() || task.current || navigation.pending) return;
    clearSearch();
    const controller = new AbortController();
    task.current = controller;
    setPending(true);
    try {
      const reply = await search(query.trim(), scope, controller.signal);
      if (!controller.signal.aborted) setResult(reply);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Java symbol search failed.");
    } finally {
      if (task.current === controller) {
        task.current = undefined;
        setPending(false);
      }
    }
  }

  return (
    <ModalDialog labelledBy={title} describedBy={description} initialFocusSelector="input" onDismiss={navigation.close}>
      <h2 id={title} className="text-lg font-semibold">Saved Java Symbols</h2>
      <p id={description} className="mt-1 text-sm text-[var(--text-secondary)]">
        Search compiler-resolved declarations in one Java source set.
      </p>
      <form className="my-3 grid gap-2" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <label className="grid gap-1 text-sm">Source set
          <select value={scopeKey} onChange={event => { clearSearch(); setScopeKey(event.currentTarget.value); }} disabled={navigation.pending}>
            {scopes.map(option => <option value={option.key} key={option.key}>{option.label}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Java symbol
          <input value={query} maxLength={256} onChange={event => { clearSearch(); setQuery(event.currentTarget.value); }}
            readOnly={navigation.pending} placeholder="Name or qualified symbol" />
        </label>
        <div className="flex gap-2">
          <Button type="submit" disabled={pending || !scope || !query.trim() || navigation.pending}>Search</Button>
          {pending && <Button type="button" variant="secondary" onClick={clearSearch}>Cancel Search</Button>}
        </div>
      </form>
      {pending && <p role="status" className="text-sm">Searching saved Java declarations…</p>}
      {(error || navigation.error) && <p role="alert" className="text-sm text-[var(--danger-text)]">{error ?? navigation.error}</p>}
      {result && <p role="status" className="my-2 text-sm">{result.total === 0 ? "No saved Java declarations matched." :
        result.truncated ? `Showing ${result.symbols.length} of ${result.total} declarations. Narrow the query for more results.` :
        `${result.total} ${result.total === 1 ? "declaration" : "declarations"}.`}</p>}
      {result?.symbols.length ? <ul aria-label="Saved Java declarations" className="max-h-72 overflow-auto">
        {result.symbols.map(symbol => <li key={symbol.id}>
          <Button type="button" variant="ghost" disabled={navigation.pending} className="w-full justify-start text-left"
            onClick={() => void navigation.run(signal => openSymbol(symbol, signal))}>
            <span className="block break-all font-medium">{symbol.id}</span>
            <span className="block break-all text-xs">{symbol.location.path} · line {symbol.location.range.start.line + 1}</span>
          </Button>
        </li>)}
      </ul> : null}
      <div className="mt-3 flex justify-end"><Button type="button" variant="secondary" onClick={navigation.close}>Close</Button></div>
    </ModalDialog>
  );
}
