import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { KotlinWorkspaceSymbol, KotlinWorkspaceSymbolResult } from "@ide/contracts";
import type { CommandPaletteCommand } from "@ide/ui";
import { KotlinToolchainRecoveryActions } from "../kotlin-structure/KotlinToolchainRecovery";
import { resultLimitPerSource, searchOrder, type WorkbenchSearchEntry, type WorkbenchSearchSource } from "./workbenchSearchSources";
import { useAutomaticSearchResults } from "./useAutomaticSearchResults";
import { useSearchResultAction } from "./useSearchResultAction";

interface KotlinSymbolSource {
  search(query: string, signal: AbortSignal): Promise<KotlinWorkspaceSymbolResult | null>;
  open(symbol: KotlinWorkspaceSymbol, signal: AbortSignal): Promise<void>;
  recover(target: "compiler" | "jdk"): void;
}

interface KotlinSymbolSearch {
  source: KotlinSymbolSource;
  query: string;
  generation: number;
  cancellation: AbortController;
  result?: KotlinWorkspaceSymbolResult;
  error?: Error;
}

export interface SearchEverywhereDialogProps {
  readonly enabled: boolean;
  readonly open: boolean;
  readonly workspaceGeneration: number;
  readonly commands: readonly CommandPaletteCommand[];
  readonly sources: readonly WorkbenchSearchSource[];
  readonly kotlinSymbols?: KotlinSymbolSource;
  readonly onSearchSavedJavaSymbols?: (query: string) => void;
  readonly onClose: () => void;
}

export function SearchEverywhereDialog({
  enabled,
  open,
  workspaceGeneration,
  commands,
  sources,
  kotlinSymbols,
  onSearchSavedJavaSymbols,
  onClose,
}: SearchEverywhereDialogProps): JSX.Element | null {
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const [query, setQuery] = useState("");
  const [selectedEntryId, setSelectedEntryId] = useState<string>();
  const [kotlinSearch, setKotlinSearch] = useState<KotlinSymbolSearch>();
  const kotlinCancellation = useRef<AbortController>();
  const activation = useSearchResultAction(enabled && open, workspaceGeneration, sources, onClose);
  const automatic = useAutomaticSearchResults(query, workspaceGeneration, enabled && open, sources);

  useEffect(() => {
    if (open && !enabled) onClose();
  }, [enabled, open, onClose]);

  useLayoutEffect(() => () => kotlinCancellation.current?.abort(),
    [enabled, open, kotlinSymbols, workspaceGeneration]);

  useEffect(() => {
    if (!open || !enabled) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery("");
    setSelectedEntryId(undefined);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      previousFocus?.focus();
    };
  }, [enabled, open]);

  const currentKotlin = kotlinSearch && kotlinSearch.source === kotlinSymbols && kotlinSearch.query === query.trim() &&
    kotlinSearch.generation === workspaceGeneration && !kotlinSearch.cancellation.signal.aborted
    ? kotlinSearch : undefined;
  const kotlinLoading = currentKotlin && !currentKotlin.result && !currentKotlin.error;
  const searchKotlin = async () => {
    const name = query.trim();
    if (!kotlinSymbols || !name || kotlinLoading) return;
    kotlinCancellation.current?.abort();
    const cancellation = new AbortController();
    kotlinCancellation.current = cancellation;
    const pending = { source: kotlinSymbols, query: name, generation: workspaceGeneration, cancellation };
    setKotlinSearch(pending);
    inputRef.current?.focus();
    try {
      const result = await kotlinSymbols.search(name, cancellation.signal);
      if (!cancellation.signal.aborted) {
        setKotlinSearch(result ? { ...pending, result } : { ...pending, error: new Error("The project changed. Search again.") });
      }
    } catch (failure) {
      if (!cancellation.signal.aborted) {
        setKotlinSearch({ ...pending, error: failure instanceof Error ? failure : new Error("Kotlin symbol search failed.") });
      }
    }
  };
  const matchingCommands = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return [];
    return commands.filter(command => command.id !== "workbench.search-everywhere" &&
      [command.label, command.category, command.description, command.shortcut]
        .filter(Boolean).join(" ").toLocaleLowerCase().includes(needle));
  }, [commands, query]);
  const commandEntries = matchingCommands.slice(0, resultLimitPerSource).map<WorkbenchSearchEntry>(command => ({
    id: `command:${command.id}`,
    category: "Command",
    label: command.label,
    detail: [command.category, command.description, command.shortcut].filter(Boolean).join(" · "),
    run: command.run,
  }));
  const kotlinEntries = currentKotlin?.result?.symbols.slice(0, resultLimitPerSource)
    .map<WorkbenchSearchEntry>(symbol => ({
      id: JSON.stringify(["kotlin", symbol.id, symbol.location.path, symbol.location.range.start]),
      category: "Kotlin symbol",
      label: symbol.name,
      detail: `${symbol.sourceSet.moduleId} · ${symbol.sourceSet.sourceSetKind.toUpperCase()} · ${symbol.location.path} · line ${symbol.location.range.start.line + 1}`,
      run: () => currentKotlin.source.open(symbol, currentKotlin.cancellation.signal),
      isCurrent: () => !currentKotlin.cancellation.signal.aborted,
    })) ?? [];
  const entries = [
    { order: searchOrder.commands, entries: commandEntries },
    ...automatic.responses.map(({ source, result }) => ({
      order: source.order, entries: result.entries.slice(0, resultLimitPerSource),
    })),
    { order: searchOrder.symbols, entries: kotlinEntries },
  ].sort((a, b) => a.order - b.order).flatMap(group => group.entries);
  const firstEntryId = entries[0]?.id;
  useLayoutEffect(() => {
    if (selectedEntryId === undefined && firstEntryId !== undefined) setSelectedEntryId(firstEntryId);
  }, [firstEntryId, selectedEntryId]);
  const selectedIndex = entries.findIndex(entry => entry.id === selectedEntryId);
  const sourceResultLimitReached = matchingCommands.length > resultLimitPerSource ||
    automatic.responses.some(({ result }) => result.entries.length > resultLimitPerSource) ||
    (currentKotlin?.result?.symbols.length ?? 0) > resultLimitPerSource;

  if (!open || !enabled) return null;

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" && entries.length > 0) {
      event.preventDefault();
      setSelectedEntryId(entries[(selectedIndex + 1) % entries.length].id);
    } else if (event.key === "ArrowUp" && entries.length > 0) {
      event.preventDefault();
      setSelectedEntryId(entries[(Math.max(0, selectedIndex) - 1 + entries.length) % entries.length].id);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const selected = entries[selectedIndex];
      if (selected) void activation.run(selected.run, selected.isCurrent);
    } else if (event.key === "Escape") {
      event.preventDefault();
      activation.close();
    }
  };

  const handleDialogKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      activation.close();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      "input:not([disabled]), button:not([disabled])",
    );
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-start justify-center bg-black/55 px-4 pt-[12vh]"
      data-search-everywhere
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) activation.close();
      }}
    >
      <section
        aria-label="Search Everywhere"
        aria-modal="true"
        className="w-full max-w-3xl overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--surface-panel)] shadow-2xl"
        onKeyDown={handleDialogKeyDown}
        ref={dialogRef}
        role="dialog"
      >
        <input
          aria-activedescendant={
            entries[selectedIndex] ? `search-everywhere-option-${selectedIndex}` : undefined
          }
          aria-controls="search-everywhere-results"
          aria-expanded={entries.length > 0}
          aria-label={kotlinSymbols ? "Search commands, files, Java and Kotlin symbols, and project text" :
            "Search commands, files, Java symbols, and project text"}
          autoComplete="off"
          className="w-full border-b border-[var(--border-default)] bg-[var(--surface-background)] px-4 py-3 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
          onChange={(event) => {
            kotlinCancellation.current?.abort();
            setKotlinSearch(undefined);
            setQuery(event.currentTarget.value);
            setSelectedEntryId(undefined);
            activation.clearError();
          }}
          onKeyDown={handleInputKeyDown}
          placeholder={kotlinSymbols ? "Search commands, files, symbols, and project text…" :
            "Search commands, files, Java symbols, and project text…"}
          ref={inputRef}
          readOnly={activation.pending}
          role="combobox"
          value={query}
        />
        {onSearchSavedJavaSymbols && query.trim() && (
          <div className="border-b border-[var(--border-default)] px-3 py-2 text-xs">
            <button type="button" className="rounded border px-2 py-1" disabled={activation.pending}
              onClick={() => { activation.close(); onSearchSavedJavaSymbols(query.trim()); }}>
              Search Saved Java Symbols
            </button>
          </div>
        )}
        {kotlinSymbols && query.trim() ? (
          <div className="flex items-center gap-3 border-b border-[var(--border-default)] px-3 py-2 text-xs">
            <button type="button" className="rounded border px-2 py-1 disabled:opacity-50"
              disabled={Boolean(kotlinLoading) || activation.pending} onClick={() => void searchKotlin()}>
              Search Kotlin Symbols
            </button>
            {kotlinLoading && <>
              <span role="status">Searching Kotlin source sets…</span>
              <button type="button" className="underline" onClick={() => {
                kotlinCancellation.current?.abort();
                setKotlinSearch(undefined);
              }}>Cancel Kotlin Search</button>
            </>}
          </div>
        ) : null}
        <div
          aria-label="Search results"
          className="max-h-[55vh] overflow-y-auto p-1"
          id="search-everywhere-results"
          role="listbox"
        >
          {entries.map((entry, index) => (
            <button
              aria-selected={index === selectedIndex}
              aria-label={`${entry.category}: ${entry.label}${entry.detail ? `, ${entry.detail}` : ""}`}
              className={`flex w-full items-center justify-between gap-3 rounded px-3 py-2 text-left text-sm ${index === selectedIndex ? "bg-[var(--highlight-bg)] text-[var(--text-primary)]" : "text-[var(--text-secondary)] hover:bg-[var(--highlight-bg)] hover:text-[var(--text-primary)]"}`}
              disabled={activation.pending}
              id={`search-everywhere-option-${index}`}
              key={entry.id}
              onClick={() => void activation.run(entry.run, entry.isCurrent)}
              onMouseEnter={() => setSelectedEntryId(entry.id)}
              role="option"
              type="button"
            >
              <span className="min-w-0 truncate font-medium">{entry.label}</span>
              <span className="flex min-w-0 shrink-0 items-center gap-2 text-xs text-[var(--text-muted)]">
                <span>{entry.category}</span>
                <span className="max-w-[34rem] truncate">{entry.detail}</span>
              </span>
            </button>
          ))}
          {automatic.loading ? (
            <p className="px-3 py-5 text-center text-sm text-[var(--text-muted)]" role="status">
              Searching available commands, files, and project indexes…
            </p>
          ) : null}
          {query.trim() &&
          !automatic.loading &&
          !kotlinLoading &&
          entries.length === 0 &&
          !automatic.responses.some(({ result }) => result.error) ? (
            <p className="px-3 py-5 text-center text-sm text-[var(--text-muted)]">
              {kotlinSymbols && !currentKotlin?.result
                ? "No results from the automatic search."
                : `No results match “${query.trim()}”.`}
            </p>
          ) : null}
          {!query.trim() ? (
            <p className="px-3 py-5 text-center text-sm text-[var(--text-muted)]">
              {kotlinSymbols
                ? "Search commands, files, Java declarations, and project text. Search Kotlin declarations on request."
                : "Search available commands, workspace files, Java declarations, and project text."}
            </p>
          ) : null}
        </div>
        {automatic.responses.map(({ source, result }) => result.notice && (
          <p key={source.name} className="border-t border-[var(--border-default)] px-3 py-2 text-xs text-[var(--text-muted)]">
            {result.notice} Narrow the query for more results.
          </p>
        ))}
        {currentKotlin?.result && (!currentKotlin.result.complete || !currentKotlin.result.symbols.length) ? (
          <p role="status" className="border-t border-[var(--border-default)] px-3 py-2 text-xs text-[var(--text-muted)]">
            {currentKotlin.result.symbols.length === 0 && "No saved Kotlin declarations matched. "}
            {!currentKotlin.result.complete && "Kotlin symbol results are partial. "}
            {currentKotlin.result.omittedSourceSets.length > 0 &&
              `${currentKotlin.result.omittedSourceSets.length} source sets omitted. `}
            {currentKotlin.result.unownedFiles > 0 &&
              `${currentKotlin.result.unownedFiles} files have no qualified source set.`}
          </p>
        ) : null}
        {currentKotlin?.error && (
          <div className="space-y-2 border-t border-[var(--border-default)] px-3 py-2 text-xs text-[var(--text-muted)]">
            <p role="status">{currentKotlin.error.message}</p>
            <KotlinToolchainRecoveryActions error={currentKotlin.error} open={target => {
              activation.close();
              currentKotlin.source.recover(target);
            }} />
          </div>
        )}
        {sourceResultLimitReached ? (
          <p className="border-t border-[var(--border-default)] px-3 py-2 text-xs text-[var(--text-muted)]">
            Some sources returned more than 50 results. Narrow the query to see other matches.
          </p>
        ) : null}
        {automatic.responses.map(({ source, result }) => result.error && (
          <p
            className="border-t border-[var(--border-default)] px-3 py-2 text-xs text-[var(--text-muted)]"
            key={source.name}
            role="status"
          >
            {source.name} search unavailable: {result.error}
          </p>
        ))}
        {activation.error ? (
          <p
            className="border-t border-[var(--border-default)] px-3 py-2 text-sm text-rose-300"
            role="alert"
          >
            {activation.error}
          </p>
        ) : null}
        <p className="border-t border-[var(--border-default)] px-3 py-2 text-xs text-[var(--text-muted)]">
          ↑/↓ to select · Enter to open · Esc to close
        </p>
      </section>
    </div>
  );
}
