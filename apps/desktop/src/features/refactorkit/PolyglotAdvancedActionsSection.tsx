import { useEffect, useState } from "react";
import type {
  LanguageChangeSignatureParamInput,
  LanguageRefactoringPreviewResult,
  LanguageSignatureInspectResult,
} from "@ide/contracts";
import { Button } from "@ide/ui";

export interface PolyglotAdvancedActionsProps {
  readonly languageTitle: string;
  readonly supportsCallableSignature: boolean;
  readonly fileMatches: boolean;
  readonly fileDirty: boolean;
  readonly allowDirtyOverlay: boolean;
  readonly hasCursor: boolean;
  readonly cursorLine: number | null;
  readonly cursorColumn: number | null;
  readonly busy: boolean;
  readonly initialAction?: string | null;
  onInitialActionHandled?(): void;
  onPreviewInline?: () => Promise<LanguageRefactoringPreviewResult>;
  onPreviewSafeDelete?: () => Promise<LanguageRefactoringPreviewResult>;
  onInspectSignature?: () => Promise<LanguageSignatureInspectResult>;
  onPreviewChangeSignature?: (
    parameters: readonly LanguageChangeSignatureParamInput[],
  ) => Promise<LanguageRefactoringPreviewResult>;
  onBusyChange(busy: boolean): void;
  onPreviewReady(preview: LanguageRefactoringPreviewResult): void;
  onError(message: string | null): void;
}

interface EditableSignatureParam {
  readonly key: number;
  readonly originalIndex: number | null;
  name: string;
  typeAnnotation: string;
  defaultValue: string;
}

function cleanError(reason: unknown, fallback: string): string {
  return reason instanceof Error
    ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
    : typeof reason === "string" && reason.trim()
      ? reason.replace(/^\[tauri:[^\]]+\]\s*/, "")
      : fallback;
}

export function PolyglotAdvancedActionsSection({
  languageTitle,
  supportsCallableSignature,
  fileMatches,
  fileDirty,
  allowDirtyOverlay,
  hasCursor,
  cursorLine,
  cursorColumn,
  busy,
  initialAction,
  onInitialActionHandled,
  onPreviewInline,
  onPreviewSafeDelete,
  onInspectSignature,
  onPreviewChangeSignature,
  onBusyChange,
  onPreviewReady,
  onError,
}: PolyglotAdvancedActionsProps): JSX.Element | null {
  const [sigCallableName, setSigCallableName] = useState<string | null>(null);
  const [sigParams, setSigParams] = useState<EditableSignatureParam[]>([]);
  const [nextParamKey, setNextParamKey] = useState(1);

  const dirtyAllowed = !fileDirty || allowDirtyOverlay;
  const cursorReady = fileMatches && dirtyAllowed && hasCursor;
  const canInline = Boolean(onPreviewInline && cursorReady) && !busy;
  const canSafeDelete = Boolean(onPreviewSafeDelete && cursorReady) && !busy;
  const canInspectSig =
    Boolean(supportsCallableSignature && onInspectSignature && cursorReady) && !busy;
  const canPreviewSig =
    Boolean(
      supportsCallableSignature &&
        onPreviewChangeSignature &&
        cursorReady &&
        sigCallableName !== null,
    ) && !busy;

  const runInline = async () => {
    if (!onPreviewInline) return;
    onBusyChange(true);
    onError(null);
    try {
      const plan = await onPreviewInline();
      onPreviewReady(plan);
    } catch (reason) {
      onError(cleanError(reason, `Could not preview ${languageTitle} inline refactoring.`));
    } finally {
      onBusyChange(false);
    }
  };

  const runSafeDelete = async () => {
    if (!onPreviewSafeDelete) return;
    onBusyChange(true);
    onError(null);
    try {
      const plan = await onPreviewSafeDelete();
      onPreviewReady(plan);
    } catch (reason) {
      onError(cleanError(reason, `Could not preview ${languageTitle} safe delete.`));
    } finally {
      onBusyChange(false);
    }
  };

  const loadSignature = async () => {
    if (!onInspectSignature) return;
    onBusyChange(true);
    onError(null);
    try {
      const info = await onInspectSignature();
      setSigCallableName(info.callableName);
      let k = nextParamKey;
      setSigParams(
        info.parameters.map((p) => ({
          key: k++,
          originalIndex: p.index,
          name: p.name,
          typeAnnotation: p.typeAnnotation ?? "",
          defaultValue: p.defaultValue ?? "",
        })),
      );
      setNextParamKey(k);
    } catch (reason) {
      onError(cleanError(reason, `Could not inspect ${languageTitle} signature at cursor.`));
    } finally {
      onBusyChange(false);
    }
  };

  const runChangeSignature = async () => {
    if (!onPreviewChangeSignature) return;
    for (const p of sigParams) {
      if (!p.name.trim()) {
        onError("Every parameter in Change Signature must have a non-empty identifier name.");
        return;
      }
    }
    onBusyChange(true);
    onError(null);
    try {
      const plan = await onPreviewChangeSignature(
        sigParams.map((p) => ({
          originalIndex: p.originalIndex,
          name: p.name.trim(),
          ...(p.typeAnnotation.trim() ? { typeAnnotation: p.typeAnnotation.trim() } : {}),
          ...(p.defaultValue.trim() ? { defaultValue: p.defaultValue.trim() } : {}),
        })),
      );
      onPreviewReady(plan);
    } catch (reason) {
      onError(cleanError(reason, `Could not preview ${languageTitle} change signature.`));
    } finally {
      onBusyChange(false);
    }
  };

  useEffect(() => {
    if (!initialAction) return;
    if (initialAction === "inline") {
      onInitialActionHandled?.();
      if (canInline) void runInline();
    } else if (initialAction === "safeDelete") {
      onInitialActionHandled?.();
      if (canSafeDelete) void runSafeDelete();
    } else if (initialAction === "changeSignature") {
      onInitialActionHandled?.();
      if (canInspectSig) void loadSignature();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialAction]);

  if (!onPreviewInline && !onPreviewSafeDelete && !onPreviewChangeSignature) {
    return null;
  }

  const cursorStatusText = !fileMatches
    ? `Open a ${languageTitle} file and place the cursor on a symbol`
    : !dirtyAllowed
      ? `Save the active ${languageTitle} file first`
      : !hasCursor
        ? `Place the cursor on a ${languageTitle} symbol`
        : `Cursor Ln ${(cursorLine ?? 0) + 1}, Col ${(cursorColumn ?? 0) + 1}${
            fileDirty ? " · Draft overlay mode (no disk writes)" : " · WAL Apply + Rollback"
          }`;

  return (
    <>
      {onPreviewInline ? (
        <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-[var(--text-primary)]">
              Inline {languageTitle} Symbol / Value
            </p>
            <p className="text-xs text-[var(--text-secondary)]">{cursorStatusText}</p>
          </div>
          <div className="flex items-center gap-2">
            <kbd className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
              Ctrl+Alt+N
            </kbd>
            <Button
              type="button"
              size="sm"
              variant={canInline ? "primary" : "secondary"}
              disabled={!canInline}
              onClick={() => void runInline()}
            >
              Preview Inline
            </Button>
          </div>
        </li>
      ) : null}

      {onPreviewSafeDelete ? (
        <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-[var(--text-primary)]">
              Safe Delete {languageTitle} Declaration
            </p>
            <p className="text-xs text-[var(--text-secondary)]">
              {fileMatches && hasCursor
                ? `Verifies 0 workspace references before deleting (${fileDirty ? "draft overlay" : "WAL"})`
                : cursorStatusText}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <kbd className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
              Alt+Del
            </kbd>
            <Button
              type="button"
              size="sm"
              variant={canSafeDelete ? "primary" : "secondary"}
              disabled={!canSafeDelete}
              onClick={() => void runSafeDelete()}
            >
              Preview Safe Delete
            </Button>
          </div>
        </li>
      ) : null}

      {supportsCallableSignature && (onInspectSignature || onPreviewChangeSignature) ? (
        <li className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-[var(--text-primary)]">
                Change {languageTitle} Function / Method Signature
              </p>
              <p className="text-xs text-[var(--text-secondary)]">
                {sigCallableName
                  ? `Editing signature of '${sigCallableName}' — reorder, rename, add (with default argument), or remove parameters across call sites`
                  : cursorStatusText}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <kbd className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                Ctrl+F6
              </kbd>
              <Button
                type="button"
                size="sm"
                variant={canInspectSig ? "secondary" : "secondary"}
                disabled={!canInspectSig}
                onClick={() => void loadSignature()}
              >
                Load Signature
              </Button>
            </div>
          </div>

          {sigCallableName !== null ? (
            <div className="space-y-2 rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2">
              {sigParams.length === 0 ? (
                <p className="text-[11px] text-[var(--text-secondary)]">
                  No parameters (0-arg callable). Click <strong>+ Add Parameter</strong> to introduce one.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {sigParams.map((param, idx) => (
                    <div
                      key={param.key}
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      <span className="w-5 font-mono text-[10px] text-[var(--text-secondary)]">
                        #{idx + 1}
                      </span>
                      <input
                        type="text"
                        value={param.name}
                        aria-label={`Parameter ${idx + 1} name`}
                        placeholder="paramName"
                        onChange={(e) => {
                          const v = e.currentTarget.value;
                          setSigParams((cur) =>
                            cur.map((it) => (it.key === param.key ? { ...it, name: v } : it)),
                          );
                        }}
                        className="min-w-24 flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
                      />
                      <input
                        type="text"
                        value={param.typeAnnotation}
                        aria-label={`Parameter ${idx + 1} type`}
                        placeholder="type (optional)"
                        onChange={(e) => {
                          const v = e.currentTarget.value;
                          setSigParams((cur) =>
                            cur.map((it) =>
                              it.key === param.key ? { ...it, typeAnnotation: v } : it,
                            ),
                          );
                        }}
                        className="w-28 rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
                      />
                      <input
                        type="text"
                        value={param.defaultValue}
                        aria-label={`Parameter ${idx + 1} default value`}
                        placeholder={
                          param.originalIndex === null
                            ? "call-site value (required)"
                            : "default (optional)"
                        }
                        onChange={(e) => {
                          const v = e.currentTarget.value;
                          setSigParams((cur) =>
                            cur.map((it) =>
                              it.key === param.key ? { ...it, defaultValue: v } : it,
                            ),
                          );
                        }}
                        className="min-w-28 flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
                      />
                      <button
                        type="button"
                        aria-label={`Move parameter ${idx + 1} up`}
                        disabled={idx === 0}
                        onClick={() =>
                          setSigParams((cur) => {
                            if (idx === 0) return cur;
                            const copy = [...cur];
                            const tmp = copy[idx - 1]!;
                            copy[idx - 1] = copy[idx]!;
                            copy[idx] = tmp;
                            return copy;
                          })
                        }
                        className="rounded border border-[var(--border-default)] px-1.5 py-0.5 text-[11px] disabled:opacity-40"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label={`Move parameter ${idx + 1} down`}
                        disabled={idx === sigParams.length - 1}
                        onClick={() =>
                          setSigParams((cur) => {
                            if (idx >= cur.length - 1) return cur;
                            const copy = [...cur];
                            const tmp = copy[idx + 1]!;
                            copy[idx + 1] = copy[idx]!;
                            copy[idx] = tmp;
                            return copy;
                          })
                        }
                        className="rounded border border-[var(--border-default)] px-1.5 py-0.5 text-[11px] disabled:opacity-40"
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove parameter ${idx + 1}`}
                        onClick={() =>
                          setSigParams((cur) => cur.filter((it) => it.key !== param.key))
                        }
                        className="rounded border border-[var(--border-default)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busy || sigParams.length >= 32}
                  onClick={() => {
                    const k = nextParamKey;
                    setNextParamKey(k + 1);
                    setSigParams((cur) => [
                      ...cur,
                      {
                        key: k,
                        originalIndex: null,
                        name: `param${cur.length + 1}`,
                        typeAnnotation: "",
                        defaultValue: "0",
                      },
                    ]);
                  }}
                >
                  + Add Parameter
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  disabled={!canPreviewSig}
                  onClick={() => void runChangeSignature()}
                >
                  Preview Change Signature
                </Button>
              </div>
            </div>
          ) : null}
        </li>
      ) : null}
    </>
  );
}
