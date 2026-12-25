import { describe, expect, it, vi } from "vitest";
import type * as Monaco from "monaco-editor";
import { getMonacoLanguage, registerEditorLanguageContribution, type EditorLanguageContribution } from "../Editor/monacoLanguage";
import { configureLocalMonaco } from "../../monaco/bootstrap";

function language(id: string, extensions: string[]): EditorLanguageContribution {
  return { id, aliases: [], extensions, tokenizer: { tokenizer: { root: [] } } };
}

function fakeMonaco() {
  const languages = {
    getLanguages: vi.fn(() => []),
    register: vi.fn(),
    setMonarchTokensProvider: vi.fn(),
  };
  return { languages, monaco: { languages } as unknown as typeof Monaco };
}

describe("bundled editor language contributions", () => {
  it("resolves an installed extension while retaining explicit language precedence", () => {
    const { monaco, languages } = fakeMonaco();
    const contribution = language("sample-editor-language", [".sampleeditor"]);
    expect(registerEditorLanguageContribution(monaco, contribution)).toBe(true);
    expect(registerEditorLanguageContribution(monaco, contribution)).toBe(true);
    expect(registerEditorLanguageContribution(monaco, language(contribution.id, [".sampleeditor"]))).toBe(false);
    expect(languages.register).toHaveBeenCalledOnce();
    expect(getMonacoLanguage("plaintext", "file.SAMPLEEDITOR")).toBe(contribution.id);
    expect(getMonacoLanguage("java", "file.sampleeditor")).toBe("java");
  });

  it("refuses existing languages, extensions and invalid identifiers", () => {
    const { monaco, languages } = fakeMonaco();
    expect(registerEditorLanguageContribution(monaco, language("java", [".newextension"]))).toBe(false);
    expect(registerEditorLanguageContribution(monaco, language("other-language", [".java"]))).toBe(false);
    expect(registerEditorLanguageContribution(monaco, language("../invalid", [".example"]))).toBe(false);
    expect(languages.register).not.toHaveBeenCalled();
    expect(getMonacoLanguage("plaintext", "file.java")).toBe("java");
  });

  it("does not replace another Monaco contribution", () => {
    const { monaco, languages } = fakeMonaco();
    languages.getLanguages.mockReturnValue([{ id: "existing", aliases: ["Taken"], extensions: [".taken"] }] as never);
    expect(registerEditorLanguageContribution(monaco, language("taken", [".fresh"]))).toBe(false);
    expect(registerEditorLanguageContribution(monaco, language("different", [".TAKEN"]))).toBe(false);
    expect(languages.register).not.toHaveBeenCalled();
  });

  it("does not route files to a tokenizer that failed to install", () => {
    const { monaco, languages } = fakeMonaco();
    languages.setMonarchTokensProvider.mockImplementation(() => { throw new Error("failed"); });
    expect(registerEditorLanguageContribution(monaco, language("failed-editor-language", [".failededitor"]))).toBe(false);
    expect(getMonacoLanguage("plaintext", "file.failededitor")).toBe("plaintext");
  });

  it("disposes the tokenizer if Monaco refuses the language registration", () => {
    const { monaco, languages } = fakeMonaco();
    const dispose = vi.fn();
    languages.setMonarchTokensProvider.mockReturnValue({ dispose } as never);
    languages.register.mockImplementation(() => { throw new Error("failed"); });
    expect(registerEditorLanguageContribution(monaco, language("failed-register-language", [".failedregister"]))).toBe(false);
    expect(dispose).toHaveBeenCalledOnce();
    expect(getMonacoLanguage("plaintext", "file.failedregister")).toBe("plaintext");
  });

  it("allows retry after a real Monaco tokenizer rejects an invalid definition", () => {
    const monaco = configureLocalMonaco();
    const id = "retry-editor-language";
    const invalid = { ...language(id, [".retryeditor"]), tokenizer: { tokenizer: { root: [{ include: "@missing" }] } } };
    expect(registerEditorLanguageContribution(monaco, invalid)).toBe(false);
    expect(monaco.languages.getLanguages().some(item => item.id === id)).toBe(false);
    const valid: EditorLanguageContribution = {
      ...language(id, [".retryeditor"]),
      tokenizer: { tokenizer: { root: [[/hello/, "keyword"]] } },
    };
    expect(registerEditorLanguageContribution(monaco, valid)).toBe(true);
    expect(getMonacoLanguage("plaintext", "file.retryeditor")).toBe(id);
    expect(monaco.editor.tokenize("hello", id)[0][0].type).toMatch(/^keyword/);
  });
});
