import type {
  LanguageCodeActionsRequest,
  LanguageCodeActionsResult,
  LanguageCodeActionTextEdit,
  LanguageCompletionItem,
  LanguageCompletionResult,
  LanguageDiagnosticContextItem,
  LanguageDocumentSymbolRange,
  LanguageHoverResult,
  LanguageSignatureHelpResult,
  ManagedRefactorLanguageId,
} from "@ide/contracts";
import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import type { JavaWorkspaceDocumentChange } from "./Editor";

export interface ManagedLanguageEditorAssist {
  readonly languageId: ManagedRefactorLanguageId;
  readonly workspaceId: string;
  readonly workspaceGeneration: number;
  hover(request: {
    readonly file: string;
    readonly line: number;
    readonly character: number;
    readonly unsavedContent: string;
  }): Promise<LanguageHoverResult>;
  completion(request: {
    readonly file: string;
    readonly line: number;
    readonly character: number;
    readonly triggerCharacter?: string;
    readonly unsavedContent: string;
  }): Promise<LanguageCompletionResult>;
  signatureHelp(request: {
    readonly file: string;
    readonly line: number;
    readonly character: number;
    readonly triggerCharacter?: string;
    readonly unsavedContent: string;
  }): Promise<LanguageSignatureHelpResult>;
  codeActions(
    request: Omit<LanguageCodeActionsRequest, "languageId" | "unsavedOverlays"> & {
      readonly unsavedContent: string;
    },
  ): Promise<LanguageCodeActionsResult>;
  /** Reads an open companion workspace tab's current text, or null if not open. */
  readOpenDocument?(filePath: string): string | null;
}

let nextCodeActionCommandSeq = 0;

function sameAssistScope(
  current: ManagedLanguageEditorAssist | undefined,
  expected: ManagedLanguageEditorAssist,
): boolean {
  return Boolean(
    current &&
      current.languageId === expected.languageId &&
      current.workspaceId === expected.workspaceId &&
      current.workspaceGeneration === expected.workspaceGeneration,
  );
}

function toMonacoRange(
  model: Monaco.editor.ITextModel,
  range: LanguageDocumentSymbolRange,
): Monaco.IRange | undefined {
  const { startLine, startCharacter, endLine, endCharacter } = range;
  if (
    !Number.isInteger(startLine) ||
    !Number.isInteger(startCharacter) ||
    !Number.isInteger(endLine) ||
    !Number.isInteger(endCharacter) ||
    startLine < 0 ||
    startCharacter < 0 ||
    endLine < startLine ||
    (endLine === startLine && endCharacter < startCharacter)
  ) {
    return undefined;
  }
  const lineCount = model.getLineCount();
  if (startLine + 1 > lineCount || endLine + 1 > lineCount) return undefined;
  const maxStartCol = model.getLineMaxColumn(startLine + 1);
  const maxEndCol = model.getLineMaxColumn(endLine + 1);
  if (startCharacter + 1 > maxStartCol || endCharacter + 1 > maxEndCol) return undefined;
  return {
    startLineNumber: startLine + 1,
    startColumn: startCharacter + 1,
    endLineNumber: endLine + 1,
    endColumn: endCharacter + 1,
  };
}

function comparePoints(
  aLine: number,
  aCol: number,
  bLine: number,
  bCol: number,
): number {
  return aLine - bLine || aCol - bCol;
}

function rangesOverlap(left: Monaco.IRange, right: Monaco.IRange): boolean {
  const leftEmpty =
    left.startLineNumber === left.endLineNumber && left.startColumn === left.endColumn;
  const rightEmpty =
    right.startLineNumber === right.endLineNumber && right.startColumn === right.endColumn;
  if (leftEmpty && rightEmpty) {
    return (
      left.startLineNumber === right.startLineNumber &&
      left.startColumn === right.startColumn
    );
  }
  if (leftEmpty) {
    return (
      comparePoints(
        right.startLineNumber,
        right.startColumn,
        left.startLineNumber,
        left.startColumn,
      ) < 0 &&
      comparePoints(
        left.startLineNumber,
        left.startColumn,
        right.endLineNumber,
        right.endColumn,
      ) < 0
    );
  }
  if (rightEmpty) {
    return (
      comparePoints(
        left.startLineNumber,
        left.startColumn,
        right.startLineNumber,
        right.startColumn,
      ) < 0 &&
      comparePoints(
        right.startLineNumber,
        right.startColumn,
        left.endLineNumber,
        left.endColumn,
      ) < 0
    );
  }
  return (
    comparePoints(
      left.startLineNumber,
      left.startColumn,
      right.endLineNumber,
      right.endColumn,
    ) < 0 &&
    comparePoints(
      right.startLineNumber,
      right.startColumn,
      left.endLineNumber,
      left.endColumn,
    ) < 0
  );
}

function mapCompletionKind(
  api: typeof Monaco,
  kind: LanguageCompletionItem["kind"],
): Monaco.languages.CompletionItemKind {
  switch (kind.toLowerCase()) {
    case "method":
      return api.languages.CompletionItemKind.Method;
    case "function":
      return api.languages.CompletionItemKind.Function;
    case "constructor":
      return api.languages.CompletionItemKind.Constructor;
    case "field":
      return api.languages.CompletionItemKind.Field;
    case "variable":
      return api.languages.CompletionItemKind.Variable;
    case "class":
      return api.languages.CompletionItemKind.Class;
    case "struct":
      return api.languages.CompletionItemKind.Struct;
    case "interface":
      return api.languages.CompletionItemKind.Interface;
    case "module":
      return api.languages.CompletionItemKind.Module;
    case "property":
      return api.languages.CompletionItemKind.Property;
    case "event":
      return api.languages.CompletionItemKind.Event;
    case "operator":
      return api.languages.CompletionItemKind.Operator;
    case "unit":
      return api.languages.CompletionItemKind.Unit;
    case "value":
      return api.languages.CompletionItemKind.Value;
    case "constant":
      return api.languages.CompletionItemKind.Constant;
    case "enum":
      return api.languages.CompletionItemKind.Enum;
    case "enum-member":
    case "enummember":
      return api.languages.CompletionItemKind.EnumMember;
    case "keyword":
      return api.languages.CompletionItemKind.Keyword;
    case "snippet":
      return api.languages.CompletionItemKind.Snippet;
    case "file":
      return api.languages.CompletionItemKind.File;
    case "reference":
      return api.languages.CompletionItemKind.Reference;
    case "folder":
      return api.languages.CompletionItemKind.Folder;
    case "type-parameter":
    case "typeparameter":
      return api.languages.CompletionItemKind.TypeParameter;
    default:
      return api.languages.CompletionItemKind.Text;
  }
}

function markerSeverityToString(severity: number): string {
  if (severity >= 8) return "error";
  if (severity >= 4) return "warning";
  if (severity >= 2) return "information";
  return "hint";
}

/**
 * Applies zero-based UTF-16 LSP text edits to an in-memory document string,
 * rejecting out-of-bounds or overlapping edits cleanly.
 */
export function applyTextEditsToDocumentString(
  source: string,
  edits: readonly LanguageCodeActionTextEdit[],
): string | null {
  if (edits.length === 0) return null;
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lineStarts: number[] = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === "\n") {
      lineStarts.push(i + 1);
    }
  }
  const lineEndOffset = (lineIndex: number): number => {
    if (lineIndex + 1 < lineStarts.length) {
      const nextStart = lineStarts[lineIndex + 1]!;
      return nextStart >= 2 && source[nextStart - 2] === "\r" ? nextStart - 2 : nextStart - 1;
    }
    return source.length;
  };
  const toOffset = (line: number, character: number): number | null => {
    if (
      !Number.isInteger(line) ||
      !Number.isInteger(character) ||
      line < 0 ||
      character < 0 ||
      line >= lineStarts.length
    ) {
      return null;
    }
    const start = lineStarts[line]!;
    const end = lineEndOffset(line);
    if (start + character > end) return null;
    return start + character;
  };

  const resolved: { start: number; end: number; text: string }[] = [];
  for (const edit of edits) {
    const start = toOffset(edit.startLine, edit.startCharacter);
    const end = toOffset(edit.endLine, edit.endCharacter);
    if (start === null || end === null || end < start || typeof edit.newText !== "string") {
      return null;
    }
    resolved.push({
      start,
      end,
      text: edit.newText.replace(/\r\n|\r|\n/g, eol),
    });
  }
  resolved.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < resolved.length; i += 1) {
    const prev = resolved[i - 1]!;
    const cur = resolved[i]!;
    if (cur.start < prev.end) return null;
  }

  let updated = source;
  for (let i = resolved.length - 1; i >= 0; i -= 1) {
    const r = resolved[i]!;
    updated = `${updated.slice(0, r.start)}${r.text}${updated.slice(r.end)}`;
  }
  return updated;
}

interface StoredManagedCodeAction {
  readonly assist: ManagedLanguageEditorAssist;
  readonly version: number;
  readonly activeText: string;
  readonly activeEdits: readonly Monaco.editor.IIdentifiedSingleEditOperation[];
  readonly companionChanges: readonly JavaWorkspaceDocumentChange[];
}

export function registerManagedLanguageAssistProviders(options: {
  api: typeof Monaco;
  editor: Monaco.editor.IStandaloneCodeEditor;
  model: Monaco.editor.ITextModel;
  filePath: string;
  monacoLanguage: string;
  getAssist(): ManagedLanguageEditorAssist | undefined;
  onWorkspaceDocumentChanges?: (changes: readonly JavaWorkspaceDocumentChange[]) => boolean;
}): Monaco.IDisposable {
  const {
    api,
    editor,
    model,
    filePath,
    monacoLanguage,
    getAssist,
    onWorkspaceDocumentChanges,
  } = options;
  let disposed = false;

  const isModelActive = (candidate: Monaco.editor.ITextModel): boolean =>
    !disposed &&
    candidate === model &&
    !model.isDisposed() &&
    editor.getModel() === model;

  const hoverProvider = api.languages.registerHoverProvider(monacoLanguage, {
    async provideHover(candidate, position, token) {
      const assist = getAssist();
      if (!assist || !isModelActive(candidate) || token.isCancellationRequested) {
        return null;
      }
      const version = model.getVersionId();
      const unsavedContent = model.getValue();
      try {
        const res = await assist.hover({
          file: filePath,
          line: position.lineNumber - 1,
          character: position.column - 1,
          unsavedContent,
        });
        if (
          !isModelActive(candidate) ||
          token.isCancellationRequested ||
          model.getVersionId() !== version ||
          !sameAssistScope(getAssist(), assist) ||
          !res.hover ||
          !res.hover.markdown.trim()
        ) {
          return null;
        }
        const mappedRange = res.hover.range ? toMonacoRange(model, res.hover.range) : undefined;
        return {
          ...(mappedRange ? { range: mappedRange } : {}),
          contents: [
            {
              value: res.hover.markdown,
              isTrusted: false,
              supportHtml: false,
            },
          ],
        };
      } catch {
        return null;
      }
    },
  });

  const completionProvider = api.languages.registerCompletionItemProvider(monacoLanguage, {
    triggerCharacters: [".", ":", ">", "/"],
    async provideCompletionItems(candidate, position, context, token) {
      const assist = getAssist();
      if (!assist || !isModelActive(candidate) || token.isCancellationRequested) {
        return { suggestions: [] };
      }
      const version = model.getVersionId();
      const unsavedContent = model.getValue();
      try {
        const res = await assist.completion({
          file: filePath,
          line: position.lineNumber - 1,
          character: position.column - 1,
          ...(context.triggerCharacter ? { triggerCharacter: context.triggerCharacter } : {}),
          unsavedContent,
        });
        if (
          !isModelActive(candidate) ||
          token.isCancellationRequested ||
          model.getVersionId() !== version ||
          !sameAssistScope(getAssist(), assist)
        ) {
          return { suggestions: [] };
        }
        const word = model.getWordUntilPosition(position);
        const fallbackRange: Monaco.IRange = {
          startLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endLineNumber: position.lineNumber,
          endColumn: word.endColumn,
        };
        return {
          incomplete: res.isIncomplete,
          suggestions: res.items.map((item) => {
            const candidateRange = item.replaceRange
              ? toMonacoRange(model, item.replaceRange)
              : undefined;
            const validSameLineRange =
              candidateRange &&
              candidateRange.startLineNumber === position.lineNumber &&
              candidateRange.endLineNumber === position.lineNumber &&
              position.column >= candidateRange.startColumn &&
              position.column <= candidateRange.endColumn
                ? candidateRange
                : fallbackRange;
            return {
              label: item.label,
              kind: mapCompletionKind(api, item.kind),
              insertText: item.insertText || item.label,
              range: validSameLineRange,
              ...(item.detail ? { detail: item.detail } : {}),
              ...(item.documentation
                ? {
                    documentation: {
                      value: item.documentation,
                      isTrusted: false,
                      supportHtml: false,
                    },
                  }
                : {}),
              ...(item.filterText ? { filterText: item.filterText } : {}),
              ...(item.sortText ? { sortText: item.sortText } : {}),
            };
          }),
        };
      } catch {
        return { suggestions: [] };
      }
    },
  });

  const signatureHelpProvider = api.languages.registerSignatureHelpProvider(monacoLanguage, {
    signatureHelpTriggerCharacters: ["(", ",", "<"],
    signatureHelpRetriggerCharacters: [",", " "],
    async provideSignatureHelp(candidate, position, token, context) {
      const assist = getAssist();
      if (!assist || !isModelActive(candidate) || token.isCancellationRequested) {
        return null;
      }
      const version = model.getVersionId();
      const unsavedContent = model.getValue();
      try {
        const res = await assist.signatureHelp({
          file: filePath,
          line: position.lineNumber - 1,
          character: position.column - 1,
          ...(context.triggerCharacter ? { triggerCharacter: context.triggerCharacter } : {}),
          unsavedContent,
        });
        if (
          !isModelActive(candidate) ||
          token.isCancellationRequested ||
          model.getVersionId() !== version ||
          !sameAssistScope(getAssist(), assist) ||
          !res.signatureHelp ||
          res.signatureHelp.signatures.length === 0
        ) {
          return null;
        }
        return {
          value: {
            activeSignature: Math.max(0, res.signatureHelp.activeSignature),
            activeParameter: Math.max(0, res.signatureHelp.activeParameter),
            signatures: res.signatureHelp.signatures.map((sig) => ({
              label: sig.label,
              ...(sig.documentation
                ? {
                    documentation: {
                      value: sig.documentation,
                      isTrusted: false,
                      supportHtml: false,
                    },
                  }
                : {}),
              parameters: sig.parameters.map((param) => ({
                label: param.label,
                ...(param.documentation
                  ? {
                      documentation: {
                        value: param.documentation,
                        isTrusted: false,
                        supportHtml: false,
                      },
                    }
                  : {}),
              })),
            })),
          },
          dispose() {},
        };
      } catch {
        return null;
      }
    },
  });

  const commandId = `ide.managedLanguage.applyCodeAction.${++nextCodeActionCommandSeq}`;
  let nextStoredKey = 0;
  const storedActions = new Map<number, StoredManagedCodeAction>();

  const commandRegistration = api.editor.registerCommand(
    commandId,
    (_accessor, rawKey: unknown) => {
      if (typeof rawKey !== "number") return;
      const stored = storedActions.get(rawKey);
      storedActions.delete(rawKey);
      if (!stored) return;
      if (
        !isModelActive(model) ||
        editor.getRawOptions().readOnly ||
        !sameAssistScope(getAssist(), stored.assist) ||
        model.getVersionId() !== stored.version ||
        model.getValue() !== stored.activeText
      ) {
        return;
      }
      if (stored.companionChanges.length > 0) {
        if (!onWorkspaceDocumentChanges) return;
        const companionsCurrent = stored.companionChanges.every(
          (change) => stored.assist.readOpenDocument?.(change.filePath) === change.before,
        );
        if (!companionsCurrent) return;
        if (!onWorkspaceDocumentChanges(stored.companionChanges)) return;
      }
      if (stored.activeEdits.length > 0) {
        editor.pushUndoStop();
        editor.executeEdits("refactorkit-managed-code-action", [...stored.activeEdits]);
        editor.pushUndoStop();
      }
    },
  );

  const codeActionProvider = api.languages.registerCodeActionProvider(
    monacoLanguage,
    {
      async provideCodeActions(candidate, range, context, token) {
        const empty = { actions: [], dispose() {} };
        const assist = getAssist();
        if (
          !assist ||
          !isModelActive(candidate) ||
          editor.getRawOptions().readOnly ||
          token.isCancellationRequested
        ) {
          return empty;
        }
        const version = model.getVersionId();
        const activeText = model.getValue();
        const diagnostics: LanguageDiagnosticContextItem[] = context.markers
          .slice(0, 32)
          .map((marker) => ({
            message: marker.message,
            severity: markerSeverityToString(marker.severity),
            code:
              typeof marker.code === "string"
                ? marker.code
                : marker.code?.value ?? null,
            startLine: Math.max(0, marker.startLineNumber - 1),
            startCharacter: Math.max(0, marker.startColumn - 1),
            endLine: Math.max(0, marker.endLineNumber - 1),
            endCharacter: Math.max(0, marker.endColumn - 1),
          }));

        try {
          const res = await assist.codeActions({
            file: filePath,
            startLine: Math.max(0, range.startLineNumber - 1),
            startCharacter: Math.max(0, range.startColumn - 1),
            endLine: Math.max(0, range.endLineNumber - 1),
            endCharacter: Math.max(0, range.endColumn - 1),
            diagnostics,
            unsavedContent: activeText,
          });
          if (
            !isModelActive(candidate) ||
            editor.getRawOptions().readOnly ||
            token.isCancellationRequested ||
            model.getVersionId() !== version ||
            !sameAssistScope(getAssist(), assist)
          ) {
            return empty;
          }

          const onlyFilter = context.only?.trim();
          const actions: Monaco.languages.CodeAction[] = [];

          for (const item of res.actions) {
            const actionKind = item.kind ?? "quickfix";
            if (
              onlyFilter &&
              actionKind !== onlyFilter &&
              !actionKind.startsWith(`${onlyFilter}.`)
            ) {
              continue;
            }
            const editsByFile = new Map<string, LanguageCodeActionTextEdit[]>();
            for (const fe of item.edits) {
              const bucket = editsByFile.get(fe.file) ?? [];
              bucket.push(...fe.textEdits);
              editsByFile.set(fe.file, bucket);
            }
            if (editsByFile.size === 0) continue;

            let valid = true;
            const activeEdits: Monaco.editor.IIdentifiedSingleEditOperation[] = [];
            const companionChanges: JavaWorkspaceDocumentChange[] = [];

            for (const [targetFile, fileEdits] of editsByFile.entries()) {
              if (fileEdits.length === 0) continue;
              if (targetFile === filePath) {
                for (const te of fileEdits) {
                  const mapped = toMonacoRange(model, {
                    startLine: te.startLine,
                    startCharacter: te.startCharacter,
                    endLine: te.endLine,
                    endCharacter: te.endCharacter,
                  });
                  if (
                    !mapped ||
                    activeEdits.some((prev) => rangesOverlap(prev.range, mapped))
                  ) {
                    valid = false;
                    break;
                  }
                  activeEdits.push({ range: mapped, text: te.newText });
                }
                if (!valid) break;
              } else {
                const before = assist.readOpenDocument?.(targetFile) ?? null;
                if (before === null || !onWorkspaceDocumentChanges) {
                  valid = false;
                  break;
                }
                const after = applyTextEditsToDocumentString(before, fileEdits);
                if (after === null || after === before) {
                  valid = false;
                  break;
                }
                companionChanges.push({
                  filePath: targetFile,
                  before,
                  after,
                });
              }
            }

            if (!valid || (activeEdits.length === 0 && companionChanges.length === 0)) {
              continue;
            }

            const key = ++nextStoredKey;
            storedActions.set(key, {
              assist,
              version,
              activeText,
              activeEdits,
              companionChanges,
            });
            if (storedActions.size > 64) {
              const oldest = storedActions.keys().next();
              if (!oldest.done) storedActions.delete(oldest.value);
            }

            actions.push({
              title: item.title,
              kind: actionKind,
              isPreferred: item.isPreferred,
              command: {
                id: commandId,
                title: item.title,
                arguments: [key],
              },
            });
          }

          return {
            actions,
            dispose() {},
          };
        } catch {
          return empty;
        }
      },
    },
    {
      providedCodeActionKinds: ["quickfix", "refactor", "source.organizeImports"],
    },
  );

  return {
    dispose() {
      disposed = true;
      hoverProvider.dispose();
      completionProvider.dispose();
      signatureHelpProvider.dispose();
      codeActionProvider.dispose();
      commandRegistration.dispose();
      storedActions.clear();
    },
  };
}
