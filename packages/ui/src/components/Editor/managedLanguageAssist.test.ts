import { describe, expect, it, vi } from "vitest";
import {
  applyTextEditsToDocumentString,
  registerManagedLanguageAssistProviders,
  type ManagedLanguageEditorAssist,
} from "./managedLanguageAssist";

function createFakeMonacoHarness(initialText: string) {
  let currentText = initialText;
  let versionId = 1;
  const lines = () => currentText.split("\n");

  const model = {
    isDisposed: () => false,
    getVersionId: () => versionId,
    getValue: () => currentText,
    getLineCount: () => lines().length,
    getLineMaxColumn: (lineNumber: number) => (lines()[lineNumber - 1]?.length ?? 0) + 1,
    getWordUntilPosition: (pos: { lineNumber: number; column: number }) => {
      const line = lines()[pos.lineNumber - 1] ?? "";
      const before = line.slice(0, Math.max(0, pos.column - 1));
      const match = /[A-Za-z0-9_]+$/.exec(before);
      const word = match ? match[0] : "";
      return {
        word,
        startColumn: pos.column - word.length,
        endColumn: pos.column,
      };
    },
    setText(next: string) {
      currentText = next;
      versionId += 1;
    },
  };

  let hoverProvider: {
    provideHover(model: unknown, pos: { lineNumber: number; column: number }, token: { isCancellationRequested: boolean }): Promise<unknown>;
  } | null = null;
  let completionProvider: {
    triggerCharacters?: string[];
    provideCompletionItems(
      model: unknown,
      pos: { lineNumber: number; column: number },
      context: { triggerCharacter?: string },
      token: { isCancellationRequested: boolean },
    ): Promise<unknown>;
  } | null = null;
  let signatureHelpProvider: {
    signatureHelpTriggerCharacters?: string[];
    provideSignatureHelp(
      model: unknown,
      pos: { lineNumber: number; column: number },
      token: { isCancellationRequested: boolean },
      context: { triggerCharacter?: string },
    ): Promise<unknown>;
  } | null = null;
  let codeActionProvider: {
    provideCodeActions(
      model: unknown,
      range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number },
      context: { markers: Array<{ message: string; severity: number; code?: string; startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }>; only?: string },
      token: { isCancellationRequested: boolean },
    ): Promise<{ actions: Array<{ title: string; kind?: string; isPreferred?: boolean; command?: { id: string; arguments?: unknown[] } }> }>;
  } | null = null;
  const commands = new Map<string, (_accessor: unknown, ...args: unknown[]) => void>();
  const executedEdits: Array<{ source: string; edits: unknown[] }> = [];
  const disposed: string[] = [];

  const editor = {
    getModel: () => model,
    getRawOptions: () => ({ readOnly: false }),
    pushUndoStop: vi.fn(),
    executeEdits: (source: string, edits: unknown[]) => {
      executedEdits.push({ source, edits });
      return true;
    },
  };

  const api = {
    editor: {
      registerCommand: (id: string, handler: (_accessor: unknown, ...args: unknown[]) => void) => {
        commands.set(id, handler);
        return { dispose: () => disposed.push(`cmd:${id}`) };
      },
    },
    languages: {
      CompletionItemKind: {
        Text: 0,
        Method: 1,
        Function: 2,
        Constructor: 3,
        Field: 4,
        Variable: 5,
        Class: 6,
        Struct: 7,
        Interface: 8,
        Module: 9,
        Property: 10,
        Event: 11,
        Operator: 12,
        Unit: 13,
        Value: 14,
        Constant: 15,
        Enum: 16,
        EnumMember: 17,
        Keyword: 18,
        Snippet: 19,
        File: 20,
        Reference: 21,
        Folder: 22,
        TypeParameter: 23,
      },
      registerHoverProvider: (_lang: string, provider: typeof hoverProvider) => {
        hoverProvider = provider;
        return { dispose: () => disposed.push("hover") };
      },
      registerCompletionItemProvider: (_lang: string, provider: typeof completionProvider) => {
        completionProvider = provider;
        return { dispose: () => disposed.push("completion") };
      },
      registerSignatureHelpProvider: (_lang: string, provider: typeof signatureHelpProvider) => {
        signatureHelpProvider = provider;
        return { dispose: () => disposed.push("signatureHelp") };
      },
      registerCodeActionProvider: (_lang: string, provider: typeof codeActionProvider) => {
        codeActionProvider = provider;
        return { dispose: () => disposed.push("codeAction") };
      },
    },
  };

  return {
    api,
    editor,
    model,
    commands,
    executedEdits,
    disposed,
    getHoverProvider: () => hoverProvider!,
    getCompletionProvider: () => completionProvider!,
    getSignatureHelpProvider: () => signatureHelpProvider!,
    getCodeActionProvider: () => codeActionProvider!,
  };
}

describe("registerManagedLanguageAssistProviders", () => {
  it("provides hover, completion, signature help, and atomic in-memory code actions across active and companion buffers", async () => {
    const draftSource = [
      "package main",
      "",
      "func DraftMultiply(x int, y int) int { return x * y }",
      "func main() { DraftMul }",
    ].join("\n");
    const harness = createFakeMonacoHarness(draftSource);
    const companionTexts: Record<string, string> = {
      "helper.go": "package main\n\nfunc Helper() int { return 1 }\n",
    };

    const assist: ManagedLanguageEditorAssist = {
      languageId: "go",
      workspaceId: "ws-polyglot",
      workspaceGeneration: 2,
      hover: vi.fn(async () => ({
        languageId: "go" as const,
        provider: "gopls",
        hover: {
          markdown: "```go\nfunc DraftMultiply(x int, y int) int\n```",
          range: { startLine: 2, startCharacter: 5, endLine: 2, endCharacter: 18 },
        },
      })),
      completion: vi.fn(async () => ({
        languageId: "go" as const,
        provider: "gopls",
        isIncomplete: false,
        items: [
          {
            label: "DraftMultiply",
            kind: "function",
            detail: "func(x int, y int) int",
            documentation: "Multiplies two integers",
            insertText: "DraftMultiply",
            filterText: null,
            sortText: "0001",
            replaceRange: null,
          },
        ],
      })),
      signatureHelp: vi.fn(async () => ({
        languageId: "go" as const,
        provider: "gopls",
        signatureHelp: {
          activeSignature: 0,
          activeParameter: 1,
          signatures: [
            {
              label: "DraftMultiply(x int, y int) int",
              documentation: null,
              parameters: [
                { label: "x int", documentation: null },
                { label: "y int", documentation: null },
              ],
            },
          ],
        },
      })),
      codeActions: vi.fn(async () => ({
        languageId: "go" as const,
        provider: "gopls",
        actions: [
          {
            title: "Complete call and update helper",
            kind: "quickfix",
            isPreferred: true,
            edits: [
              {
                file: "main.go",
                textEdits: [
                  {
                    startLine: 3,
                    startCharacter: 14,
                    endLine: 3,
                    endCharacter: 22,
                    newText: "DraftMultiply(2, 3)",
                  },
                ],
              },
              {
                file: "helper.go",
                textEdits: [
                  {
                    startLine: 2,
                    startCharacter: 27,
                    endLine: 2,
                    endCharacter: 28,
                    newText: "42",
                  },
                ],
              },
            ],
          },
          {
            title: "Action touching closed file",
            kind: "quickfix",
            isPreferred: false,
            edits: [
              {
                file: "closed.go",
                textEdits: [
                  {
                    startLine: 0,
                    startCharacter: 0,
                    endLine: 0,
                    endCharacter: 0,
                    newText: "// skipped because closed.go is not open",
                  },
                ],
              },
            ],
          },
        ],
      })),
      readOpenDocument: (path) => companionTexts[path] ?? null,
    };

    const onWorkspaceDocumentChanges = vi.fn(() => true);
    const registration = registerManagedLanguageAssistProviders({
      api: harness.api as never,
      editor: harness.editor as never,
      model: harness.model as never,
      filePath: "main.go",
      monacoLanguage: "go",
      getAssist: () => assist,
      onWorkspaceDocumentChanges,
    });

    const token = { isCancellationRequested: false };

    const hoverRes = (await harness
      .getHoverProvider()
      .provideHover(harness.model, { lineNumber: 3, column: 8 }, token)) as {
      range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number };
      contents: Array<{ value: string; isTrusted: boolean }>;
    };
    expect(assist.hover).toHaveBeenCalledWith({
      file: "main.go",
      line: 2,
      character: 7,
      unsavedContent: draftSource,
    });
    expect(hoverRes.range).toEqual({
      startLineNumber: 3,
      startColumn: 6,
      endLineNumber: 3,
      endColumn: 19,
    });
    expect(hoverRes.contents[0]?.value).toContain("DraftMultiply");
    expect(hoverRes.contents[0]?.isTrusted).toBe(false);

    const compRes = (await harness
      .getCompletionProvider()
      .provideCompletionItems(
        harness.model,
        { lineNumber: 4, column: 23 },
        { triggerCharacter: undefined },
        token,
      )) as { incomplete: boolean; suggestions: Array<{ label: string; kind: number; range: unknown }> };
    expect(compRes.incomplete).toBe(false);
    expect(compRes.suggestions).toHaveLength(1);
    expect(compRes.suggestions[0]?.label).toBe("DraftMultiply");
    expect(compRes.suggestions[0]?.range).toEqual({
      startLineNumber: 4,
      startColumn: 15,
      endLineNumber: 4,
      endColumn: 23,
    });

    const sigRes = (await harness
      .getSignatureHelpProvider()
      .provideSignatureHelp(
        harness.model,
        { lineNumber: 4, column: 23 },
        token,
        { triggerCharacter: "(" },
      )) as { value: { activeParameter: number; signatures: Array<{ label: string }> } };
    expect(sigRes.value.activeParameter).toBe(1);
    expect(sigRes.value.signatures[0]?.label).toBe("DraftMultiply(x int, y int) int");

    const codeActionsRes = await harness.getCodeActionProvider().provideCodeActions(
      harness.model,
      { startLineNumber: 4, startColumn: 15, endLineNumber: 4, endColumn: 23 },
      {
        markers: [
          {
            message: "undefined: DraftMul",
            severity: 8,
            code: "UndeclaredName",
            startLineNumber: 4,
            startColumn: 15,
            endLineNumber: 4,
            endColumn: 23,
          },
        ],
      },
      token,
    );
    // Action touching closed.go is filtered out so closed files are never partially edited or written to disk
    expect(codeActionsRes.actions).toHaveLength(1);
    expect(codeActionsRes.actions[0]?.title).toBe("Complete call and update helper");

    const cmd = codeActionsRes.actions[0]!.command!;
    const handler = harness.commands.get(cmd.id)!;
    handler(null, ...(cmd.arguments ?? []));

    expect(onWorkspaceDocumentChanges).toHaveBeenCalledWith([
      {
        filePath: "helper.go",
        before: "package main\n\nfunc Helper() int { return 1 }\n",
        after: "package main\n\nfunc Helper() int { return 42 }\n",
      },
    ]);
    expect(harness.executedEdits).toHaveLength(1);
    expect(harness.executedEdits[0]?.edits).toEqual([
      {
        range: {
          startLineNumber: 4,
          startColumn: 15,
          endLineNumber: 4,
          endColumn: 23,
        },
        text: "DraftMultiply(2, 3)",
      },
    ]);

    registration.dispose();
    expect(harness.disposed).toContain("hover");
    expect(harness.disposed).toContain("completion");
    expect(harness.disposed).toContain("signatureHelp");
    expect(harness.disposed).toContain("codeAction");
  });

  it("rejects overlapping or out-of-bounds text edits in applyTextEditsToDocumentString", () => {
    const src = "line1\nline2\n";
    expect(
      applyTextEditsToDocumentString(src, [
        { startLine: 0, startCharacter: 0, endLine: 0, endCharacter: 5, newText: "first" },
        { startLine: 1, startCharacter: 0, endLine: 1, endCharacter: 5, newText: "second" },
      ]),
    ).toBe("first\nsecond\n");

    expect(
      applyTextEditsToDocumentString(src, [
        { startLine: 0, startCharacter: 0, endLine: 0, endCharacter: 4, newText: "a" },
        { startLine: 0, startCharacter: 2, endLine: 0, endCharacter: 5, newText: "b" },
      ]),
    ).toBeNull();

    expect(
      applyTextEditsToDocumentString(src, [
        { startLine: 9, startCharacter: 0, endLine: 9, endCharacter: 1, newText: "oob" },
      ]),
    ).toBeNull();
  });
});
