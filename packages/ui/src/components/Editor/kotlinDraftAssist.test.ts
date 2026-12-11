import type { KotlinDraftResult } from "@ide/contracts";
import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import { expect, it, vi } from "vitest";
import { registerKotlinDraftProviders, type KotlinDraftAssist, type KotlinEditorReviewCommand } from "./kotlinDraftAssist";
import type { CommandPaletteCommand } from "../CommandPalette";

type KotlinEditorDraftResult = NonNullable<Awaited<ReturnType<KotlinDraftAssist>>>;
type KotlinOutline = Extract<KotlinDraftResult, { kind: "documentSymbols" }>;

function harness(assist: KotlinDraftAssist, path = "Main.kt", text = 'val result = draftJo("a", 7)',
  onCommandsChange?: (path: string, commands: readonly CommandPaletteCommand[]) => void,
  reviewCommands?: readonly KotlinEditorReviewCommand[], parameterHintLines = false, semanticHighlighting = true, quickFix = true) {
  let version = 5;
  let contentChanged: (() => void) | undefined;
  const selectionListeners = new Set<() => void>();
  let cursorChanged: ((e: Pick<Monaco.editor.ICursorPositionChangedEvent, "position">) => void) | undefined;
  let selections: Monaco.Selection[] = [];
  let position = { lineNumber: 1, column: 21 } as Monaco.Position;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const fullRange = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 28 };
  const model = {
    getVersionId: () => version,
    getValue: () => text,
    onDidChangeContent: (listener: () => void) => {
      contentChanged = listener;
      return { dispose: () => { contentChanged = undefined; } };
    },
    isDisposed: () => false,
    getFullModelRange: () => fullRange,
    getEOL: () => eol,
    getLineCount: () => text.split(eol).length,
    getLineContent: (line: number) => text.split(eol)[line - 1],
    getLineMaxColumn: (line: number) => text.split(eol)[line - 1].length + 1,
  } as unknown as Monaco.editor.ITextModel;
  const providers: {
    completion?: Monaco.languages.CompletionItemProvider;
    hover?: Monaco.languages.HoverProvider;
    signatureHelp?: Monaco.languages.SignatureHelpProvider;
    quickFix?: Monaco.languages.CodeActionProvider;
    semanticTokens?: Monaco.languages.DocumentSemanticTokensProvider;
    parameterHints?: Monaco.languages.InlayHintsProvider;
  } = {};
  const actions = new Map<string, Monaco.editor.IActionDescriptor>();
  let runCommand: ((accessor: unknown, ...args: unknown[]) => void | Promise<void>) | undefined;
  const executeEdits = vi.fn();
  const pushUndoStop = vi.fn();
  const runOrganizeAction = vi.fn();
  const runQuickFixAction = vi.fn();
  const semanticProviderChanged = vi.fn();
  const inlayHintProviderChanged = vi.fn();
  const select = (...ranges: Monaco.Selection[]) => {
    selections = ranges;
    selectionListeners.forEach(listener => listener());
  };
  const registration = registerKotlinDraftProviders({
    api: {
      KeyMod: { CtrlCmd: 2048, Shift: 1024, Alt: 512, chord: vi.fn() },
      KeyCode: { KeyI: 39, KeyF: 36, KeyK: 41 },
      Emitter: class {
        private listener?: () => void;
        event = (listener: () => void) => {
          this.listener = listener;
          return { dispose: () => { this.listener = undefined; } };
        };
        fire() { this.listener?.(); }
        dispose() { this.listener = undefined; }
      },
      CancellationTokenSource: class {
        private controller = new AbortController();
        get token() {
          const signal = this.controller.signal;
          return {
            get isCancellationRequested() { return signal.aborted; },
            onCancellationRequested(listener: () => void) {
              signal.addEventListener("abort", listener, { once: true });
              return { dispose: () => signal.removeEventListener("abort", listener) };
            },
          };
        }
        cancel() { this.controller.abort(); }
        dispose() {}
      },
      editor: {
        registerCommand: (_id: string, callback: typeof runCommand) => {
          runCommand = callback;
          return { dispose: vi.fn() };
        },
      },
      languages: {
        CompletionItemKind: { Text: 0, Function: 1, Property: 2, Variable: 3, Class: 4 },
        InlayHintKind: { Type: 1, Parameter: 2 },
        CodeActionTriggerType: { Invoke: 1 },
        registerCompletionItemProvider: (_language: string, provider: Monaco.languages.CompletionItemProvider) => {
          providers.completion = provider;
          return { dispose: vi.fn() };
        },
        registerHoverProvider: (_language: string, provider: Monaco.languages.HoverProvider) => {
          providers.hover = provider;
          return { dispose: vi.fn() };
        },
        registerSignatureHelpProvider: (_language: string, provider: Monaco.languages.SignatureHelpProvider) => {
          providers.signatureHelp = provider;
          return { dispose: vi.fn() };
        },
        registerCodeActionProvider: (_language: string, provider: Monaco.languages.CodeActionProvider) => {
          providers.quickFix = provider;
          return { dispose: vi.fn() };
        },
        registerDocumentSemanticTokensProvider: (_language: string, provider: Monaco.languages.DocumentSemanticTokensProvider) => {
          providers.semanticTokens = provider;
          const change = provider.onDidChange?.(semanticProviderChanged);
          return { dispose: () => change?.dispose() };
        },
        registerInlayHintsProvider: (_language: string, provider: Monaco.languages.InlayHintsProvider) => {
          providers.parameterHints = provider;
          const change = provider.onDidChangeInlayHints?.(inlayHintProviderChanged);
          return { dispose: () => change?.dispose() };
        },
      },
    } as unknown as typeof Monaco,
    editor: {
      getModel: () => model,
      getPosition: () => position, getRawOptions: () => ({}), executeEdits, pushUndoStop,
      getSelections: () => selections,
      getSelection: () => selections[0] ?? null,
      onDidChangeCursorPosition: (listener: typeof cursorChanged) => {
        cursorChanged = listener;
        return { dispose: () => { cursorChanged = undefined; } };
      },
      onDidChangeCursorSelection: (listener: () => void) => {
        selectionListeners.add(listener);
        return { dispose: () => { selectionListeners.delete(listener); } };
      },
      addAction: (action: Monaco.editor.IActionDescriptor) => {
        actions.set(action.id, action);
        return { dispose: () => actions.delete(action.id) };
      },
      getAction: (id: string) => {
        const action = actions.get(id);
        if (action) return { isSupported: () => true, run: () => action.run({} as Monaco.editor.ICodeEditor) };
        if (id === "editor.action.quickFix") return { isSupported: () => true, run: runQuickFixAction };
        if (id === "editor.action.organizeImports") return { isSupported: () => true, run: runOrganizeAction };
        return null;
      },
    } as unknown as Monaco.editor.IStandaloneCodeEditor,
    model,
    path,
    formatting: true,
    selectionFormatting: true,
    organizeImports: true,
    quickFix,
    semanticHighlighting,
    parameterHintLines,
    getAssist: () => assist,
    onCommandsChange,
    reviewCommands,
  });
  const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: vi.fn() }) };
  return {
    registration,
    semanticProviderChanged,
    inlayHintProviderChanged,
    edit: () => { version++; contentChanged?.(); },
    move: () => selectionListeners.forEach(listener => listener()),
    select,
    runOrganizeAction,
    runQuickFixAction,
    moveCursor: (column: number) => {
      position = { lineNumber: 1, column } as Monaco.Position;
      cursorChanged?.({ position });
    },
    format: () => actions.get("ide.kotlin.format-document")!.run({} as Monaco.editor.ICodeEditor),
    formatSelection: (...ranges: Monaco.Selection[]) => {
      select(...ranges);
      return actions.get("ide.kotlin.format-selection")!.run({} as Monaco.editor.ICodeEditor);
    },
    complete: (column = 21) => providers.completion!.provideCompletionItems(
      model, { lineNumber: 1, column } as Monaco.Position,
      { triggerKind: 0 }, token,
    ),
    hover: (column = 21) => providers.hover!.provideHover(model, { lineNumber: 1, column } as Monaco.Position, token),
    signatureHelp: (column = 27) => providers.signatureHelp!.provideSignatureHelp(
      model, { lineNumber: 1, column } as Monaco.Position, token,
      { triggerKind: 1, isRetrigger: false },
    ),
    semanticTokens: () => providers.semanticTokens!.provideDocumentSemanticTokens(model, null, token),
    parameterHints: (first: number, last: number, lineNumber = 1) => providers.parameterHints!.provideInlayHints(model, {
      startLineNumber: lineNumber, endLineNumber: lineNumber,
      containsPosition: (position: Monaco.IPosition) =>
        position.lineNumber === lineNumber && position.column >= first && position.column <= last,
    } as Monaco.Range, token),
    semanticLegend: () => providers.semanticTokens!.getLegend(),
    quickFix: (rangeStart = 21) => providers.quickFix!.provideCodeActions(
      model,
      { getStartPosition: () => ({ lineNumber: 1, column: rangeStart }) } as Monaco.Range,
      { trigger: 1, markers: [], only: "quickfix" },
      token,
    ),
    organizeImports: () => providers.quickFix!.provideCodeActions(
      model,
      {} as Monaco.Range,
      { trigger: 1, markers: [], only: "source.organizeImports" },
      token,
    ),
    executeEdits,
    pushUndoStop,
    apply: (action: Monaco.languages.CodeAction) => runCommand?.(undefined, ...action.command!.arguments!),
  };
}

const result: KotlinDraftResult = {
  kind: "completion",
  path: "Main.kt",
  version: 5,
  incomplete: true,
  items: [{ label: "draftJoin", newText: "draftJoin", range: {
    start: { line: 0, character: 13 }, end: { line: 0, character: 20 },
  } }],
};

it("renders compiler completion kinds and accepts suggestions from older providers", async () => {
  const kinds = ["function", "property", "parameter", "class", undefined] as const;
  const assist = vi.fn<KotlinDraftAssist>().mockResolvedValue({
    ...result,
    items: kinds.map(symbolKind => ({ ...result.items[0], symbolKind })),
  });
  const editor = harness(assist);
  try {
    const completion = await editor.complete();
    expect(completion?.suggestions.map(({ kind }) => kind)).toEqual([1, 2, 3, 4, 0]);
    expect(completion?.suggestions.every(({ insertText }) => insertText === "draftJoin")).toBe(true);
  } finally {
    editor.registration.dispose();
  }
});

it("reuses the current Kotlin outline for parameter hints and withdraws them after an edit", async () => {
  const assist = vi.fn<KotlinDraftAssist>(async ({ path, version, kind }) => kind === "documentSymbols" ? {
    kind, path, version, symbols: [],
    parameterHints: [
      { position: { line: 0, character: 21 }, name: "text" },
      { position: { line: 0, character: 26 }, name: "count" },
    ],
  } : null);
  const editor = harness(assist);
  expect(await editor.parameterHints(1, 28)).toBeNull();
  await editor.semanticTokens();
  const hints = await editor.parameterHints(1, 25);
  expect(hints?.hints).toEqual([{ position: { lineNumber: 1, column: 22 }, label: "text:", kind: 2, paddingRight: true }]);
  expect(assist).toHaveBeenCalledOnce();
  editor.edit();
  expect(await editor.parameterHints(1, 28)).toBeNull();
  editor.registration.dispose();
});

it("requests parameter and inferred type hints on visible lines and retires stale results", async () => {
  const earlier = Array.from({ length: 530 }, (_, index) => `val a${index} = f(1)\r\n`).join("");
  const script = "fun f(value: Int) = value\r\n" + earlier + "val tail = f(42)";
  const settle: Array<(result: KotlinOutline) => void> = [];
  const assist = vi.fn<KotlinDraftAssist>(() => new Promise(resolve => settle.push(resolve)));
  const editor = harness(assist, "Main.kt", script, undefined, undefined, true);
  const response = (version: number, line: number): KotlinOutline => ({
    kind: "documentSymbols", path: "Main.kt", version, symbols: [],
    parameterHintLines: { startLine: line, endLine: line },
    parameterHints: [{ name: "value", position: { line, character: 13 } }],
    inferredTypeHints: [{ type: "Int", position: { line, character: 8 } }],
  });
  const first = editor.parameterHints(1, 25, 532);
  expect(assist.mock.calls[0]?.[0]).toMatchObject({
    kind: "documentSymbols", version: 5, text: script, parameterHintLines: { startLine: 531, endLine: 531 },
  });
  editor.edit();
  settle[0](response(5, 531));
  await expect(first).resolves.toBeNull();
  const mismatched = editor.parameterHints(1, 25, 532);
  settle[1](response(6, 530));
  await expect(mismatched).resolves.toBeNull();
  const current = editor.parameterHints(1, 25, 532);
  settle[2](response(6, 531));
  const hints = [
    { position: { lineNumber: 532, column: 9 }, label: ": Int", kind: 1 },
    { position: { lineNumber: 532, column: 14 }, label: "value:", kind: 2, paddingRight: true },
  ];
  expect(await current).toMatchObject({ hints });
  expect(await editor.parameterHints(1, 25, 532)).toMatchObject({ hints });
  expect(assist).toHaveBeenCalledTimes(3);
  editor.registration.dispose();
});

it("renders visible standalone script hints with the outline unavailable", async () => {
  const text = "fun render(value: Int) = value\nval actual = render(7)";
  const assist = vi.fn<KotlinDraftAssist>(async query => ({
    kind: "documentSymbols", path: query.path, version: query.version, symbols: [],
    parameterHintLines: { startLine: 1, endLine: 1 },
    parameterHints: [{ name: "value", position: { line: 1, character: 20 } }],
  }));
  const editor = harness(assist, "Hints.kts", text, undefined, undefined, true, false);
  expect(await editor.parameterHints(1, 25, 2)).toMatchObject({
    hints: [{ position: { lineNumber: 2, column: 21 }, label: "value:", kind: 2, paddingRight: true }],
  });
  expect(assist.mock.calls[0]?.[0]).toMatchObject({
    path: "Hints.kts", parameterHintLines: { startLine: 1, endLine: 1 },
  });
  editor.registration.dispose();
});

it.each(["Main.kt", "Main.kts"])("changes Kotlin hint visibility without editing %s", async path => {
  const settle: Array<(response: KotlinOutline) => void> = [];
  const assist = vi.fn<KotlinDraftAssist>(() => new Promise(resolve => settle.push(resolve)));
  const editor = harness(assist, path, undefined, undefined, undefined, true);
  const response = (line: number): KotlinOutline => ({
    kind: "documentSymbols", path, version: 5, symbols: [],
    parameterHintLines: { startLine: line, endLine: line },
    parameterHints: [{ name: "value", position: { line, character: 15 } }],
    inferredTypeHints: [{ type: "Int", position: { line, character: 8 } }],
  });
  try {
    const first = editor.parameterHints(1, 25);
    settle[0](response(0));
    expect((await first)?.hints.map(({ label }) => label)).toEqual([": Int", "value:"]);

    editor.registration.setInlayHintVisibility(false, true);
    expect(editor.inlayHintProviderChanged).toHaveBeenCalledTimes(1);
    expect((await editor.parameterHints(1, 25))?.hints.map(({ label }) => label)).toEqual([": Int"]);

    editor.registration.setInlayHintVisibility(true, false);
    expect((await editor.parameterHints(1, 25))?.hints.map(({ label }) => label)).toEqual(["value:"]);
    expect(assist).toHaveBeenCalledOnce();

    const pending = editor.parameterHints(1, 25, 2);
    editor.registration.setInlayHintVisibility(false, false);
    settle[1](response(1));
    expect(await pending).toMatchObject({ hints: [] });
    expect(await editor.parameterHints(1, 25)).toMatchObject({ hints: [] });
    expect(assist).toHaveBeenCalledTimes(2);

    const highlighting = editor.semanticTokens();
    expect(assist.mock.calls[2][0]).not.toHaveProperty("parameterHintLines");
    settle[2]({ kind: "documentSymbols", path, version: 5, symbols: [] });
    expect(await highlighting).toMatchObject({ data: expect.any(Uint32Array) });
  } finally {
    editor.registration.dispose();
  }
});

it("signals a semantic token refresh when the provider is registered", () => {
  const editor = harness(vi.fn<KotlinDraftAssist>());
  try {
    expect(editor.semanticProviderChanged).toHaveBeenCalledOnce();
  } finally {
    editor.registration.dispose();
  }
});

it("colors exact compiler declarations and references at their UTF-16 ranges", async () => {
  const text = "class Example\n/* 😀 */ fun sample() {}\nval `with space` = 1\nval result = /* 😀 */ sample()\nval alias = /* 😀 */ `sample alias`()\n";
  const range = (line: number, start: number, end: number) => ({
    start: { line, character: start }, end: { line, character: end },
  });
  const start = "/* 😀 */ fun ".length;
  const call = "val result = /* 😀 */ ".length;
  const aliasedCall = "val alias = /* 😀 */ ".length;
  const escapedLength = "`sample alias`".length;
  const assist = vi.fn<KotlinDraftAssist>().mockResolvedValue({
    kind: "documentSymbols", path: "Main.kt", version: 5, symbols: [
      { name: "sample", kind: "function", range: range(1, start, start + 6) },
      { name: "Example", kind: "class", range: range(0, 6, 13) },
      { name: "Example", kind: "class", range: range(0, 6, 13) },
      { name: "with space", kind: "property", range: range(2, 4, 16) },
      { name: "wrong", kind: "function", range: range(1, start, start + 6) },
      { name: "Example", kind: "unknown", range: range(0, 6, 13) },
      { name: "Example", kind: "class", range: range(9, 0, 7) },
    ], references: [
      { name: "sample", kind: "function", range: range(3, call, call + 6) },
      { name: "sample", kind: "function", range: range(3, call - 1, call + 5) },
      { name: "sample alias", kind: "function", range: range(4, aliasedCall, aliasedCall + escapedLength) },
      { name: "sample", kind: "function", range: range(4, aliasedCall, aliasedCall + escapedLength) },
    ],
  });
  const editor = harness(assist, "Main.kt", text);
  const tokens = await editor.semanticTokens();
  const legend = editor.semanticLegend();
  expect(legend.tokenModifiers).toEqual(["declaration"]);
  expect(tokens).toEqual({ data: new Uint32Array([
    0, 6, 7, legend.tokenTypes.indexOf("class"), 1,
    1, start, 6, legend.tokenTypes.indexOf("function"), 1,
    1, 4, 12, legend.tokenTypes.indexOf("property"), 1,
    1, call, 6, legend.tokenTypes.indexOf("function"), 0,
    1, aliasedCall, escapedLength, legend.tokenTypes.indexOf("function"), 0,
  ]) });
  expect(assist).toHaveBeenCalledWith(
    { path: "Main.kt", text, version: 5, kind: "documentSymbols" }, expect.any(AbortSignal),
  );
  editor.registration.dispose();
});

it("discards declaration colors returned for an obsolete Kotlin buffer", async () => {
  let finish!: () => void;
  const assist = vi.fn<KotlinDraftAssist>((_query, signal) => new Promise(resolve => {
    finish = () => {
      expect(signal.aborted).toBe(true);
      resolve({ kind: "documentSymbols", path: "Main.kt", version: 5, symbols: [] });
    };
  }));
  const editor = harness(assist);
  const pending = editor.semanticTokens();
  editor.edit();
  finish();
  await expect(pending).resolves.toBeNull();
  editor.registration.dispose();
});

it.each(["\n", "\r\n"])("formats selected lines using %j without touching the next line", async eol => {
  const text = ["val outside=1", "val inside=2", "val untouched=3", ""].join(eol);
  const assist = vi.fn<KotlinDraftAssist>().mockResolvedValue({
    kind: "format", path: "Demo.kts", version: 5, isCurrent: () => true, verifySavedInputs: async () => true,
    formattedText: text.replace("inside=2", "inside = 2"),
  });
  const editor = harness(assist, "Demo.kts", text);
  const range = {
    startLineNumber: 2, startColumn: 4, endLineNumber: 3, endColumn: 1, isEmpty: () => false,
  } as Monaco.Selection;
  await editor.formatSelection(range);
  expect(editor.executeEdits).toHaveBeenCalledExactlyOnceWith("kotlin-format", [{
    range: { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 13 },
    text: "val inside = 2",
  }]);
  expect(assist).toHaveBeenCalledWith(
    { path: "Demo.kts", text, version: 5, kind: "format", formatLines: { startLine: 1, endLine: 1 } },
    expect.any(AbortSignal),
  );
});

it.each(["edit", "move"] as const)("cancels selection formatting after a buffer %s", async change => {
  const text = "val inside=2\n";
  let finish!: () => void;
  const assist = vi.fn<KotlinDraftAssist>((_query, signal) => new Promise(resolve => {
    finish = () => {
      expect(signal.aborted).toBe(true);
      resolve({
        kind: "format", path: "Main.kt", version: 5, isCurrent: () => true, verifySavedInputs: async () => true,
        formattedText: "val inside = 2\n",
      });
    };
  }));
  const editor = harness(assist, "Main.kt", text);
  const pending = editor.formatSelection({
    startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 12, isEmpty: () => false,
  } as Monaco.Selection);
  editor[change]();
  finish();
  await pending;
  expect(editor.executeEdits).not.toHaveBeenCalled();
  expect(editor.pushUndoStop).not.toHaveBeenCalled();
  editor.registration.dispose();
});

it("formats separate selections in one undo step only if every response is still current", async () => {
  const text = "val first=1\nval untouched=2\nval last=3\n";
  let invalidateFirst = false;
  let firstCurrent = true;
  let firstSavedSourceMatches = true;
  const assist = vi.fn<KotlinDraftAssist>(async query => {
    if (query.kind !== "format") return null;
    const first = query.formatLines?.startLine === 0;
    if (!first && invalidateFirst) firstCurrent = false;
    return {
      kind: "format", path: "Main.kt", version: 5, isCurrent: () => !first || firstCurrent,
      verifySavedInputs: async () => !first || firstSavedSourceMatches,
      formattedText: first ? text.replace("first=1", "first = 1") : text.replace("last=3", "last = 3"),
    };
  });
  const editor = harness(assist, "Main.kt", text);
  const line = (number: number) => ({
    startLineNumber: number, startColumn: 1, endLineNumber: number, endColumn: 8, isEmpty: () => false,
  } as Monaco.Selection);
  await editor.formatSelection(line(3), line(1), line(1));
  expect(assist).toHaveBeenCalledTimes(2);
  expect(editor.executeEdits).toHaveBeenCalledExactlyOnceWith("kotlin-format", [
    { range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 12 }, text: "val first = 1" },
    { range: { startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 11 }, text: "val last = 3" },
  ]);
  expect(editor.pushUndoStop).toHaveBeenCalledTimes(2);
  firstSavedSourceMatches = false;
  await editor.formatSelection(line(1), line(3));
  expect(editor.executeEdits).toHaveBeenCalledTimes(1);
  firstSavedSourceMatches = true;
  invalidateFirst = true;
  await editor.formatSelection(line(1), line(3));
  expect(editor.executeEdits).toHaveBeenCalledTimes(1);
  editor.registration.dispose();
});

it.each(["\n", "\r\n"])("wraps and unwraps disjoint selections against their original %j ranges", async eol => {
  const short = "fun plus(a: Int, b: Int) = a + b";
  const wrapped = ["fun times(", "    x: Int,", "    y: Int", ") = x * y"];
  const middle = "// outside 😀";
  const text = [short, middle, ...wrapped, ""].join(eol);
  const wrap = ["fun plus(", "    a: Int,", "    b: Int", ") = a + b"];
  const unwrapped = "fun times(x: Int, y: Int) = x * y";
  const assist = vi.fn<KotlinDraftAssist>(async query => {
    if (query.kind !== "format") return null;
    return {
      kind: "format", path: "Demo.kts", version: 5, isCurrent: () => true, verifySavedInputs: async () => true,
      formattedText: (query.formatLines?.startLine === 0
        ? [...wrap, middle, ...wrapped, ""]
        : [short, middle, unwrapped, ""]).join(eol),
    };
  });
  const editor = harness(assist, "Demo.kts", text);
  const selection = (first: number, after: number) => ({
    startLineNumber: first, startColumn: 1, endLineNumber: after, endColumn: 1, isEmpty: () => false,
  } as Monaco.Selection);
  await editor.formatSelection(selection(3, 7), selection(1, 2));
  expect(editor.executeEdits).toHaveBeenCalledExactlyOnceWith("kotlin-format", [
    { range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: short.length + 1 }, text: wrap.join(eol) },
    { range: { startLineNumber: 3, startColumn: 1, endLineNumber: 6, endColumn: wrapped[3].length + 1 }, text: unwrapped },
  ]);
  expect(editor.pushUndoStop).toHaveBeenCalledTimes(2);
  editor.registration.dispose();
});

it("offers the same editor actions in Commands and retires them with the model registration", async () => {
  const text = "val inside=2\n";
  const assist = vi.fn<KotlinDraftAssist>().mockResolvedValue({
    kind: "format", path: "Main.kt", version: 5, formattedText: "val inside = 2\n",
    isCurrent: () => true, verifySavedInputs: async () => true,
  });
  let commands: readonly CommandPaletteCommand[] = [];
  const editor = harness(assist, "Main.kt", text, (path, published) => {
    expect(path).toBe("Main.kt");
    commands = published;
  });
  expect(commands.map(command => command.label)).toEqual(["Format Kotlin Document", "Organize Kotlin Imports", "Kotlin Quick Fix"]);
  await commands[1].run();
  expect(editor.runOrganizeAction).toHaveBeenCalledOnce();
  editor.select({
    startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 13, isEmpty: () => false,
  } as Monaco.Selection);
  const selected = commands.find(command => command.label === "Format Kotlin Selection")!;
  await selected.run();
  expect(assist).toHaveBeenCalledExactlyOnceWith(
    { path: "Main.kt", text, version: 5, kind: "format", formatLines: { startLine: 0, endLine: 0 } },
    expect.any(AbortSignal),
  );
  expect(editor.pushUndoStop).toHaveBeenCalledTimes(2);
  editor.select();
  expect(commands.some(command => command.label === "Format Kotlin Selection")).toBe(false);
  editor.registration.dispose();
  expect(commands).toEqual([]);
  await selected.run();
  expect(assist).toHaveBeenCalledTimes(1);
});

it("offers extraction reviews only when the primary selection is nonempty", () => {
  const rename = { id: "ide.kotlin.rename", label: "Review Kotlin Rename" };
  const extract = { id: "ide.kotlin.extract-method", label: "Review Kotlin Extract Method", requiresSelection: true };
  let commands: readonly CommandPaletteCommand[] = [];
  const editor = harness(vi.fn(), "Main.kt", "fun answer() = 40 + 2", (_, published) => { commands = published; },
    [rename, extract]);
  const range = (isEmpty: boolean) => ({ isEmpty: () => isEmpty }) as Monaco.Selection;
  expect(commands.map(command => command.id)).toContain(rename.id);
  expect(commands.map(command => command.id)).not.toContain(extract.id);
  editor.select(range(true), range(false));
  expect(commands.map(command => command.id)).toContain("ide.kotlin.format-selection");
  expect(commands.map(command => command.id)).not.toContain(extract.id);
  editor.select(range(false));
  expect(commands.map(command => command.id)).toContain(extract.id);
  editor.registration.dispose();
});

it("offers an explicit Organize Imports action and retires it when the buffer changes", async () => {
  const text = "package p\n\nimport java.time.Duration\n\nfun value() = 1\n";
  const assist = vi.fn<KotlinDraftAssist>().mockResolvedValue({
    kind: "organizeImports", path: "Main.kt", version: 5, isCurrent: () => true, verifySavedInputs: async () => true,
    edit: { range: { start: { line: 2, character: 0 }, end: { line: 2, character: 25 } }, newText: "" },
  });
  const editor = harness(assist, "Main.kt", text);
  const first = await editor.organizeImports();
  expect(assist).toHaveBeenCalledWith(
    { path: "Main.kt", version: 5, text, kind: "organizeImports" }, expect.any(AbortSignal),
  );
  expect(first?.actions[0]?.kind).toBe("source.organizeImports");
  await editor.apply(first!.actions[0]);
  expect(editor.executeEdits).toHaveBeenCalledWith("kotlin-organize-imports", [{
    range: { startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 26 },
    text: "",
  }]);
  const stale = await editor.organizeImports();
  editor.edit();
  await editor.apply(stale!.actions[0]);
  expect(editor.executeEdits).toHaveBeenCalledTimes(1);
});

it.each(["format", "organizeImports"] as const)("supersedes a pending %s with the newer Kotlin edit", async earlier => {
  const text = "package p\n\nimport java.time.Duration\n\nfun value()=1\n";
  const authority = { path: "Main.kt", version: 5, isCurrent: () => true, verifySavedInputs: async () => true };
  const formatted: KotlinEditorDraftResult = {
    ...authority, kind: "format", formattedText: text.replace("value()=1", "value() = 1"),
  };
  const organized: KotlinEditorDraftResult = {
    ...authority, kind: "organizeImports",
    edit: { range: { start: { line: 2, character: 0 }, end: { line: 2, character: 25 } }, newText: "" },
  };
  let finishEarlier!: () => void;
  const assist = vi.fn<KotlinDraftAssist>((query) => query.kind === earlier
    ? new Promise(resolve => { finishEarlier = () => resolve(earlier === "format" ? formatted : organized); })
    : Promise.resolve(query.kind === "format" ? formatted : organized));
  const editor = harness(assist, "Main.kt", text);
  const pending = earlier === "format" ? editor.format() : editor.organizeImports();
  const firstSignal = assist.mock.calls[0][1];
  if (earlier === "format") {
    const actions = (await editor.organizeImports())!.actions;
    finishEarlier();
    await pending;
    expect(editor.executeEdits).not.toHaveBeenCalled();
    await editor.apply(actions[0]);
  } else {
    await editor.format();
    finishEarlier();
    expect(await pending).toMatchObject({ actions: [] });
  }
  expect(firstSignal.aborted).toBe(true);
  expect(editor.executeEdits).toHaveBeenCalledTimes(1);
  expect(editor.executeEdits.mock.calls[0][0]).toBe(earlier === "format" ? "kotlin-organize-imports" : "kotlin-format");
  expect(editor.pushUndoStop).toHaveBeenCalledTimes(2);
  editor.registration.dispose();
});

it("retrieves a quick fix without superseding active formatting", async () => {
  const text = "val result=7";
  let finish!: () => void;
  const assist = vi.fn<KotlinDraftAssist>(query => query.kind === "format" ? new Promise(resolve => {
    finish = () => resolve({
      kind: "format", path: "Main.kt", version: 5, formattedText: "val result = 7",
      isCurrent: () => true, verifySavedInputs: async () => true,
    });
  }) : Promise.resolve(null));
  const editor = harness(assist, "Main.kt", text);
  const pending = editor.format();
  await editor.quickFix();
  finish();
  await pending;
  expect(editor.executeEdits).toHaveBeenCalledTimes(1);
  editor.registration.dispose();
});

it("discards a previously computed import edit after a newer format command", async () => {
  const text = "package p\n\nimport java.time.Duration\n\nfun value() = 1\n";
  const authority = { path: "Main.kt", version: 5, isCurrent: () => true, verifySavedInputs: vi.fn(async () => true) };
  const assist = vi.fn<KotlinDraftAssist>(async query => query.kind === "organizeImports" ? {
    ...authority, kind: "organizeImports",
    edit: { range: { start: { line: 2, character: 0 }, end: { line: 2, character: 25 } }, newText: "" },
  } : {
    ...authority, kind: "format", formattedText: text,
  });
  const editor = harness(assist, "Main.kt", text);
  const action = (await editor.organizeImports())!.actions[0];
  await editor.format();
  await editor.apply(action);
  expect(authority.verifySavedInputs).not.toHaveBeenCalled();
  expect(editor.executeEdits).not.toHaveBeenCalled();
  editor.registration.dispose();
});

it("offers a plain edit limited to the attested range in the current Kotlin model", async () => {
  const assist = vi.fn(async () => result);
  const editor = harness(assist);
  const completion = await editor.complete();
  expect(assist).toHaveBeenCalledWith({
    kind: "completion", path: "Main.kt", text: 'val result = draftJo("a", 7)',
    version: 5, position: { line: 0, character: 20 },
  }, expect.any(AbortSignal));
  expect(completion).toMatchObject({ incomplete: true, suggestions: [{
    insertText: "draftJoin",
    range: { startLineNumber: 1, startColumn: 14, endLineNumber: 1, endColumn: 21 },
  }] });
  editor.registration.dispose();
});

it("opens the Kotlin Quick Fix menu from Commands only while its provider is available", () => {
  const commands = vi.fn();
  const assist = vi.fn<KotlinDraftAssist>().mockResolvedValue(null);
  const unsupported = harness(assist, "Main.kt", undefined, commands, undefined, false, true, false);
  expect(commands.mock.lastCall?.[1].some((command: CommandPaletteCommand) => command.label === "Kotlin Quick Fix")).toBe(false);
  unsupported.registration.dispose();
  const editor = harness(assist, "Main.kt", undefined, commands);
  const quickFix = commands.mock.lastCall?.[1].find((command: CommandPaletteCommand) => command.label === "Kotlin Quick Fix");
  expect(quickFix).toBeDefined();
  quickFix.run();
  expect(editor.runQuickFixAction).toHaveBeenCalledOnce();
  expect(assist).not.toHaveBeenCalled();
  expect(editor.executeEdits).not.toHaveBeenCalled();
  editor.registration.dispose();
  quickFix.run();
  expect(editor.runQuickFixAction).toHaveBeenCalledOnce();
});

it("checks for Kotlin imports at the active caret and retires a proposal after caret movement", async () => {
  const authority = { isCurrent: () => true, verifySavedInputs: vi.fn(async () => true) };
  const result = {
    ...authority, kind: "quickFix" as const, path: "Main.kt", version: 5, qualifiedName: "java.time.LocalDate",
    edit: { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: "import java.time.LocalDate\n" },
  };
  let reply!: (result: KotlinEditorDraftResult) => void;
  const assist = vi.fn<KotlinDraftAssist>()
    .mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }))
    .mockResolvedValue(result);
  const editor = harness(assist);
  const pending = editor.quickFix(13);
  expect(assist.mock.calls[0][0]).toMatchObject({ kind: "quickFix", position: { line: 0, character: 20 } });
  editor.moveCursor(15);
  editor.moveCursor(21);
  expect(assist.mock.calls[0][1].aborted).toBe(true);
  reply(result);
  expect((await pending)?.actions).toEqual([]);

  const proposal = (await editor.quickFix(13))!.actions[0];
  editor.moveCursor(13);
  editor.moveCursor(21);
  await editor.apply(proposal);
  expect(authority.verifySavedInputs).not.toHaveBeenCalled();
  expect(editor.executeEdits).not.toHaveBeenCalled();
  editor.registration.dispose();
});

it("applies a compiler-proven import only to the unchanged current Kotlin buffer", async () => {
  let current = true;
  const assist = vi.fn<KotlinDraftAssist>(async () => ({
    kind: "quickFix",
    path: "Main.kt",
    version: 5,
    isCurrent: () => current,
    verifySavedInputs: async () => true,
    qualifiedName: "java.time.LocalDate",
    edit: {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      newText: "import java.time.LocalDate\n",
    },
  }));
  const editor = harness(assist);
  const list = await editor.quickFix();
  const action = list!.actions[0];
  expect(action.title).toBe("Import java.time.LocalDate");
  await editor.apply(action);
  expect(editor.executeEdits).toHaveBeenCalledExactlyOnceWith("kotlin-add-missing-import", [{
    range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 },
    text: "import java.time.LocalDate\n",
  }]);
  const outdatedContext = await editor.quickFix();
  current = false;
  await editor.apply(outdatedContext!.actions[0]);
  expect(editor.executeEdits).toHaveBeenCalledTimes(1);
  expect((await editor.quickFix())!.actions).toEqual([]);
  current = true;
  const delayed = await editor.quickFix();
  editor.edit();
  await editor.apply(delayed!.actions[0]);
  expect(editor.executeEdits).toHaveBeenCalledTimes(1);
  editor.registration.dispose();
});

it("drops a delayed completion after the Kotlin buffer changes", async () => {
  let finish!: (result: Extract<KotlinDraftResult, { kind: "completion" }>) => void;
  const assist = vi.fn<KotlinDraftAssist>(() => new Promise(resolve => { finish = resolve; }));
  const editor = harness(assist);
  const completion = editor.complete();
  editor.edit();
  expect(assist.mock.calls[0][1].aborted).toBe(true);
  finish(result);
  await expect(completion).resolves.toEqual({ suggestions: [] });
  editor.registration.dispose();
});

it("cancels caret assistance when the cursor moves without editing Kotlin text", async () => {
  const responses: ((value: KotlinEditorDraftResult) => void)[] = [];
  const assist = vi.fn<KotlinDraftAssist>(() => new Promise(resolve => responses.push(resolve)));
  const editor = harness(assist);
  try {
    const completion = editor.complete(21);
    const signatureHelp = editor.signatureHelp(21);
    const hover = editor.hover(21);
    editor.moveCursor(21);
    expect(assist.mock.calls.every(([, signal]) => !signal.aborted)).toBe(true);

    editor.moveCursor(20);
    expect(assist.mock.calls.map(([, signal]) => signal.aborted)).toEqual([true, true, false]);
    responses[0](result);
    responses[1]({ kind: "signatureHelp", path: "Main.kt", version: 5,
      signatures: [{ label: "fun draftJoin(value: Int): Int", parameters: [{ label: "value: Int" }] }],
      activeSignature: 0, activeParameter: 0 });
    const hoverResult = { kind: "hover", path: "Main.kt", version: 5, text: "val result: Int" } as const;
    responses[2](hoverResult);
    await expect(completion).resolves.toEqual({ suggestions: [] });
    await expect(signatureHelp).resolves.toBeNull();
    await expect(hover).resolves.toMatchObject({ contents: [{ value: hoverResult.text }] });

    const next = editor.complete(20);
    responses[3](result);
    await expect(next).resolves.toMatchObject({ suggestions: [{ label: "draftJoin" }] });
  } finally {
    editor.registration.dispose();
  }
});

it.each([
  ["complete", result, { suggestions: [] }],
  ["hover", { kind: "hover", path: "Main.kt", version: 5, text: "fun offer(): Int" }, null],
  ["signatureHelp", { kind: "signatureHelp", path: "Main.kt", version: 5,
    signatures: [{ label: "fun offer(value: Int): Int", parameters: [{ label: "value: Int" }] }],
    activeSignature: 0, activeParameter: 0 }, null],
] satisfies ["complete" | "hover" | "signatureHelp", KotlinEditorDraftResult, { suggestions: [] } | null][])(
  "cancels a superseded %s on the same Kotlin text", async (method, reply, empty) => {
  const responses: ((value: KotlinEditorDraftResult) => void)[] = [];
  const assist = vi.fn<KotlinDraftAssist>(() => new Promise(resolve => responses.push(resolve)));
  const editor = harness(assist);
  try {
    const first = editor[method](20);
    const unrelated = editor.semanticTokens();
    const second = editor[method](21);
    expect(assist.mock.calls[0][1].aborted).toBe(true);
    expect(assist.mock.calls[1][1].aborted).toBe(false);
    expect(assist.mock.calls[2][1].aborted).toBe(false);
    responses[0](reply);
    await expect(first).resolves.toEqual(empty);

    const latest = editor[method](22);
    expect(assist.mock.calls[2][1].aborted).toBe(true);
    expect(assist.mock.calls[3][1].aborted).toBe(false);
    responses[2](reply);
    await expect(second).resolves.toEqual(empty);
    responses[3](reply);
    await expect(latest).resolves.not.toEqual(empty);
    responses[1]({ kind: "documentSymbols", path: "Main.kt", version: 5, symbols: [] });
    await expect(unrelated).resolves.not.toBeNull();
  } finally {
    editor.registration.dispose();
  }
});

it("aborts a pending completion when the Kotlin providers are replaced", async () => {
  type Completion = Extract<KotlinDraftResult, { kind: "completion" }>;
  let finish!: (value: Completion) => void;
  const assist = vi.fn<KotlinDraftAssist>(() => new Promise<Completion>(resolve => { finish = resolve; }));
  const editor = harness(assist);
  const completion = editor.complete();
  const signal = assist.mock.calls[0][1];
  editor.registration.dispose();
  expect(signal.aborted).toBe(true);
  finish(result);
  await expect(completion).resolves.toEqual({ suggestions: [] });
});


it("renders a standalone script hover as text and drops a hover for an older model version", async () => {
  const hover: KotlinDraftResult = {
    kind: "hover", path: "Demo.kts", version: 5, text: "fun answer(value: kotlin.Int): kotlin.Int",
    range: { start: { line: 0, character: 13 }, end: { line: 0, character: 21 } },
  };
  const assist = vi.fn<KotlinDraftAssist>(async () => hover);
  const editor = harness(assist, "Demo.kts");
  expect(await editor.hover()).toMatchObject({
    contents: [{ value: String.raw`fun answer\(value: kotlin.Int\): kotlin.Int`, isTrusted: false }],
    range: { startLineNumber: 1, startColumn: 14, endLineNumber: 1, endColumn: 22 },
  });
  expect(assist).toHaveBeenLastCalledWith(expect.objectContaining({
    kind: "hover", path: "Demo.kts", version: 5, position: { line: 0, character: 20 },
  }), expect.any(AbortSignal));

  let resolve!: (response: Extract<KotlinDraftResult, { kind: "hover" }>) => void;
  assist.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const delayed = editor.hover();
  editor.edit();
  resolve(hover);
  expect(await delayed).toBeNull();
  editor.registration.dispose();
});


it("shows the bound script overload with its active parameter and rejects an old model version", async () => {
  const signatures = [{
    label: "fun draftJoin(text: kotlin.String, count: kotlin.Int): kotlin.String",
    parameters: [{ label: "text: kotlin.String" }, { label: "count: kotlin.Int" }],
  }];
  const result: KotlinDraftResult = {
    kind: "signatureHelp", path: "Demo.kts", version: 5, signatures, activeSignature: 0, activeParameter: 1,
  };
  const assist = vi.fn<KotlinDraftAssist>(async () => result);
  const editor = harness(assist, "Demo.kts");
  expect(await editor.signatureHelp()).toMatchObject({ value: { signatures, activeSignature: 0, activeParameter: 1 } });
  expect(assist).toHaveBeenLastCalledWith(expect.objectContaining({
    kind: "signatureHelp", path: "Demo.kts", version: 5, position: { line: 0, character: 26 },
  }), expect.any(AbortSignal));
  editor.edit();
  expect(await editor.signatureHelp()).toBeNull();
  editor.registration.dispose();
});

it("passes exact UTF-16 parameter ranges to Monaco when the labels repeat", async () => {
  const assist = vi.fn<KotlinDraftAssist>(async () => ({
    kind: "signatureHelp", path: "Main.kt", version: 5, activeSignature: 0, activeParameter: 1,
    signatures: [{
      label: "fun `😀`(Int, Int): Int",
      parameters: [{ label: "Int", labelRange: [9, 12] }, { label: "Int", labelRange: [14, 17] }],
    }],
  }));
  const editor = harness(assist);
  expect((await editor.signatureHelp())?.value).toEqual({
    signatures: [{
      label: "fun `😀`(Int, Int): Int",
      parameters: [{ label: [9, 12] }, { label: [14, 17] }],
    }],
    activeSignature: 0,
    activeParameter: 1,
  });
  editor.registration.dispose();
});

it("refuses an offered Kotlin edit when its saved source changes", async () => {
  let matches = true;
  const verifySavedInputs = vi.fn(async () => matches);
  const assist = vi.fn<KotlinDraftAssist>().mockResolvedValue({
    kind: "quickFix", path: "Main.kt", version: 5, isCurrent: () => true, verifySavedInputs,
    qualifiedName: "java.time.LocalDate",
    edit: {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      newText: "import java.time.LocalDate\n",
    },
  });
  const editor = harness(assist);
  const action = (await editor.quickFix())!.actions[0];
  matches = false;
  await editor.apply(action);
  expect(verifySavedInputs).toHaveBeenCalledOnce();
  expect(editor.executeEdits).not.toHaveBeenCalled();
  expect(editor.pushUndoStop).not.toHaveBeenCalled();
  editor.registration.dispose();
});

it("keeps the newest Kotlin quick fix while the first verifies its saved source", async () => {
  let finish!: (verified: boolean) => void;
  const slow = new Promise<boolean>(resolve => { finish = resolve; });
  const verifySavedInputs = vi.fn(async () => true).mockReturnValueOnce(slow);
  const assist = vi.fn<KotlinDraftAssist>().mockResolvedValue({
    kind: "quickFix", path: "Main.kt", version: 5, isCurrent: () => true, verifySavedInputs,
    qualifiedName: "java.time.LocalDate",
    edit: {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      newText: "import java.time.LocalDate\n",
    },
  });
  const editor = harness(assist);
  const first = (await editor.quickFix())!.actions[0];
  const latest = (await editor.quickFix())!.actions[0];
  const pending = editor.apply(first);
  await editor.apply(latest);
  finish(true);
  await pending;
  expect(verifySavedInputs).toHaveBeenCalledTimes(2);
  expect(editor.executeEdits).toHaveBeenCalledTimes(1);
  editor.registration.dispose();
});

it("formats an unchanged Kotlin buffer with a single Monaco edit", async () => {
  let current = true;
  const assist = vi.fn<KotlinDraftAssist>(async () => ({
    kind: "format",
    path: "Main.kt",
    version: 5,
    formattedText: 'val result = draftJo("a", 7)\n',
    isCurrent: () => current,
    verifySavedInputs: async () => true,
  }));
  const editor = harness(assist);
  await editor.format();
  expect(editor.executeEdits).toHaveBeenCalledExactlyOnceWith("kotlin-format", [{
    range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 28 },
    text: 'val result = draftJo("a", 7)\n',
  }]);
  expect(assist).toHaveBeenCalledWith({
    kind: "format", path: "Main.kt", text: 'val result = draftJo("a", 7)', version: 5,
  }, expect.any(AbortSignal));
  current = false;
  await editor.format();
  expect(editor.executeEdits).toHaveBeenCalledTimes(1);
  editor.registration.dispose();
});
