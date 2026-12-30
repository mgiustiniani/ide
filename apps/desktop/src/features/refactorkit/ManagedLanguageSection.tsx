import { useEffect, useRef, useState } from "react";
import type {
  GenericLanguageCapabilities,
  LanguageChangeSignatureParamInput,
  LanguageDiagnosticsResult,
  LanguageRefactoringApplyResult,
  LanguageRefactoringPreviewResult,
  LanguageRefactoringRollbackResult,
  LanguageSignatureInspectResult,
} from "@ide/contracts";
import { Button } from "@ide/ui";
import { PolyglotAdvancedActionsSection } from "./PolyglotAdvancedActionsSection";

export type ExtendedManagedLanguageId =
  | "yaml"
  | "properties"
  | "html"
  | "css"
  | "go"
  | "scala"
  | "objc"
  | "swift"
  | "groovy"
  | "csharp"
  | "clojure";

export type RefactorHubInitialAction =
  | "rename"
  | "format"
  | "organizeImports"
  | "extractVariable"
  | "extractFunction"
  | "inline"
  | "safeDelete"
  | "changeSignature"
  | null;

export interface ManagedSelectionRange {
  readonly startLine: number;
  readonly startCharacter: number;
  readonly endLine: number;
  readonly endCharacter: number;
}

export interface ManagedLanguageBridge {
  fileMatchesLanguage: boolean;
  fileDirty: boolean;
  cursorLine: number | null;
  cursorColumn: number | null;
  selectionRange?: ManagedSelectionRange | null;
  onInspectCapabilities?: () => Promise<GenericLanguageCapabilities>;
  onCheckDiagnostics?: () => Promise<LanguageDiagnosticsResult>;
  onPreviewFormat?: () => Promise<LanguageRefactoringPreviewResult>;
  onPreviewOrganizeImports?: () => Promise<LanguageRefactoringPreviewResult>;
  onPreviewRename?: (newName: string) => Promise<LanguageRefactoringPreviewResult>;
  onPreviewExtract?: (
    kind: "variable" | "function",
    newName?: string,
  ) => Promise<LanguageRefactoringPreviewResult>;
  onPreviewInline?: () => Promise<LanguageRefactoringPreviewResult>;
  onPreviewSafeDelete?: () => Promise<LanguageRefactoringPreviewResult>;
  onInspectSignature?: () => Promise<LanguageSignatureInspectResult>;
  onPreviewChangeSignature?: (
    parameters: readonly LanguageChangeSignatureParamInput[],
  ) => Promise<LanguageRefactoringPreviewResult>;
  onApplyDraftPreview?: (preview: LanguageRefactoringPreviewResult) => Promise<readonly string[]>;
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
  organizeImportsLabel?: string;
  renameLabel?: string;
  renamePlaceholder?: string;
  extractLabel?: string;
}

export const MANAGED_LANGUAGE_META: readonly ManagedLanguageMeta[] = [
  {
    id: "yaml",
    title: "YAML Configuration",
    badge: "Spring Boot · Jakarta · Multi-Profile AST",
    diagnosticsLabel: "Check YAML & Spring/Jakarta Binding Diagnostics",
    formatLabel: "Format YAML Configuration File",
    organizeImportsLabel: "Normalize YAML Indentation & Keys",
    renameLabel: "Rename Configuration Property Across YAML / Properties / @Value",
    renamePlaceholder: "app.payment.timeout-ms",
  },
  {
    id: "properties",
    title: "Properties Configuration",
    badge: "Spring Boot · Jakarta · Relaxed Binding",
    diagnosticsLabel: "Check Properties & Placeholder Diagnostics",
    formatLabel: "Format .properties File",
    organizeImportsLabel: "Sort & Organize .properties Keys Alphabetically",
    renameLabel: "Rename Configuration Property Across Properties / YAML / @Value",
    renamePlaceholder: "app.payment.timeout-ms",
  },
  {
    id: "html",
    title: "HTML · Vue · Svelte · Angular",
    badge: "HTML5 · Vue SFC · Svelte Runes · Angular · Tailwind CSS",
    diagnosticsLabel: "Check HTML / Vue / Svelte / Angular & Tailwind Diagnostics",
    formatLabel: "Format HTML / Vue / Svelte File",
    organizeImportsLabel: "Deduplicate <head> Stylesheet Links",
    renameLabel: "Rename Component Binding, CSS Class, or DOM ID",
    renamePlaceholder: "newBindingOrClass",
    extractLabel: "Extract Inline Style to <style> Class",
  },
  {
    id: "css",
    title: "CSS & CSS Modules",
    badge: "CSS3 AST · Custom Properties · CSS Modules",
    diagnosticsLabel: "Check CSS Diagnostics (AST & var() Tokens)",
    formatLabel: "Format CSS File",
    organizeImportsLabel: "Organize CSS @import Directives",
    renameLabel: "Rename CSS Selector or --custom-property",
    renamePlaceholder: "--new-token or new-class",
    extractLabel: "Extract Value to :root Custom Property",
  },
  {
    id: "go",
    title: "Go",
    badge: "go vet · gofmt · gopls",
    diagnosticsLabel: "Check Go Diagnostics (go vet)",
    formatLabel: "Format Go File (gofmt)",
    organizeImportsLabel: "Organize Go Imports (gopls)",
    renameLabel: "Rename Go Symbol (gopls)",
    renamePlaceholder: "newIdentifier",
    extractLabel: "Extract Go Variable / Function (gopls)",
  },
  {
    id: "scala",
    title: "Scala",
    badge: "scalac · Metals",
    diagnosticsLabel: "Check Scala Diagnostics (scalac)",
    organizeImportsLabel: "Organize Scala Imports (Metals)",
    renameLabel: "Rename Scala Symbol (Metals)",
    renamePlaceholder: "newIdentifier",
    extractLabel: "Extract Scala Value / Method (Metals)",
  },
  {
    id: "objc",
    title: "Objective-C / Objective-C++",
    badge: "clang · clang-format · clangd",
    diagnosticsLabel: "Check Objective-C / C++ Diagnostics (clang)",
    formatLabel: "Format Objective-C / C++ File (clang-format)",
    organizeImportsLabel: "Sort #import / #include Directives (clang-format)",
    renameLabel: "Rename Objective-C / C++ Symbol (clangd)",
    renamePlaceholder: "newIdentifier",
    extractLabel: "Extract Objective-C / C++ Variable / Function (clangd)",
  },
  {
    id: "swift",
    title: "Swift",
    badge: "swiftc · sourcekit-lsp",
    diagnosticsLabel: "Check Swift Diagnostics (swiftc)",
    organizeImportsLabel: "Organize Swift Imports (sourcekit-lsp)",
    renameLabel: "Rename Swift Symbol (sourcekit-lsp)",
    renamePlaceholder: "newIdentifier",
    extractLabel: "Extract Swift Variable / Function (sourcekit-lsp)",
  },
  {
    id: "groovy",
    title: "Groovy",
    badge: "groovyc · Groovy AST",
    diagnosticsLabel: "Check Groovy Diagnostics (groovyc)",
    organizeImportsLabel: "Organize Groovy Imports (Groovy AST)",
    renameLabel: "Rename Groovy Symbol (Groovy AST)",
    renamePlaceholder: "newIdentifier",
    extractLabel: "Extract Groovy Variable / Closure (Groovy AST)",
  },
  {
    id: "csharp",
    title: "C# (.NET)",
    badge: "Roslyn · csharp-ls",
    diagnosticsLabel: "Check C# Diagnostics (Roslyn)",
    organizeImportsLabel: "Organize C# Usings (csharp-ls)",
    renameLabel: "Rename C# Symbol (csharp-ls)",
    renamePlaceholder: "NewIdentifier",
    extractLabel: "Extract C# Variable / Method (csharp-ls)",
  },
  {
    id: "clojure",
    title: "Clojure",
    badge: "LispReader / clj-kondo · clojure-lsp",
    diagnosticsLabel: "Check Clojure Diagnostics (reader / clj-kondo)",
    organizeImportsLabel: "Clean Clojure Namespace Imports (clojure-lsp)",
    renameLabel: "Rename Clojure Symbol (clojure-lsp)",
    renamePlaceholder: "new-symbol!",
    extractLabel: "Extract Clojure Let / Defn (clojure-lsp)",
  },
];

function isValidLanguageIdentifier(languageId: ExtendedManagedLanguageId, value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (languageId === "yaml" || languageId === "properties") {
    return (
      !trimmed.includes("..") &&
      !trimmed.endsWith(".") &&
      !trimmed.endsWith("-") &&
      /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(trimmed)
    );
  }
  if (languageId === "html" || languageId === "css") {
    return /^(?:--|\.|#)?[A-Za-z0-9_][A-Za-z0-9_:-]*$/.test(trimmed);
  }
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
  initialAction?: RefactorHubInitialAction;
  onInitialActionHandled?: () => void;
}) {
  const renameInputRef = useRef<HTMLInputElement>(null);
  const extractInputRef = useRef<HTMLInputElement>(null);
  const [caps, setCaps] = useState<GenericLanguageCapabilities | null>(null);
  const [capsError, setCapsError] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [extractKind, setExtractKind] = useState<"variable" | "function">("variable");
  const [extractName, setExtractName] = useState("");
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

  const handleOrganizeImportsPreview = async () => {
    if (!bridge?.onPreviewOrganizeImports) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    setPreview(null);
    setApplied(null);
    try {
      const res = await bridge.onPreviewOrganizeImports();
      setPreview(res);
    } catch (reason) {
      setError(formatBridgeError(reason, `Could not preview ${meta.title} organize imports.`));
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

  const handleExtractPreview = async () => {
    if (!bridge?.onPreviewExtract) return;
    const trimmed = extractName.trim();
    if (trimmed && !isValidLanguageIdentifier(meta.id, trimmed)) {
      setError(
        meta.id === "clojure"
          ? "Enter a valid Clojure symbol identifier (or leave blank for default)."
          : `Enter a valid ${meta.title} identifier (or leave blank for default).`,
      );
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    setPreview(null);
    setApplied(null);
    try {
      const res = await bridge.onPreviewExtract(extractKind, trimmed || undefined);
      setPreview(res);
    } catch (reason) {
      setError(formatBridgeError(reason, `Could not preview ${meta.title} extract ${extractKind}.`));
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      if (preview.isOverlayPreview) {
        if (!bridge?.onApplyDraftPreview) {
          throw new Error("Draft buffer apply is unavailable.");
        }
        const changed = await bridge.onApplyDraftPreview(preview);
        setApplied(null);
        setPreview(null);
        setNotice(`Applied draft refactoring in memory (${changed.join(", ")}).`);
      } else {
        if (!bridge?.onApplyPlan) return;
        const res = await bridge.onApplyPlan(preview.planId);
        setApplied(res);
        setPreview(null);
        setNotice(`Applied (${res.status}).${res.transactionId ? ` Transaction: ${res.transactionId}` : ""}`);
      }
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
      if (!preview.isOverlayPreview && bridge?.onDiscardPlan) {
        await bridge.onDiscardPlan(preview.planId);
      }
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
  const allowDirtyOverlay = Boolean(bridge?.onApplyDraftPreview);
  const dirtyAllowed = !fileDirty || allowDirtyOverlay;
  const hasCursor = bridge?.cursorLine != null && bridge?.cursorColumn != null;
  const sel = bridge?.selectionRange ?? null;
  const hasSelection = Boolean(sel);
  const canDiagnostics = Boolean(bridge?.onCheckDiagnostics) && !busy;
  const canFormat = Boolean(meta.formatLabel && bridge?.onPreviewFormat && fileMatches && dirtyAllowed) && !busy;
  const canOrganizeImports =
    Boolean(meta.organizeImportsLabel && bridge?.onPreviewOrganizeImports && fileMatches && dirtyAllowed) && !busy;
  const canRename =
    Boolean(meta.renameLabel && bridge?.onPreviewRename && fileMatches && dirtyAllowed && hasCursor) && !busy;
  const canExtract =
    Boolean(meta.extractLabel && bridge?.onPreviewExtract && fileMatches && dirtyAllowed && hasSelection) && !busy;

  useEffect(() => {
    if (!isActiveLanguage || !initialAction) return;
    if (initialAction === "rename") {
      renameInputRef.current?.focus();
      onInitialActionHandled?.();
    } else if (initialAction === "format") {
      onInitialActionHandled?.();
      if (meta.formatLabel && bridge?.onPreviewFormat && fileMatches && dirtyAllowed) {
        void handleFormatPreview();
      }
    } else if (initialAction === "organizeImports") {
      onInitialActionHandled?.();
      if (meta.organizeImportsLabel && bridge?.onPreviewOrganizeImports && fileMatches && dirtyAllowed) {
        void handleOrganizeImportsPreview();
      }
    } else if (initialAction === "extractVariable") {
      setExtractKind("variable");
      extractInputRef.current?.focus();
      onInitialActionHandled?.();
    } else if (initialAction === "extractFunction") {
      setExtractKind("function");
      extractInputRef.current?.focus();
      onInitialActionHandled?.();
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

      {meta.organizeImportsLabel ? (
        <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-[var(--text-primary)]">{meta.organizeImportsLabel}</p>
            <p className="text-xs text-[var(--text-secondary)]">
              {!fileMatches
                ? `Open a ${meta.title} source file to organize imports`
                : fileDirty
                  ? `Save the active ${meta.title} file before organizing imports`
                  : "Preview import cleanup diff before WAL Apply + compiler gate + Rollback"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <kbd className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
              Alt+Shift+O
            </kbd>
            <Button
              type="button"
              size="sm"
              variant={canOrganizeImports ? "primary" : "secondary"}
              disabled={!canOrganizeImports}
              onClick={() => void handleOrganizeImportsPreview()}
            >
              Run
            </Button>
          </div>
        </li>
      ) : null}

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

      {meta.extractLabel ? (
        <li className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-[var(--text-primary)]">{meta.extractLabel}</p>
              <p className="text-xs text-[var(--text-secondary)]">
                {!fileMatches
                  ? `Open a ${meta.title} source file and select an expression or block`
                  : fileDirty
                    ? `Save the active ${meta.title} file before previewing Extract`
                    : !sel
                      ? `Select a non-empty code range in the ${meta.title} editor first`
                      : `Selection Ln ${sel.startLine + 1}:${sel.startCharacter + 1} – Ln ${sel.endLine + 1}:${sel.endCharacter + 1} · WAL Apply + Rollback`}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant={canExtract ? "primary" : "secondary"}
              disabled={!canExtract}
              onClick={() => void handleExtractPreview()}
            >
              Run
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
            <label className="flex items-center gap-1.5">
              <span>Kind:</span>
              <select
                value={extractKind}
                onChange={(event) =>
                  setExtractKind(event.target.value === "function" ? "function" : "variable")
                }
                aria-label={`${meta.title} extract kind`}
                className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 text-xs text-[var(--text-primary)]"
              >
                <option value="variable">Variable</option>
                <option value="function">Function / Method</option>
              </select>
            </label>
            <label className="flex min-w-0 flex-1 items-center gap-1.5">
              <span>Name:</span>
              <input
                ref={extractInputRef}
                type="text"
                value={extractName}
                onChange={(event) => setExtractName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && canExtract) {
                    event.preventDefault();
                    void handleExtractPreview();
                  }
                }}
                placeholder={meta.renamePlaceholder ?? "extractedName (optional)"}
                aria-label={`Extracted ${meta.title} symbol name`}
                className="min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 text-xs text-[var(--text-primary)]"
              />
            </label>
          </div>
        </li>
      ) : null}

      <PolyglotAdvancedActionsSection
        languageTitle={meta.title}
        supportsCallableSignature={
          meta.id !== "html" &&
          meta.id !== "css" &&
          meta.id !== "yaml" &&
          meta.id !== "properties"
        }
        fileMatches={fileMatches}
        fileDirty={fileDirty}
        allowDirtyOverlay={allowDirtyOverlay}
        hasCursor={hasCursor}
        cursorLine={bridge?.cursorLine ?? null}
        cursorColumn={bridge?.cursorColumn ?? null}
        busy={busy}
        initialAction={isActiveLanguage ? initialAction : null}
        onInitialActionHandled={onInitialActionHandled}
        onPreviewInline={bridge?.onPreviewInline}
        onPreviewSafeDelete={bridge?.onPreviewSafeDelete}
        onInspectSignature={bridge?.onInspectSignature}
        onPreviewChangeSignature={bridge?.onPreviewChangeSignature}
        onBusyChange={setBusy}
        onPreviewReady={(plan) => {
          setPreview(plan);
          setApplied(null);
          setNotice(null);
        }}
        onError={setError}
      />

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
              {preview.isOverlayPreview ? "Draft Overlay (no disk writes) · " : ""}Risk: {preview.riskLevel} · Evidence: {preview.evidence}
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
              disabled={
                busy ||
                preview.status !== "PREVIEW" ||
                (preview.isOverlayPreview
                  ? !bridge?.onApplyDraftPreview
                  : !bridge?.onApplyPlan)
              }
              onClick={() => void handleApply()}
            >
              {preview.isOverlayPreview
                ? "Apply to Open Editor Buffer(s)"
                : `Apply ${meta.title} Plan`}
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
