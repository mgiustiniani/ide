import { useId, type ReactNode } from "react";
import { supportsSavedCCursorNavigation, supportsSavedCSymbolOperation, type RefactorKitCapabilities, type CSavedToolchain, type CSymbolLocation } from "@ide/contracts";
import type { useSavedCSymbolQueries } from "./useSavedCSymbolQueries";

const toolLabels: Record<keyof CSavedToolchain, string> = {
  clang: "Clang executable path",
  clangd: "clangd executable path",
  clangFormat: "clang-format executable path",
};
const control = "w-full rounded border border-[var(--border-default)] bg-[var(--surface-editor)] px-2 py-1 text-[var(--text-primary)]";
const button = "rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 text-xs disabled:opacity-50";

function label(location: CSymbolLocation) {
  return `${location.path}:${location.start.line + 1}:${location.start.character + 1}`;
}

type SavedCSymbolSearchState = ReturnType<typeof useSavedCSymbolQueries>;

function SavedCSymbolSearch({ state, capabilities }: {
  state: SavedCSymbolSearchState;
  capabilities: RefactorKitCapabilities | null;
}) {
  const ids = useId();
  const canDefine = supportsSavedCSymbolOperation(capabilities, "definition");
  const canFindReferences = supportsSavedCSymbolOperation(capabilities, "references");
  const cursorFamily = state.references?.kind === "cursorReferences" ? state.references : undefined;
  const definition = cursorFamily?.definition;
  return (
    <section aria-label="Saved C symbols" className="min-h-0 flex-1 overflow-auto p-3 text-xs">
      <form className="space-y-2" onSubmit={(event) => {
        event.preventDefault();
        if (state.canSubmit) void state.submit({ kind: "search", query: state.query });
      }}>
        <fieldset className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <legend className="text-sm font-semibold">C toolchain</legend>
            {state.canDetectToolchain && (
              <button
                type="button"
                className={button}
                disabled={state.detectingToolchain || state.approving}
                onClick={() => void state.detectToolchain()}
              >
                {state.detectingToolchain ? "Detecting…" : "Detect from PATH"}
              </button>
            )}
          </div>
          {state.detectStatus && <p role="status">{state.detectStatus}</p>}
          {(Object.keys(toolLabels) as (keyof CSavedToolchain)[]).map((key) => (
            <label key={key} className="block" htmlFor={`${ids}-${key}`}>
              {toolLabels[key]}
              <input id={`${ids}-${key}`} className={control} value={state.toolchain[key]}
                spellCheck={false} autoComplete="off" onChange={(event) => state.updateToolchain(key, event.target.value)} />
            </label>
          ))}
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={state.approved} disabled={!state.canApprove || state.approving}
              onChange={(event) => void state.approve(event.target.checked)} />
            Allow these tools to analyze the saved workspace using its compilation database
          </label>
        </fieldset>
        <label className="block" htmlFor={`${ids}-query`}>
          C symbol name
          <input id={`${ids}-query`} className={control} value={state.query} maxLength={512}
            onChange={(event) => state.updateQuery(event.target.value)} />
        </label>
        <div className="flex gap-2">
          <button type="submit" className={button} disabled={!state.canSubmit}>Search C symbols</button>
          {state.busy && <button type="button" className={button} onClick={state.cancel}>Cancel</button>}
        </div>
      </form>
      {state.approved && supportsSavedCCursorNavigation(capabilities) &&
        <p className="mt-2">In a saved C source, use F12 for the definition or Shift+F12 for references.</p>}
      {state.unsaved && <p role="status" className="mt-2">Save open C sources, headers and the compilation database before searching.</p>}
      {state.busy && <p role="status" className="mt-2">RefactorKit is querying saved C sources.</p>}
      {state.error && <p role="alert" className="mt-2">{state.error}</p>}
      {state.search && (
        <div className="mt-3">
          <h3 className="font-semibold">Declarations from captured translation units</h3>
          {state.search.declarations.length === 0 && <p role="status">No declarations returned.</p>}
          {state.search.coverage?.truncated && <p>Showing {state.search.declarations.length} of {state.search.coverage.total} declarations.</p>}
          <ul className="divide-y divide-[var(--border-default)]">
            {state.search.declarations.map((row) => (
              <li key={row.authority.symbol} className="space-y-1 py-2">
                <p className="font-semibold">{row.name} <span className="font-normal">{row.kind}</span></p>
                <p className="break-all">{label(row.location)} · {row.translationUnit}</p>
                <div className="flex flex-wrap gap-2">
                  {canDefine && <button type="button" className={button} disabled={state.busy || state.unsaved}
                    aria-label={`Open definition of ${row.name} in ${row.translationUnit}`}
                    onClick={() => void state.submit({ kind: "definition", selected: row.authority })}>Open definition</button>}
                  {canFindReferences && <button type="button" className={button} disabled={state.busy || state.unsaved}
                    aria-label={`Find references to ${row.name} in ${row.translationUnit}`}
                    onClick={() => void state.submit({ kind: "references", selected: row.authority })}>Find references</button>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {state.references && (
        <div className="mt-3">
          {cursorFamily && definition && <div className="mb-2">
            <h3 className="font-semibold">Definition</h3>
            <button type="button" className={`${button} break-all text-left`} disabled={state.busy || state.unsaved}
              aria-label={`Open C definition ${label(definition)}`}
              onClick={() => void state.submit({
                kind: "openCursorDefinition", selected: cursorFamily.authority, location: definition,
              })}>{label(definition)}</button>
          </div>}
          <h3 className="font-semibold">References in the captured declaration family</h3>
          {state.references.locations.length === 0 && <p role="status">{state.references.kind === "cursorReferences"
            ? "No references in the captured declaration family." : "No references returned. Completeness is unverified."}</p>}
          {state.references.kind === "references" && state.references.coverage?.truncated &&
            <p>Showing {state.references.locations.length} of {state.references.coverage.total} references.</p>}
          <ul className="space-y-1">
            {state.references.locations.map((location, index) => (
              <li key={`${label(location)}:${index}`}>
                <button type="button" className={`${button} break-all text-left`} disabled={state.busy || state.unsaved}
                  aria-label={`Open C reference ${label(location)}`}
                  onClick={() => {
                    if (state.references?.kind === "references")
                      void state.submit({ kind: "openReference", selected: state.references.selected, location });
                    if (state.references?.kind === "cursorReferences")
                      void state.submit({ kind: "openCursorReference", selected: state.references.authority, location });
                  }}>{label(location)}</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export function WorkspaceSymbolSearchActivity({ children, state, showC, setShowC, capabilities }: {
  children: ReactNode;
  state: SavedCSymbolSearchState;
  showC: boolean;
  setShowC(value: boolean): void;
  capabilities: RefactorKitCapabilities | null;
}) {
  if (!supportsSavedCSymbolOperation(capabilities, "search")) return <>{children}</>;
  return (
    <div className="flex h-full min-h-0 flex-col text-[var(--text-primary)]">
      <div role="group" aria-label="Symbol search language" className="flex shrink-0 gap-2 border-b border-[var(--border-default)] px-3 py-2">
        <button type="button" className={button} aria-pressed={!showC} onClick={() => setShowC(false)}>TypeScript and JavaScript</button>
        <button type="button" className={button} aria-pressed={showC} onClick={() => setShowC(true)}>C symbols</button>
      </div>
      {showC ? <SavedCSymbolSearch state={state} capabilities={capabilities} /> : <div className="min-h-0 flex-1">{children}</div>}
    </div>
  );
}
