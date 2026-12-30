import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type {
  CppLanguageCapabilities,
  GenericLanguageCapabilities,
  LanguageChangeSignatureParamInput,
  LanguageDiagnosticsResult,
  LanguageRefactoringApplyResult,
  LanguageRefactoringPreviewResult,
  LanguageRefactoringRollbackResult,
  LanguageSignatureInspectResult,
  PythonLanguageCapabilities,
  RustLanguageCapabilities,
  TypeScriptRefactoringDescriptor,
  TypeScriptRefactoringPreviewResult,
} from "@ide/contracts";
import { Button, Icon, ModalDialog } from "@ide/ui";
import {
  JavaModernizeAndProcessorsSection,
  type JavaModernizeBridge,
} from "./JavaModernizeAndProcessorsSection";
import {
  MANAGED_LANGUAGE_META,
  ManagedLanguageSection,
  type ExtendedManagedLanguageId,
  type ManagedLanguageBridge,
  type ManagedSelectionRange,
  type RefactorHubInitialAction,
} from "./ManagedLanguageSection";
import { PolyglotAdvancedActionsSection } from "./PolyglotAdvancedActionsSection";

export type { RefactorHubInitialAction } from "./ManagedLanguageSection";

export type RefactorHubLanguage =
  | "java"
  | "kotlin"
  | "c"
  | "typescript"
  | "python"
  | "rust"
  | ExtendedManagedLanguageId
  | "other";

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
    modernize?: JavaModernizeBridge;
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
    fileIsCOrCpp?: boolean;
    cursorLine?: number | null;
    cursorColumn?: number | null;
    selectionRange?: ManagedSelectionRange | null;
    onInspectCppCapabilities?: () => Promise<CppLanguageCapabilities>;
    onCheckCppDiagnostics?: (standard?: string) => Promise<LanguageDiagnosticsResult>;
    onPreviewCppFormat?: (standard?: string) => Promise<LanguageRefactoringPreviewResult>;
    onPreviewCppOrganizeImports?: (standard?: string) => Promise<LanguageRefactoringPreviewResult>;
    onPreviewCppRename?: (newName: string, standard?: string) => Promise<LanguageRefactoringPreviewResult>;
    onPreviewCppExtract?: (
      kind: "variable" | "function",
      newName?: string,
      standard?: string,
    ) => Promise<LanguageRefactoringPreviewResult>;
    onPreviewCppInline?: (standard?: string) => Promise<LanguageRefactoringPreviewResult>;
    onPreviewCppSafeDelete?: (standard?: string) => Promise<LanguageRefactoringPreviewResult>;
    onInspectCppSignature?: (standard?: string) => Promise<LanguageSignatureInspectResult>;
    onPreviewCppChangeSignature?: (
      parameters: readonly LanguageChangeSignatureParamInput[],
      standard?: string,
    ) => Promise<LanguageRefactoringPreviewResult>;
    onApplyCppDraftPreview?: (preview: LanguageRefactoringPreviewResult) => Promise<readonly string[]>;
    onApplyCppPlan?: (planId: string) => Promise<LanguageRefactoringApplyResult>;
    onDiscardCppPlan?: (planId: string) => Promise<void>;
    onRollbackCppTransaction?: (transactionId: string) => Promise<LanguageRefactoringRollbackResult>;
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
    managed?: {
      fileIsTypeScriptOrJs: boolean;
      fileDirty: boolean;
      cursorLine: number | null;
      cursorColumn: number | null;
      selectionRange?: ManagedSelectionRange | null;
      onInspectCapabilities?: () => Promise<GenericLanguageCapabilities>;
      onCheckDiagnostics?: () => Promise<LanguageDiagnosticsResult>;
      onPreviewOrganizeImports?: (
        mode: "All" | "SortAndCombine" | "RemoveUnused",
      ) => Promise<LanguageRefactoringPreviewResult>;
      onPreviewRename?: (newName: string) => Promise<LanguageRefactoringPreviewResult>;
      onPreviewExtract?: (
        kind: "variable" | "function",
        newName?: string,
      ) => Promise<LanguageRefactoringPreviewResult>;
      onPreviewRelocateFile?: (
        targetFile: string,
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
    };
  };
  rust?: {
    fileIsRustSource: boolean;
    fileDirty: boolean;
    cursorLine: number | null;
    cursorColumn: number | null;
    selectionRange?: ManagedSelectionRange | null;
    onInspectCapabilities?: () => Promise<RustLanguageCapabilities>;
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
  };
  python?: {
    fileIsPythonSource: boolean;
    fileDirty: boolean;
    cursorLine: number | null;
    cursorColumn: number | null;
    selectionRange?: ManagedSelectionRange | null;
    onInspectCapabilities?: () => Promise<PythonLanguageCapabilities>;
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
  };
  managedLanguages?: Partial<Record<ExtendedManagedLanguageId, ManagedLanguageBridge>>;
  initialAction?: RefactorHubInitialAction;
  onInitialActionHandled?: () => void;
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
    filePath.endsWith(".C") ||
    lower.endsWith(".c") ||
    lower.endsWith(".h") ||
    lower.endsWith(".cc") ||
    lower.endsWith(".cpp") ||
    lower.endsWith(".cxx") ||
    lower.endsWith(".c++") ||
    lower.endsWith(".hh") ||
    lower.endsWith(".hpp") ||
    lower.endsWith(".hxx") ||
    lower.endsWith(".h++") ||
    lower.endsWith(".ipp") ||
    lower.endsWith(".tpp") ||
    lower.endsWith(".ixx") ||
    lower.endsWith(".cppm") ||
    lower.endsWith(".ccm") ||
    lower.endsWith(".cxxm")
  ) {
    return "c";
  }
  if (
    lower.endsWith(".ts") ||
    lower.endsWith(".tsx") ||
    lower.endsWith(".mts") ||
    lower.endsWith(".cts") ||
    lower.endsWith(".js") ||
    lower.endsWith(".jsx") ||
    lower.endsWith(".mjs") ||
    lower.endsWith(".cjs")
  ) {
    return "typescript";
  }
  if (lower.endsWith(".py") || lower.endsWith(".pyi")) return "python";
  if (lower.endsWith(".rs")) return "rust";
  if (lower.endsWith(".go")) return "go";
  if (lower.endsWith(".scala") || lower.endsWith(".sc")) return "scala";
  if (lower.endsWith(".m") || lower.endsWith(".mm")) return "objc";
  if (lower.endsWith(".swift")) return "swift";
  if (lower.endsWith(".groovy") || lower.endsWith(".gradle")) return "groovy";
  if (lower.endsWith(".cs") || lower.endsWith(".csx")) return "csharp";
  if (
    lower.endsWith(".clj") ||
    lower.endsWith(".cljs") ||
    lower.endsWith(".cljc") ||
    lower.endsWith(".edn")
  ) {
    return "clojure";
  }
  if (
    lower.endsWith(".html") ||
    lower.endsWith(".htm") ||
    lower.endsWith(".vue") ||
    lower.endsWith(".svelte")
  ) {
    return "html";
  }
  if (lower.endsWith(".css") || lower.endsWith(".scss")) return "css";
  if (lower.endsWith(".yml") || lower.endsWith(".yaml")) return "yaml";
  if (lower.endsWith(".properties")) return "properties";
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
  const { activeFilePath, activeLanguage, engine, java, kotlin, c, typescript, rust, python, managedLanguages } = props;
  const [tsCatalogue, setTsCatalogue] = useState<readonly TypeScriptRefactoringDescriptor[] | null>(null);
  const [tsCatalogueError, setTsCatalogueError] = useState<string | null>(null);
  const [loadingTsCatalogue, setLoadingTsCatalogue] = useState(false);
  const [tsOrganizeMode, setTsOrganizeMode] = useState<"All" | "SortAndCombine" | "RemoveUnused">("All");
  const [tsRelocationTarget, setTsRelocationTarget] = useState<string>(activeFilePath ?? "");
  const [tsPreview, setTsPreview] = useState<TypeScriptRefactoringPreviewResult | null>(null);
  const [tsPreviewError, setTsPreviewError] = useState<string | null>(null);
  const [loadingTsPreview, setLoadingTsPreview] = useState(false);
  const [tsManagedCaps, setTsManagedCaps] = useState<GenericLanguageCapabilities | null>(null);
  const [tsManagedCapsError, setTsManagedCapsError] = useState<string | null>(null);
  const [tsManagedNewName, setTsManagedNewName] = useState("");
  const [tsManagedExtractKind, setTsManagedExtractKind] = useState<"variable" | "function">("variable");
  const [tsManagedExtractName, setTsManagedExtractName] = useState("");
  const [tsManagedBusy, setTsManagedBusy] = useState(false);
  const [tsManagedPreview, setTsManagedPreview] = useState<LanguageRefactoringPreviewResult | null>(null);
  const [tsManagedApplied, setTsManagedApplied] = useState<LanguageRefactoringApplyResult | null>(null);
  const [tsManagedDiagnostics, setTsManagedDiagnostics] = useState<LanguageDiagnosticsResult | null>(null);
  const [tsManagedError, setTsManagedError] = useState<string | null>(null);
  const [tsManagedNotice, setTsManagedNotice] = useState<string | null>(null);
  const tsRenameInputRef = useRef<HTMLInputElement>(null);
  const tsExtractInputRef = useRef<HTMLInputElement>(null);

  const [rustCaps, setRustCaps] = useState<RustLanguageCapabilities | null>(null);
  const [rustCapsError, setRustCapsError] = useState<string | null>(null);
  const [rustNewName, setRustNewName] = useState("");
  const [rustBusy, setRustBusy] = useState(false);
  const [rustPreview, setRustPreview] = useState<LanguageRefactoringPreviewResult | null>(null);
  const [rustApplied, setRustApplied] = useState<LanguageRefactoringApplyResult | null>(null);
  const [rustDiagnostics, setRustDiagnostics] = useState<LanguageDiagnosticsResult | null>(null);
  const [rustError, setRustError] = useState<string | null>(null);
  const [rustNotice, setRustNotice] = useState<string | null>(null);

  const [pythonCaps, setPythonCaps] = useState<PythonLanguageCapabilities | null>(null);
  const [pythonCapsError, setPythonCapsError] = useState<string | null>(null);
  const [pythonNewName, setPythonNewName] = useState("");
  const [pythonBusy, setPythonBusy] = useState(false);
  const [pythonPreview, setPythonPreview] = useState<LanguageRefactoringPreviewResult | null>(null);
  const [pythonApplied, setPythonApplied] = useState<LanguageRefactoringApplyResult | null>(null);
  const [pythonDiagnostics, setPythonDiagnostics] = useState<LanguageDiagnosticsResult | null>(null);
  const [pythonError, setPythonError] = useState<string | null>(null);
  const [pythonNotice, setPythonNotice] = useState<string | null>(null);

  const [cppCaps, setCppCaps] = useState<CppLanguageCapabilities | null>(null);
  const [cppCapsError, setCppCapsError] = useState<string | null>(null);
  const [cppStandard, setCppStandard] = useState<string>("");
  const [cppNewName, setCppNewName] = useState("");
  const [cppBusy, setCppBusy] = useState(false);
  const [cppPreview, setCppPreview] = useState<LanguageRefactoringPreviewResult | null>(null);
  const [cppApplied, setCppApplied] = useState<LanguageRefactoringApplyResult | null>(null);
  const [cppDiagnostics, setCppDiagnostics] = useState<LanguageDiagnosticsResult | null>(null);
  const [cppError, setCppError] = useState<string | null>(null);
  const [cppNotice, setCppNotice] = useState<string | null>(null);
  const rustRenameInputRef = useRef<HTMLInputElement>(null);
  const pythonRenameInputRef = useRef<HTMLInputElement>(null);
  const cppRenameInputRef = useRef<HTMLInputElement>(null);
  const rustExtractInputRef = useRef<HTMLInputElement>(null);
  const pythonExtractInputRef = useRef<HTMLInputElement>(null);
  const cppExtractInputRef = useRef<HTMLInputElement>(null);
  const [rustExtractKind, setRustExtractKind] = useState<"variable" | "function">("variable");
  const [rustExtractName, setRustExtractName] = useState("");
  const [pythonExtractKind, setPythonExtractKind] = useState<"variable" | "function">("variable");
  const [pythonExtractName, setPythonExtractName] = useState("");
  const [cppExtractKind, setCppExtractKind] = useState<"variable" | "function">("variable");
  const [cppExtractName, setCppExtractName] = useState("");

  useEffect(() => {
    let cancelled = false;
    if (activeLanguage === "c" && c.onInspectCppCapabilities) {
      c.onInspectCppCapabilities()
        .then((caps) => {
          if (!cancelled) {
            setCppCaps(caps);
            setCppCapsError(null);
          }
        })
        .catch((reason) => {
          if (!cancelled) {
            setCppCapsError(
              reason instanceof Error ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "") : "Could not inspect C/C++ capabilities.",
            );
          }
        });
    }
    if (activeLanguage === "rust" && rust?.onInspectCapabilities) {
      rust
        .onInspectCapabilities()
        .then((caps) => {
          if (!cancelled) {
            setRustCaps(caps);
            setRustCapsError(null);
          }
        })
        .catch((reason) => {
          if (!cancelled) {
            setRustCapsError(
              reason instanceof Error ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "") : "Could not inspect Rust capabilities.",
            );
          }
        });
    }
    if (activeLanguage === "python" && python?.onInspectCapabilities) {
      python
        .onInspectCapabilities()
        .then((caps) => {
          if (!cancelled) {
            setPythonCaps(caps);
            setPythonCapsError(null);
          }
        })
        .catch((reason) => {
          if (!cancelled) {
            setPythonCapsError(
              reason instanceof Error ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "") : "Could not inspect Python capabilities.",
            );
          }
        });
    }
    if (activeLanguage === "typescript" && typescript.managed?.onInspectCapabilities) {
      typescript.managed
        .onInspectCapabilities()
        .then((caps) => {
          if (!cancelled) {
            setTsManagedCaps(caps);
            setTsManagedCapsError(null);
          }
        })
        .catch((reason) => {
          if (!cancelled) {
            setTsManagedCapsError(
              reason instanceof Error
                ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
                : "Could not inspect TypeScript/JavaScript capabilities.",
            );
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [
    activeLanguage,
    c.onInspectCppCapabilities,
    rust?.onInspectCapabilities,
    python?.onInspectCapabilities,
    typescript.managed?.onInspectCapabilities,
  ]);

  const formatBridgeError = (reason: unknown, fallback: string) =>
    reason instanceof Error ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "") : fallback;

  const isValidIdentifier = (value: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(value.trim());
  const isValidTsIdentifier = (value: string) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(value.trim());
  const isValidJsxOrTsRenameIdentifier = (value: string) => {
    const trimmed = value.trim();
    if (isValidTsIdentifier(trimmed)) return true;
    const lower = activeFilePath?.toLowerCase() ?? "";
    if (lower.endsWith(".tsx") || lower.endsWith(".jsx")) {
      return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(trimmed);
    }
    return false;
  };

  const handleTsManagedDiagnostics = async () => {
    if (!typescript.managed?.onCheckDiagnostics) return;
    setTsManagedBusy(true);
    setTsManagedError(null);
    setTsManagedNotice(null);
    try {
      const res = await typescript.managed.onCheckDiagnostics();
      setTsManagedDiagnostics(res);
    } catch (reason) {
      setTsManagedError(formatBridgeError(reason, "Could not run TypeScript/JavaScript diagnostics."));
    } finally {
      setTsManagedBusy(false);
    }
  };

  const handleTsManagedOrganizeImportsPreview = async () => {
    if (!typescript.managed?.onPreviewOrganizeImports) return;
    setTsManagedBusy(true);
    setTsManagedError(null);
    setTsManagedNotice(null);
    setTsManagedPreview(null);
    setTsManagedApplied(null);
    try {
      const plan = await typescript.managed.onPreviewOrganizeImports(tsOrganizeMode);
      setTsManagedPreview(plan);
    } catch (reason) {
      setTsManagedError(formatBridgeError(reason, "Could not preview TypeScript/JavaScript organize imports."));
    } finally {
      setTsManagedBusy(false);
    }
  };

  const handleTsManagedRenamePreview = async () => {
    if (!typescript.managed?.onPreviewRename) return;
    const trimmed = tsManagedNewName.trim();
    if (!isValidJsxOrTsRenameIdentifier(trimmed)) {
      setTsManagedError(
        "Enter a valid TypeScript/JavaScript identifier (or kebab-case CSS class/ID when renaming a JSX attribute).",
      );
      return;
    }
    setTsManagedBusy(true);
    setTsManagedError(null);
    setTsManagedNotice(null);
    setTsManagedPreview(null);
    setTsManagedApplied(null);
    try {
      const plan = await typescript.managed.onPreviewRename(trimmed);
      setTsManagedPreview(plan);
    } catch (reason) {
      setTsManagedError(formatBridgeError(reason, "Could not preview TypeScript/JavaScript rename."));
    } finally {
      setTsManagedBusy(false);
    }
  };

  const handleTsManagedExtractPreview = async () => {
    if (!typescript.managed?.onPreviewExtract) return;
    const trimmed = tsManagedExtractName.trim();
    if (trimmed && !isValidTsIdentifier(trimmed)) {
      setTsManagedError("Enter a valid TypeScript/JavaScript identifier (or leave blank for default).");
      return;
    }
    setTsManagedBusy(true);
    setTsManagedError(null);
    setTsManagedNotice(null);
    setTsManagedPreview(null);
    setTsManagedApplied(null);
    try {
      const plan = await typescript.managed.onPreviewExtract(
        tsManagedExtractKind,
        trimmed || undefined,
      );
      setTsManagedPreview(plan);
    } catch (reason) {
      setTsManagedError(
        formatBridgeError(reason, `Could not preview TypeScript/JavaScript extract ${tsManagedExtractKind}.`),
      );
    } finally {
      setTsManagedBusy(false);
    }
  };

  const handleTsManagedRelocatePreview = async () => {
    if (!typescript.managed?.onPreviewRelocateFile) return;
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
      setTsManagedPreview(null);
      setTsManagedError(
        "Enter a safe workspace-relative target file path distinct from the active file.",
      );
      return;
    }
    setTsManagedBusy(true);
    setTsManagedError(null);
    setTsManagedNotice(null);
    setTsManagedPreview(null);
    setTsManagedApplied(null);
    try {
      const plan = await typescript.managed.onPreviewRelocateFile(target);
      setTsManagedPreview(plan);
    } catch (reason) {
      setTsManagedError(formatBridgeError(reason, "Could not preview source file relocation."));
    } finally {
      setTsManagedBusy(false);
    }
  };

  const handleTsManagedApply = async () => {
    if (!tsManagedPreview) return;
    setTsManagedBusy(true);
    setTsManagedError(null);
    setTsManagedNotice(null);
    try {
      if (tsManagedPreview.isOverlayPreview) {
        if (!typescript.managed?.onApplyDraftPreview) {
          throw new Error("Draft buffer apply is unavailable.");
        }
        const changed = await typescript.managed.onApplyDraftPreview(tsManagedPreview);
        setTsManagedApplied(null);
        setTsManagedPreview(null);
        setTsManagedNotice(`Applied draft refactoring in memory (${changed.join(", ")}).`);
      } else {
        if (!typescript.managed?.onApplyPlan) return;
        const res = await typescript.managed.onApplyPlan(tsManagedPreview.planId);
        setTsManagedApplied(res);
        setTsManagedPreview(null);
        setTsManagedNotice(
          `Applied (${res.status})${res.affectedFiles?.length ? `: ${res.affectedFiles.join(", ")}` : "."}`,
        );
      }
    } catch (reason) {
      setTsManagedError(formatBridgeError(reason, "Could not apply TypeScript/JavaScript refactoring plan."));
    } finally {
      setTsManagedBusy(false);
    }
  };

  const handleTsManagedDiscard = async () => {
    if (!tsManagedPreview) return;
    const planId = tsManagedPreview.planId;
    setTsManagedPreview(null);
    setTsManagedNotice("Preview discarded.");
    if (typescript.managed?.onDiscardPlan) {
      await typescript.managed.onDiscardPlan(planId).catch(() => undefined);
    }
  };

  const handleTsManagedRollback = async () => {
    if (!typescript.managed?.onRollbackTransaction || !tsManagedApplied?.transactionId) return;
    setTsManagedBusy(true);
    setTsManagedError(null);
    try {
      const res = await typescript.managed.onRollbackTransaction(tsManagedApplied.transactionId);
      setTsManagedApplied(null);
      setTsManagedNotice(`Rolled back transaction ${res.transactionId} (${res.status}).`);
    } catch (reason) {
      setTsManagedError(formatBridgeError(reason, "Could not roll back TypeScript/JavaScript transaction."));
    } finally {
      setTsManagedBusy(false);
    }
  };

  const handleRustDiagnostics = async () => {
    if (!rust?.onCheckDiagnostics) return;
    setRustBusy(true);
    setRustError(null);
    setRustNotice(null);
    try {
      const result = await rust.onCheckDiagnostics();
      setRustDiagnostics(result);
    } catch (reason) {
      setRustError(formatBridgeError(reason, "Could not run Rust diagnostics."));
    } finally {
      setRustBusy(false);
    }
  };

  const handleRustFormatPreview = async () => {
    if (!rust?.onPreviewFormat) return;
    setRustBusy(true);
    setRustError(null);
    setRustNotice(null);
    setRustPreview(null);
    setRustApplied(null);
    try {
      const plan = await rust.onPreviewFormat();
      setRustPreview(plan);
    } catch (reason) {
      setRustError(formatBridgeError(reason, "Could not preview rustfmt formatting."));
    } finally {
      setRustBusy(false);
    }
  };

  const handleRustOrganizeImportsPreview = async () => {
    if (!rust?.onPreviewOrganizeImports) return;
    setRustBusy(true);
    setRustError(null);
    setRustNotice(null);
    setRustPreview(null);
    setRustApplied(null);
    try {
      const plan = await rust.onPreviewOrganizeImports();
      setRustPreview(plan);
    } catch (reason) {
      setRustError(formatBridgeError(reason, "Could not preview Rust organize imports."));
    } finally {
      setRustBusy(false);
    }
  };

  const handleRustExtractPreview = async () => {
    if (!rust?.onPreviewExtract) return;
    const trimmed = rustExtractName.trim();
    if (trimmed && !isValidIdentifier(trimmed)) {
      setRustError("Enter a valid Rust identifier (or leave blank for default).");
      return;
    }
    setRustBusy(true);
    setRustError(null);
    setRustNotice(null);
    setRustPreview(null);
    setRustApplied(null);
    try {
      const plan = await rust.onPreviewExtract(rustExtractKind, trimmed || undefined);
      setRustPreview(plan);
    } catch (reason) {
      setRustError(formatBridgeError(reason, `Could not preview Rust extract ${rustExtractKind}.`));
    } finally {
      setRustBusy(false);
    }
  };

  const handleRustRenamePreview = async () => {
    if (!rust?.onPreviewRename) return;
    const trimmed = rustNewName.trim();
    if (!isValidIdentifier(trimmed)) {
      setRustError("Enter a valid Rust identifier (letters, digits, '_', not starting with a digit).");
      return;
    }
    setRustBusy(true);
    setRustError(null);
    setRustNotice(null);
    setRustPreview(null);
    setRustApplied(null);
    try {
      const plan = await rust.onPreviewRename(trimmed);
      setRustPreview(plan);
    } catch (reason) {
      setRustError(formatBridgeError(reason, "Could not preview Rust rename."));
    } finally {
      setRustBusy(false);
    }
  };

  const handleRustApply = async () => {
    if (!rustPreview) return;
    setRustBusy(true);
    setRustError(null);
    setRustNotice(null);
    try {
      if (rustPreview.isOverlayPreview) {
        if (!rust?.onApplyDraftPreview) {
          throw new Error("Draft buffer apply is unavailable.");
        }
        const changed = await rust.onApplyDraftPreview(rustPreview);
        setRustApplied(null);
        setRustPreview(null);
        setRustNotice(`Applied draft refactoring in memory (${changed.join(", ")}).`);
      } else {
        if (!rust?.onApplyPlan) return;
        const result = await rust.onApplyPlan(rustPreview.planId);
        setRustApplied(result);
        setRustPreview(null);
        setRustNotice(
          `Applied (${result.status})${result.affectedFiles?.length ? `: ${result.affectedFiles.join(", ")}` : "."}`,
        );
      }
    } catch (reason) {
      setRustError(formatBridgeError(reason, "Could not apply Rust refactoring plan."));
    } finally {
      setRustBusy(false);
    }
  };

  const handleRustDiscard = async () => {
    if (!rustPreview) return;
    const planId = rustPreview.planId;
    setRustPreview(null);
    setRustNotice("Preview discarded.");
    if (rust?.onDiscardPlan) {
      await rust.onDiscardPlan(planId).catch(() => undefined);
    }
  };

  const handleRustRollback = async () => {
    if (!rust?.onRollbackTransaction || !rustApplied?.transactionId) return;
    setRustBusy(true);
    setRustError(null);
    try {
      const res = await rust.onRollbackTransaction(rustApplied.transactionId);
      setRustApplied(null);
      setRustNotice(`Rolled back transaction ${res.transactionId} (${res.status}).`);
    } catch (reason) {
      setRustError(formatBridgeError(reason, "Could not roll back Rust transaction."));
    } finally {
      setRustBusy(false);
    }
  };

  const handlePythonDiagnostics = async () => {
    if (!python?.onCheckDiagnostics) return;
    setPythonBusy(true);
    setPythonError(null);
    setPythonNotice(null);
    try {
      const result = await python.onCheckDiagnostics();
      setPythonDiagnostics(result);
    } catch (reason) {
      setPythonError(formatBridgeError(reason, "Could not run Python diagnostics."));
    } finally {
      setPythonBusy(false);
    }
  };

  const handlePythonFormatPreview = async () => {
    if (!python?.onPreviewFormat) return;
    setPythonBusy(true);
    setPythonError(null);
    setPythonNotice(null);
    setPythonPreview(null);
    setPythonApplied(null);
    try {
      const plan = await python.onPreviewFormat();
      setPythonPreview(plan);
    } catch (reason) {
      setPythonError(formatBridgeError(reason, "Could not preview Python formatting."));
    } finally {
      setPythonBusy(false);
    }
  };

  const handlePythonOrganizeImportsPreview = async () => {
    if (!python?.onPreviewOrganizeImports) return;
    setPythonBusy(true);
    setPythonError(null);
    setPythonNotice(null);
    setPythonPreview(null);
    setPythonApplied(null);
    try {
      const plan = await python.onPreviewOrganizeImports();
      setPythonPreview(plan);
    } catch (reason) {
      setPythonError(formatBridgeError(reason, "Could not preview Python organize imports."));
    } finally {
      setPythonBusy(false);
    }
  };

  const handlePythonExtractPreview = async () => {
    if (!python?.onPreviewExtract) return;
    const trimmed = pythonExtractName.trim();
    if (trimmed && !isValidIdentifier(trimmed)) {
      setPythonError("Enter a valid Python identifier (or leave blank for default).");
      return;
    }
    setPythonBusy(true);
    setPythonError(null);
    setPythonNotice(null);
    setPythonPreview(null);
    setPythonApplied(null);
    try {
      const plan = await python.onPreviewExtract(pythonExtractKind, trimmed || undefined);
      setPythonPreview(plan);
    } catch (reason) {
      setPythonError(formatBridgeError(reason, `Could not preview Python extract ${pythonExtractKind}.`));
    } finally {
      setPythonBusy(false);
    }
  };

  const handlePythonRenamePreview = async () => {
    if (!python?.onPreviewRename) return;
    const trimmed = pythonNewName.trim();
    if (!isValidIdentifier(trimmed)) {
      setPythonError("Enter a valid Python identifier (letters, digits, '_', not starting with a digit).");
      return;
    }
    setPythonBusy(true);
    setPythonError(null);
    setPythonNotice(null);
    setPythonPreview(null);
    setPythonApplied(null);
    try {
      const plan = await python.onPreviewRename(trimmed);
      setPythonPreview(plan);
    } catch (reason) {
      setPythonError(formatBridgeError(reason, "Could not preview Python rename."));
    } finally {
      setPythonBusy(false);
    }
  };

  const handlePythonApply = async () => {
    if (!pythonPreview) return;
    setPythonBusy(true);
    setPythonError(null);
    setPythonNotice(null);
    try {
      if (pythonPreview.isOverlayPreview) {
        if (!python?.onApplyDraftPreview) {
          throw new Error("Draft buffer apply is unavailable.");
        }
        const changed = await python.onApplyDraftPreview(pythonPreview);
        setPythonApplied(null);
        setPythonPreview(null);
        setPythonNotice(`Applied draft refactoring in memory (${changed.join(", ")}).`);
      } else {
        if (!python?.onApplyPlan) return;
        const result = await python.onApplyPlan(pythonPreview.planId);
        setPythonApplied(result);
        setPythonPreview(null);
        setPythonNotice(
          `Applied (${result.status})${result.affectedFiles?.length ? `: ${result.affectedFiles.join(", ")}` : "."}`,
        );
      }
    } catch (reason) {
      setPythonError(formatBridgeError(reason, "Could not apply Python refactoring plan."));
    } finally {
      setPythonBusy(false);
    }
  };

  const handlePythonDiscard = async () => {
    if (!pythonPreview) return;
    const planId = pythonPreview.planId;
    const isOverlay = Boolean(pythonPreview.isOverlayPreview);
    setPythonPreview(null);
    setPythonNotice("Preview discarded.");
    if (!isOverlay && python?.onDiscardPlan) {
      await python.onDiscardPlan(planId).catch(() => undefined);
    }
  };

  const handlePythonRollback = async () => {
    if (!python?.onRollbackTransaction || !pythonApplied?.transactionId) return;
    setPythonBusy(true);
    setPythonError(null);
    try {
      const res = await python.onRollbackTransaction(pythonApplied.transactionId);
      setPythonApplied(null);
      setPythonNotice(`Rolled back transaction ${res.transactionId} (${res.status}).`);
    } catch (reason) {
      setPythonError(formatBridgeError(reason, "Could not roll back Python transaction."));
    } finally {
      setPythonBusy(false);
    }
  };

  const selectedCppStandard = cppStandard.trim() || undefined;

  const handleCppDiagnostics = async () => {
    if (!c.onCheckCppDiagnostics) return;
    setCppBusy(true);
    setCppError(null);
    setCppNotice(null);
    try {
      const res = await c.onCheckCppDiagnostics(selectedCppStandard);
      setCppDiagnostics(res);
    } catch (reason) {
      setCppError(formatBridgeError(reason, "Could not run C/C++ compiler diagnostics."));
    } finally {
      setCppBusy(false);
    }
  };

  const handleCppFormatPreview = async () => {
    if (!c.onPreviewCppFormat) return;
    setCppBusy(true);
    setCppError(null);
    setCppNotice(null);
    setCppPreview(null);
    setCppApplied(null);
    try {
      const plan = await c.onPreviewCppFormat(selectedCppStandard);
      setCppPreview(plan);
    } catch (reason) {
      setCppError(formatBridgeError(reason, "Could not preview clang-format formatting."));
    } finally {
      setCppBusy(false);
    }
  };

  const handleCppOrganizeImportsPreview = async () => {
    if (!c.onPreviewCppOrganizeImports) return;
    setCppBusy(true);
    setCppError(null);
    setCppNotice(null);
    setCppPreview(null);
    setCppApplied(null);
    try {
      const plan = await c.onPreviewCppOrganizeImports(selectedCppStandard);
      setCppPreview(plan);
    } catch (reason) {
      setCppError(formatBridgeError(reason, "Could not preview C/C++ #include sorting."));
    } finally {
      setCppBusy(false);
    }
  };

  const handleCppExtractPreview = async () => {
    if (!c.onPreviewCppExtract) return;
    const trimmed = cppExtractName.trim();
    if (trimmed && !isValidIdentifier(trimmed)) {
      setCppError("Enter a valid C/C++ identifier (or leave blank for default).");
      return;
    }
    setCppBusy(true);
    setCppError(null);
    setCppNotice(null);
    setCppPreview(null);
    setCppApplied(null);
    try {
      const plan = await c.onPreviewCppExtract(cppExtractKind, trimmed || undefined, selectedCppStandard);
      setCppPreview(plan);
    } catch (reason) {
      setCppError(formatBridgeError(reason, `Could not preview C/C++ extract ${cppExtractKind}.`));
    } finally {
      setCppBusy(false);
    }
  };

  const handleCppRenamePreview = async () => {
    if (!c.onPreviewCppRename) return;
    const trimmed = cppNewName.trim();
    if (!isValidIdentifier(trimmed)) {
      setCppError("Enter a valid C/C++ identifier (letters, digits, '_', not starting with a digit).");
      return;
    }
    setCppBusy(true);
    setCppError(null);
    setCppNotice(null);
    setCppPreview(null);
    setCppApplied(null);
    try {
      const plan = await c.onPreviewCppRename(trimmed, selectedCppStandard);
      setCppPreview(plan);
    } catch (reason) {
      setCppError(formatBridgeError(reason, "Could not preview C/C++ rename."));
    } finally {
      setCppBusy(false);
    }
  };

  const handleCppApply = async () => {
    if (!cppPreview) return;
    setCppBusy(true);
    setCppError(null);
    setCppNotice(null);
    try {
      if (cppPreview.isOverlayPreview) {
        if (!c.onApplyCppDraftPreview) {
          throw new Error("Draft buffer apply is unavailable.");
        }
        const changed = await c.onApplyCppDraftPreview(cppPreview);
        setCppApplied(null);
        setCppPreview(null);
        setCppNotice(`Applied draft refactoring in memory (${changed.join(", ")}).`);
      } else {
        if (!c.onApplyCppPlan) return;
        const res = await c.onApplyCppPlan(cppPreview.planId);
        setCppApplied(res);
        setCppPreview(null);
        setCppNotice(
          `Applied (${res.status})${res.affectedFiles?.length ? `: ${res.affectedFiles.join(", ")}` : "."}`,
        );
      }
    } catch (reason) {
      setCppError(formatBridgeError(reason, "Could not apply C/C++ refactoring plan."));
    } finally {
      setCppBusy(false);
    }
  };

  const handleCppDiscard = async () => {
    if (!cppPreview) return;
    const planId = cppPreview.planId;
    const isOverlay = Boolean(cppPreview.isOverlayPreview);
    setCppPreview(null);
    setCppNotice("Preview discarded.");
    if (!isOverlay && c.onDiscardCppPlan) {
      await c.onDiscardCppPlan(planId).catch(() => undefined);
    }
  };

  const handleCppRollback = async () => {
    if (!c.onRollbackCppTransaction || !cppApplied?.transactionId) return;
    setCppBusy(true);
    setCppError(null);
    try {
      const res = await c.onRollbackCppTransaction(cppApplied.transactionId);
      setCppApplied(null);
      setCppNotice(`Rolled back transaction ${res.transactionId} (${res.status}).`);
    } catch (reason) {
      setCppError(formatBridgeError(reason, "Could not roll back C/C++ transaction."));
    } finally {
      setCppBusy(false);
    }
  };

  useEffect(() => {
    if (!props.initialAction) return;
    if (activeLanguage === "rust") {
      if (props.initialAction === "rename") {
        rustRenameInputRef.current?.focus();
        props.onInitialActionHandled?.();
      } else if (props.initialAction === "format") {
        props.onInitialActionHandled?.();
        if (rust?.onPreviewFormat && rust.fileIsRustSource && !rust.fileDirty) {
          void handleRustFormatPreview();
        }
      } else if (props.initialAction === "organizeImports") {
        props.onInitialActionHandled?.();
        if (rust?.onPreviewOrganizeImports && rust.fileIsRustSource && !rust.fileDirty) {
          void handleRustOrganizeImportsPreview();
        }
      } else if (props.initialAction === "extractVariable") {
        setRustExtractKind("variable");
        rustExtractInputRef.current?.focus();
        props.onInitialActionHandled?.();
      } else if (props.initialAction === "extractFunction") {
        setRustExtractKind("function");
        rustExtractInputRef.current?.focus();
        props.onInitialActionHandled?.();
      }
    } else if (activeLanguage === "python") {
      if (props.initialAction === "rename") {
        pythonRenameInputRef.current?.focus();
        props.onInitialActionHandled?.();
      } else if (props.initialAction === "format") {
        props.onInitialActionHandled?.();
        if (python?.onPreviewFormat && python.fileIsPythonSource && !python.fileDirty) {
          void handlePythonFormatPreview();
        }
      } else if (props.initialAction === "organizeImports") {
        props.onInitialActionHandled?.();
        if (python?.onPreviewOrganizeImports && python.fileIsPythonSource && !python.fileDirty) {
          void handlePythonOrganizeImportsPreview();
        }
      } else if (props.initialAction === "extractVariable") {
        setPythonExtractKind("variable");
        pythonExtractInputRef.current?.focus();
        props.onInitialActionHandled?.();
      } else if (props.initialAction === "extractFunction") {
        setPythonExtractKind("function");
        pythonExtractInputRef.current?.focus();
        props.onInitialActionHandled?.();
      }
    } else if (activeLanguage === "c") {
      if (props.initialAction === "rename") {
        cppRenameInputRef.current?.focus();
        props.onInitialActionHandled?.();
      } else if (props.initialAction === "format") {
        props.onInitialActionHandled?.();
        if (c.onPreviewCppFormat && c.fileIsCOrCpp && !c.fileDirty) {
          void handleCppFormatPreview();
        }
      } else if (props.initialAction === "organizeImports") {
        props.onInitialActionHandled?.();
        if (c.onPreviewCppOrganizeImports && c.fileIsCOrCpp && !c.fileDirty) {
          void handleCppOrganizeImportsPreview();
        }
      } else if (props.initialAction === "extractVariable") {
        setCppExtractKind("variable");
        cppExtractInputRef.current?.focus();
        props.onInitialActionHandled?.();
      } else if (props.initialAction === "extractFunction") {
        setCppExtractKind("function");
        cppExtractInputRef.current?.focus();
        props.onInitialActionHandled?.();
      }
    } else if (activeLanguage === "typescript" && typescript.managed) {
      if (props.initialAction === "rename") {
        tsRenameInputRef.current?.focus();
        props.onInitialActionHandled?.();
      } else if (props.initialAction === "organizeImports") {
        props.onInitialActionHandled?.();
        if (
          typescript.managed.onPreviewOrganizeImports &&
          typescript.managed.fileIsTypeScriptOrJs &&
          !typescript.managed.fileDirty
        ) {
          void handleTsManagedOrganizeImportsPreview();
        }
      } else if (props.initialAction === "extractVariable") {
        setTsManagedExtractKind("variable");
        tsExtractInputRef.current?.focus();
        props.onInitialActionHandled?.();
      } else if (props.initialAction === "extractFunction") {
        setTsManagedExtractKind("function");
        tsExtractInputRef.current?.focus();
        props.onInitialActionHandled?.();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLanguage, props.initialAction]);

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
          {java.modernize ? <JavaModernizeAndProcessorsSection bridge={java.modernize} /> : null}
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
          {cppCaps ? (
            <li className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
              {cppCaps.available ? (
                <span>
                  Multi-standard Clang: <code>{cppCaps.toolchains.clangxx ?? cppCaps.toolchains.clang ?? "clang"}</code>
                  {cppCaps.toolchains.clangd ? <> · <code>clangd</code></> : null}
                  {cppCaps.toolchains.clangFormat ? <> · <code>clang-format</code></> : null}
                </span>
              ) : (
                <span>No Clang C/C++ toolchain was detected by refactorkit-daemon.</span>
              )}
            </li>
          ) : cppCapsError ? (
            <li role="alert" className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-red-400">
              {cppCapsError}
            </li>
          ) : null}
          {c.onCheckCppDiagnostics || c.onPreviewCppRename || c.onPreviewCppFormat ? (
            <li className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
              <label htmlFor={`${titleId}-cpp-standard`}>C / C++ standard:</label>
              <select
                id={`${titleId}-cpp-standard`}
                value={cppStandard}
                onChange={(event) => setCppStandard(event.target.value)}
                className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 text-xs text-[var(--text-primary)]"
              >
                <option value="">Auto (from file extension)</option>
                <optgroup label="C (Legacy & Modern)">
                  <option value="c89">C89 / ANSI C (c89)</option>
                  <option value="c99">C99 (c99)</option>
                  <option value="c11">C11 (c11)</option>
                  <option value="c17">C17 / C18 (c17)</option>
                  <option value="c23">C23 (c23)</option>
                  <option value="gnu89">GNU89 (gnu89)</option>
                  <option value="gnu99">GNU99 (gnu99)</option>
                  <option value="gnu11">GNU11 (gnu11)</option>
                  <option value="gnu17">GNU17 (gnu17)</option>
                  <option value="gnu23">GNU23 (gnu23)</option>
                </optgroup>
                <optgroup label="C++ (Legacy & Modern)">
                  <option value="c++98">C++98 (c++98)</option>
                  <option value="c++03">C++03 (c++03)</option>
                  <option value="c++11">C++11 (c++11)</option>
                  <option value="c++14">C++14 (c++14)</option>
                  <option value="c++17">C++17 (c++17)</option>
                  <option value="c++20">C++20 (c++20)</option>
                  <option value="c++23">C++23 (c++23)</option>
                  <option value="c++26">C++26 (c++26)</option>
                  <option value="gnu++98">GNU++98 (gnu++98)</option>
                  <option value="gnu++17">GNU++17 (gnu++17)</option>
                  <option value="gnu++20">GNU++20 (gnu++20)</option>
                  <option value="gnu++23">GNU++23 (gnu++23)</option>
                  <option value="gnu++26">GNU++26 (gnu++26)</option>
                </optgroup>
              </select>
            </li>
          ) : null}
          {c.onPreviewCppRename ? (
            <>
              <ActionRow
                id="hub-cpp-rename"
                label={cppBusy ? "Running C/C++ Refactoring…" : "Rename C++ / Multi-Standard C Symbol (clangd)"}
                detail={
                  !c.fileIsCOrCpp
                    ? "Open a saved C or C++ file (.c, .h, .cpp, .hpp, .cc, .cxx, .cppm, .ixx) and place the cursor on a symbol."
                    : c.fileDirty
                      ? "Save the active C/C++ file before previewing a rename."
                      : c.cursorLine == null || c.cursorColumn == null
                        ? "Place the cursor on a symbol in the editor."
                        : `Preview clangd rename at Ln ${c.cursorLine + 1}, Col ${c.cursorColumn + 1} (${selectedCppStandard ?? "auto standard"}; WAL + staged clang/clang++ gate on Apply).`
                }
                available={Boolean(
                  c.fileIsCOrCpp &&
                    (!c.fileDirty || c.onApplyCppDraftPreview) &&
                    c.cursorLine != null &&
                    c.cursorColumn != null &&
                    !cppBusy,
                )}
                onRun={() => {
                  void handleCppRenamePreview();
                }}
              />
              {c.fileIsCOrCpp ? (
                <li className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                  <label htmlFor={`${titleId}-cpp-new-name`}>New C/C++ symbol name:</label>
                  <input
                    ref={cppRenameInputRef}
                    id={`${titleId}-cpp-new-name`}
                    type="text"
                    value={cppNewName}
                    onChange={(event) => setCppNewName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && c.fileIsCOrCpp && !c.fileDirty && c.cursorLine != null && c.cursorColumn != null && !cppBusy) {
                        event.preventDefault();
                        void handleCppRenamePreview();
                      }
                    }}
                    placeholder="new_identifier"
                    className="min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
                  />
                </li>
              ) : null}
            </>
          ) : null}
          {c.onPreviewCppFormat ? (
            <ActionRow
              id="hub-cpp-format"
              label="Format C / C++ File (clang-format preview)"
              detail={
                !c.fileIsCOrCpp
                  ? "Open a saved C or C++ file to preview clang-format."
                  : c.fileDirty
                    ? "Save the active C/C++ file before formatting."
                    : "Preview clang-format changes (respects .clang-format) before applying via WAL."
              }
              available={Boolean(c.fileIsCOrCpp && (!c.fileDirty || c.onApplyCppDraftPreview) && !cppBusy)}
              onRun={() => {
                void handleCppFormatPreview();
              }}
            />
          ) : null}
          {c.onPreviewCppOrganizeImports ? (
            <ActionRow
              id="hub-cpp-organize-imports"
              label="Sort C / C++ #include Directives (clang-format preview)"
              shortcut="Alt+Shift+O"
              detail={
                !c.fileIsCOrCpp
                  ? "Open a saved C or C++ file to preview #include sorting."
                  : c.fileDirty && !c.onApplyCppDraftPreview
                    ? "Save the active C/C++ file before sorting #include directives."
                    : "Preview clang-format --sort-includes diff before WAL Apply + staged clang gate."
              }
              available={Boolean(c.fileIsCOrCpp && (!c.fileDirty || c.onApplyCppDraftPreview) && !cppBusy)}
              onRun={() => {
                void handleCppOrganizeImportsPreview();
              }}
            />
          ) : null}
          {c.onPreviewCppExtract ? (
            <li className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-[var(--text-primary)]">
                    Extract C / C++ Variable or Function (clangd preview)
                  </p>
                  <p>
                    {!c.fileIsCOrCpp
                      ? "Open a saved C or C++ file and select an expression or block."
                      : c.fileDirty
                        ? "Save the active C/C++ file before previewing Extract."
                        : !c.selectionRange
                          ? "Select a non-empty code range in the C/C++ editor first."
                          : `Selection Ln ${c.selectionRange.startLine + 1}:${c.selectionRange.startCharacter + 1} – Ln ${c.selectionRange.endLine + 1}:${c.selectionRange.endCharacter + 1} · WAL Apply + Rollback`}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={c.fileIsCOrCpp && !c.fileDirty && c.selectionRange && !cppBusy ? "primary" : "secondary"}
                  disabled={!c.fileIsCOrCpp || (c.fileDirty && !c.onApplyCppDraftPreview) || !c.selectionRange || cppBusy}
                  onClick={() => {
                    void handleCppExtractPreview();
                  }}
                >
                  Run
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5">
                  <span>Kind:</span>
                  <select
                    value={cppExtractKind}
                    onChange={(event) =>
                      setCppExtractKind(event.target.value === "function" ? "function" : "variable")
                    }
                    aria-label="C/C++ extract kind"
                    className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 text-xs text-[var(--text-primary)]"
                  >
                    <option value="variable">Variable</option>
                    <option value="function">Function</option>
                  </select>
                </label>
                <label className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span>Name:</span>
                  <input
                    ref={cppExtractInputRef}
                    type="text"
                    value={cppExtractName}
                    onChange={(event) => setCppExtractName(event.target.value)}
                    placeholder="extracted_name (optional)"
                    aria-label="Extracted C/C++ symbol name"
                    className="min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
                  />
                </label>
              </div>
            </li>
          ) : null}
          <PolyglotAdvancedActionsSection
            languageTitle="C / C++"
            supportsCallableSignature={true}
            fileMatches={Boolean(c.fileIsCOrCpp)}
            fileDirty={c.fileDirty}
            allowDirtyOverlay={Boolean(c.onApplyCppDraftPreview)}
            hasCursor={c.cursorLine != null && c.cursorColumn != null}
            cursorLine={c.cursorLine ?? null}
            cursorColumn={c.cursorColumn ?? null}
            busy={cppBusy}
            initialAction={activeLanguage === "c" ? props.initialAction : null}
            onInitialActionHandled={props.onInitialActionHandled}
            onPreviewInline={
              c.onPreviewCppInline ? () => c.onPreviewCppInline!(selectedCppStandard) : undefined
            }
            onPreviewSafeDelete={
              c.onPreviewCppSafeDelete
                ? () => c.onPreviewCppSafeDelete!(selectedCppStandard)
                : undefined
            }
            onInspectSignature={
              c.onInspectCppSignature
                ? () => c.onInspectCppSignature!(selectedCppStandard)
                : undefined
            }
            onPreviewChangeSignature={
              c.onPreviewCppChangeSignature
                ? (params) => c.onPreviewCppChangeSignature!(params, selectedCppStandard)
                : undefined
            }
            onBusyChange={setCppBusy}
            onPreviewReady={(plan) => {
              setCppPreview(plan);
              setCppApplied(null);
              setCppNotice(null);
            }}
            onError={setCppError}
          />
          {c.onCheckCppDiagnostics ? (
            <ActionRow
              id="hub-cpp-diagnostics"
              label="Check C / C++ Diagnostics (clang / clang++)"
              detail={`Compile-check using ${selectedCppStandard ?? "auto-detected standard"} (supports C89..C23 and C++98..C++26).`}
              available={!cppBusy}
              onRun={() => {
                void handleCppDiagnostics();
              }}
            />
          ) : null}
          {cppError ? (
            <li role="alert" className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-red-400">
              {cppError}
            </li>
          ) : null}
          {cppNotice ? (
            <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
              <span>{cppNotice}</span>
              {cppApplied?.transactionId && c.onRollbackCppTransaction ? (
                <Button type="button" size="sm" variant="secondary" disabled={cppBusy} onClick={() => { void handleCppRollback(); }}>
                  Undo / Rollback
                </Button>
              ) : null}
            </li>
          ) : null}
          {cppPreview ? (
            <li className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{cppPreview.operation} — {cppPreview.status}</span>
                <span className="rounded border border-[var(--border-default)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--text-secondary)]">
                  {cppPreview.riskLevel} · {cppPreview.evidence}
                </span>
              </div>
              <p className="text-[var(--text-secondary)]">{cppPreview.summary}</p>
              {cppPreview.affectedFiles.length > 0 ? (
                <p className="text-[var(--text-secondary)]">
                  Affected files: {cppPreview.affectedFiles.join(", ")}
                </p>
              ) : null}
              {cppPreview.renderedDiff ? (
                <pre className="max-h-48 overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2 font-mono text-[11px] leading-snug text-[var(--text-primary)]">
                  {cppPreview.renderedDiff}
                </pre>
              ) : null}
              <div className="flex items-center justify-end gap-2 border-t border-[var(--border-default)] pt-2">
                <Button type="button" size="sm" variant="secondary" disabled={cppBusy} onClick={() => { void handleCppDiscard(); }}>
                  Discard
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  disabled={
                    cppBusy ||
                    cppPreview.affectedFiles.length === 0 ||
                    (cppPreview.isOverlayPreview
                      ? !c.onApplyCppDraftPreview
                      : !c.onApplyCppPlan)
                  }
                  onClick={() => {
                    void handleCppApply();
                  }}
                >
                  {cppPreview.isOverlayPreview
                    ? "Apply to Open Editor Buffer(s)"
                    : "Apply C/C++ Plan"}
                </Button>
              </div>
            </li>
          ) : null}
          {cppDiagnostics ? (
            <li className="space-y-1 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
              <p className="font-medium">
                C/C++ diagnostics ({cppDiagnostics.provider}{cppDiagnostics.standard ? ` -std=${cppDiagnostics.standard}` : ""}): {cppDiagnostics.diagnostics.length} item(s)
              </p>
              {cppDiagnostics.diagnostics.slice(0, 20).map((d, idx) => (
                <p key={idx} className="font-mono text-[11px] text-[var(--text-secondary)]">
                  [{d.severity}] {d.file ? `${d.file}:${(d.line ?? 0) + 1}:${(d.character ?? 0) + 1} ` : ""}{d.message}
                </p>
              ))}
            </li>
          ) : null}
        </ul>
      ),
    },
    {
      id: "typescript",
      title: "TypeScript / JavaScript",
      badge: tsManagedCaps
        ? tsManagedCaps.available
          ? `Node ${tsManagedCaps.toolchains.node ?? ""} · TS ${tsManagedCaps.toolchains.typescript ?? "ready"}`.trim()
          : "Toolchain unavailable"
        : typescript.managed
          ? "Compiler API · WAL Apply & Undo"
          : "Search & diagnostics",
      render: () => {
        const tsManaged = typescript.managed;
        const tsDirtyAllowed = Boolean(!tsManaged?.fileDirty || tsManaged?.onApplyDraftPreview);
        const canTsRename = Boolean(
          tsManaged?.onPreviewRename &&
            tsManaged.fileIsTypeScriptOrJs &&
            tsDirtyAllowed &&
            tsManaged.cursorLine !== null &&
            tsManaged.cursorColumn !== null &&
            !tsManagedBusy,
        );
        const canTsOrganize = Boolean(
          tsManaged?.onPreviewOrganizeImports &&
            tsManaged.fileIsTypeScriptOrJs &&
            tsDirtyAllowed &&
            !tsManagedBusy,
        );
        const canTsExtract = Boolean(
          tsManaged?.onPreviewExtract &&
            tsManaged.fileIsTypeScriptOrJs &&
            tsDirtyAllowed &&
            tsManaged.selectionRange &&
            !tsManagedBusy,
        );
        const canTsRelocate = Boolean(
          tsManaged?.onPreviewRelocateFile &&
            tsManaged.fileIsTypeScriptOrJs &&
            !tsManaged.fileDirty &&
            !tsManagedBusy,
        );
        return (
          <ul className="space-y-2">
            {tsManagedCaps ? (
              <li className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                {tsManagedCaps.available ? (
                  <span>
                    Detected: <code>Node {String(tsManagedCaps.toolchains.node ?? "ready")}</code> ·{" "}
                    <code>TypeScript {String(tsManagedCaps.toolchains.typescript ?? "ready")}</code>
                  </span>
                ) : (
                  <span>Node.js / TypeScript Compiler API was not detected by refactorkit-daemon.</span>
                )}
              </li>
            ) : tsManagedCapsError ? (
              <li role="alert" className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-red-400">
                {tsManagedCapsError}
              </li>
            ) : null}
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
                tsManaged?.onCheckDiagnostics
                  ? "Run TypeScript Compiler API diagnostics on the active saved TS/JS file."
                  : typescript.canCheckDiagnostics
                    ? "Run RefactorKit diagnostics on the active TypeScript or JavaScript file."
                    : "Open a TypeScript or JavaScript file when diagnostics are enabled."
              }
              available={
                tsManaged?.onCheckDiagnostics
                  ? !tsManagedBusy
                  : typescript.canCheckDiagnostics
              }
              onRun={() => {
                if (tsManaged?.onCheckDiagnostics) {
                  void handleTsManagedDiagnostics();
                } else {
                  props.onClose();
                  typescript.onCheckDiagnostics();
                }
              }}
            />
            {tsManaged ? (
              <>
                <ActionRow
                  id="hub-ts-managed-rename"
                  label={
                    tsManagedBusy
                      ? "Running TypeScript / JS Refactoring…"
                      : "Rename TypeScript / JS Symbol (Compiler API)"
                  }
                  shortcut="F2"
                  detail={
                    !tsManaged.fileIsTypeScriptOrJs
                      ? "Open a saved .ts, .tsx, .mts, .cts, .js, .jsx, .mjs, or .cjs file first."
                      : tsManaged.fileDirty
                        ? "Save the active file before previewing a rename."
                        : tsManaged.cursorLine === null || tsManaged.cursorColumn === null
                          ? "Place the cursor on a TypeScript or JavaScript symbol."
                          : `Preview cross-file semantic rename at Ln ${tsManaged.cursorLine + 1}, Col ${tsManaged.cursorColumn + 1} (WAL + staged tsc gate on Apply).`
                  }
                  available={canTsRename}
                  onRun={() => {
                    void handleTsManagedRenamePreview();
                  }}
                />
                {tsManaged.fileIsTypeScriptOrJs ? (
                  <li className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                    <label htmlFor={`${titleId}-ts-managed-new-name`}>New TS/JS symbol name:</label>
                    <input
                      ref={tsRenameInputRef}
                      id={`${titleId}-ts-managed-new-name`}
                      type="text"
                      value={tsManagedNewName}
                      onChange={(event) => setTsManagedNewName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && canTsRename) {
                          event.preventDefault();
                          void handleTsManagedRenamePreview();
                        }
                      }}
                      placeholder="newIdentifier"
                      className="min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
                    />
                  </li>
                ) : null}

                <ActionRow
                  id="hub-ts-managed-organize-imports"
                  label="Organize TypeScript / JS Imports (WAL Preview)"
                  shortcut="Alt+Shift+O"
                  detail={
                    !tsManaged.fileIsTypeScriptOrJs
                      ? "Open a saved TypeScript or JavaScript file first."
                      : tsManaged.fileDirty
                        ? "Save the active file before organizing imports."
                        : `Preview TypeScript Compiler API organizeImports (mode: ${tsOrganizeMode}) before WAL Apply.`
                  }
                  available={canTsOrganize}
                  onRun={() => {
                    void handleTsManagedOrganizeImportsPreview();
                  }}
                />
                {tsManaged.fileIsTypeScriptOrJs ? (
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

                <li className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-[var(--text-primary)]">
                        Extract TypeScript / JS Variable / Function (Compiler API)
                      </p>
                      <p>
                        {!tsManaged.fileIsTypeScriptOrJs
                          ? "Open a saved TypeScript or JavaScript file and select an expression or statements."
                          : tsManaged.fileDirty
                            ? "Save the active file before previewing Extract."
                            : !tsManaged.selectionRange
                              ? "Select a non-empty code range in the editor first."
                              : `Selected Ln ${tsManaged.selectionRange.startLine + 1}:${tsManaged.selectionRange.startCharacter + 1} – Ln ${tsManaged.selectionRange.endLine + 1}:${tsManaged.selectionRange.endCharacter + 1}.`}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant={canTsExtract ? "primary" : "secondary"}
                      disabled={!canTsExtract}
                      onClick={() => {
                        void handleTsManagedExtractPreview();
                      }}
                    >
                      Preview Extract
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-1.5">
                      <span>Kind:</span>
                      <select
                        value={tsManagedExtractKind}
                        onChange={(event) =>
                          setTsManagedExtractKind(event.target.value as "variable" | "function")
                        }
                        aria-label="TypeScript extract kind"
                        className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 text-xs text-[var(--text-primary)]"
                      >
                        <option value="variable">Variable / Constant (Ctrl+Alt+V)</option>
                        <option value="function">Function / Method (Ctrl+Alt+M)</option>
                      </select>
                    </label>
                    <label className="flex min-w-0 flex-1 items-center gap-1.5">
                      <span>Name:</span>
                      <input
                        ref={tsExtractInputRef}
                        type="text"
                        value={tsManagedExtractName}
                        onChange={(event) => setTsManagedExtractName(event.target.value)}
                        placeholder="extractedName (optional)"
                        aria-label="Extracted TypeScript symbol name"
                        className="min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
                      />
                    </label>
                  </div>
                </li>

                <ActionRow
                  id="hub-ts-managed-relocation"
                  label="Relocate / Move Source File (WAL Preview)"
                  detail={
                    !tsManaged.fileIsTypeScriptOrJs
                      ? "Open a saved TypeScript or JavaScript file first."
                      : tsManaged.fileDirty
                        ? "Save the active file before relocating it."
                        : "Move the active file and rewrite all workspace module imports/exports via getEditsForFileRename (WAL + Undo)."
                  }
                  available={canTsRelocate}
                  onRun={() => {
                    void handleTsManagedRelocatePreview();
                  }}
                />
                {tsManaged.fileIsTypeScriptOrJs ? (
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

                <PolyglotAdvancedActionsSection
                  languageTitle="TypeScript / JS"
                  supportsCallableSignature={true}
                  fileMatches={tsManaged.fileIsTypeScriptOrJs}
                  fileDirty={tsManaged.fileDirty}
                  allowDirtyOverlay={Boolean(tsManaged.onApplyDraftPreview)}
                  hasCursor={tsManaged.cursorLine !== null && tsManaged.cursorColumn !== null}
                  cursorLine={tsManaged.cursorLine}
                  cursorColumn={tsManaged.cursorColumn}
                  busy={tsManagedBusy}
                  initialAction={activeLanguage === "typescript" ? props.initialAction : null}
                  onInitialActionHandled={props.onInitialActionHandled}
                  onPreviewInline={tsManaged.onPreviewInline}
                  onPreviewSafeDelete={tsManaged.onPreviewSafeDelete}
                  onInspectSignature={tsManaged.onInspectSignature}
                  onPreviewChangeSignature={tsManaged.onPreviewChangeSignature}
                  onBusyChange={setTsManagedBusy}
                  onPreviewReady={(plan) => {
                    setTsManagedPreview(plan);
                    setTsManagedApplied(null);
                    setTsManagedNotice(null);
                  }}
                  onError={setTsManagedError}
                />

                {tsManagedError ? (
                  <li role="alert" className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-red-400">
                    {tsManagedError}
                  </li>
                ) : null}
                {tsManagedNotice ? (
                  <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
                    <span>{tsManagedNotice}</span>
                    {tsManagedApplied?.transactionId && tsManaged.onRollbackTransaction ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={tsManagedBusy}
                        onClick={() => {
                          void handleTsManagedRollback();
                        }}
                      >
                        Undo / Rollback
                      </Button>
                    ) : null}
                  </li>
                ) : null}
                {tsManagedPreview ? (
                  <li className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">
                        {tsManagedPreview.operation} — {tsManagedPreview.status}
                      </span>
                      <span className="rounded border border-[var(--border-default)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--text-secondary)]">
                        {tsManagedPreview.riskLevel} · {tsManagedPreview.evidence}
                      </span>
                    </div>
                    <p className="text-[var(--text-secondary)]">{tsManagedPreview.summary}</p>
                    {tsManagedPreview.affectedFiles.length > 0 ? (
                      <p className="text-[var(--text-secondary)]">
                        Affected files: {tsManagedPreview.affectedFiles.join(", ")}
                      </p>
                    ) : null}
                    {tsManagedPreview.renderedDiff ? (
                      <pre className="max-h-48 overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2 font-mono text-[11px] leading-snug text-[var(--text-primary)]">
                        {tsManagedPreview.renderedDiff}
                      </pre>
                    ) : null}
                    <div className="flex items-center justify-end gap-2 border-t border-[var(--border-default)] pt-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={tsManagedBusy}
                        onClick={() => {
                          void handleTsManagedDiscard();
                        }}
                      >
                        Discard
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        disabled={
                          tsManagedBusy ||
                          tsManagedPreview.affectedFiles.length === 0 ||
                          (tsManagedPreview.isOverlayPreview
                            ? !tsManaged.onApplyDraftPreview
                            : !tsManaged.onApplyPlan)
                        }
                        onClick={() => {
                          void handleTsManagedApply();
                        }}
                      >
                        {tsManagedPreview.isOverlayPreview
                          ? "Apply to Open Editor Buffer(s)"
                          : "Apply TypeScript / JS Plan"}
                      </Button>
                    </div>
                  </li>
                ) : null}
                {tsManagedDiagnostics ? (
                  <li className="space-y-1 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
                    <p className="font-medium">
                      TypeScript / JS diagnostics ({tsManagedDiagnostics.provider}):{" "}
                      {tsManagedDiagnostics.diagnostics.length} item(s)
                    </p>
                    {tsManagedDiagnostics.diagnostics.slice(0, 20).map((d, idx) => (
                      <p key={idx} className="font-mono text-[11px] text-[var(--text-secondary)]">
                        [{d.severity}]{d.code ? ` ${d.code}` : ""}{" "}
                        {d.file ? `${d.file}:${(d.line ?? 0) + 1}:${(d.character ?? 0) + 1} ` : ""}
                        {d.message}
                      </p>
                    ))}
                  </li>
                ) : null}
              </>
            ) : (
              <>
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
              </>
            )}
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
          </ul>
        );
      },
    },
    {
      id: "rust",
      title: "Rust",
      badge: rustCaps
        ? rustCaps.available
          ? rustCaps.toolchains.rustAnalyzer
            ? "rustc + rust-analyzer ready"
            : "rustc ready"
          : "Toolchain unavailable"
        : rust?.onPreviewRename
          ? "Daemon bridge ready"
          : "Not bridged",
      render: () => {
        const rustDirtyAllowed = Boolean(!rust?.fileDirty || rust?.onApplyDraftPreview);
        const canRunRustRename = Boolean(
          rust?.onPreviewRename &&
            rust.fileIsRustSource &&
            rustDirtyAllowed &&
            rust.cursorLine !== null &&
            rust.cursorColumn !== null &&
            !rustBusy,
        );
        const canRunRustFormat = Boolean(
          rust?.onPreviewFormat && rust.fileIsRustSource && rustDirtyAllowed && !rustBusy,
        );
        const canRunRustDiagnostics = Boolean(rust?.onCheckDiagnostics && !rustBusy);
        const rustRenameDetail = !rust?.onPreviewRename
          ? "Rust refactoring bridge is not wired in this session."
          : !rust.fileIsRustSource
            ? "Open a saved .rs file and place the cursor on a symbol."
            : rust.fileDirty
              ? "Save the active Rust file before previewing a rename."
              : rust.cursorLine === null || rust.cursorColumn === null
                ? "Place the cursor on a Rust symbol in the editor."
                : `Preview rust-analyzer rename at Ln ${rust.cursorLine + 1}, Col ${rust.cursorColumn + 1} (WAL + staged cargo check on Apply).`;
        return (
          <ul className="space-y-2">
            {rustCaps ? (
              <li className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                {rustCaps.available ? (
                  <span>
                    Detected: <code>{rustCaps.toolchains.rustc ?? "rustc?"}</code>
                    {rustCaps.toolchains.rustfmt ? <> · <code>rustfmt</code></> : null}
                    {rustCaps.toolchains.rustAnalyzer ? <> · <code>rust-analyzer</code></> : null}
                  </span>
                ) : (
                  <span>No Rust toolchain was detected by refactorkit-daemon.</span>
                )}
              </li>
            ) : rustCapsError ? (
              <li role="alert" className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-red-400">
                {rustCapsError}
              </li>
            ) : null}
            <ActionRow
              id="hub-rust-rename"
              label={rustBusy ? "Running Rust Refactoring…" : "Rename Rust Symbol (rust-analyzer)"}
              detail={rustRenameDetail}
              available={canRunRustRename}
              onRun={() => {
                void handleRustRenamePreview();
              }}
            />
            {rust?.onPreviewRename && rust.fileIsRustSource ? (
              <li className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                <label htmlFor={`${titleId}-rust-new-name`}>New Rust symbol name:</label>
                <input
                  ref={rustRenameInputRef}
                  id={`${titleId}-rust-new-name`}
                  type="text"
                  value={rustNewName}
                  onChange={(event) => setRustNewName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && canRunRustRename) {
                      event.preventDefault();
                      void handleRustRenamePreview();
                    }
                  }}
                  placeholder="new_identifier"
                  className="min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
                />
              </li>
            ) : null}
            <ActionRow
              id="hub-rust-format"
              label="Format Rust File (rustfmt preview)"
              detail={
                !rust?.onPreviewFormat
                  ? "Rust formatting bridge is not wired in this session."
                  : !rust.fileIsRustSource
                    ? "Open a saved .rs file to preview rustfmt changes."
                    : rust.fileDirty
                      ? "Save the active Rust file before formatting."
                      : "Preview rustfmt changes without modifying workspace files until you confirm Apply."
              }
              available={canRunRustFormat}
              onRun={() => {
                void handleRustFormatPreview();
              }}
            />
            {rust?.onPreviewOrganizeImports ? (
              <ActionRow
                id="hub-rust-organize-imports"
                label="Organize Rust Imports (rust-analyzer preview)"
                shortcut="Alt+Shift+O"
                detail={
                  !rust.fileIsRustSource
                    ? "Open a saved .rs file to organize Rust use imports."
                    : rust.fileDirty
                      ? "Save the active Rust file before organizing imports."
                      : "Preview rust-analyzer use cleanup diff before WAL Apply + staged cargo check."
                }
                available={Boolean(rust.fileIsRustSource && rustDirtyAllowed && !rustBusy)}
                onRun={() => {
                  void handleRustOrganizeImportsPreview();
                }}
              />
            ) : null}
            {rust?.onPreviewExtract ? (
              <li className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[var(--text-primary)]">
                      Extract Rust Variable / Function (rust-analyzer preview)
                    </p>
                    <p>
                      {!rust.fileIsRustSource
                        ? "Open a saved .rs file and select an expression or block."
                        : rust.fileDirty
                          ? "Save the active Rust file before previewing Extract."
                          : !rust.selectionRange
                            ? "Select a non-empty code range in the Rust editor first."
                            : `Selection Ln ${rust.selectionRange.startLine + 1}:${rust.selectionRange.startCharacter + 1} – Ln ${rust.selectionRange.endLine + 1}:${rust.selectionRange.endCharacter + 1} · WAL Apply + Rollback`}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={rust.fileIsRustSource && rustDirtyAllowed && rust.selectionRange && !rustBusy ? "primary" : "secondary"}
                    disabled={!rust.fileIsRustSource || !rustDirtyAllowed || !rust.selectionRange || rustBusy}
                    onClick={() => {
                      void handleRustExtractPreview();
                    }}
                  >
                    Run
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5">
                    <span>Kind:</span>
                    <select
                      value={rustExtractKind}
                      onChange={(event) =>
                        setRustExtractKind(event.target.value === "function" ? "function" : "variable")
                      }
                      aria-label="Rust extract kind"
                      className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 text-xs text-[var(--text-primary)]"
                    >
                      <option value="variable">Variable</option>
                      <option value="function">Function</option>
                    </select>
                  </label>
                  <label className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span>Name:</span>
                    <input
                      ref={rustExtractInputRef}
                      type="text"
                      value={rustExtractName}
                      onChange={(event) => setRustExtractName(event.target.value)}
                      placeholder="extracted_name (optional)"
                      aria-label="Extracted Rust symbol name"
                      className="min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
                    />
                  </label>
                </div>
              </li>
            ) : null}
            {rust ? (
              <PolyglotAdvancedActionsSection
                languageTitle="Rust"
                supportsCallableSignature={true}
                fileMatches={rust.fileIsRustSource}
                fileDirty={rust.fileDirty}
                allowDirtyOverlay={Boolean(rust.onApplyDraftPreview)}
                hasCursor={rust.cursorLine !== null && rust.cursorColumn !== null}
                cursorLine={rust.cursorLine}
                cursorColumn={rust.cursorColumn}
                busy={rustBusy}
                initialAction={activeLanguage === "rust" ? props.initialAction : null}
                onInitialActionHandled={props.onInitialActionHandled}
                onPreviewInline={rust.onPreviewInline}
                onPreviewSafeDelete={rust.onPreviewSafeDelete}
                onInspectSignature={rust.onInspectSignature}
                onPreviewChangeSignature={rust.onPreviewChangeSignature}
                onBusyChange={setRustBusy}
                onPreviewReady={(plan) => {
                  setRustPreview(plan);
                  setRustApplied(null);
                  setRustNotice(null);
                }}
                onError={setRustError}
              />
            ) : null}
            <ActionRow
              id="hub-rust-diagnostics"
              label="Check Rust Diagnostics (cargo / rustc)"
              detail={
                rust?.onCheckDiagnostics
                  ? "Run offline cargo check or rustc diagnostics via RefactorKit."
                  : "Rust diagnostics bridge is not wired in this session."
              }
              available={canRunRustDiagnostics}
              onRun={() => {
                void handleRustDiagnostics();
              }}
            />
            {rustError ? (
              <li role="alert" className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-red-400">
                {rustError}
              </li>
            ) : null}
            {rustNotice ? (
              <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
                <span>{rustNotice}</span>
                {rustApplied?.transactionId && rust?.onRollbackTransaction ? (
                  <Button type="button" size="sm" variant="secondary" disabled={rustBusy} onClick={() => { void handleRustRollback(); }}>
                    Undo / Rollback
                  </Button>
                ) : null}
              </li>
            ) : null}
            {rustPreview ? (
              <li className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{rustPreview.operation} — {rustPreview.status}</span>
                  <span className="rounded border border-[var(--border-default)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--text-secondary)]">
                    {rustPreview.riskLevel} · {rustPreview.evidence}
                  </span>
                </div>
                <p className="text-[var(--text-secondary)]">{rustPreview.summary}</p>
                {rustPreview.affectedFiles.length > 0 ? (
                  <p className="text-[var(--text-secondary)]">
                    Affected files: {rustPreview.affectedFiles.join(", ")}
                  </p>
                ) : null}
                {rustPreview.renderedDiff ? (
                  <pre className="max-h-48 overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2 font-mono text-[11px] leading-snug text-[var(--text-primary)]">
                    {rustPreview.renderedDiff}
                  </pre>
                ) : null}
                <div className="flex items-center justify-end gap-2 border-t border-[var(--border-default)] pt-2">
                  <Button type="button" size="sm" variant="secondary" disabled={rustBusy} onClick={() => { void handleRustDiscard(); }}>
                    Discard
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={
                      rustBusy ||
                      rustPreview.affectedFiles.length === 0 ||
                      (rustPreview.isOverlayPreview
                        ? !rust?.onApplyDraftPreview
                        : !rust?.onApplyPlan)
                    }
                    onClick={() => {
                      void handleRustApply();
                    }}
                  >
                    {rustPreview.isOverlayPreview
                      ? "Apply to Open Editor Buffer(s)"
                      : "Apply Rust Plan"}
                  </Button>
                </div>
              </li>
            ) : null}
            {rustDiagnostics ? (
              <li className="space-y-1 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
                <p className="font-medium">
                  Rust diagnostics ({rustDiagnostics.provider}): {rustDiagnostics.diagnostics.length} item(s)
                </p>
                {rustDiagnostics.diagnostics.slice(0, 20).map((d, idx) => (
                  <p key={idx} className="font-mono text-[11px] text-[var(--text-secondary)]">
                    [{d.severity}] {d.file ? `${d.file}:${(d.line ?? 0) + 1}:${(d.character ?? 0) + 1} ` : ""}{d.message}
                  </p>
                ))}
              </li>
            ) : null}
          </ul>
        );
      },
    },
    {
      id: "python",
      title: "Python",
      badge: pythonCaps
        ? pythonCaps.available
          ? pythonCaps.toolchains.pyrightLangServer
            ? "Python + pyright ready"
            : "Python AST ready"
          : "Toolchain unavailable"
        : python?.onPreviewRename
          ? "Daemon bridge ready"
          : "Not bridged",
      render: () => {
        const pythonDirtyAllowed = Boolean(!python?.fileDirty || python?.onApplyDraftPreview);
        const canRunPythonRename = Boolean(
          python?.onPreviewRename &&
            python.fileIsPythonSource &&
            pythonDirtyAllowed &&
            python.cursorLine !== null &&
            python.cursorColumn !== null &&
            !pythonBusy,
        );
        const canRunPythonFormat = Boolean(
          python?.onPreviewFormat && python.fileIsPythonSource && pythonDirtyAllowed && !pythonBusy,
        );
        const canRunPythonDiagnostics = Boolean(python?.onCheckDiagnostics && !pythonBusy);
        const pythonFormatDetail = !python?.onPreviewFormat
          ? "Open a saved .py or .pyi file to preview ruff formatting."
          : !python.fileIsPythonSource
            ? "Open a saved .py or .pyi file to preview ruff formatting."
            : python.fileDirty
              ? "Save the active Python file before previewing ruff formatting."
              : "Preview ruff formatting diff before managed WAL Apply and Rollback.";
        const pythonRenameDetail = !python?.onPreviewRename
          ? "Python refactoring bridge is not wired in this session."
          : !python.fileIsPythonSource
            ? "Open a saved .py or .pyi file and place the cursor on a symbol."
            : python.fileDirty
              ? "Save the active Python file before previewing a rename."
              : python.cursorLine === null || python.cursorColumn === null
                ? "Place the cursor on a Python symbol in the editor."
                : `Preview pyright rename at Ln ${python.cursorLine + 1}, Col ${python.cursorColumn + 1} (WAL + staged pyright gate on Apply).`;
        return (
          <ul className="space-y-2">
            {pythonCaps ? (
              <li className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                {pythonCaps.available ? (
                  <span>
                    Detected: <code>Python {pythonCaps.toolchains.python ?? "?"}</code>
                    {pythonCaps.toolchains.pyright ? <> · <code>{pythonCaps.toolchains.pyright}</code></> : null}
                    {pythonCaps.toolchains.pyrightLangServer ? <> · <code>pyright-langserver</code></> : null}
                    {pythonCaps.toolchains.ruff ? <> · <code>{pythonCaps.toolchains.ruff}</code></> : null}
                  </span>
                ) : (
                  <span>No Python interpreter was detected by refactorkit-daemon.</span>
                )}
              </li>
            ) : pythonCapsError ? (
              <li role="alert" className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-red-400">
                {pythonCapsError}
              </li>
            ) : null}
            <ActionRow
              id="hub-python-rename"
              label={pythonBusy ? "Running Python Refactoring…" : "Rename Python Symbol (pyright)"}
              detail={pythonRenameDetail}
              available={canRunPythonRename}
              onRun={() => {
                void handlePythonRenamePreview();
              }}
            />
            {python?.onPreviewRename && python.fileIsPythonSource ? (
              <li className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                <label htmlFor={`${titleId}-python-new-name`}>New Python symbol name:</label>
                <input
                  ref={pythonRenameInputRef}
                  id={`${titleId}-python-new-name`}
                  type="text"
                  value={pythonNewName}
                  onChange={(event) => setPythonNewName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && canRunPythonRename) {
                      event.preventDefault();
                      void handlePythonRenamePreview();
                    }
                  }}
                  placeholder="new_identifier"
                  className="min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
                />
              </li>
            ) : null}
            <ActionRow
              id="hub-python-format"
              label="Format Python File (ruff)"
              detail={pythonFormatDetail}
              available={canRunPythonFormat}
              onRun={() => {
                void handlePythonFormatPreview();
              }}
            />
            {python?.onPreviewOrganizeImports ? (
              <ActionRow
                id="hub-python-organize-imports"
                label="Organize Python Imports (ruff / AST preview)"
                shortcut="Alt+Shift+O"
                detail={
                  !python.fileIsPythonSource
                    ? "Open a saved .py or .pyi file to organize Python imports."
                    : python.fileDirty
                      ? "Save the active Python file before organizing imports."
                      : "Preview sorted & unused-pruned Python imports before WAL Apply + staged pyright gate."
                }
                available={Boolean(python.fileIsPythonSource && pythonDirtyAllowed && !pythonBusy)}
                onRun={() => {
                  void handlePythonOrganizeImportsPreview();
                }}
              />
            ) : null}
            {python?.onPreviewExtract ? (
              <li className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[var(--text-primary)]">
                      Extract Python Variable / Function (AST preview)
                    </p>
                    <p>
                      {!python.fileIsPythonSource
                        ? "Open a saved .py file and select a Python expression."
                        : python.fileDirty
                          ? "Save the active Python file before previewing Extract."
                          : !python.selectionRange
                            ? "Select a non-empty expression in the Python editor first."
                            : `Selection Ln ${python.selectionRange.startLine + 1}:${python.selectionRange.startCharacter + 1} – Ln ${python.selectionRange.endLine + 1}:${python.selectionRange.endCharacter + 1} · WAL Apply + Rollback`}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={python.fileIsPythonSource && pythonDirtyAllowed && python.selectionRange && !pythonBusy ? "primary" : "secondary"}
                    disabled={!python.fileIsPythonSource || !pythonDirtyAllowed || !python.selectionRange || pythonBusy}
                    onClick={() => {
                      void handlePythonExtractPreview();
                    }}
                  >
                    Run
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5">
                    <span>Kind:</span>
                    <select
                      value={pythonExtractKind}
                      onChange={(event) =>
                        setPythonExtractKind(event.target.value === "function" ? "function" : "variable")
                      }
                      aria-label="Python extract kind"
                      className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 text-xs text-[var(--text-primary)]"
                    >
                      <option value="variable">Variable</option>
                      <option value="function">Function</option>
                    </select>
                  </label>
                  <label className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span>Name:</span>
                    <input
                      ref={pythonExtractInputRef}
                      type="text"
                      value={pythonExtractName}
                      onChange={(event) => setPythonExtractName(event.target.value)}
                      placeholder="extracted_name (optional)"
                      aria-label="Extracted Python symbol name"
                      className="min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
                    />
                  </label>
                </div>
              </li>
            ) : null}
            {python ? (
              <PolyglotAdvancedActionsSection
                languageTitle="Python"
                supportsCallableSignature={true}
                fileMatches={python.fileIsPythonSource}
                fileDirty={python.fileDirty}
                allowDirtyOverlay={Boolean(python.onApplyDraftPreview)}
                hasCursor={python.cursorLine !== null && python.cursorColumn !== null}
                cursorLine={python.cursorLine}
                cursorColumn={python.cursorColumn}
                busy={pythonBusy}
                initialAction={activeLanguage === "python" ? props.initialAction : null}
                onInitialActionHandled={props.onInitialActionHandled}
                onPreviewInline={python.onPreviewInline}
                onPreviewSafeDelete={python.onPreviewSafeDelete}
                onInspectSignature={python.onInspectSignature}
                onPreviewChangeSignature={python.onPreviewChangeSignature}
                onBusyChange={setPythonBusy}
                onPreviewReady={(plan) => {
                  setPythonPreview(plan);
                  setPythonApplied(null);
                  setPythonNotice(null);
                }}
                onError={setPythonError}
              />
            ) : null}
            <ActionRow
              id="hub-python-diagnostics"
              label="Check Python Type Diagnostics (pyright)"
              detail={
                python?.onCheckDiagnostics
                  ? "Run pyright type diagnostics (or isolated stdlib AST syntax fallback) via RefactorKit."
                  : "Python diagnostics bridge is not wired in this session."
              }
              available={canRunPythonDiagnostics}
              onRun={() => {
                void handlePythonDiagnostics();
              }}
            />
            {pythonError ? (
              <li role="alert" className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-red-400">
                {pythonError}
              </li>
            ) : null}
            {pythonNotice ? (
              <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
                <span>{pythonNotice}</span>
                {pythonApplied?.transactionId && python?.onRollbackTransaction ? (
                  <Button type="button" size="sm" variant="secondary" disabled={pythonBusy} onClick={() => { void handlePythonRollback(); }}>
                    Undo / Rollback
                  </Button>
                ) : null}
              </li>
            ) : null}
            {pythonPreview ? (
              <li className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{pythonPreview.operation} — {pythonPreview.status}</span>
                  <span className="rounded border border-[var(--border-default)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--text-secondary)]">
                    {pythonPreview.riskLevel} · {pythonPreview.evidence}
                  </span>
                </div>
                <p className="text-[var(--text-secondary)]">{pythonPreview.summary}</p>
                {pythonPreview.affectedFiles.length > 0 ? (
                  <p className="text-[var(--text-secondary)]">
                    Affected files: {pythonPreview.affectedFiles.join(", ")}
                  </p>
                ) : null}
                {pythonPreview.renderedDiff ? (
                  <pre className="max-h-48 overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2 font-mono text-[11px] leading-snug text-[var(--text-primary)]">
                    {pythonPreview.renderedDiff}
                  </pre>
                ) : null}
                <div className="flex items-center justify-end gap-2 border-t border-[var(--border-default)] pt-2">
                  <Button type="button" size="sm" variant="secondary" disabled={pythonBusy} onClick={() => { void handlePythonDiscard(); }}>
                    Discard
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={
                      pythonBusy ||
                      pythonPreview.affectedFiles.length === 0 ||
                      (pythonPreview.isOverlayPreview
                        ? !python?.onApplyDraftPreview
                        : !python?.onApplyPlan)
                    }
                    onClick={() => {
                      void handlePythonApply();
                    }}
                  >
                    {pythonPreview.isOverlayPreview
                      ? "Apply to Open Editor Buffer(s)"
                      : "Apply Python Plan"}
                  </Button>
                </div>
              </li>
            ) : null}
            {pythonDiagnostics ? (
              <li className="space-y-1 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
                <p className="font-medium">
                  Python diagnostics ({pythonDiagnostics.provider}{pythonDiagnostics.pyrightVersion ? ` ${pythonDiagnostics.pyrightVersion}` : ""}): {pythonDiagnostics.diagnostics.length} item(s)
                </p>
                {pythonDiagnostics.diagnostics.slice(0, 20).map((d, idx) => (
                  <p key={idx} className="font-mono text-[11px] text-[var(--text-secondary)]">
                    [{d.severity}] {d.file ? `${d.file}:${(d.line ?? 0) + 1}:${(d.character ?? 0) + 1} ` : ""}{d.message}
                  </p>
                ))}
              </li>
            ) : null}
          </ul>
        );
      },
    },
    ...MANAGED_LANGUAGE_META.map((meta): SectionDescriptor => ({
      id: meta.id,
      title: meta.title,
      badge: meta.badge,
      render: () => (
        <ManagedLanguageSection
          meta={meta}
          isActiveLanguage={activeLanguage === meta.id}
          activeFilePath={activeFilePath}
          bridge={managedLanguages?.[meta.id]}
          initialAction={activeLanguage === meta.id ? props.initialAction : null}
          onInitialActionHandled={props.onInitialActionHandled}
        />
      ),
    })),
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
