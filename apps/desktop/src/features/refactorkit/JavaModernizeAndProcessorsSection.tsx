import { useState } from "react";
import type {
  JavaAnnotationProcessorsInspectResult,
  JavaModernizeRecipeId,
  JavaModernizeTargetJdk,
  LanguageRefactoringApplyResult,
  LanguageRefactoringPreviewResult,
  LanguageRefactoringRollbackResult,
} from "@ide/contracts";
import { Button } from "@ide/ui";

export interface JavaModernizeBridge {
  readonly activeJavaFile: string | null;
  readonly activeFileDirty: boolean;
  onInspectProcessors?: () => Promise<JavaAnnotationProcessorsInspectResult>;
  onPreviewModernize?: (options: {
    readonly targetJdk: JavaModernizeTargetJdk;
    readonly scope: "file" | "workspace";
    readonly recipes: readonly JavaModernizeRecipeId[];
  }) => Promise<LanguageRefactoringPreviewResult>;
  onApplyPlan?: (planId: string) => Promise<LanguageRefactoringApplyResult>;
  onApplyDraftPreview?: (preview: LanguageRefactoringPreviewResult) => Promise<readonly string[]>;
  onDiscardPlan?: (planId: string) => Promise<void>;
  onRollbackTransaction?: (transactionId: string) => Promise<LanguageRefactoringRollbackResult>;
}

const RECIPE_CATALOG: readonly {
  readonly id: JavaModernizeRecipeId;
  readonly label: string;
  readonly minJdk: JavaModernizeTargetJdk;
}[] = [
  {
    id: "boxed-constructors",
    label: "Boxed primitive constructors → valueOf(...) (JDK 17+)",
    minJdk: 17,
  },
  {
    id: "string-formatted",
    label: 'String.format("...", args) → "...".formatted(args) (JDK 17+)',
    minJdk: 17,
  },
  {
    id: "stream-to-list",
    label: "Stream.collect(Collectors.toUnmodifiableList()) → .toList() (JDK 17+)",
    minJdk: 17,
  },
  {
    id: "collection-factories",
    label: "Collections.empty*/unmodifiableList → List.of / Set.of / Map.of (JDK 17+)",
    minJdk: 17,
  },
  {
    id: "instanceof-pattern",
    label: "Pattern matching for instanceof (if (x instanceof T t)) (JDK 17+)",
    minJdk: 17,
  },
  {
    id: "sequenced-collections",
    label: "Sequenced collections (list.get(0) → getFirst() / getLast()) (JDK 21+)",
    minJdk: 21,
  },
];

function cleanError(reason: unknown, fallback: string): string {
  return reason instanceof Error
    ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
    : typeof reason === "string" && reason.trim()
      ? reason.replace(/^\[tauri:[^\]]+\]\s*/, "")
      : fallback;
}

export function JavaModernizeAndProcessorsSection({
  bridge,
}: {
  readonly bridge: JavaModernizeBridge;
}): JSX.Element {
  const [targetJdk, setTargetJdk] = useState<JavaModernizeTargetJdk>(21);
  const [scope, setScope] = useState<"file" | "workspace">(
    bridge.activeJavaFile ? "file" : "workspace",
  );
  const [selectedRecipes, setSelectedRecipes] = useState<readonly JavaModernizeRecipeId[]>(
    RECIPE_CATALOG.map((r) => r.id),
  );
  const [busy, setBusy] = useState(false);
  const [processorsResult, setProcessorsResult] =
    useState<JavaAnnotationProcessorsInspectResult | null>(null);
  const [preview, setPreview] = useState<LanguageRefactoringPreviewResult | null>(null);
  const [applied, setApplied] = useState<LanguageRefactoringApplyResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const toggleRecipe = (id: JavaModernizeRecipeId) => {
    setSelectedRecipes((cur) =>
      cur.includes(id) ? cur.filter((item) => item !== id) : [...cur, id],
    );
  };

  const handleInspectProcessors = async () => {
    if (!bridge.onInspectProcessors) return;
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.onInspectProcessors();
      setProcessorsResult(res);
    } catch (reason) {
      setError(cleanError(reason, "Could not inspect Java annotation processors."));
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewModernize = async () => {
    if (!bridge.onPreviewModernize) return;
    const eligibleRecipes = selectedRecipes.filter((id) => {
      const meta = RECIPE_CATALOG.find((r) => r.id === id);
      return meta ? meta.minJdk <= targetJdk : true;
    });
    if (eligibleRecipes.length === 0) {
      setError("Select at least one modernization recipe compatible with the chosen target JDK.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    setPreview(null);
    setApplied(null);
    try {
      const res = await bridge.onPreviewModernize({
        targetJdk,
        scope: scope === "file" && !bridge.activeJavaFile ? "workspace" : scope,
        recipes: eligibleRecipes,
      });
      setPreview(res);
    } catch (reason) {
      setError(cleanError(reason, "Could not preview Java JDK modernization recipes."));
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
        if (!bridge.onApplyDraftPreview) {
          throw new Error("Draft buffer apply is unavailable.");
        }
        const changed = await bridge.onApplyDraftPreview(preview);
        setPreview(null);
        setNotice(
          `Applied JDK ${targetJdk} modernization to open editor buffer(s): ${changed.join(", ")}.`,
        );
      } else {
        if (!bridge.onApplyPlan) {
          throw new Error("WAL Apply is unavailable.");
        }
        const res = await bridge.onApplyPlan(preview.planId);
        setApplied(res);
        setPreview(null);
        setNotice(
          `Applied JDK ${targetJdk} modernization (${res.status}).${
            res.transactionId ? ` Transaction: ${res.transactionId}` : ""
          }`,
        );
      }
    } catch (reason) {
      setError(cleanError(reason, "Could not apply Java modernization plan."));
    } finally {
      setBusy(false);
    }
  };

  const handleDiscard = async () => {
    if (!preview) return;
    const planId = preview.planId;
    const isOverlay = Boolean(preview.isOverlayPreview);
    setPreview(null);
    setNotice("Modernization preview discarded.");
    if (!isOverlay && bridge.onDiscardPlan) {
      await bridge.onDiscardPlan(planId).catch(() => undefined);
    }
  };

  const handleRollback = async () => {
    if (!applied?.transactionId || !bridge.onRollbackTransaction) return;
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.onRollbackTransaction(applied.transactionId);
      setApplied(null);
      setNotice(`Rolled back Java modernization transaction ${res.transactionId} (${res.status}).`);
    } catch (reason) {
      setError(cleanError(reason, "Could not roll back Java modernization transaction."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {bridge.onInspectProcessors ? (
        <li className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-[var(--text-primary)]">
                Inspect Annotation Processors (Lombok, MapStruct, Immutables, AutoValue)
              </p>
              <p className="text-xs text-[var(--text-secondary)]">
                Audit source annotations against Maven/Gradle processor paths and generated-source roots.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => void handleInspectProcessors()}
            >
              Inspect Processors
            </Button>
          </div>

          {processorsResult ? (
            <div className="space-y-1.5 rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2">
              <p className="text-[11px] font-medium text-[var(--text-primary)]">
                Detected processors: {processorsResult.processors.length} · Build descriptors:{" "}
                {processorsResult.buildDescriptors.join(", ") || "none"} · Generated roots:{" "}
                {processorsResult.generatedSourceRoots.join(", ") || "none"}
              </p>
              {processorsResult.processors.map((proc) => (
                <div
                  key={proc.id}
                  className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]"
                >
                  <span className="font-semibold text-[var(--text-primary)]">{proc.name}</span>
                  <span className="font-mono text-[var(--text-secondary)]">
                    {proc.annotatedFileCount} file(s) ·{" "}
                    {proc.processorConfigured ? "processor configured" : "missing build config"}
                  </span>
                </div>
              ))}
              {processorsResult.diagnostics.map((d, idx) => (
                <p key={idx} role="alert" className="text-[11px] text-amber-300">
                  [{d.severity}] {d.message}
                </p>
              ))}
            </div>
          ) : null}
        </li>
      ) : null}

      {bridge.onPreviewModernize ? (
        <li className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-[var(--text-primary)]">
                JDK 8 → 17 → 21 → 25 Modernization Recipes
              </p>
              <p className="text-xs text-[var(--text-secondary)]">
                {scope === "file" && bridge.activeJavaFile
                  ? `Target: ${bridge.activeJavaFile}${
                      bridge.activeFileDirty
                        ? " (unsaved draft overlay — applies to open editor buffer)"
                        : " (saved file — WAL Apply + Rollback)"
                    }`
                  : "Target: all workspace Java source files (WAL Apply + Rollback)"}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={busy}
              onClick={() => void handlePreviewModernize()}
            >
              Preview Modernization
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
            <label className="flex items-center gap-1.5">
              <span>Target JDK:</span>
              <select
                value={targetJdk}
                aria-label="Target JDK level"
                onChange={(e) =>
                  setTargetJdk(Number(e.currentTarget.value) as JavaModernizeTargetJdk)
                }
                className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 text-xs text-[var(--text-primary)]"
              >
                <option value={17}>JDK 17 LTS</option>
                <option value={21}>JDK 21 LTS</option>
                <option value={25}>JDK 25</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <span>Scope:</span>
              <select
                value={bridge.activeJavaFile ? scope : "workspace"}
                aria-label="Java modernization scope"
                onChange={(e) =>
                  setScope(e.currentTarget.value === "workspace" ? "workspace" : "file")
                }
                className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 text-xs text-[var(--text-primary)]"
              >
                {bridge.activeJavaFile ? (
                  <option value="file">Active Java File ({bridge.activeJavaFile})</option>
                ) : null}
                <option value="workspace">All Workspace Java Files</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-1 pt-0.5">
            {RECIPE_CATALOG.map((recipe) => {
              const supported = recipe.minJdk <= targetJdk;
              return (
                <label
                  key={recipe.id}
                  className={`flex items-center gap-1.5 text-[11px] ${
                    supported ? "text-[var(--text-primary)]" : "opacity-45"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={supported && selectedRecipes.includes(recipe.id)}
                    disabled={!supported || busy}
                    onChange={() => toggleRecipe(recipe.id)}
                  />
                  <span>{recipe.label}</span>
                </label>
              );
            })}
          </div>
        </li>
      ) : null}

      {error ? (
        <li
          role="alert"
          className="rounded-md border border-[var(--border-default)] bg-[var(--surface-header)] px-3 py-2 text-xs text-[var(--text-primary)]"
        >
          {error}
        </li>
      ) : null}

      {notice ? (
        <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-header)] px-3 py-2 text-xs text-[var(--text-primary)]">
          <span>{notice}</span>
          {applied?.transactionId && bridge.onRollbackTransaction ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => void handleRollback()}
            >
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
              {preview.isOverlayPreview ? "Draft Overlay (no disk writes)" : "WAL"} ·{" "}
              {preview.affectedFiles.length} file(s)
            </span>
          </div>
          <p className="text-[var(--text-secondary)]">{preview.summary}</p>
          {preview.renderedDiff ? (
            <pre className="max-h-48 overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2 font-mono text-[11px] whitespace-pre">
              {preview.renderedDiff}
            </pre>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => void handleDiscard()}
            >
              Discard
            </Button>
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={busy || preview.status !== "PREVIEW"}
              onClick={() => void handleApply()}
            >
              {preview.isOverlayPreview
                ? "Apply to Open Editor Buffer(s)"
                : "Apply Java Modernization"}
            </Button>
          </div>
        </li>
      ) : null}
    </>
  );
}
