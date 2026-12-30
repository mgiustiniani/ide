import { useEffect, useRef, useState } from "react";
import type {
  GenericLanguageCapabilities,
  LanguageDiagnosticsResult,
  LanguageRefactoringApplyResult,
  LanguageRefactoringPreviewResult,
  LanguageRefactoringRollbackResult,
} from "@ide/contracts";
import { Button } from "@ide/ui";

export type ExtendedManagedLanguageId =
  | "go"
  | "scala"
  | "objc"
  | "swift"
  | "groovy"
  | "csharp"
  | "clojure";

export interface ManagedLanguageBridge {
  fileMatchesLanguage: boolean;
  fileDirty: boolean;
  cursorLine: number | null;
  cursorColumn: number | null;
  onInspectCapabilities?: () => Promise<GenericLanguageCapabilities>;
  onCheckDiagnostics?: () => Promise<LanguageDiagnosticsResult>;
  onPreviewFormat?: () => Promise<LanguageRefactoringPreviewResult>;
  onPreviewRename?: (newName: string) => Promise<LanguageRefactoringPreviewResult>;
  onApplyPlan?: (planId: string) => Promise<LanguageRefactoringApplyResult>;
  onDiscardPlan?: (planId: string) => Promise<void>;
  onRollbackTransaction?: (transactionId: string) => Promise<LanguageRefactoringRollbackResult>;
}

export interface ManagedLanguageMeta {
  id: ExtendedManagedLanguageId;
  title: string;
  badge: string;
  diagnosticsLabel: string;
  formatLabel?: string;
  renameLabel?: string;
  renamePlaceholder?: string;
}

export const MANAGED_LANGUAGE_META: readonly ManagedLanguageMeta[] = [
  {
    id: "go",
    title: "Go",
    badge: "go vet · gofmt · gopls",
    diagnosticsLabel: "Check Go Diagnostics (go vet)",
    formatLabel: "Format Go File (gofmt)",
    renameLabel: "Rename Go Symbol (gopls)",
    renamePlaceholder: "newIdentifier",
  },
  {
    id: "scala",
    title: "Scala",
    badge: "scalac · Metals",
    diagnosticsLabel: "Check Scala Diagnostics (scalac)",
    renameLabel: "Rename Scala Symbol (Metals)",
    renamePlaceholder: "newIdentifier",
  },
  {
    id: "objc",
    title: "Objective-C / Objective-C++",
    badge: "clang · clang-format · clangd",
    diagnosticsLabel: "Check Objective-C / C++ Diagnostics (clang)",
    formatLabel: "Format Objective-C / C++ File (clang-format)",
    renameLabel: "Rename Objective-C / C++ Symbol (clangd)",
    renamePlaceholder: "newIdentifier",
  },
  {
    id: "swift",
    title: "Swift",
    badge: "swiftc · sourcekit-lsp",
    diagnosticsLabel: "Check Swift Diagnostics (swiftc)",
    renameLabel: "Rename Swift Symbol (sourcekit-lsp)",
    renamePlaceholder: "newIdentifier",
  },
  {
    id: "groovy",
    title: "Groovy",
    badge: "groovyc",
    diagnosticsLabel: "Check Groovy Diagnostics (groovyc)",
  },
  {
    id: "csharp",
    title: "C# (.NET)",
    badge: "Roslyn · csharp-ls",
    diagnosticsLabel: "Check C# Diagnostics (Roslyn)",
    renameLabel: "Rename C# Symbol (csharp-ls)",
    renamePlaceholder: "NewIdentifier",
  },
  {
    id: "clojure",
    title: "Clojure",
    badge: "LispReader / clj-kondo · clojure-lsp",
    diagnosticsLabel: "Check Clojure Diagnostics (reader / clj-kondo)",
    renameLabel: "Rename Clojure Symbol (clojure-lsp)",
    renamePlaceholder: "new-symbol!",
  },
];

function isValidLanguageIdentifier(languageId: ExtendedManagedLanguageId, value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (languageId === "clojure") {
    return /^[A-Za-z_*+!\-?<>=][A-Za-z0-9_*+!\-?<>=.]*$/.test(trimmed);
  }
  if (languageId === "csharp") {
    return /^@?[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed);
  }
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed);
}

function summarizeToolchains(toolchains: Readonly<Record<string, string | boolean | null>>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(toolchains)) {
    if (typeof value === "string" && value.trim()) {
      parts.push(`${key}: ${value}`);
    } else if (value === true) {
      parts.push(key);
    }
  }
  return parts.length > 0 ? parts.join(" · ") : "detected";
}

function formatBridgeError(reason: unknown, fallback: string): string {
  return reason instanceof Error ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "") : fallback;
}

export function ManagedLanguageSection({
  meta,
  isActiveLanguage,
  activeFilePath,
  bridge,
  initialAction,
  onInitialActionHandled,
}: {
  meta: ManagedLanguageMeta;
  isActiveLanguage: boolean;
  activeFilePath: string | null;
  bridge?: ManagedLanguageBridge;
  initialAction?: "rename" | "format" | null;
  onInitialActionHandled?: () => void;
}) {
  const renameInputRef = useRef<HTMLInputElement>(null);
  const [caps, setCaps] = useState<GenericLanguageCapabilities | null>(null);
  const [capsError, setCapsError] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<LanguageRefactoringPreviewResult | null>(null);
  const [applied, setApplied] = useState<LanguageRefactoringApplyResult | null>(null);
  const [diagnostics, setDiagnostics] = useState<LanguageDiagnosticsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (isActiveLanguage && bridge?.onInspectCapabilities) {
      bridge
        .onInspectCapabilities()
        .then((res) => {
          if (!cancelled) {
            setCaps(res);
            setCapsError(null);
          }
        })
        .catch((reason) => {
          if (!cancelled) {
            setCapsError(formatBridgeError(reason, `Could not inspect ${meta.title} capabilities.`));
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [isActiveLanguage, bridge?.onInspectCapabilities, meta.title]);

  const handleDiagnostics = async () => {
    if (!bridge?.onCheckDiagnostics) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await bridge.onCheckDiagnostics();
      setDiagnostics(res);
    } catch (reason) {
      setError(formatBridgeError(reason, `Could not run ${meta.title} diagnostics.`));
    } finally {
      setBusy(false);
    }
  };

  const handleFormatPreview = async () => {
    if (!bridge?.onPreviewFormat) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    setPreview(null);
    setApplied(null);
    try {
      const res = await bridge.onPreviewFormat();
      setPreview(res);
    } catch (reason) {
      setError(formatBridgeError(reason, `Could not preview ${meta.title} formatting.`));
    } finally {
      setBusy(false);
    }
  };

  const handleRenamePreview = async () => {
    if (!bridge?.onPreviewRename) return;
    const trimmed = newName.trim();
    if (!isValidLanguageIdentifier(meta.id, trimmed)) {
      setError(
        meta.id === "clojure"
          ? "Enter a valid Clojure symbol identifier (no spaces or delimiters)."
          : `Enter a valid ${meta.title} symbol identifier.`,
      );
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    setPreview(null);
    setApplied(null);
    try {
      const res = await bridge.onPreviewRename(trimmed);
      setPreview(res);
    } catch (reason) {
      setError(formatBridgeError(reason, `Could not preview ${meta.title} rename.`));
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async () => {
    if (!preview || !bridge?.onApplyPlan) return;
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.onApplyPlan(preview.planId);
      setApplied(res);
      setPreview(null);
      setNotice(`Applied (${res.status}).${res.transactionId ? ` Transaction: ${res.transactionId}` : ""}`);
    } catch (reason) {
      setError(formatBridgeError(reason, `Could not apply ${meta.title} plan.`));
    } finally {
      setBusy(false);
    }
  };

  const handleDiscard = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      if (bridge?.onDiscardPlan) await bridge.onDiscardPlan(preview.planId);
      setPreview(null);
      setNotice("Preview discarded.");
    } catch (reason) {
      setError(formatBridgeError(reason, "Could not discard preview."));
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async () => {
    if (!applied?.transactionId || !bridge?.onRollbackTransaction) return;
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.onRollbackTransaction(applied.transactionId);
      setApplied(null);
      setNotice(`Rolled back transaction ${res.transactionId} (${res.status}).`);
    } catch (reason) {
      setError(formatBridgeError(reason, `Could not roll back ${meta.title} transaction.`));
    } finally {
      setBusy(false);
    }
  };

  const fileMatches = Boolean(bridge?.fileMatchesLanguage);
  const fileDirty = Boolean(bridge?.fileDirty);
  const hasCursor = bridge?.cursorLine != null && bridge?.cursorColumn != null;
  const canDiagnostics = Boolean(bridge?.onCheckDiagnostics) && !busy;
  const canFormat = Boolean(meta.formatLabel && bridge?.onPreviewFormat && fileMatches && !fileDirty) && !busy;
  const canRename =
    Boolean(meta.renameLabel && bridge?.onPreviewRename && fileMatches && !fileDirty && hasCursor) && !busy;

  useEffect(() => {
    if (!isActiveLanguage || !initialAction) return;
    if (initialAction === "rename") {
      renameInputRef.current?.focus();
      onInitialActionHandled?.();
    } else if (initialAction === "format") {
      onInitialActionHandled?.();
      if (meta.formatLabel && bridge?.onPreviewFormat && fileMatches && !fileDirty) {
        void handleFormatPreview();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActiveLanguage, initialAction]);

  return (
    <ul className="space-y-2">
      {caps ? (
        <li className="rounded-md border border-[var(--border-default)] bg-[var(--surface-header)] px-3 py-2 text-xs text-[var(--text-secondary)]">
          {caps.available
            ? `${meta.title} toolchain ready (${summarizeToolchains(caps.toolchains)}).`
            : `${meta.title} toolchain unavailable on host PATH.`}
        </li>
      ) : capsError ? (
        <li className="rounded-md border border-[var(--border-default)] bg-[var(--surface-header)] px-3 py-2 text-xs text-[var(--text-secondary)]">
          {capsError}
        </li>
      ) : null}

      <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-[var(--text-primary)]">{meta.diagnosticsLabel}</p>
          <p className="text-xs text-[var(--text-secondary)]">
            {activeFilePath && fileMatches
              ? `Inspect ${activeFilePath} via RefactorKit ${meta.title} backend`
              : `Inspect workspace ${meta.title} files via RefactorKit daemon`}
          </p>
        </div>
        <Button type="button" size="sm" variant={canDiagnostics ? "primary" : "secondary"} disabled={!canDiagnostics} onClick={() => void handleDiagnostics()}>
          Run
        </Button>
      </li>

      {meta.formatLabel ? (
        <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-[var(--text-primary)]">{meta.formatLabel}</p>
            <p className="text-xs text-[var(--text-secondary)]">
              {!fileMatches
                ? `Open a ${meta.title} source file to preview formatting`
                : fileDirty
                  ? `Save the active ${meta.title} file before formatting`
                  : "Preview diff before managed WAL Apply and Rollback"}
            </p>
          </div>
          <Button type="button" size="sm" variant={canFormat ? "primary" : "secondary"} disabled={!canFormat} onClick={() => void handleFormatPreview()}>
            Run
          </Button>
        </li>
      ) : null}

      {meta.renameLabel ? (
        <li className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-[var(--text-primary)]">{meta.renameLabel}</p>
              <p className="text-xs text-[var(--text-secondary)]">
                {!fileMatches
                  ? `Open a ${meta.title} source file and place the cursor on a symbol`
                  : fileDirty
                    ? `Save the active ${meta.title} file before previewing rename`
                    : !hasCursor
                      ? `Place the cursor on a ${meta.title} symbol in the editor`
                      : `Cursor at line ${(bridge?.cursorLine ?? 0) + 1}, col ${(bridge?.cursorColumn ?? 0) + 1} · WAL Apply + Rollback`}
              </p>
            </div>
            <Button type="button" size="sm" variant={canRename ? "primary" : "secondary"} disabled={!canRename} onClick={() => void handleRenamePreview()}>
              Run
            </Button>
          </div>
          <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <span>New {meta.title} symbol name:</span>
            <input
              ref={renameInputRef}
              type="text"
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && canRename) {
                  event.preventDefault();
                  void handleRenamePreview();
                }
              }}
              placeholder={meta.renamePlaceholder ?? "newIdentifier"}
              aria-label={`New ${meta.title} symbol name:`}
              className="min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 text-xs text-[var(--text-primary)]"
            />
          </label>
        </li>
      ) : null}

      {error ? (
        <li role="alert" className="rounded-md border border-[var(--border-default)] bg-[var(--surface-header)] px-3 py-2 text-xs text-[var(--text-primary)]">
          {error}
        </li>
      ) : null}

      {notice ? (
        <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-header)] px-3 py-2 text-xs text-[var(--text-primary)]">
          <span>{notice}</span>
          {applied?.transactionId && bridge?.onRollbackTransaction ? (
            <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void handleRollback()}>
              Undo / Rollback
            </Button>
          ) : null}
        </li>
      ) : null}

      {preview ? (
        <li className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              {preview.operation} — {preview.status}
            </span>
            <span className="text-[var(--text-secondary)]">
              Risk: {preview.riskLevel} · Evidence: {preview.evidence}
            </span>
          </div>
          <p className="text-[var(--text-secondary)]">{preview.summary}</p>
          {preview.affectedFiles.length > 0 ? (
            <p className="text-[var(--text-secondary)]">Affected files: {preview.affectedFiles.join(", ")}</p>
          ) : null}
          {preview.renderedDiff ? (
            <pre className="max-h-48 overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2 font-mono text-[11px] whitespace-pre">
              {preview.renderedDiff}
            </pre>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void handleDiscard()}>
              Discard
            </Button>
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={busy || preview.status !== "PREVIEW" || !bridge?.onApplyPlan}
              onClick={() => void handleApply()}
            >
              Apply {meta.title} Plan
            </Button>
          </div>
        </li>
      ) : null}

      {diagnostics ? (
        <li className="space-y-1 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
          <p className="font-medium">
            {meta.title} diagnostics ({diagnostics.provider}): {diagnostics.diagnostics.length} item(s)
          </p>
          {diagnostics.diagnostics.slice(0, 20).map((d, idx) => (
            <p key={idx} className="font-mono text-[11px] text-[var(--text-secondary)]">
              [{d.severity}] {d.file ? `${d.file}:${(d.line ?? 0) + 1}:${(d.character ?? 0) + 1} ` : ""}
              {d.code ? `(${d.code}) ` : ""}
              {d.message}
            </p>
          ))}
        </li>
      ) : null}
    </ul>
  );
}
