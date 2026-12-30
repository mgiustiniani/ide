import type {
  JavaWorkspaceSymbolsResponse,
  LanguageRange,
  LanguageWorkspaceSymbolsRequest,
  LanguageWorkspaceSymbolsResult,
  ManagedRefactorLanguageId,
  WorkspaceFileSearchResult,
} from "@ide/contracts";
import type { JavaProjectTextSearchSnapshot } from "../refactorkit-java-project-model/useJavaProjectTextSearchController";

export const searchOrder = { commands: 0, files: 1, symbols: 2, text: 3 };
export const resultLimitPerSource = 50;

export type SearchEverywhereTarget =
  | { kind: "range"; range: LanguageRange }
  | { kind: "point"; line: number; column: number };

export interface WorkbenchSearchEntry {
  id: string;
  category: string;
  label: string;
  detail: string;
  run(signal: AbortSignal): void | Promise<void>;
  isCurrent?(): boolean;
}

export interface SearchSourceResult {
  entries: readonly WorkbenchSearchEntry[];
  notice?: string;
  error?: string;
}

export interface WorkbenchSearchSource {
  name: string;
  order: number;
  search(query: string, generation: number, signal: AbortSignal): Promise<SearchSourceResult>;
}

type OpenFile = (path: string, generation: number, signal: AbortSignal) => Promise<void>;
type Navigate = (path: string, target: SearchEverywhereTarget, generation: number, signal: AbortSignal) => Promise<void>;

export function workspaceFileSource(
  search: (query: string, generation: number) => Promise<WorkspaceFileSearchResult>,
  open: OpenFile,
): WorkbenchSearchSource {
  return {
    name: "Files",
    order: searchOrder.files,
    async search(query, generation) {
      const { files, partial, truncated } = await search(query, generation);
      return {
        entries: files.map(({ path, name }) => ({
          id: `file:${path}`, category: "File", label: name, detail: path,
          run: signal => open(path, generation, signal),
        })),
        notice: partial || truncated ? "File search was partial or reached its workspace limit." : undefined,
      };
    },
  };
}

export function javaSymbolSource(
  search: (query: string, signal?: AbortSignal) => Promise<JavaWorkspaceSymbolsResponse>,
  navigate: Navigate,
): WorkbenchSearchSource {
  return {
    name: "Java symbols",
    order: searchOrder.symbols,
    async search(query, generation, signal) {
      const response = await search(query, signal);
      if (!response.ok) return { entries: [], error: response.error.summary ?? "Java symbol search failed." };
      return {
        entries: response.result.symbols.map(({ path, range, name, containerName }) => ({
          id: JSON.stringify(["java", path, range.start, range.end, name]),
          category: "Java symbol", label: name,
          detail: [containerName, path, `line ${range.start.line + 1}`].filter(Boolean).join(" · "),
          run: signal => navigate(path, { kind: "range", range }, generation, signal),
        })),
        notice: response.result.isTruncated ? "Java symbol search reached its result limit." : undefined,
      };
    },
  };
}

export function projectTextSource(
  search: (query: string, generation: number) => Promise<JavaProjectTextSearchSnapshot | null>,
  navigate: Navigate,
): WorkbenchSearchSource {
  return {
    name: "Project text",
    order: searchOrder.text,
    async search(query, generation) {
      const result = await search(query, generation);
      if (!result) return { entries: [], error: "The search result became stale." };
      return {
        entries: result.matches.map(({ path, line, column, snippet }) => ({
          id: `text:${path}:${line}:${column}`, category: "Project text", label: snippet,
          detail: `${path} · line ${line}`,
          run: signal => navigate(path, { kind: "point", line, column }, generation, signal),
        })),
        notice: result.truncated ? "Project text search reached its result limit." : undefined,
        error: result.error ?? undefined,
      };
    },
  };
}

export function managedLanguageSymbolSource(
  languageId: ManagedRefactorLanguageId,
  displayName: string,
  querySymbols: (
    request: LanguageWorkspaceSymbolsRequest,
  ) => Promise<LanguageWorkspaceSymbolsResult>,
  navigate: Navigate,
): WorkbenchSearchSource {
  return {
    name: `${displayName} symbols`,
    order: searchOrder.symbols,
    async search(query, generation, signal) {
      const trimmed = query.trim();
      if (!trimmed) return { entries: [] };
      try {
        const result = await querySymbols({ languageId, query: trimmed });
        if (signal.aborted) return { entries: [] };
        const limited = result.symbols.slice(0, resultLimitPerSource);
        return {
          entries: limited.map((sym, index) => {
            const range: LanguageRange = {
              start: { line: Math.max(0, sym.line), character: Math.max(0, sym.character) },
              end: { line: Math.max(0, sym.endLine), character: Math.max(0, sym.endCharacter) },
            };
            return {
              id: JSON.stringify([
                "managed-symbol",
                languageId,
                sym.file,
                sym.line,
                sym.character,
                sym.name,
                index,
              ]),
              category: `${displayName} symbol`,
              label: sym.name,
              detail: [sym.kind, sym.containerName, sym.file, `line ${sym.line + 1}`]
                .filter(Boolean)
                .join(" · "),
              run: (runSignal) => navigate(sym.file, { kind: "range", range }, generation, runSignal),
            };
          }),
          notice:
            result.symbols.length > resultLimitPerSource
              ? `${displayName} symbol search reached its result limit.`
              : undefined,
        };
      } catch (error) {
        if (signal.aborted) return { entries: [] };
        const message =
          error instanceof Error
            ? error.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
            : `${displayName} workspace symbol search failed.`;
        return { entries: [], error: message };
      }
    },
  };
}
