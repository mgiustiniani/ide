import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import { expect, it, vi } from "vitest";
import { registerKotlinTemplates, type KotlinTestTemplateFramework } from "./kotlinTemplates";

function completions(text: string, word: Monaco.editor.IWordAtPosition | undefined, column: number,
  filePath = "Demo.kt", testFrameworks?: readonly KotlinTestTemplateFramework[]) {
  const dispose = vi.fn();
  const tokenization = {
    hasTokens: true,
    isCheapToTokenize: vi.fn(() => true),
    getTokenTypeIfInsertingCharacter: vi.fn(() => 0),
  };
  const model = {
    tokenization,
    isDisposed: () => false,
    getWordAtPosition: () => word,
    getLineContent: () => text,
    getValueInRange: ({ startColumn, endColumn }: Monaco.IRange) => text.slice(startColumn - 1, endColumn - 1),
  } as unknown as Monaco.editor.ITextModel;
  const register = vi.fn((_language: string, _provider: Monaco.languages.CompletionItemProvider) => ({ dispose }));
  const api = {
    Range: class {
      constructor(
        public startLineNumber: number, public startColumn: number,
        public endLineNumber: number, public endColumn: number,
      ) {}
    },
    languages: {
      registerCompletionItemProvider: register,
      CompletionItemKind: { Snippet: 14 },
      CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
    },
  } as unknown as typeof Monaco;
  const registration = registerKotlinTemplates({ api, model, filePath, testFrameworks });
  const [language, provider] = register.mock.calls[0]!;
  expect(language).toBe("kotlin");
  return {
    get(candidate = model, triggerKind: Monaco.languages.CompletionTriggerKind = 0) {
      const position = { lineNumber: 1, column } as Monaco.Position;
      return (provider.provideCompletionItems(candidate, position, { triggerKind },
        {} as Monaco.CancellationToken) as Monaco.languages.CompletionList).suggestions;
    },
    dispose,
    registration,
    tokenization,
  };
}

it("replaces the typed Kotlin word, including its suffix, with navigable snippet placeholders", () => {
  const editor = completions("  forLater", { word: "forLater", startColumn: 3, endColumn: 11 }, 6);
  expect(editor.get()).toEqual([expect.objectContaining({
    label: "forin",
    insertText: "for (${1:item} in ${2:items}) {\n\t$0\n}",
    insertTextRules: 4,
    range: { startLineNumber: 1, startColumn: 3, endLineNumber: 1, endColumn: 11 },
  })]);
  expect(editor.get({} as Monaco.editor.ITextModel)).toEqual([]);
  editor.registration.dispose();
  expect(editor.dispose).toHaveBeenCalledOnce();
});

it("keeps local templates out of qualified names and lines containing other code", () => {
  expect(completions("object.pri", { word: "pri", startColumn: 8, endColumn: 11 }, 11).get()).toEqual([]);
  expect(completions("forin(items)", { word: "forin", startColumn: 1, endColumn: 6 }, 6).get()).toEqual([]);
  expect(completions("", undefined, 1).get(undefined, 1)).toEqual([]);
});

it("offers an entry point in a Kotlin source file and ordinary templates in scripts", () => {
  const list = (file: string) => completions("", undefined, 1, file).get().map(item => item.label);
  expect(list("Demo.kt")).toEqual(["main", "fun", "forin", "when", "trycatch", "println"]);
  expect(list("Demo.kts")).toEqual(["fun", "forin", "when", "trycatch", "println"]);
});

it("inserts only the admitted JVM test framework and does not add imports", () => {
  const editor = completions("test", { word: "test", startColumn: 1, endColumn: 5 }, 5, "Demo.kt", ["junit5"]);
  expect(editor.get()).toEqual([expect.objectContaining({ label: "test5",
    insertText: "class ${1:ExampleTest} {\n\t@org.junit.jupiter.api.Test\n\tfun ${2:works}() {\n\t\t$0\n\t}\n}",
  })]);
  expect(completions("test", { word: "test", startColumn: 1, endColumn: 5 }, 5, "Demo.kts", ["junit5"]).get()).toEqual([]);
});

it.each([1, 2])("withholds Kotlin snippets in a non-code token (%s), including at an empty caret", tokenType => {
  const prefix = completions("mai", { word: "mai", startColumn: 1, endColumn: 4 }, 4);
  const empty = completions("  ", undefined, 3, "Demo.kts");
  prefix.tokenization.getTokenTypeIfInsertingCharacter.mockReturnValue(tokenType);
  empty.tokenization.getTokenTypeIfInsertingCharacter.mockReturnValue(tokenType);
  expect(prefix.get()).toEqual([]);
  expect(empty.get()).toEqual([]);
  expect(empty.tokenization.getTokenTypeIfInsertingCharacter).toHaveBeenCalledWith(1, 3, "x");
});

it("keeps Kotlin snippets out of unverified lexical contexts without forcing distant tokenization", () => {
  const editor = completions("mai", { word: "mai", startColumn: 1, endColumn: 4 }, 4);
  editor.tokenization.isCheapToTokenize.mockReturnValue(false);
  expect(editor.get()).toEqual([]);
  expect(editor.tokenization.getTokenTypeIfInsertingCharacter).not.toHaveBeenCalled();
  editor.tokenization.isCheapToTokenize.mockReturnValue(true);
  editor.tokenization.hasTokens = false;
  expect(editor.get()).toEqual([]);
  editor.tokenization.hasTokens = true;
  expect(editor.get()).toEqual([expect.objectContaining({ label: "main" })]);
});
