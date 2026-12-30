import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  LanguageDiagnostic,
  LanguageDiagnosticSeverity,
  LanguageDiagnosticsResult,
  ManagedRefactorLanguageId,
} from "@ide/contracts";
import type { ProblemItem } from "@ide/ui";

export function managedLanguageForFile(
  filePath: string | null | undefined,
): ManagedRefactorLanguageId | null {
  if (!filePath) return null;
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".rs")) return "rust";
  if (lower.endsWith(".py") || lower.endsWith(".pyi")) return "python";
  if (lower.endsWith(".m") || lower.endsWith(".mm")) return "objc";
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
    return "cpp";
  }
  if (lower.endsWith(".go")) return "go";
  if (lower.endsWith(".scala") || lower.endsWith(".sc")) return "scala";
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
  return null;
}

export function managedLanguageDisplayName(languageId: ManagedRefactorLanguageId): string {
  switch (languageId) {
    case "rust":
      return "Rust";
    case "python":
      return "Python";
    case "cpp":
      return "C/C++";
    case "objc":
      return "Objective-C";
    case "go":
      return "Go";
    case "scala":
      return "Scala";
    case "swift":
      return "Swift";
    case "groovy":
      return "Groovy";
    case "csharp":
      return "C#";
    case "clojure":
      return "Clojure";
    case "typescript":
      return "TypeScript / JS";
    case "html":
      return "HTML / Vue / Svelte";
    case "css":
      return "CSS";
    case "yaml":
      return "YAML";
    case "properties":
      return "Properties";
  }
}

export function supportsManagedFormat(languageId: ManagedRefactorLanguageId): boolean {
  return (
    languageId === "rust" ||
    languageId === "python" ||
    languageId === "cpp" ||
    languageId === "objc" ||
    languageId === "go" ||
    languageId === "html" ||
    languageId === "css" ||
    languageId === "yaml" ||
    languageId === "properties"
  );
}

export function supportsManagedRename(_languageId: ManagedRefactorLanguageId): boolean {
  return true;
}

function normalizeSeverity(raw: string): LanguageDiagnosticSeverity {
  const lower = raw.toLowerCase();
  if (lower.includes("warn")) return "warning";
  if (lower.includes("hint")) return "hint";
  if (lower.includes("info") || lower.includes("note")) return "information";
  return "error";
}

interface StoredFileDiagnostics {
  readonly filePath: string;
  readonly provider: string;
  readonly languageId: ManagedRefactorLanguageId;
  readonly diagnostics: readonly LanguageDiagnostic[];
}

export interface UseMultiLanguageDiagnosticsControllerOptions {
  checkDiagnostics?: (
    languageId: ManagedRefactorLanguageId,
    file?: string,
    standard?: string,
  ) => Promise<LanguageDiagnosticsResult>;
  workspaceId: string | null;
  workspaceGeneration: number;
  getWorkspaceContext: () => {
    workspaceId: string | null;
    generation: number;
    isSwitching: boolean;
    isMetadataLoading: boolean;
  };
}

export function useMultiLanguageDiagnosticsController({
  checkDiagnostics,
  workspaceId,
  workspaceGeneration,
  getWorkspaceContext,
}: UseMultiLanguageDiagnosticsControllerOptions) {
  const [byFile, setByFile] = useState<Record<string, StoredFileDiagnostics>>({});
  const [isChecking, setIsChecking] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    requestSeqRef.current += 1;
    setByFile({});
    setIsChecking(false);
    setLastError(null);
  }, [workspaceId, workspaceGeneration]);

  const publishResult = useCallback(
    (
      requestedFile: string | undefined,
      languageId: ManagedRefactorLanguageId,
      result: LanguageDiagnosticsResult,
    ) => {
      const grouped = new Map<string, LanguageDiagnostic[]>();
      if (requestedFile) {
        grouped.set(requestedFile, []);
      }
      for (const item of result.diagnostics) {
        const targetPath = item.file || requestedFile;
        if (!targetPath) continue;
        const startLine = Math.max(0, item.line ?? 0);
        const startChar = Math.max(0, item.character ?? 0);
        const endLine = Math.max(startLine, item.endLine ?? startLine);
        const endChar =
          endLine === startLine
            ? Math.max(startChar + 1, item.endCharacter ?? startChar + 1)
            : Math.max(0, item.endCharacter ?? 0);
        const diag: LanguageDiagnostic = {
          range: {
            start: { line: startLine, character: startChar },
            end: { line: endLine, character: endChar },
          },
          severity: normalizeSeverity(item.severity),
          message: item.message,
          ...(item.code ? { code: item.code } : {}),
          source: result.provider,
        };
        const list = grouped.get(targetPath) ?? [];
        list.push(diag);
        grouped.set(targetPath, list);
      }
      setByFile((prev) => {
        const next = { ...prev };
        for (const [path, diagnostics] of grouped.entries()) {
          if (diagnostics.length === 0) {
            delete next[path];
          } else {
            next[path] = {
              filePath: path,
              provider: result.provider,
              languageId,
              diagnostics,
            };
          }
        }
        return next;
      });
    },
    [],
  );

  const checkFile = useCallback(
    async (
      languageId: ManagedRefactorLanguageId,
      filePath?: string,
      standard?: string,
    ): Promise<LanguageDiagnosticsResult> => {
      if (!checkDiagnostics) {
        throw new Error("Multi-language RefactorKit diagnostics bridge is unavailable.");
      }
      const started = getWorkspaceContext();
      if (!started.workspaceId || started.isSwitching || started.isMetadataLoading) {
        throw new Error("No active workspace is ready for diagnostics.");
      }
      const seq = ++requestSeqRef.current;
      setIsChecking(true);
      setLastError(null);
      try {
        const result = await checkDiagnostics(languageId, filePath, standard);
        const now = getWorkspaceContext();
        if (
          now.workspaceId === started.workspaceId &&
          now.generation === started.generation &&
          !now.isSwitching
        ) {
          publishResult(filePath, languageId, result);
        }
        return result;
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
            : "Diagnostics check failed.";
        setLastError(message);
        throw error;
      } finally {
        if (requestSeqRef.current === seq) {
          setIsChecking(false);
        }
      }
    },
    [checkDiagnostics, getWorkspaceContext, publishResult],
  );

  const clearFile = useCallback((filePath: string) => {
    setByFile((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, filePath)) return prev;
      const next = { ...prev };
      delete next[filePath];
      return next;
    });
  }, []);

  const diagnosticsForFile = useCallback(
    (filePath: string | null | undefined): readonly LanguageDiagnostic[] => {
      if (!filePath) return [];
      return byFile[filePath]?.diagnostics ?? [];
    },
    [byFile],
  );

  const problemItems = useMemo<readonly ProblemItem[]>(() => {
    const items: ProblemItem[] = [];
    for (const entry of Object.values(byFile)) {
      entry.diagnostics.forEach((diag, idx) => {
        items.push({
          id: `refactorkit-${entry.languageId}:${entry.filePath}:${idx}:${diag.range.start.line}:${diag.range.start.character}`,
          provider: `${managedLanguageDisplayName(entry.languageId)} (${entry.provider})`,
          filePath: entry.filePath,
          severity: diag.severity === "information" || diag.severity === "hint" ? "info" : diag.severity,
          range: diag.range,
          message: diag.message,
          ...(diag.code !== undefined ? { code: diag.code } : {}),
          source: entry.provider,
        });
      });
    }
    return items;
  }, [byFile]);

  return {
    isChecking,
    lastError,
    checkFile,
    clearFile,
    diagnosticsForFile,
    problemItems,
  };
}
