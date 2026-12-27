import { useId, useState, type ReactNode } from "react";
import type {
  TypeScriptRefactoringDescriptor,
  TypeScriptRefactoringPreviewResult,
} from "@ide/contracts";
import { Button, Icon, ModalDialog } from "@ide/ui";

export type RefactorHubLanguage = "java" | "kotlin" | "c" | "typescript" | "python" | "rust" | "other";

export interface RefactorHubActionItem {
  id: string;
  label: string;
  detail?: string;
  shortcut?: string;
  available: boolean;
  onRun(): void;
}

export interface RefactorHubProps {
  activeFilePath: string | null;
  activeLanguage: RefactorHubLanguage;
  engine: {
    available: boolean;
    checking: boolean;
    version: string | null;
    apiVersion: string | null;
    error: string | null;
  };
  java: {
    previewCount: number;
    applyCount: number;
    canOpenDialog: boolean;
    onOpenDialog(): void;
    canCleanupFile: boolean;
    onCleanupFile(): void;
    canReopenApplied: boolean;
    onReopenApplied(): void;
    onOpenProjectModel(): void;
  };
  kotlin: {
    actions: readonly RefactorHubActionItem[];
    statusNote: ReactNode;
  };
  c: {
    previewAdvertised: boolean;
    toolchainApproved: boolean;
    fileIsCSource: boolean;
    fileDirty: boolean;
    canRenameAtCursor: boolean;
    onRenameAtCursor(): void;
    canUndoLastRename: boolean;
    onUndoLastRename(): void;
    canConfigureToolchain: boolean;
    onConfigureToolchain(): void;
  };
  typescript: {
    onOpenSymbolSearch(): void;
    canCheckDiagnostics: boolean;
    onCheckDiagnostics(): void;
    onListRefactorings?: () => Promise<readonly TypeScriptRefactoringDescriptor[]>;
    onPreviewOrganizeImports?: (
      mode: "All" | "SortAndCombine" | "RemoveUnused",
    ) => Promise<TypeScriptRefactoringPreviewResult>;
    onPreviewSourceFileRelocation?: (
      targetFile: string,
    ) => Promise<TypeScriptRefactoringPreviewResult>;
    organizeImportsDisabledReason?: string;
  };
  onOpenSettings(): void;
  onOpenCommandPalette(): void;
  onClose(): void;
}

interface SectionDescriptor {
  id: Exclude<RefactorHubLanguage, "other">;
  title: string;
  badge: string;
  render(): JSX.Element;
}

export function detectRefactorHubLanguage(filePath: string | null | undefined): RefactorHubLanguage {
  if (!filePath) return "other";
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".java")) return "java";
  if (lower.endsWith(".kt") || lower.endsWith(".kts")) return "kotlin";
  if (
    lower.endsWith(".c") ||
    lower.endsWith(".h") ||
    lower.endsWith(".cc") ||
    lower.endsWith(".cpp") ||
    lower.endsWith(".cxx") ||
    lower.endsWith(".hpp")
  ) {
    return "c";
  }
  if (
    lower.endsWith(".ts") ||
    lower.endsWith(".tsx") ||
    lower.endsWith(".js") ||
    lower.endsWith(".jsx") ||
    lower.endsWith(".mjs") ||
    lower.endsWith(".cjs")
  ) {
    return "typescript";
  }
  if (lower.endsWith(".py") || lower.endsWith(".pyi")) return "python";
  if (lower.endsWith(".rs")) return "rust";
  return "other";
}

function ActionRow({
  label,
  detail,
  shortcut,
  available,
  onRun,
}: RefactorHubActionItem) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-[var(--text-primary)]">{label}</p>
        {detail ? (
          <p className="text-xs text-[var(--text-secondary)]">{detail}</p>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        {shortcut ? (
          <kbd className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
            {shortcut}
          </kbd>
        ) : null}
        <Button type="button" size="sm" variant={available ? "primary" : "secondary"} disabled={!available} onClick={onRun}>
          Run
        </Button>
      </div>
    </li>
  );
}

export function RefactorHubDialog(props: RefactorHubProps) {
  const titleId = useId();
  const descriptionId = useId();
  const { activeFilePath, activeLanguage, engine, java, kotlin, c, typescript } = props;
  const [tsCatalogue, setTsCatalogue] = useState<readonly TypeScriptRefactoringDescriptor[] | null>(null);
  const [tsCatalogueError, setTsCatalogueError] = useState<string | null>(null);
  const [loadingTsCatalogue, setLoadingTsCatalogue] = useState(false);
  const [tsOrganizeMode, setTsOrganizeMode] = useState<"All" | "SortAndCombine" | "RemoveUnused">("All");
  const [tsRelocationTarget, setTsRelocationTarget] = useState<string>(activeFilePath ?? "");
  const [tsPreview, setTsPreview] = useState<TypeScriptRefactoringPreviewResult | null>(null);
  const [tsPreviewError, setTsPreviewError] = useState<string | null>(null);
  const [loadingTsPreview, setLoadingTsPreview] = useState(false);

  const handlePreviewTsRelocation = async () => {
    if (!typescript.onPreviewSourceFileRelocation) return;
    const target = tsRelocationTarget.trim();
    if (
      !target ||
      target === activeFilePath ||
      target.startsWith("/") ||
      target.includes("\\") ||
      target.includes("\0") ||
      /^[A-Za-z]:/.test(target) ||
      target.split("/").some((seg) => seg === "" || seg === "." || seg === "..")
    ) {
      setTsPreview(null);
      setTsPreviewError(
        "Enter a safe workspace-relative target file path distinct from the active file.",
      );
      return;
    }
    setLoadingTsPreview(true);
    setTsPreviewError(null);
    setTsPreview(null);
    try {
      const plan = await typescript.onPreviewSourceFileRelocation(target);
      setTsPreview(plan);
    } catch (reason) {
      setTsPreviewError(
        reason instanceof Error
          ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
          : "Could not preview sourceFileRelocation. Ensure a matching saved-snapshot semantic session is active.",
      );
    } finally {
      setLoadingTsPreview(false);
    }
  };

  const handlePreviewTsOrganizeImports = async () => {
    if (!typescript.onPreviewOrganizeImports) return;
    setLoadingTsPreview(true);
    setTsPreviewError(null);
    setTsPreview(null);
    try {
      const plan = await typescript.onPreviewOrganizeImports(tsOrganizeMode);
      setTsPreview(plan);
    } catch (reason) {
      setTsPreviewError(
        reason instanceof Error
          ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
          : "Could not preview organizeImports. Ensure a matching saved-snapshot semantic session is active.",
      );
    } finally {
      setLoadingTsPreview(false);
    }
  };

  const handleInspectTsRefactorings = async () => {
    if (!typescript.onListRefactorings) return;
    setLoadingTsCatalogue(true);
    setTsCatalogueError(null);
    setTsCatalogue(null);
    try {
      const items = await typescript.onListRefactorings();
      setTsCatalogue(items);
    } catch (reason) {
      setTsCatalogueError(
        reason instanceof Error
          ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
          : "Could not load TypeScript/JavaScript refactorings. Ensure a semantic session is active.",
      );
    } finally {
      setLoadingTsCatalogue(false);
    }
  };

  const cRenameDetail = !c.previewAdvertised
    ? "The active RefactorKit runtime does not advertise c.preview. Update RefactorKit or check runtime settings."
    : !c.toolchainApproved
      ? "Approve clang, clangd, and clang-format paths in Search -> C symbols first."
      : !c.fileIsCSource
        ? "Open a saved .c source file and place the cursor on a symbol."
        : c.fileDirty
          ? "Save the active C file before previewing a rename."
          : c.canRenameAtCursor
            ? "Preview a compiler-backed C symbol rename at the active cursor position."
            : "Place the cursor on a symbol in a saved .c source file.";

  const sections: SectionDescriptor[] = [
    {
      id: "java",
      title: "Java",
      badge: `${java.previewCount} preview · ${java.applyCount} apply`,
      render: () => (
        <ul className="space-y-2">
          <ActionRow
            id="hub-java-open-dialog"
            label="Open Java Refactor…"
            detail={
              java.previewCount > 0
                ? `${java.previewCount} refactoring operations advertised by RefactorKit (${java.applyCount} apply-eligible).`
                : "Open the full Java refactoring dialog to pick an operation or inspect why preview is unavailable."
            }
            available={java.canOpenDialog}
            onRun={() => {
              props.onClose();
              java.onOpenDialog();
            }}
          />
          <ActionRow
            id="hub-java-cleanup"
            label="Review Java File Cleanup"
            detail={
              java.canCleanupFile
                ? "Review batch cleanup for the active saved Java file."
                : "Requires an active saved Java file and advertised batch-cleanup capability."
            }
            available={java.canCleanupFile}
            onRun={() => {
              props.onClose();
              java.onCleanupFile();
            }}
          />
          <ActionRow
            id="hub-java-last-applied"
            label="Review Last Applied Java Refactoring"
            detail={
              java.canReopenApplied
                ? "Reopen the last applied Java refactoring review or rollback."
                : "No applied Java refactoring is currently retained in this session."
            }
            available={java.canReopenApplied}
            onRun={() => {
              props.onClose();
              java.onReopenApplied();
            }}
          />
          <ActionRow
            id="hub-java-project-model"
            label="Open Java Project Model"
            detail="Inspect modules, package moves, class moves, and project context."
            available
            onRun={() => {
              props.onClose();
              java.onOpenProjectModel();
            }}
          />
        </ul>
      ),
    },
    {
      id: "kotlin",
      title: "Kotlin",
      badge: `${kotlin.actions.filter((action) => action.available).length} ready`,
      render: () => (
        <div className="space-y-2">
          <p className="text-xs text-[var(--text-secondary)]">{kotlin.statusNote}</p>
          {kotlin.actions.length > 0 ? (
            <ul className="space-y-2">
              {kotlin.actions.map((action) => (
                <ActionRow
                  key={action.id}
                  {...action}
                  onRun={() => {
                    props.onClose();
                    action.onRun();
                  }}
                />
              ))}
            </ul>
          ) : (
            <p className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
              Open a saved <code>.kt</code> file to review Kotlin rename, extract, inline, import organization, or formatting actions.
            </p>
          )}
        </div>
      ),
    },
    {
      id: "c",
      title: "C / C++",
      badge: c.previewAdvertised ? (c.toolchainApproved ? "Toolchain approved" : "Setup required") : "Not advertised",
      render: () => (
        <ul className="space-y-2">
          <ActionRow
            id="hub-c-rename"
            label="Rename C Symbol"
            detail={cRenameDetail}
            shortcut="F2"
            available={c.canRenameAtCursor}
            onRun={() => {
              props.onClose();
              c.onRenameAtCursor();
            }}
          />
          <ActionRow
            id="hub-c-undo"
            label="Undo Last C Rename"
            detail={
              c.canUndoLastRename
                ? "Reopen and undo the last confirmed C rename transaction."
                : "No applied C rename transaction is available to undo."
            }
            available={c.canUndoLastRename}
            onRun={() => {
              props.onClose();
              c.onUndoLastRename();
            }}
          />
          <ActionRow
            id="hub-c-configure"
            label="Configure C Toolchain…"
            detail={
              c.canConfigureToolchain
                ? "Open Search -> C symbols to approve clang, clangd, and clang-format paths."
                : "The active RefactorKit runtime does not advertise saved C symbol discovery."
            }
            available={c.canConfigureToolchain}
            onRun={() => {
              props.onClose();
              c.onConfigureToolchain();
            }}
          />
        </ul>
      ),
    },
    {
      id: "typescript",
      title: "TypeScript / JavaScript",
      badge: "Search & diagnostics",
      render: () => (
        <ul className="space-y-2">
          <ActionRow
            id="hub-ts-symbols"
            label="Open TypeScript / JS Symbol Search"
            detail="Browse workspace symbols, definitions, and references in the Search activity."
            available
            onRun={() => {
              props.onClose();
              typescript.onOpenSymbolSearch();
            }}
          />
          <ActionRow
            id="hub-ts-diagnostics"
            label="Check TypeScript / JS Diagnostics"
            detail={
              typescript.canCheckDiagnostics
                ? "Run RefactorKit diagnostics on the active TypeScript or JavaScript file."
                : "Open a TypeScript or JavaScript file when diagnostics are enabled."
            }
            available={typescript.canCheckDiagnostics}
            onRun={() => {
              props.onClose();
              typescript.onCheckDiagnostics();
            }}
          />
          <ActionRow
            id="hub-ts-catalogue"
            label={loadingTsCatalogue ? "Inspecting TS/JS Refactorings…" : "Inspect TS/JS Refactoring Catalogue"}
            detail="Query RefactorKit's read-only typescript.refactorings list from the active semantic session."
            available={Boolean(typescript.onListRefactorings) && !loadingTsCatalogue}
            onRun={() => {
              void handleInspectTsRefactorings();
            }}
          />
          {tsCatalogueError ? (
            <li role="alert" className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-red-400">
              {tsCatalogueError}
            </li>
          ) : null}
          {tsCatalogue ? (
            <li className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
              {tsCatalogue.length === 0 ? (
                <span>No TypeScript/JavaScript refactorings were returned for this session.</span>
              ) : (
                <ul className="space-y-1">
                  {tsCatalogue.map((item) => (
                    <li key={item.id} className="flex items-center justify-between gap-2">
                      <span>{item.label} <code className="text-[var(--text-muted)]">({item.id})</code></span>
                      <span className="rounded border border-[var(--border-default)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--text-secondary)]">
                        {item.riskLevel}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ) : null}
          <ActionRow
            id="hub-ts-organize-imports-preview"
            label={
              loadingTsPreview
                ? "Previewing Organize Imports…"
                : "Preview Organize Imports (Read-Only)"
            }
            detail={
              typescript.onPreviewOrganizeImports
                ? `Run a lease-bound refactor.preview (mode: ${tsOrganizeMode}) without modifying workspace files.`
                : typescript.organizeImportsDisabledReason ??
                  "Open a saved TypeScript/JavaScript file with an active semantic session to preview organizeImports."
            }
            available={Boolean(typescript.onPreviewOrganizeImports) && !loadingTsPreview}
            onRun={() => {
              void handlePreviewTsOrganizeImports();
            }}
          />
          {typescript.onPreviewOrganizeImports ? (
            <li className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
              <label htmlFor={`${titleId}-ts-organize-mode`}>Organize mode:</label>
              <select
                id={`${titleId}-ts-organize-mode`}
                value={tsOrganizeMode}
                onChange={(event) =>
                  setTsOrganizeMode(
                    event.target.value as "All" | "SortAndCombine" | "RemoveUnused",
                  )
                }
                className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 text-xs text-[var(--text-primary)]"
              >
                <option value="All">All</option>
                <option value="SortAndCombine">SortAndCombine</option>
                <option value="RemoveUnused">RemoveUnused</option>
              </select>
            </li>
          ) : null}
          <ActionRow
            id="hub-ts-relocation-preview"
            label={
              loadingTsPreview
                ? "Previewing TS/JS Preview…"
                : "Preview Source File Relocation (Read-Only)"
            }
            detail={
              typescript.onPreviewSourceFileRelocation
                ? "Preview compiler-proven import/export updates via getEditsForFileRename without modifying workspace files."
                : typescript.organizeImportsDisabledReason ??
                  "Open a saved TypeScript/JavaScript file with an active semantic session to preview sourceFileRelocation."
            }
            available={Boolean(typescript.onPreviewSourceFileRelocation) && !loadingTsPreview}
            onRun={() => {
              void handlePreviewTsRelocation();
            }}
          />
          {typescript.onPreviewSourceFileRelocation ? (
            <li className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
              <label htmlFor={`${titleId}-ts-relocation-target`}>Target path:</label>
              <input
                id={`${titleId}-ts-relocation-target`}
                type="text"
                value={tsRelocationTarget}
                onChange={(event) => setTsRelocationTarget(event.target.value)}
                placeholder="src/moved/file.ts"
                className="min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
              />
            </li>
          ) : null}
          {tsPreviewError ? (
            <li role="alert" className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-red-400">
              {tsPreviewError}
            </li>
          ) : null}
          {tsPreview ? (
            <li className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">
                  {tsPreview.operation} — {tsPreview.status}
                  {tsPreview.refusalCode ? ` (${tsPreview.refusalCode})` : ""}
                </span>
                <span className="rounded border border-[var(--border-default)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--text-secondary)]">
                  {tsPreview.riskLevel} · {tsPreview.evidence}
                </span>
              </div>
              <p className="text-[var(--text-secondary)]">{tsPreview.summary}</p>
              {tsPreview.affectedFiles.length > 0 ? (
                <p className="text-[var(--text-secondary)]">
                  Affected files: {tsPreview.affectedFiles.join(", ")}
                </p>
              ) : null}
              {tsPreview.renderedDiff ? (
                <pre className="max-h-48 overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2 font-mono text-[11px] leading-snug text-[var(--text-primary)]">
                  {tsPreview.renderedDiff}
                </pre>
              ) : null}
              {tsPreview.diffTruncated ? (
                <p className="text-[var(--text-muted)]">Diff output was truncated by the provider.</p>
              ) : null}
              <div className="flex items-center justify-between gap-2 border-t border-[var(--border-default)] pt-2">
                <span className="text-[var(--text-muted)]">
                  Read-only preview — Apply is not enabled for TypeScript/JavaScript yet.
                </span>
                <Button type="button" size="sm" variant="secondary" disabled>
                  Apply (unavailable)
                </Button>
              </div>
            </li>
          ) : null}
          <li className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
            Guided Apply/Undo review for TypeScript/JavaScript refactorings is not wired into this desktop workbench yet.
          </li>
        </ul>
      ),
    },
    {
      id: "rust",
      title: "Rust",
      badge: "Provider ready · UI pending",
      render: () => (
        <ul className="space-y-2">
          <li className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
            RefactorKit <code>develop</code> implements <code>rustc</code> diagnostics, <code>cargo metadata/check --offline</code>, <code>rustfmt</code> preview, <code>rust-analyzer</code> cross-file definition/references/rename, and managed WAL apply/rollback via <code>rust.capabilities</code>.
          </li>
          <ActionRow
            id="hub-rust-rename"
            label="Rename Rust Symbol (rust-analyzer)"
            detail="Not yet wired to the desktop IPC bridge. Requires an updated refactorkit-daemon build exposing rust.capabilities and managed preview/apply routes."
            available={false}
            onRun={() => undefined}
          />
          <ActionRow
            id="hub-rust-format"
            label="Format Rust File (rustfmt preview)"
            detail="Not yet wired to the desktop IPC bridge."
            available={false}
            onRun={() => undefined}
          />
        </ul>
      ),
    },
    {
      id: "python",
      title: "Python",
      badge: "Provider ready · UI pending",
      render: () => (
        <ul className="space-y-2">
          <li className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
            RefactorKit <code>develop</code> implements isolated stdlib AST indexing, cross-file <code>pyright</code> diagnostics, <code>pyright-langserver</code> definition/references/rename, and managed WAL apply/rollback via <code>python.capabilities</code>.
          </li>
          <ActionRow
            id="hub-python-rename"
            label="Rename Python Symbol (pyright)"
            detail="Not yet wired to the desktop IPC bridge. Requires an updated refactorkit-daemon build exposing python.capabilities and managed preview/apply routes."
            available={false}
            onRun={() => undefined}
          />
          <ActionRow
            id="hub-python-diagnostics"
            label="Check Python Type Diagnostics (pyright)"
            detail="Not yet wired to the desktop IPC bridge."
            available={false}
            onRun={() => undefined}
          />
        </ul>
      ),
    },
  ];

  const orderedSections =
    activeLanguage === "other"
      ? sections
      : [
          ...sections.filter((section) => section.id === activeLanguage),
          ...sections.filter((section) => section.id !== activeLanguage),
        ];

  const engineLabel = engine.checking
    ? "Checking RefactorKit runtime…"
    : engine.available
      ? `RefactorKit ${engine.version ?? "available"}${engine.apiVersion ? ` (API ${engine.apiVersion})` : ""}`
      : "RefactorKit unavailable";

  return (
    <ModalDialog
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocusSelector="button"
      onDismiss={props.onClose}
    >
      <div className="flex max-h-[80vh] w-[min(680px,92vw)] flex-col gap-4 overflow-hidden">
        <header className="flex items-start justify-between gap-3 border-b border-[var(--border-default)] pb-3">
          <div className="min-w-0">
            <h2 id={titleId} className="flex items-center gap-2 text-lg font-semibold text-[var(--text-primary)]">
              <Icon type="wrench" size={16} />
              Refactor
            </h2>
            <p id={descriptionId} className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
              {activeFilePath ? `Active file: ${activeFilePath}` : "No active editor file selected"}
            </p>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={props.onClose} aria-label="Close">
            <Icon type="close" size={14} />
          </Button>
        </header>

        <section
          aria-label="RefactorKit engine status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-header)] px-3 py-2 text-xs"
        >
          <div className="min-w-0">
            <p className="font-medium text-[var(--text-primary)]">{engineLabel}</p>
            {engine.error ? (
              <p role="alert" className="text-[var(--text-secondary)]">{engine.error}</p>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                props.onClose();
                props.onOpenCommandPalette();
              }}
            >
              Commands…
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                props.onClose();
                props.onOpenSettings();
              }}
            >
              Settings…
            </Button>
          </div>
        </section>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          {orderedSections.map((section) => {
            const isActive = section.id === activeLanguage;
            return (
              <section key={section.id} aria-label={`${section.title} refactoring`} className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                    {section.title}
                    {isActive ? (
                      <span className="rounded bg-[var(--button-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--button-text)]">
                        Active file
                      </span>
                    ) : null}
                  </h3>
                  <span className="text-xs text-[var(--text-secondary)]">{section.badge}</span>
                </div>
                {section.render()}
              </section>
            );
          })}
        </div>

        <footer className="flex justify-end border-t border-[var(--border-default)] pt-3">
          <Button type="button" variant="secondary" onClick={props.onClose}>
            Close
          </Button>
        </footer>
      </div>
    </ModalDialog>
  );
}
