import { useId, useMemo, useState } from "react";
import type { LanguageNavigationLocation } from "@ide/contracts";
import { Button, Icon, ModalDialog } from "@ide/ui";
import { managedLanguageDisplayName } from "./useMultiLanguageDiagnosticsController";
import type { LanguageLocationsDialogState } from "./useMultiLanguageNavigationController";

export interface LanguageLocationsDialogProps {
  state: LanguageLocationsDialogState;
  onSelectLocation(location: LanguageNavigationLocation): void;
  onClose(): void;
}

export function LanguageLocationsDialog({
  state,
  onSelectLocation,
  onClose,
}: LanguageLocationsDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const [filter, setFilter] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);

  const displayName = managedLanguageDisplayName(state.languageId);
  const heading =
    state.kind === "definitions"
      ? `${displayName} Definitions`
      : `${displayName} References`;

  const filteredLocations = useMemo(() => {
    const query = filter.trim().toLowerCase();
    if (!query) return state.locations;
    return state.locations.filter((loc) => {
      const label = `${loc.file}:${loc.line + 1}:${loc.character + 1}`;
      return (
        label.toLowerCase().includes(query) ||
        (loc.preview?.toLowerCase().includes(query) ?? false)
      );
    });
  }, [filter, state.locations]);

  const clampedIndex =
    filteredLocations.length === 0
      ? 0
      : Math.min(selectedIndex, filteredLocations.length - 1);

  return (
    <ModalDialog
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocusSelector="input, button"
      onDismiss={onClose}
    >
      <div className="flex max-h-[75vh] w-[min(640px,92vw)] flex-col gap-3 overflow-hidden">
        <header className="flex items-start justify-between gap-3 border-b border-[var(--border-default)] pb-2.5">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="flex items-center gap-2 text-base font-semibold text-[var(--text-primary)]"
            >
              <span>{heading}</span>
              {state.provider ? (
                <span className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-1.5 py-0.5 font-mono text-[11px] font-normal text-[var(--text-secondary)]">
                  {state.provider}
                </span>
              ) : null}
            </h2>
            <p
              id={descriptionId}
              className="mt-0.5 truncate font-mono text-xs text-[var(--text-secondary)]"
            >
              {state.sourceFile}:{state.sourceLine}:{state.sourceColumn} ·{" "}
              {state.locations.length}{" "}
              {state.locations.length === 1 ? "location" : "locations"}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClose}
            aria-label="Close"
          >
            <Icon type="close" size={14} />
          </Button>
        </header>

        {state.error ? (
          <p
            role="alert"
            className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-red-400"
          >
            {state.error}
          </p>
        ) : state.locations.length === 0 ? (
          <p
            role="status"
            className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-3 text-xs text-[var(--text-secondary)]"
          >
            No {state.kind === "definitions" ? "definition" : "references"} found at{" "}
            <code>
              {state.sourceFile}:{state.sourceLine}:{state.sourceColumn}
            </code>
            .
          </p>
        ) : (
          <>
            <input
              type="text"
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value);
                setSelectedIndex(0);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown" && filteredLocations.length > 0) {
                  event.preventDefault();
                  setSelectedIndex((idx) => (idx + 1) % filteredLocations.length);
                } else if (event.key === "ArrowUp" && filteredLocations.length > 0) {
                  event.preventDefault();
                  setSelectedIndex((idx) =>
                    idx <= 0 ? filteredLocations.length - 1 : idx - 1,
                  );
                } else if (event.key === "Enter" && filteredLocations[clampedIndex]) {
                  event.preventDefault();
                  onSelectLocation(filteredLocations[clampedIndex]!);
                }
              }}
              placeholder="Filter by file path or code line…"
              aria-label="Filter locations"
              className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            />
            <ul
              role="listbox"
              aria-label={heading}
              className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1"
            >
              {filteredLocations.map((loc, idx) => {
                const active = idx === clampedIndex;
                return (
                  <li key={`${loc.file}:${loc.line}:${loc.character}:${idx}`}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => onSelectLocation(loc)}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      className={`flex w-full flex-col items-start gap-0.5 rounded-md border px-3 py-2 text-left transition-colors ${
                        active
                          ? "border-[var(--accent-primary)] bg-[var(--surface-header)]"
                          : "border-[var(--border-default)] bg-[var(--surface-panel)] hover:bg-[var(--surface-header)]"
                      }`}
                    >
                      <span className="font-mono text-xs font-medium text-[var(--text-primary)]">
                        {loc.file}:{loc.line + 1}:{loc.character + 1}
                      </span>
                      {loc.preview ? (
                        <span className="w-full truncate font-mono text-[11px] text-[var(--text-secondary)]">
                          {loc.preview}
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}

        <footer className="flex justify-end border-t border-[var(--border-default)] pt-2.5">
          <Button type="button" variant="secondary" onClick={onClose}>
            Close
          </Button>
        </footer>
      </div>
    </ModalDialog>
  );
}
