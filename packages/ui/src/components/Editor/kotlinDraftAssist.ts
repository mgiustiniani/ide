import type { KotlinCompletionSymbolKind, KotlinDraftQuery, KotlinDraftResult, KotlinParameterHintLines, LanguageRange } from "@ide/contracts";
import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import type { CommandPaletteCommand } from "../CommandPalette";

export type KotlinEditorReviewCommand = Pick<CommandPaletteCommand, "id" | "label"> & {
  requiresSelection?: boolean;
};

interface KotlinEditAuthority {
  isCurrent(): boolean;
  verifySavedInputs(isCurrent: () => boolean): Promise<boolean>;
}

type KotlinEditorDraftResult =
  | Exclude<KotlinDraftResult, { kind: "quickFix" | "format" | "organizeImports" }>
  | (Extract<KotlinDraftResult, { kind: "quickFix" | "format" | "organizeImports" }> & KotlinEditAuthority);

export type KotlinDraftAssist = (
  request: KotlinDraftQuery,
  signal: AbortSignal,
) => Promise<KotlinEditorDraftResult | null>;

let nextQuickFixCommand = 0;
type FormatLines = { startLine: number; endLine: number };
const kotlinTokenTypes = ["class", "interface", "enum", "annotation", "function", "method",
  "property", "parameter", "variable", "typeParameter", "type"];
const kotlinTokenKinds = new Map([
  ["class", "class"], ["object", "class"], ["interface", "interface"], ["enum", "enum"],
  ["annotation", "annotation"], ["function", "function"], ["method", "method"], ["property", "property"],
  ["field", "property"], ["constant", "property"], ["parameter", "parameter"], ["variable", "variable"],
  ["type_parameter", "typeParameter"], ["type_alias", "type"],
]);

const kotlinCompletionKinds = {
  function: "Function", method: "Method", constructor: "Constructor", class: "Class", object: "Class",
  interface: "Interface", enum: "Enum", annotation: "Class", property: "Property", field: "Field",
  parameter: "Variable", variable: "Variable", constant: "Constant", type_alias: "Reference",
} as const satisfies Record<KotlinCompletionSymbolKind, keyof typeof Monaco.languages.CompletionItemKind>;

function selectedFormatLines(selections: readonly Monaco.Selection[]): FormatLines[] {
  const ranges = selections.filter(selection => !selection.isEmpty()).map(selection => ({
    startLine: selection.startLineNumber - 1,
    endLine: selection.endColumn === 1 && selection.endLineNumber > selection.startLineNumber
      ? selection.endLineNumber - 2
      : selection.endLineNumber - 1,
  })).sort((a, b) => a.startLine - b.startLine);
  const merged: FormatLines[] = [];
  for (const range of ranges) {
    const previous = merged.at(-1);
    if (previous && range.startLine <= previous.endLine) {
      previous.endLine = Math.max(previous.endLine, range.endLine);
    } else {
      merged.push(range);
    }
  }
  return merged;
}

function editorRange(model: Monaco.editor.ITextModel, range: LanguageRange): Monaco.IRange | undefined {
  const valid = ({ line, character }: LanguageRange["start"]) =>
    Number.isInteger(line) && line >= 0 && line < model.getLineCount() &&
    Number.isInteger(character) && character >= 0 && character < model.getLineMaxColumn(line + 1);
  if (!valid(range.start) || !valid(range.end)) return;
  if (range.end.line < range.start.line ||
      (range.end.line === range.start.line && range.end.character < range.start.character)) return;
  return {
    startLineNumber: range.start.line + 1,
    startColumn: range.start.character + 1,
    endLineNumber: range.end.line + 1,
    endColumn: range.end.character + 1,
  };
}

function kotlinOutlineTokens(
  model: Monaco.editor.ITextModel,
  outline: Extract<KotlinDraftResult, { kind: "documentSymbols" }>,
): Uint32Array {
  const tokens = new Map<string, { line: number; start: number; end: number; kind: number; declaration: boolean } | null>();
  const occurrences = [
    ...outline.symbols.map(symbol => ({ ...symbol, declaration: true })),
    ...(outline.references ?? []).map(symbol => ({ ...symbol, declaration: false })),
  ];
  for (const symbol of occurrences) {
    const type = kotlinTokenKinds.get(symbol.kind);
    const kind = type === undefined ? -1 : kotlinTokenTypes.indexOf(type);
    const range = editorRange(model, symbol.range);
    if (kind < 0 || !range || range.startLineNumber !== range.endLineNumber) continue;
    const { line, character: start } = symbol.range.start;
    const end = symbol.range.end.character;
    const name = model.getLineContent(line + 1).slice(start, end);
    if (!name || (name !== symbol.name && name !== `\`${symbol.name}\``)) continue;
    const key = `${line}:${start}:${end}`;
    const previous = tokens.get(key);
    tokens.set(key, previous === null || (previous !== undefined && previous.kind !== kind)
      ? null : { line, start, end, kind, declaration: previous?.declaration === true || symbol.declaration });
  }
  const data: number[] = [];
  let previousLine = 0;
  let previousStart = 0;
  let previousEnd = 0;
  const sorted = [...tokens.values()].filter(token => token !== null)
    .sort((a, b) => a.line - b.line || a.start - b.start);
  for (const token of sorted) {
    if (token.line === previousLine && token.start < previousEnd) continue;
    data.push(token.line - previousLine, token.line === previousLine ? token.start - previousStart : token.start,
      token.end - token.start, token.kind, token.declaration ? 1 : 0);
    previousLine = token.line;
    previousStart = token.start;
    previousEnd = token.end;
  }
  return new Uint32Array(data);
}

export function registerKotlinDraftProviders(options: {
  api: typeof Monaco;
  editor: Monaco.editor.IStandaloneCodeEditor;
  model: Monaco.editor.ITextModel;
  path: string;
  getAssist(): KotlinDraftAssist | undefined;
  formatting?: boolean;
  selectionFormatting?: boolean;
  organizeImports?: boolean;
  quickFix?: boolean;
  semanticHighlighting?: boolean;
  parameterHintLines?: boolean;
  reviewCommands?: readonly KotlinEditorReviewCommand[];
  onCommandsChange?(path: string, commands: readonly CommandPaletteCommand[]): void;
}): Monaco.IDisposable & {
  setInlayHintVisibility(showArguments: boolean, showTypes: boolean): void;
} {
  const { api, editor, model, path, getAssist } = options;
  const pending = new Set<AbortController>();
  const pendingAtCursor = new Map<KotlinDraftQuery["kind"], {
    cancellation: AbortController;
    position: Monaco.IPosition;
  }>();
  const hintChanges = options.semanticHighlighting || options.parameterHintLines ? new api.Emitter<void>() : undefined;
  let showArgumentHints = true;
  let showTypeHints = true;
  let outlined: Extract<KotlinDraftResult, { kind: "documentSymbols" }> | undefined;
  let hintWindow: Extract<KotlinDraftResult, { kind: "documentSymbols" }> | undefined;
  let activeOrganize: AbortController | undefined;
  let disposed = false;
  const cancelPending = () => {
    for (const cancellation of pending) cancellation.abort();
    pending.clear();
    pendingAtCursor.clear();
  };
  const changes = model.onDidChangeContent(() => {
    cancelPending();
    outlined = undefined;
    hintWindow = undefined;
    hintChanges?.fire();
  });
  let caret = editor.getPosition();
  let caretRevision = 0;
  const cursorChanges = editor.onDidChangeCursorPosition(({ position }) => {
    if (caret?.lineNumber !== position.lineNumber || caret.column !== position.column) {
      caret = position;
      caretRevision++;
    }
    for (const kind of ["completion", "signatureHelp", "quickFix"] as const) {
      const request = pendingAtCursor.get(kind);
      if (request && (request.position.lineNumber !== position.lineNumber ||
          request.position.column !== position.column)) {
        pendingAtCursor.delete(kind);
        request.cancellation.abort();
      }
    }
  });

  async function request(
    kind: KotlinDraftQuery["kind"],
    candidate: Monaco.editor.ITextModel,
    position: Monaco.IPosition | undefined,
    token: Monaco.CancellationToken,
    lines?: FormatLines,
  ) {
    const assist = getAssist();
    if (!assist || disposed || candidate !== model || model.isDisposed() ||
        editor.getModel() !== model || token.isCancellationRequested) return;
    const version = model.getVersionId();
    const cancellation = new AbortController();
    if (kind === "organizeImports") activeOrganize = cancellation;
    if (position && (kind === "completion" || kind === "hover" || kind === "signatureHelp" || kind === "quickFix")) {
      const previous = pendingAtCursor.get(kind);
      pendingAtCursor.set(kind, { cancellation, position });
      previous?.cancellation.abort();
    }
    pending.add(cancellation);
    const subscription = token.onCancellationRequested(() => cancellation.abort());
    try {
      const source = { path, version, text: model.getValue() };
      if (kind !== "format" && kind !== "organizeImports" && kind !== "documentSymbols" && !position) return;
      const query: KotlinDraftQuery = kind === "format" ? { ...source, kind, ...(lines ? { formatLines: lines } : {}) } : {
        ...source, ...(kind === "documentSymbols" ? { kind, ...(lines ? { parameterHintLines: lines } : {}) }
          : kind === "organizeImports" ? { kind } : {
          kind, position: { line: position!.lineNumber - 1, character: position!.column - 1 },
        }),
      };
      const response = await assist(query, cancellation.signal);
      if (disposed || cancellation.signal.aborted || token.isCancellationRequested || model.isDisposed() ||
          editor.getModel() !== model || model.getVersionId() !== version ||
          getAssist() !== assist || response?.kind !== kind || response.path !== path || response.version !== version) return;
      return response;
    } catch {
      return;
    } finally {
      subscription.dispose();
      pending.delete(cancellation);
      if (activeOrganize === cancellation) activeOrganize = undefined;
      if (pendingAtCursor.get(kind)?.cancellation === cancellation) pendingAtCursor.delete(kind);
    }
  }

  const semanticChanges = options.semanticHighlighting ? new api.Emitter<void>() : undefined;
  const semanticTokens = semanticChanges ? api.languages.registerDocumentSemanticTokensProvider("kotlin", {
    onDidChange: semanticChanges.event,
    getLegend: () => ({ tokenTypes: kotlinTokenTypes, tokenModifiers: ["declaration"] }),
    async provideDocumentSemanticTokens(candidate, _lastResultId, token) {
      const response = await request("documentSymbols", candidate, undefined, token);
      if (response?.kind !== "documentSymbols") return null;
      outlined = response;
      if (!options.parameterHintLines) hintChanges?.fire();
      return { data: kotlinOutlineTokens(candidate, response) };
    },
    releaseDocumentSemanticTokens() {},
  }) : undefined;
  const parameterHints = hintChanges ? api.languages.registerInlayHintsProvider("kotlin", {
    onDidChangeInlayHints: hintChanges.event,
    async provideInlayHints(candidate, range, token) {
      if (disposed || token.isCancellationRequested || candidate !== model || model.isDisposed() ||
          editor.getModel() !== model) return null;
      if (!showArgumentHints && !showTypeHints) return { hints: [], dispose() {} };
      const version = model.getVersionId();
      let evidence = outlined?.version === version ? outlined : undefined;
      if (options.parameterHintLines) {
        const lines = { startLine: range.startLineNumber - 1, endLine: range.endLineNumber - 1 };
        if (hintWindow?.version !== version || hintWindow.parameterHintLines?.startLine !== lines.startLine ||
            hintWindow.parameterHintLines.endLine !== lines.endLine) {
          const result = await request("documentSymbols", candidate, undefined, token, lines);
          if (!result || result.kind !== "documentSymbols" || !result.parameterHints ||
              result.parameterHintLines?.startLine !== lines.startLine ||
              result.parameterHintLines.endLine !== lines.endLine) return null;
          hintWindow = result;
        }
        evidence = hintWindow;
      } else if (outlined?.version !== version) {
        return null;
      }
      const hints: Monaco.languages.InlayHint[] = [];
      if (showArgumentHints) {
        for (const { name, position } of evidence?.parameterHints ?? []) {
          const at = { lineNumber: position.line + 1, column: position.character + 1 };
          if (range.containsPosition(at)) {
            hints.push({ label: `${name}:`, position: at, kind: api.languages.InlayHintKind.Parameter, paddingRight: true });
          }
        }
      }
      if (showTypeHints) {
        for (const { type, position } of evidence?.inferredTypeHints ?? []) {
          const at = { lineNumber: position.line + 1, column: position.character + 1 };
          if (range.containsPosition(at)) {
            hints.push({ label: `: ${type}`, position: at, kind: api.languages.InlayHintKind.Type });
          }
        }
      }
      hints.sort((left, right) => left.position.lineNumber - right.position.lineNumber || left.position.column - right.position.column);
      return { hints, dispose() {} };
    },
  }) : undefined;
  // Monaco can skip a registry refresh while the replaced provider still has a request in flight.
  // A change from the new provider makes Monaco retry after that request settles.
  semanticChanges?.fire();

  let activeFormat: Monaco.CancellationTokenSource | undefined;
  let editSequence = 0;
  const beginEdit = () => {
    const intent = ++editSequence;
    activeFormat?.cancel();
    activeOrganize?.abort();
    return intent;
  };
  async function format(ranges: readonly (FormatLines | undefined)[]) {
    const assist = getAssist();
    if (!assist || !ranges.length || disposed || model.isDisposed() || editor.getModel() !== model ||
        editor.getRawOptions().readOnly) return;
    const intent = beginEdit();
    const cancellation = new api.CancellationTokenSource();
    activeFormat = cancellation;
    const selectionChange = editor.onDidChangeCursorSelection(() => cancellation.cancel());
    const version = model.getVersionId();
    const text = model.getValue();
    const eol = model.getEOL();
    const current = () => intent === editSequence && !disposed && !cancellation.token.isCancellationRequested && !model.isDisposed() &&
      editor.getModel() === model && !editor.getRawOptions().readOnly && getAssist() === assist &&
      model.getVersionId() === version && model.getValue() === text;
    const edits: Monaco.editor.IIdentifiedSingleEditOperation[] = [];
    const attestations: KotlinEditAuthority[] = [];
    try {
      for (const lines of ranges) {
        const response = await request("format", model, undefined, cancellation.token, lines);
        if (response?.kind !== "format" || !current() || !response.isCurrent()) return;
        attestations.push(response);
        if (response.formattedText === text) continue;
        const range = lines ? {
          startLineNumber: lines.startLine + 1,
          startColumn: 1,
          endLineNumber: lines.endLine + 1,
          endColumn: model.getLineMaxColumn(lines.endLine + 1),
        } : model.getFullModelRange();
        let replacement = response.formattedText;
        if (lines) {
          const formattedLines = replacement.split(eol);
          const unchangedAfter = model.getLineCount() - lines.endLine - 1;
          replacement = formattedLines.slice(lines.startLine, formattedLines.length - unchangedAfter).join(eol);
        }
        edits.push({ range, text: replacement });
      }
      const currentEdits = () => current() && attestations.every(authority => authority.isCurrent());
      if (!edits.length || !currentEdits()) return;
      const verified = await Promise.all(attestations.map(authority => authority.verifySavedInputs(currentEdits)));
      // Apply synchronously after the last authority check.
      if (!verified.every(Boolean) || !currentEdits()) return;
      editor.pushUndoStop();
      editor.executeEdits("kotlin-format", edits);
      editor.pushUndoStop();
    } finally {
      selectionChange.dispose();
      cancellation.dispose();
      if (activeFormat === cancellation) activeFormat = undefined;
    }
  }

  const linux = typeof navigator !== "undefined" && navigator.platform.startsWith("Linux");
  const formatting = options.formatting ? editor.addAction({
    id: "ide.kotlin.format-document",
    label: "Format Document",
    precondition: "editorLangId == kotlin && !editorReadonly",
    contextMenuGroupId: "1_modification",
    contextMenuOrder: 1.3,
    keybindingContext: "editorTextFocus",
    keybindings: [linux ? api.KeyMod.CtrlCmd | api.KeyMod.Shift | api.KeyCode.KeyI
      : api.KeyMod.Shift | api.KeyMod.Alt | api.KeyCode.KeyF],
    run: () => format([undefined]),
  }) : undefined;
  const selectionFormatting = options.selectionFormatting ? editor.addAction({
    id: "ide.kotlin.format-selection",
    label: "Format Selection",
    precondition: "editorLangId == kotlin && !editorReadonly && editorHasSelection",
    contextMenuGroupId: "1_modification",
    contextMenuOrder: 1.31,
    keybindingContext: "editorTextFocus",
    keybindings: [api.KeyMod.chord(api.KeyMod.CtrlCmd | api.KeyCode.KeyK, api.KeyMod.CtrlCmd | api.KeyCode.KeyF)],
    run: () => format(selectedFormatLines(editor.getSelections() ?? [])),
  }) : undefined;
  const completion = api.languages.registerCompletionItemProvider("kotlin", {
    triggerCharacters: ["."],
    async provideCompletionItems(candidate, position, _context, token) {
      const response = await request("completion", candidate, position, token);
      if (response?.kind !== "completion") return { suggestions: [] };
      return {
        incomplete: response.incomplete,
        suggestions: response.items.flatMap(item => {
          const range = editorRange(model, item.range);
          if (!range || range.startLineNumber !== position.lineNumber || range.endLineNumber !== position.lineNumber ||
              position.column < range.startColumn || position.column > range.endColumn) return [];
          return [{
            label: item.label,
            detail: item.detail,
            kind: api.languages.CompletionItemKind[item.symbolKind ? kotlinCompletionKinds[item.symbolKind] : "Text"]
              ?? api.languages.CompletionItemKind.Text,
            range,
            insertText: item.newText,
          }];
        }),
      };
    },
  });
  const hover = api.languages.registerHoverProvider("kotlin", {
    async provideHover(candidate, position, token) {
      const response = await request("hover", candidate, position, token);
      if (response?.kind !== "hover") return null;
      const range = response.range && editorRange(model, response.range);
      if (response.range && !range) return null;
      return {
        range,
        contents: [{ value: response.text.replace(/[\\`*_{}\[\]()<>#+!|]/g, "\\$&"), isTrusted: false }],
      };
    },
  });
  const signature = api.languages.registerSignatureHelpProvider("kotlin", {
    signatureHelpTriggerCharacters: ["(", ","],
    signatureHelpRetriggerCharacters: ["="],
    async provideSignatureHelp(candidate, position, token) {
      const response = await request("signatureHelp", candidate, position, token);
      if (response?.kind !== "signatureHelp" || !response.signatures.length) return null;
      return {
        value: {
          signatures: response.signatures.map(signature => ({
            ...signature,
            parameters: signature.parameters.map(({ label, labelRange }) => ({
              label: labelRange ?? label,
            })),
          })),
          activeSignature: response.activeSignature,
          activeParameter: response.activeParameter,
        },
        dispose() {},
      };
    },
  });
  const commandId = `ide.kotlin.addMissingImport.${++nextQuickFixCommand}`;
  let nextAction = 0;
  const quickFixEdits = new Map<number, KotlinEditAuthority & {
    assist: KotlinDraftAssist;
    version: number;
    text: string;
    source: string;
    organizeIntent?: number;
    edit: Monaco.editor.IIdentifiedSingleEditOperation;
  }>();
  const applyQuickFix = api.editor.registerCommand(commandId, async (_accessor, key: unknown) => {
    if (typeof key !== "number") return;
    const action = quickFixEdits.get(key);
    quickFixEdits.delete(key);
    if (!action) return;
    const currentModel = () => !disposed && !model.isDisposed() && editor.getModel() === model &&
      !editor.getRawOptions().readOnly && getAssist() === action.assist &&
      model.getVersionId() === action.version && model.getValue() === action.text && action.isCurrent();
    if (!currentModel() || (action.organizeIntent !== undefined && action.organizeIntent !== editSequence)) return;
    const intent = action.organizeIntent ?? beginEdit();
    const current = () => intent === editSequence && currentModel();
    if (!await action.verifySavedInputs(current) || !current()) return;
    editor.pushUndoStop();
    editor.executeEdits(action.source, [action.edit]);
    editor.pushUndoStop();
  });
  const quickFix = api.languages.registerCodeActionProvider("kotlin", {
    async provideCodeActions(candidate, _range, context, token) {
      const assist = getAssist();
      const empty = { actions: [], dispose() {} };
      const organize = options.organizeImports && context.only === "source.organizeImports";
      if ((!organize && options.quickFix !== true) || !assist || disposed || candidate !== model ||
          model.isDisposed() || editor.getModel() !== model || token.isCancellationRequested || editor.getRawOptions().readOnly ||
          context.trigger !== api.languages.CodeActionTriggerType.Invoke ||
          (context.only && context.only !== "quickfix" && !organize)) return empty;
      const organizeIntent = organize ? beginEdit() : undefined;
      const text = model.getValue();
      const requestedCaretRevision = caretRevision;
      const response = await request(organize ? "organizeImports" : "quickFix", candidate,
        organize ? undefined : editor.getPosition() ?? undefined, token);
      if ((response?.kind !== "quickFix" && response?.kind !== "organizeImports")
          || !response.edit || getAssist() !== assist || !response.isCurrent()
          || (organizeIntent !== undefined && organizeIntent !== editSequence)) return empty;
      const target = editorRange(model, response.edit.range);
      const isCurrent = () => (organize || caretRevision === requestedCaretRevision) && response.isCurrent();
      if (!target || !isCurrent()) return empty;
      const key = ++nextAction;
      quickFixEdits.set(key, { assist, isCurrent, verifySavedInputs: response.verifySavedInputs,
        version: response.version, text, organizeIntent,
        source: organize ? "kotlin-organize-imports" : "kotlin-add-missing-import",
        edit: { range: target, text: response.edit.newText } });
      if (quickFixEdits.size > 32) {
        const first = quickFixEdits.keys().next();
        if (!first.done) quickFixEdits.delete(first.value);
      }
      const title = response.kind === "quickFix" ? `Import ${response.qualifiedName}` : "Organize Kotlin Imports";
      return { actions: [{ title, kind: organize ? "source.organizeImports" : "quickfix", isPreferred: true,
        command: { id: commandId, title, arguments: [key] } }], dispose() {} };
    },
  }, { providedCodeActionKinds: [
    ...(options.quickFix ? ["quickfix"] : []),
    ...(options.organizeImports ? ["source.organizeImports"] : []),
  ] });

  const command = (id: string, label: string): CommandPaletteCommand => ({
    id, label, category: "Kotlin",
    run: () => {
      if (disposed || model.isDisposed() || editor.getModel() !== model ||
          editor.getRawOptions().readOnly || !getAssist()) return;
      const action = editor.getAction(id);
      if (action?.isSupported()) return action.run();
    },
  });
  let publishedSelection: { formatting: boolean; review: boolean } | undefined;
  const reviewNeedsSelection = options.reviewCommands?.some(review => review.requiresSelection);
  const publishCommands = () => {
    const hasSelection = Boolean(selectionFormatting && editor.getSelections()?.some(selection => !selection.isEmpty()));
    const primary = reviewNeedsSelection ? editor.getSelection() : null;
    const hasReviewSelection = primary !== null && !primary.isEmpty();
    if (publishedSelection?.formatting === hasSelection && publishedSelection.review === hasReviewSelection) return;
    publishedSelection = { formatting: hasSelection, review: hasReviewSelection };
    const commands: CommandPaletteCommand[] = [];
    if (formatting) commands.push(command("ide.kotlin.format-document", "Format Kotlin Document"));
    if (selectionFormatting && hasSelection) commands.push(command("ide.kotlin.format-selection", "Format Kotlin Selection"));
    if (options.organizeImports) commands.push(command("editor.action.organizeImports", "Organize Kotlin Imports"));
    if (options.quickFix) commands.push({ ...command("editor.action.quickFix", "Kotlin Quick Fix"), shortcut: "Ctrl/Cmd+." });
    for (const review of options.reviewCommands ?? []) {
      if (!review.requiresSelection || hasReviewSelection) commands.push(command(review.id, review.label));
    }
    options.onCommandsChange?.(path, commands);
  };
  const selectionCommands = options.onCommandsChange && (selectionFormatting || reviewNeedsSelection)
    ? editor.onDidChangeCursorSelection(publishCommands) : undefined;
  if (options.onCommandsChange) publishCommands();

  return {
    setInlayHintVisibility(showArguments, showTypes) {
      if (showArguments === showArgumentHints && showTypes === showTypeHints) return;
      showArgumentHints = showArguments;
      showTypeHints = showTypes;
      hintChanges?.fire();
    },
    dispose() {
      disposed = true;
      selectionCommands?.dispose();
      options.onCommandsChange?.(path, []);
      changes.dispose();
      cursorChanges.dispose();
      cancelPending();
      activeFormat?.cancel();
      formatting?.dispose();
      selectionFormatting?.dispose();
      semanticTokens?.dispose();
      semanticChanges?.dispose();
      parameterHints?.dispose();
      hintChanges?.dispose();
      completion.dispose();
      hover.dispose();
      signature.dispose();
      quickFix.dispose();
      applyQuickFix.dispose();
      quickFixEdits.clear();
    },
  };
}
