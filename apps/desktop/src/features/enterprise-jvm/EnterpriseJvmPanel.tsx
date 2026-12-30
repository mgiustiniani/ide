import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  EnterpriseBeanItem,
  EnterpriseConfigPropertyItem,
  EnterpriseEndpointItem,
  EnterpriseWorkspaceInspectionResult,
  LanguageDiagnosticItem,
  LanguageRefactoringApplyResult,
  LanguageRefactoringPreviewResult,
  LanguageRefactoringRollbackResult,
} from "@ide/contracts";
import { Button } from "@ide/ui";
import type { HttpRequestDraft } from "../http-client/HttpClientPanel";
import { buildEndpointHttpRequestDraft } from "./endpointHttpDraft";

export type EnterpriseJvmTabId = "endpoints" | "beans" | "configuration";

export interface EnterpriseJvmPanelProps {
  readonly workspaceId: string | null;
  readonly workspaceGeneration: number;
  readonly workspaceReady: boolean;
  readonly dirtyEnterpriseFiles: readonly string[];
  onInspect(): Promise<EnterpriseWorkspaceInspectionResult>;
  onOpenLocation(filePath: string, zeroBasedLine: number, zeroBasedCharacter: number): void;
  onTryEndpointInHttpClient?(draft: HttpRequestDraft): void;
  onPreviewConfigRename?(
    key: string,
    newKey: string,
  ): Promise<LanguageRefactoringPreviewResult>;
  onApplyPlan?(planId: string): Promise<LanguageRefactoringApplyResult>;
  onDiscardPlan?(planId: string): Promise<void>;
  onRollbackTransaction?(
    transactionId: string,
  ): Promise<LanguageRefactoringRollbackResult>;
}

const HTTP_VERB_FILTERS = ["ALL", "GET", "POST", "PUT", "PATCH", "DELETE"] as const;

export function isValidEnterpriseConfigKey(raw: string): boolean {
  const trimmed = raw.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= 128 &&
    !trimmed.includes("..") &&
    !trimmed.endsWith(".") &&
    !trimmed.endsWith("-") &&
    /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(trimmed)
  );
}

function cleanError(reason: unknown, fallback: string): string {
  return reason instanceof Error
    ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
    : typeof reason === "string" && reason.trim()
      ? reason.replace(/^\[tauri:[^\]]+\]\s*/, "")
      : fallback;
}

function frameworkLabel(id: string): string {
  switch (id.toLowerCase()) {
    case "spring-boot":
    case "spring":
      return "Spring Boot";
    case "jakarta-ee":
    case "jakarta":
      return "Jakarta EE";
    case "micronaut":
      return "Micronaut";
    case "quarkus":
      return "Quarkus";
    default:
      return id;
  }
}

function methodBadgeTone(method: string): string {
  switch (method.toUpperCase()) {
    case "GET":
      return "border-emerald-500/40 bg-emerald-500/10 text-emerald-400";
    case "POST":
      return "border-sky-500/40 bg-sky-500/10 text-sky-400";
    case "PUT":
    case "PATCH":
      return "border-amber-500/40 bg-amber-500/10 text-amber-400";
    case "DELETE":
      return "border-rose-500/40 bg-rose-500/10 text-rose-400";
    default:
      return "border-[var(--border-default)] bg-[var(--surface-header)] text-[var(--text-secondary)]";
  }
}

export function EnterpriseJvmPanel({
  workspaceId,
  workspaceGeneration,
  workspaceReady,
  dirtyEnterpriseFiles,
  onInspect,
  onOpenLocation,
  onTryEndpointInHttpClient,
  onPreviewConfigRename,
  onApplyPlan,
  onDiscardPlan,
  onRollbackTransaction,
}: EnterpriseJvmPanelProps): JSX.Element {
  const [activeTab, setActiveTab] = useState<EnterpriseJvmTabId>("endpoints");
  const [model, setModel] = useState<EnterpriseWorkspaceInspectionResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [endpointSearch, setEndpointSearch] = useState("");
  const [verbFilter, setVerbFilter] = useState<(typeof HTTP_VERB_FILTERS)[number]>("ALL");
  const [beanSearch, setBeanSearch] = useState("");
  const [configSearch, setConfigSearch] = useState("");

  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [newKeyInput, setNewKeyInput] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [renamePreview, setRenamePreview] = useState<LanguageRefactoringPreviewResult | null>(null);
  const [renameApplied, setRenameApplied] = useState<LanguageRefactoringApplyResult | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renameNotice, setRenameNotice] = useState<string | null>(null);

  const inspectSeqRef = useRef(0);
  const scopeRef = useRef({ workspaceId, workspaceGeneration });
  scopeRef.current = { workspaceId, workspaceGeneration };

  const refreshInspection = useCallback(async () => {
    if (!workspaceReady || !workspaceId) return;
    const seq = ++inspectSeqRef.current;
    const startedScope = { workspaceId, workspaceGeneration };
    setLoading(true);
    setError(null);
    try {
      const result = await onInspect();
      if (
        inspectSeqRef.current !== seq ||
        scopeRef.current.workspaceId !== startedScope.workspaceId ||
        scopeRef.current.workspaceGeneration !== startedScope.workspaceGeneration
      ) {
        return;
      }
      setModel(result);
    } catch (reason) {
      if (
        inspectSeqRef.current !== seq ||
        scopeRef.current.workspaceId !== startedScope.workspaceId ||
        scopeRef.current.workspaceGeneration !== startedScope.workspaceGeneration
      ) {
        return;
      }
      setError(cleanError(reason, "Could not inspect Spring / Jakarta workspace model."));
    } finally {
      if (inspectSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [onInspect, workspaceGeneration, workspaceId, workspaceReady]);

  useEffect(() => {
    inspectSeqRef.current += 1;
    setModel(null);
    setError(null);
    setRenamingKey(null);
    setNewKeyInput("");
    setRenamePreview(null);
    setRenameApplied(null);
    setRenameError(null);
    setRenameNotice(null);
    if (workspaceReady && workspaceId) {
      void refreshInspection();
    }
  }, [refreshInspection, workspaceGeneration, workspaceId, workspaceReady]);

  const filteredEndpoints = useMemo<readonly EnterpriseEndpointItem[]>(() => {
    if (!model) return [];
    const q = endpointSearch.trim().toLowerCase();
    return model.endpoints.filter((ep) => {
      if (verbFilter !== "ALL" && ep.httpMethod.toUpperCase() !== verbFilter) return false;
      if (!q) return true;
      return (
        ep.fullPath.toLowerCase().includes(q) ||
        ep.controllerClass.toLowerCase().includes(q) ||
        ep.handlerMethod.toLowerCase().includes(q) ||
        ep.httpMethod.toLowerCase().includes(q) ||
        ep.file.toLowerCase().includes(q)
      );
    });
  }, [endpointSearch, model, verbFilter]);

  const filteredBeans = useMemo<readonly EnterpriseBeanItem[]>(() => {
    if (!model) return [];
    const q = beanSearch.trim().toLowerCase();
    if (!q) return model.beans;
    return model.beans.filter(
      (b) =>
        b.beanName.toLowerCase().includes(q) ||
        b.declaredType.toLowerCase().includes(q) ||
        b.stereotype.toLowerCase().includes(q) ||
        b.ownerClass.toLowerCase().includes(q) ||
        b.profiles.some((p) => p.toLowerCase().includes(q)) ||
        b.qualifiers.some((ql) => ql.toLowerCase().includes(q)),
    );
  }, [beanSearch, model]);

  const filteredConfigProps = useMemo<readonly EnterpriseConfigPropertyItem[]>(() => {
    if (!model) return [];
    const q = configSearch.trim().toLowerCase();
    if (!q) return model.configProperties;
    return model.configProperties.filter(
      (cp) =>
        cp.canonicalKey.toLowerCase().includes(q) ||
        cp.displayKey.toLowerCase().includes(q) ||
        (cp.ownerClass?.toLowerCase().includes(q) ?? false) ||
        (cp.declaredType?.toLowerCase().includes(q) ?? false) ||
        cp.profileValues.some(
          (pv) => pv.profile.toLowerCase().includes(q) || pv.value.toLowerCase().includes(q),
        ),
    );
  }, [configSearch, model]);

  const problemInspections = useMemo<readonly LanguageDiagnosticItem[]>(() => {
    return model?.inspections ?? [];
  }, [model]);

  const beginConfigRename = (prop: EnterpriseConfigPropertyItem) => {
    setRenamingKey(prop.canonicalKey);
    setNewKeyInput(prop.canonicalKey);
    setRenamePreview(null);
    setRenameError(null);
    setRenameNotice(null);
  };

  const handlePreviewRename = async () => {
    if (!renamingKey || !onPreviewConfigRename) return;
    if (dirtyEnterpriseFiles.length > 0) {
      setRenameError(
        `Save unsaved files before running a WAL cross-language property rename: ${dirtyEnterpriseFiles.join(", ")}`,
      );
      return;
    }
    const trimmed = newKeyInput.trim();
    if (!isValidEnterpriseConfigKey(trimmed)) {
      setRenameError(
        "Enter a valid configuration property key (ASCII letters, digits, `.`, `-`, or `_`, without `..`).",
      );
      return;
    }
    if (trimmed === renamingKey) {
      setRenameError("Enter a new configuration property key different from the current key.");
      return;
    }
    setRenameBusy(true);
    setRenameError(null);
    setRenameNotice(null);
    setRenamePreview(null);
    setRenameApplied(null);
    try {
      const res = await onPreviewConfigRename(renamingKey, trimmed);
      setRenamePreview(res);
    } catch (reason) {
      setRenameError(cleanError(reason, "Could not preview cross-language property rename."));
    } finally {
      setRenameBusy(false);
    }
  };

  const handleApplyRename = async () => {
    if (!renamePreview || !onApplyPlan) return;
    setRenameBusy(true);
    setRenameError(null);
    try {
      const res = await onApplyPlan(renamePreview.planId);
      setRenameApplied(res);
      setRenamePreview(null);
      setRenamingKey(null);
      setRenameNotice(
        `Applied cross-language configuration rename (${res.status}).${
          res.transactionId ? ` Transaction: ${res.transactionId}` : ""
        }`,
      );
      await refreshInspection();
    } catch (reason) {
      setRenameError(cleanError(reason, "Could not apply configuration rename plan."));
    } finally {
      setRenameBusy(false);
    }
  };

  const handleDiscardRename = async () => {
    if (!renamePreview) {
      setRenamingKey(null);
      return;
    }
    setRenameBusy(true);
    setRenameError(null);
    try {
      if (onDiscardPlan) await onDiscardPlan(renamePreview.planId);
      setRenamePreview(null);
      setRenameNotice("Discarded configuration rename preview.");
    } catch (reason) {
      setRenameError(cleanError(reason, "Could not discard configuration rename preview."));
    } finally {
      setRenameBusy(false);
    }
  };

  const handleRollbackRename = async () => {
    if (!renameApplied?.transactionId || !onRollbackTransaction) return;
    setRenameBusy(true);
    setRenameError(null);
    try {
      const res = await onRollbackTransaction(renameApplied.transactionId);
      setRenameApplied(null);
      setRenameNotice(`Rolled back transaction ${res.transactionId} (${res.status}).`);
      await refreshInspection();
    } catch (reason) {
      setRenameError(cleanError(reason, "Could not roll back configuration rename transaction."));
    } finally {
      setRenameBusy(false);
    }
  };

  if (!workspaceId || !workspaceReady) {
    return (
      <section
        aria-label="Spring and Jakarta Enterprise JVM"
        className="flex h-full flex-col gap-2 p-3 text-xs text-[var(--text-secondary)]"
      >
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">Spring / Jakarta</h2>
        <p>Open a workspace to inspect Spring Boot, Jakarta EE, Micronaut, or Quarkus beans, endpoints, and configuration bindings.</p>
      </section>
    );
  }

  return (
    <section
      aria-label="Spring and Jakarta Enterprise JVM"
      className="flex h-full min-h-0 flex-col gap-2.5 overflow-hidden p-3 text-xs text-[var(--text-primary)]"
    >
      <header className="flex shrink-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Spring / Jakarta Enterprise
            </h2>
            <p className="text-[11px] text-[var(--text-secondary)]">
              {model ? (
                <>
                  {model.frameworks.length > 0
                    ? model.frameworks.map(frameworkLabel).join(" · ")
                    : "JVM Workspace"}{" "}
                  · <span className="font-mono">http://localhost:{model.serverPort}{model.contextPath || ""}</span>
                </>
              ) : loading ? (
                "Scanning beans, HTTP endpoints, and configuration properties…"
              ) : (
                "RefactorKit Enterprise AST inspector"
              )}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={loading}
            onClick={() => void refreshInspection()}
          >
            {loading ? "Scanning…" : "Refresh"}
          </Button>
        </div>

        {dirtyEnterpriseFiles.length > 0 ? (
          <p
            role="status"
            className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 text-[11px] text-[var(--text-secondary)]"
          >
            Live overlay active for {dirtyEnterpriseFiles.length} unsaved file(s). Click{" "}
            <strong>Refresh</strong> to re-analyze drafts in memory; save before WAL renames.
          </p>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="rounded border border-[var(--danger-text)] bg-[var(--danger-bg)] px-2 py-1.5 text-xs text-[var(--danger-text)]"
          >
            {error}
          </p>
        ) : null}
      </header>

      <div
        role="tablist"
        aria-label="Enterprise JVM views"
        className="flex shrink-0 flex-wrap gap-1 border-b border-[var(--border-default)] pb-1.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "endpoints"}
          onClick={() => setActiveTab("endpoints")}
          className={`rounded px-2 py-1 text-xs font-medium ${
            activeTab === "endpoints"
              ? "bg-[var(--highlight-bg)] text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          Endpoints ({model?.endpoints.length ?? 0})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "beans"}
          onClick={() => setActiveTab("beans")}
          className={`rounded px-2 py-1 text-xs font-medium ${
            activeTab === "beans"
              ? "bg-[var(--highlight-bg)] text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          Beans &amp; DI ({model?.beans.length ?? 0}
          {problemInspections.length > 0 ? ` · ${problemInspections.length} issue` : ""})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "configuration"}
          onClick={() => setActiveTab("configuration")}
          className={`rounded px-2 py-1 text-xs font-medium ${
            activeTab === "configuration"
              ? "bg-[var(--highlight-bg)] text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          Configuration ({model?.configProperties.length ?? 0})
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto pr-0.5">
        {activeTab === "endpoints" ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="search"
                value={endpointSearch}
                onChange={(e) => setEndpointSearch(e.currentTarget.value)}
                placeholder="Filter routes or controllers…"
                aria-label="Filter HTTP endpoints"
                className="min-w-36 flex-1 ide-field px-2 py-1 text-xs"
              />
              <select
                value={verbFilter}
                onChange={(e) =>
                  setVerbFilter(e.currentTarget.value as (typeof HTTP_VERB_FILTERS)[number])
                }
                aria-label="Filter HTTP method"
                className="ide-field px-2 py-1 text-xs"
              >
                {HTTP_VERB_FILTERS.map((verb) => (
                  <option key={verb} value={verb}>
                    {verb}
                  </option>
                ))}
              </select>
            </div>

            {filteredEndpoints.length === 0 ? (
              <p className="py-3 text-xs text-[var(--text-secondary)]">
                {loading
                  ? "Discovering REST / JAX-RS / Micronaut routes…"
                  : "No Spring Web, Jakarta JAX-RS, or Micronaut HTTP endpoints matched."}
              </p>
            ) : (
              <ul className="space-y-2" aria-label="Discovered HTTP endpoints">
                {filteredEndpoints.map((ep, idx) => (
                  <li
                    key={`${ep.httpMethod}:${ep.fullPath}:${ep.file}:${ep.line}:${idx}`}
                    className="space-y-1.5 rounded border border-[var(--border-default)] bg-[var(--surface-panel)] p-2"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${methodBadgeTone(
                          ep.httpMethod,
                        )}`}
                      >
                        {ep.httpMethod.toUpperCase()}
                      </span>
                      <span className="break-all font-mono text-xs font-semibold text-[var(--text-primary)]">
                        {model?.contextPath && model.contextPath !== "/"
                          ? `${model.contextPath.replace(/\/+$/, "")}${ep.fullPath}`
                          : ep.fullPath}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      <span className="font-mono">
                        {ep.controllerClass}#{ep.handlerMethod}
                      </span>{" "}
                      · {frameworkLabel(ep.framework)} · {ep.file}:{ep.line + 1}
                    </p>
                    {ep.parameters.length > 0 || ep.hasRequestBody ? (
                      <div className="flex flex-wrap gap-1">
                        {ep.parameters.map((param, pIdx) => (
                          <span
                            key={`${param.kind}:${param.name}:${pIdx}`}
                            className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
                          >
                            {param.kind}: {param.name} ({param.declaredType})
                          </span>
                        ))}
                        {ep.hasRequestBody &&
                        !ep.parameters.some((p) => p.kind.toUpperCase() === "BODY") ? (
                          <span className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                            BODY: JSON
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => onOpenLocation(ep.file, ep.line, ep.character)}
                      >
                        Open Handler
                      </Button>
                      {onTryEndpointInHttpClient ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="primary"
                          onClick={() =>
                            onTryEndpointInHttpClient(
                              buildEndpointHttpRequestDraft(
                                ep,
                                model?.serverPort ?? 8080,
                                model?.contextPath ?? "",
                              ),
                            )
                          }
                        >
                          Try in HTTP Client
                        </Button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}

        {activeTab === "beans" ? (
          <div className="flex flex-col gap-2.5">
            {problemInspections.length > 0 ? (
              <div
                aria-label="Enterprise DI and endpoint inspections"
                className="space-y-1.5 rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2"
              >
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  Inspections ({problemInspections.length})
                </p>
                <ul className="space-y-1">
                  {problemInspections.map((diag, idx) => (
                    <li
                      key={`${diag.code ?? "diag"}:${diag.file ?? ""}:${diag.line ?? 0}:${idx}`}
                      className="flex flex-wrap items-start justify-between gap-1.5 rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-[var(--text-primary)]">
                          <span className="font-mono text-[11px] font-semibold">
                            [{diag.severity}]
                          </span>{" "}
                          {diag.code ? (
                            <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                              ({diag.code}){" "}
                            </span>
                          ) : null}
                          {diag.message}
                        </p>
                        {diag.file ? (
                          <p className="font-mono text-[10px] text-[var(--text-secondary)]">
                            {diag.file}:{(diag.line ?? 0) + 1}:{(diag.character ?? 0) + 1}
                          </p>
                        ) : null}
                      </div>
                      {diag.file ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            onOpenLocation(diag.file!, diag.line ?? 0, diag.character ?? 0)
                          }
                        >
                          Jump
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <input
              type="search"
              value={beanSearch}
              onChange={(e) => setBeanSearch(e.currentTarget.value)}
              placeholder="Filter beans, stereotypes, profiles, or qualifiers…"
              aria-label="Filter dependency injection beans"
              className="ide-field px-2 py-1 text-xs"
            />

            {filteredBeans.length === 0 ? (
              <p className="py-3 text-xs text-[var(--text-secondary)]">
                {loading
                  ? "Building Dependency Injection graph…"
                  : "No Spring, Jakarta CDI, Micronaut, or Quarkus beans matched."}
              </p>
            ) : (
              <ul className="space-y-2" aria-label="Discovered beans">
                {filteredBeans.map((bean) => (
                  <li
                    key={bean.id}
                    className="space-y-1.5 rounded border border-[var(--border-default)] bg-[var(--surface-panel)] p-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                          {bean.beanName}
                        </span>
                        <span className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                          @{bean.stereotype}
                        </span>
                        {bean.isPrimary ? (
                          <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-400">
                            @Primary
                          </span>
                        ) : null}
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => onOpenLocation(bean.file, bean.line, bean.character)}
                      >
                        Open
                      </Button>
                    </div>
                    <p className="font-mono text-[11px] text-[var(--text-secondary)]">
                      Type: {bean.declaredType}
                      {bean.factoryMethod ? ` · ${bean.ownerClass}#${bean.factoryMethod}()` : ""}
                    </p>
                    {bean.profiles.length > 0 || bean.qualifiers.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {bean.profiles.map((prof) => (
                          <span
                            key={`profile:${prof}`}
                            className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
                          >
                            profile:{prof}
                          </span>
                        ))}
                        {bean.qualifiers.map((qual) => (
                          <span
                            key={`qual:${qual}`}
                            className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
                          >
                            @{qual}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {bean.dependencies.length > 0 ? (
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        Injects:{" "}
                        <span className="font-mono text-[var(--text-primary)]">
                          {bean.dependencies.join(", ")}
                        </span>
                      </p>
                    ) : null}
                    {bean.consumers.length > 0 ? (
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        Injected into:{" "}
                        <span className="font-mono text-[var(--text-primary)]">
                          {bean.consumers.join(", ")}
                        </span>
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}

        {activeTab === "configuration" ? (
          <div className="flex flex-col gap-2.5">
            {renameNotice ? (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2.5 py-1.5 text-xs"
              >
                <span>{renameNotice}</span>
                {renameApplied?.transactionId && onRollbackTransaction ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={renameBusy}
                    onClick={() => void handleRollbackRename()}
                  >
                    Undo / Rollback
                  </Button>
                ) : null}
              </div>
            ) : null}

            {renameError ? (
              <p
                role="alert"
                className="rounded border border-[var(--danger-text)] bg-[var(--danger-bg)] px-2.5 py-1.5 text-xs text-[var(--danger-text)]"
              >
                {renameError}
              </p>
            ) : null}

            {renamingKey ? (
              <div
                aria-label="Cross-language configuration property rename"
                className="space-y-2 rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[var(--text-primary)]">
                    WAL Rename:{" "}
                    <span className="font-mono">{renamingKey}</span>
                  </p>
                  <button
                    type="button"
                    className="text-[11px] text-[var(--text-secondary)] underline"
                    disabled={renameBusy}
                    onClick={() => {
                      if (renamePreview) {
                        void handleDiscardRename();
                      } else {
                        setRenamingKey(null);
                        setRenameError(null);
                      }
                    }}
                  >
                    Close
                  </button>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Atomically rewrites <span className="font-mono">application*.yml</span>,{" "}
                  <span className="font-mono">application*.properties</span>,{" "}
                  <span className="font-mono">@Value(&quot;$&#123;...&#125;&quot;)</span>, and{" "}
                  <span className="font-mono">$&#123;...&#125;</span> placeholders under{" "}
                  <span className="font-mono">enterprise-config-check</span>.
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="text"
                    value={newKeyInput}
                    onChange={(e) => setNewKeyInput(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !renameBusy) {
                        e.preventDefault();
                        void handlePreviewRename();
                      }
                    }}
                    aria-label="New configuration property key"
                    placeholder="app.payment.read-timeout-ms"
                    className="min-w-40 flex-1 ide-field px-2 py-1 font-mono text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={renameBusy || dirtyEnterpriseFiles.length > 0 || !onPreviewConfigRename}
                    onClick={() => void handlePreviewRename()}
                  >
                    Preview Diff
                  </Button>
                </div>

                {renamePreview ? (
                  <div className="space-y-2 rounded border border-[var(--border-default)] bg-[var(--surface-panel)] p-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold">
                        {renamePreview.operation} — {renamePreview.status}
                      </span>
                      <span className="text-[var(--text-secondary)]">
                        {renamePreview.affectedFiles.length} file(s) · {renamePreview.evidence}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      {renamePreview.summary}
                    </p>
                    {renamePreview.renderedDiff ? (
                      <pre className="max-h-44 overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2 font-mono text-[11px] whitespace-pre">
                        {renamePreview.renderedDiff}
                      </pre>
                    ) : null}
                    <div className="flex flex-wrap justify-end gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={renameBusy}
                        onClick={() => void handleDiscardRename()}
                      >
                        Discard
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        disabled={
                          renameBusy ||
                          renamePreview.status !== "PREVIEW" ||
                          dirtyEnterpriseFiles.length > 0 ||
                          !onApplyPlan
                        }
                        onClick={() => void handleApplyRename()}
                      >
                        Apply Config Rename
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            <input
              type="search"
              value={configSearch}
              onChange={(e) => setConfigSearch(e.currentTarget.value)}
              placeholder="Filter configuration keys, @ConfigurationProperties classes, or values…"
              aria-label="Filter configuration properties"
              className="ide-field px-2 py-1 text-xs"
            />

            {filteredConfigProps.length === 0 ? (
              <p className="py-3 text-xs text-[var(--text-secondary)]">
                {loading
                  ? "Inspecting configuration bindings…"
                  : "No @ConfigurationProperties, @Value, YAML, or Properties bindings matched."}
              </p>
            ) : (
              <ul className="space-y-2" aria-label="Discovered configuration properties">
                {filteredConfigProps.map((cp) => (
                  <li
                    key={cp.canonicalKey}
                    className="space-y-1.5 rounded border border-[var(--border-default)] bg-[var(--surface-panel)] p-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="break-all font-mono text-xs font-semibold text-[var(--text-primary)]">
                          {cp.canonicalKey}
                        </span>
                        {cp.declaredType ? (
                          <span className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                            {cp.declaredType}
                          </span>
                        ) : null}
                      </div>
                      {onPreviewConfigRename ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => beginConfigRename(cp)}
                        >
                          Rename Key…
                        </Button>
                      ) : null}
                    </div>

                    {cp.ownerClass || cp.valueAnnotationCount > 0 ? (
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                        {cp.ownerClass ? (
                          cp.javaFile ? (
                            <button
                              type="button"
                              className="font-mono underline hover:text-[var(--text-primary)]"
                              onClick={() =>
                                onOpenLocation(
                                  cp.javaFile!,
                                  cp.javaLine ?? 0,
                                  cp.javaCharacter ?? 0,
                                )
                              }
                            >
                              {cp.ownerClass} ({cp.javaFile}:{(cp.javaLine ?? 0) + 1})
                            </button>
                          ) : (
                            <span className="font-mono">{cp.ownerClass}</span>
                          )
                        ) : null}
                        {cp.valueAnnotationCount > 0 ? (
                          <span>
                            {cp.valueAnnotationCount} @Value / @ConfigProperty ref(s)
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    {cp.typeMismatchWarning ? (
                      <p
                        role="alert"
                        className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-300"
                      >
                        {cp.typeMismatchWarning}
                      </p>
                    ) : null}

                    {cp.profileValues.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {cp.profileValues.map((pv, pvIdx) => (
                          <button
                            key={`${pv.profile}:${pv.file}:${pv.line}:${pvIdx}`}
                            type="button"
                            onClick={() => onOpenLocation(pv.file, pv.line, pv.character)}
                            title={`Open ${pv.file}:${pv.line + 1}`}
                            className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-1.5 py-0.5 text-left font-mono text-[10px] text-[var(--text-primary)] hover:bg-[var(--highlight-bg)]"
                          >
                            [{pv.profile}] = {pv.value} ({pv.file})
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px] italic text-[var(--text-secondary)]">
                        No profile values declared in application*.yml / .properties
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}
