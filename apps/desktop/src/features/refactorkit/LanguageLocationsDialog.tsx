import { useId, useMemo, useState } from "react";
import type {
  LanguageCallHierarchyEdge,
  LanguageCallHierarchyNode,
  LanguageDocumentSymbolRange,
  LanguageNavigationLocation,
} from "@ide/contracts";
import { Button, Icon, ModalDialog } from "@ide/ui";
import { managedLanguageDisplayName } from "./useMultiLanguageDiagnosticsController";
import type { LanguageLocationsDialogState } from "./useMultiLanguageNavigationController";

export interface LanguageLocationsDialogProps {
  state: LanguageLocationsDialogState;
  onSelectLocation(location: LanguageNavigationLocation): void;
  onClose(): void;
}

function rangeToLocation(
  file: string,
  range: LanguageDocumentSymbolRange,
  preview: string | null,
): LanguageNavigationLocation {
  return {
    file,
    line: range.startLine,
    character: range.startCharacter,
    endLine: range.endLine,
    endCharacter: range.endCharacter,
    preview,
  };
}

function nodeToLocation(node: LanguageCallHierarchyNode): LanguageNavigationLocation {
  return rangeToLocation(
    node.file,
    node.selectionRange,
    `${node.kind} ${node.name}${node.detail ? ` ${node.detail}` : ""}`,
  );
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
  const [callDirection, setCallDirection] = useState<"incoming" | "outgoing">("incoming");

  const displayName = managedLanguageDisplayName(state.languageId);
  const heading = (() => {
    switch (state.kind) {
      case "definitions":
        return `${displayName} Definitions`;
      case "typeDefinitions":
        return `${displayName} Type Definitions`;
      case "implementations":
        return `${displayName} Implementations`;
      case "references":
        return `${displayName} References`;
      case "callHierarchy":
        return `${displayName} Call Hierarchy`;
    }
  })();

  const emptyNoun = (() => {
    switch (state.kind) {
      case "definitions":
        return "definition";
      case "typeDefinitions":
        return "type definition";
      case "implementations":
        return "implementations";
      case "references":
        return "references";
      case "callHierarchy":
        return "callable symbol";
    }
  })();

  const activeLocations = useMemo<readonly LanguageNavigationLocation[]>(() => {
    if (state.kind !== "callHierarchy") {
      return state.locations;
    }
    const ch = state.callHierarchy;
    if (!ch) return [];
    const edges: readonly LanguageCallHierarchyEdge[] =
      callDirection === "incoming" ? ch.incoming : ch.outgoing;
    return edges.map((edge) => {
      const targetRange =
        callDirection === "incoming"
          ? edge.fromRanges[0] ?? edge.node.selectionRange
          : edge.node.selectionRange;
      const callCount = edge.fromRanges.length;
      const summary = `${edge.node.name}${edge.node.detail ? ` ${edge.node.detail}` : ""} (${edge.node.kind}${callCount > 1 ? ` · ${callCount} call sites` : ""})`;
      return rangeToLocation(edge.node.file, targetRange, summary);
    });
  }, [callDirection, state.callHierarchy, state.kind, state.locations]);

  const filteredLocations = useMemo(() => {
    const query = filter.trim().toLowerCase();
    if (!query) return activeLocations;
    return activeLocations.filter((loc) => {
      const label = `${loc.file}:${loc.line + 1}:${loc.character + 1}`;
      return (
        label.toLowerCase().includes(query) ||
        (loc.preview?.toLowerCase().includes(query) ?? false)
      );
    });
  }, [activeLocations, filter]);

  const clampedIndex =
    filteredLocations.length === 0
      ? 0
      : Math.min(selectedIndex, filteredLocations.length - 1);

  const hierarchyTarget = state.kind === "callHierarchy" ? state.callHierarchy?.target ?? null : null;
  const incomingCount = state.callHierarchy?.incoming.length ?? 0;
  const outgoingCount = state.callHierarchy?.outgoing.length ?? 0;

  return (
    <ModalDialog
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocusSelector="input, button"
      onDismiss={onClose}
    >
      <div className="flex max-h-[75vh] w-[min(660px,92vw)] flex-col gap-3 overflow-hidden">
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
              {state.sourceFile}:{state.sourceLine}:{state.sourceColumn}
              {state.kind === "callHierarchy"
                ? ` · ${incomingCount} incoming · ${outgoingCount} outgoing`
                : ` · ${state.locations.length} ${state.locations.length === 1 ? "location" : "locations"}`}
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
        ) : state.kind === "callHierarchy" && !hierarchyTarget ? (
          <p
            role="status"
            className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-3 text-xs text-[var(--text-secondary)]"
          >
            No {emptyNoun} found at{" "}
            <code>
              {state.sourceFile}:{state.sourceLine}:{state.sourceColumn}
            </code>
            .
          </p>
        ) : (
          <>
            {hierarchyTarget ? (
              <div className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <span className="font-mono font-semibold text-[var(--text-primary)]">
                      {hierarchyTarget.name}
                    </span>
                    {hierarchyTarget.detail ? (
                      <span className="ml-1.5 font-mono text-[var(--text-secondary)]">
                        {hierarchyTarget.detail}
                      </span>
                    ) : null}
                    <span className="ml-2 rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--text-secondary)]">
                      {hierarchyTarget.kind}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => onSelectLocation(nodeToLocation(hierarchyTarget))}
                  >
                    Open Target ({hierarchyTarget.file}:{hierarchyTarget.selectionRange.startLine + 1})
                  </Button>
                </div>
                <div className="flex items-center gap-2" role="tablist" aria-label="Call direction">
                  <Button
                    type="button"
                    size="sm"
                    variant={callDirection === "incoming" ? "primary" : "secondary"}
                    onClick={() => {
                      setCallDirection("incoming");
                      setSelectedIndex(0);
                    }}
                  >
                    Incoming Calls / Callers ({incomingCount})
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={callDirection === "outgoing" ? "primary" : "secondary"}
                    onClick={() => {
                      setCallDirection("outgoing");
                      setSelectedIndex(0);
                    }}
                  >
                    Outgoing Calls / Callees ({outgoingCount})
                  </Button>
                </div>
              </div>
            ) : null}

            {activeLocations.length === 0 ? (
              <p
                role="status"
                className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-3 text-xs text-[var(--text-secondary)]"
              >
                {state.kind === "callHierarchy"
                  ? `No ${callDirection === "incoming" ? "incoming callers" : "outgoing callees"} found for ${hierarchyTarget?.name ?? "this symbol"}.`
                  : (
                    <>
                      No {emptyNoun} found at{" "}
                      <code>
                        {state.sourceFile}:{state.sourceLine}:{state.sourceColumn}
                      </code>
                      .
                    </>
                  )}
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
                  placeholder="Filter by file path or symbol…"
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
