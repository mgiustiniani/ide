import { useEffect, useMemo, useRef, useState } from "react";
import type {
  LanguageDocumentSymbolItem,
  LanguageDocumentSymbolsRequest,
  LanguageDocumentSymbolsResult,
  LanguageUnsavedOverlay,
  ManagedRefactorLanguageId,
} from "@ide/contracts";
import type { StructureView, StructureWorkspace } from "./structureActivity";

export interface ManagedLanguageStructurePanelProps {
  readonly scope: StructureWorkspace;
  readonly languageId: ManagedRefactorLanguageId;
  readonly displayName: string;
  readonly filePath: string;
  readonly fileDirty: boolean;
  readonly unsavedContent?: string;
  readonly unsavedOverlays?: readonly LanguageUnsavedOverlay[];
  readonly queryDocumentSymbols: (
    request: LanguageDocumentSymbolsRequest,
  ) => Promise<LanguageDocumentSymbolsResult>;
}

interface SymbolLoadState {
  readonly key: string;
  readonly loading: boolean;
  readonly result: LanguageDocumentSymbolsResult | null;
  readonly error: string | null;
}

function cleanBridgeError(reason: unknown, fallback: string): string {
  return reason instanceof Error
    ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
    : typeof reason === "string" && reason.trim()
      ? reason.replace(/^\[tauri:[^\]]+\]\s*/, "")
      : fallback;
}

function filterSymbolTree(
  items: readonly LanguageDocumentSymbolItem[],
  needle: string,
): readonly LanguageDocumentSymbolItem[] {
  if (!needle) return items;
  const matched: LanguageDocumentSymbolItem[] = [];
  for (const item of items) {
    const selfMatches = [item.name, item.kind, item.detail ?? ""]
      .join(" ")
      .toLowerCase()
      .includes(needle);
    const filteredChildren = filterSymbolTree(item.children, needle);
    if (selfMatches || filteredChildren.length > 0) {
      matched.push({
        ...item,
        children: filteredChildren.length > 0 ? filteredChildren : item.children,
      });
    }
  }
  return matched;
}

export function ManagedLanguageStructurePanel(
  props: ManagedLanguageStructurePanelProps,
): JSX.Element {
  const {
    scope,
    languageId,
    displayName,
    filePath,
    fileDirty,
    unsavedContent,
    unsavedOverlays,
    queryDocumentSymbols,
  } = props;
  const latest = useRef(props);
  latest.current = props;
  const requestRef = useRef<symbol | null>(null);
  const [refreshSeq, setRefreshSeq] = useState(0);
  const [filter, setFilter] = useState("");
  const [state, setState] = useState<SymbolLoadState | null>(null);

  const canQueryDraft = !fileDirty || unsavedContent !== undefined;
  const loadKey = `${scope.workspaceId ?? "none"}:${scope.generation}:${languageId}:${filePath}`;
  const overlaysSignature = useMemo(
    () =>
      unsavedOverlays?.length
        ? unsavedOverlays.map((o) => `${o.file}:${o.content.length}`).join("|")
        : "",
    [unsavedOverlays],
  );
  const hasLoadedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    setFilter("");
  }, [filePath, languageId, scope.workspaceId, scope.generation]);

  useEffect(() => {
    if (!scope.active || !canQueryDraft || !scope.workspaceId) {
      requestRef.current = null;
      return;
    }
    const token = Symbol("managed-structure-query");
    requestRef.current = token;
    const capturedDraft = fileDirty ? unsavedContent : undefined;
    const capturedOverlays = unsavedOverlays;
    const isStillValid = () => {
      const cur = latest.current;
      const curDraft = cur.fileDirty ? cur.unsavedContent : undefined;
      return (
        requestRef.current === token &&
        cur.scope.active &&
        (!cur.fileDirty || cur.unsavedContent !== undefined) &&
        curDraft === capturedDraft &&
        cur.languageId === languageId &&
        cur.filePath === filePath &&
        cur.scope.workspaceId === scope.workspaceId &&
        cur.scope.generation === scope.generation &&
        cur.scope.isCurrent()
      );
    };

    const isFollowUpDraftEdit =
      fileDirty &&
      capturedDraft !== undefined &&
      hasLoadedKeyRef.current === loadKey;

    const runQuery = () => {
      if (!isStillValid()) return;
      setState((prev) => ({
        key: loadKey,
        loading: true,
        result: prev?.key === loadKey ? prev.result : null,
        error: null,
      }));

      void queryDocumentSymbols({
        languageId,
        file: filePath,
        ...(capturedDraft !== undefined ? { unsavedContent: capturedDraft } : {}),
        ...(capturedOverlays && capturedOverlays.length > 0
          ? { unsavedOverlays: capturedOverlays }
          : {}),
      })
        .then((result) => {
          if (!isStillValid()) return;
          hasLoadedKeyRef.current = loadKey;
          setState({
            key: loadKey,
            loading: false,
            result,
            error: null,
          });
        })
        .catch((reason) => {
          if (!isStillValid()) return;
          setState({
            key: loadKey,
            loading: false,
            result: null,
            error: cleanBridgeError(
              reason,
              `Could not read ${displayName} declarations for ${filePath}.`,
            ),
          });
        });
    };

    const delayMs = isFollowUpDraftEdit ? 280 : 0;
    const timer = delayMs > 0 ? window.setTimeout(runQuery, delayMs) : null;
    if (timer === null) {
      runQuery();
    }

    return () => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      if (requestRef.current === token) {
        requestRef.current = null;
      }
    };
  }, [
    canQueryDraft,
    displayName,
    fileDirty,
    filePath,
    languageId,
    loadKey,
    overlaysSignature,
    queryDocumentSymbols,
    refreshSeq,
    scope.active,
    scope.generation,
    scope.workspaceId,
    unsavedContent,
    unsavedOverlays,
  ]);

  const current = canQueryDraft && state?.key === loadKey ? state : null;
  const trimmedFilter = filter.trim().toLowerCase();
  const visibleSymbols = useMemo(
    () => (current?.result ? filterSymbolTree(current.result.symbols, trimmedFilter) : []),
    [current?.result, trimmedFilter],
  );
  const fileName = filePath.split("/").pop() ?? filePath;

  const handleReveal = (item: LanguageDocumentSymbolItem) => {
    const cur = latest.current;
    if ((!cur.unsavedContent && cur.fileDirty) || !cur.scope.isCurrent()) return;
    void cur.scope.reveal(
      cur.filePath,
      {
        start: {
          line: Math.max(0, item.selectionRange.startLine),
          character: Math.max(0, item.selectionRange.startCharacter),
        },
        end: {
          line: Math.max(0, item.selectionRange.endLine),
          character: Math.max(0, item.selectionRange.endCharacter),
        },
      },
      () =>
        (!latest.current.fileDirty || latest.current.unsavedContent !== undefined) &&
        latest.current.scope.isCurrent(),
    );
  };

  const renderItems = (
    items: readonly LanguageDocumentSymbolItem[],
    depth: number,
  ): JSX.Element => (
    <ul
      aria-label={depth === 0 ? "File declarations" : undefined}
      className={
        depth === 0
          ? "space-y-0.5"
          : "ml-3 mt-0.5 space-y-0.5 border-l border-[var(--border-default)] pl-2"
      }
    >
      {items.map((item, idx) => {
        const lineLabel = `Ln ${item.selectionRange.startLine + 1}`;
        return (
          <li
            key={`${item.name}:${item.kind}:${item.selectionRange.startLine}:${item.selectionRange.startCharacter}:${idx}`}
          >
            <button
              type="button"
              aria-label={`Open ${item.kind} ${item.name}`}
              onClick={() => handleReveal(item)}
              className="flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs hover:bg-[var(--highlight-bg)]"
            >
              <span className="min-w-0 truncate">
                <span className="font-medium text-[var(--text-primary)]">{item.name}</span>
                <span className="ml-1.5 text-[var(--text-muted)]">[{item.kind}]</span>
                {item.detail ? (
                  <span className="ml-1.5 text-[var(--text-secondary)]">{item.detail}</span>
                ) : null}
              </span>
              <span className="shrink-0 text-[11px] text-[var(--text-muted)]">{lineLabel}</span>
            </button>
            {item.children.length > 0 ? renderItems(item.children, depth + 1) : null}
          </li>
        );
      })}
    </ul>
  );

  return (
    <section aria-label={`${displayName} Structure`} className="space-y-2 p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 truncate text-xs text-[var(--text-secondary)]">
          <span className="font-medium text-[var(--text-primary)]">{displayName}</span>
          {" · "}
          <span title={filePath}>{fileName}</span>
          {current?.result?.provider ? (
            <span className="ml-1 text-[var(--text-muted)]">
              ({current.result.provider}
              {fileDirty && unsavedContent !== undefined ? " · draft" : ""})
            </span>
          ) : null}
        </div>
        <button
          type="button"
          className="shrink-0 rounded border border-[var(--border-default)] px-2 py-0.5 text-xs disabled:opacity-50"
          disabled={!scope.active || !canQueryDraft || Boolean(current?.loading)}
          onClick={() => setRefreshSeq((n) => n + 1)}
        >
          Refresh
        </button>
      </div>

      {!canQueryDraft ? (
        <p role="status" className="text-xs text-[var(--text-secondary)]">
          Save {fileName} to inspect {displayName} declarations from RefactorKit.
        </p>
      ) : null}

      {canQueryDraft && current?.loading && !current.result ? (
        <p role="status" className="text-xs text-[var(--text-secondary)]">
          Reading {displayName} declarations…
        </p>
      ) : null}

      {canQueryDraft && current?.error ? (
        <p role="alert" className="text-xs text-rose-300">
          {current.error}
        </p>
      ) : null}

      {canQueryDraft && current?.result && current.result.symbols.length === 0 ? (
        <p role="status" className="text-xs text-[var(--text-muted)]">
          No declarations found in this file.
        </p>
      ) : null}

      {canQueryDraft && current?.result && current.result.symbols.length > 0 ? (
        <>
          <input
            type="search"
            aria-label={`Filter ${displayName} declarations`}
            placeholder="Filter declarations…"
            value={filter}
            onChange={(event) => setFilter(event.currentTarget.value)}
            className="w-full rounded border border-[var(--border-default)] bg-[var(--surface-background)] px-2 py-1 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
          />
          {visibleSymbols.length > 0 ? (
            renderItems(visibleSymbols, 0)
          ) : (
            <p role="status" className="text-xs text-[var(--text-muted)]">
              No declarations match “{filter.trim()}”.
            </p>
          )}
        </>
      ) : null}
    </section>
  );
}

export function managedLanguageStructureView(
  options: Omit<ManagedLanguageStructurePanelProps, "scope">,
): StructureView {
  return {
    languageId: `managed:${options.languageId}`,
    render: (scope) => <ManagedLanguageStructurePanel {...options} scope={scope} />,
  };
}
