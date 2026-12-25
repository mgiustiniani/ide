import { describe, expect, it } from "vitest";
import { configureLocalMonaco } from "@ide/ui/monaco/bootstrap";
import { getMonacoLanguage, getMonacoModelPath } from "@ide/ui/components/Editor/monacoLanguage";
import { registerDesktopEditorLanguages } from "../../composition/editorLanguages";

if (!registerDesktopEditorLanguages()) throw new Error("UnrealScript registration failed");

describe("UnrealScript editor language", () => {
  it("resolves XCOM 2 source and include extensions without overriding an explicit language", () => {
    expect(getMonacoLanguage("plaintext", "Mods/Example/Src/Example/Classes/Example.uc")).toBe("unrealscript");
    expect(getMonacoLanguage("plaintext", "Mods/Example/Src/extra_globals.UCI")).toBe("unrealscript");
    expect(getMonacoLanguage("java", "Example.uc")).toBe("java");
    expect(getMonacoLanguage("plaintext", "Example.txt")).toBe("plaintext");
    expect(getMonacoLanguage("plaintext", "uc")).toBe("plaintext");
  });

  it("recognizes reserved filename characters without treating them as URI separators", () => {
    expect(getMonacoLanguage("plaintext", "Mods/Campaign#2/Ability?draft.uc")).toBe("unrealscript");
    expect(getMonacoLanguage("plaintext", "file:///Mods/Ability.uc?version=2#view")).toBe("unrealscript");
  });

  it("keeps filename characters in the Monaco model path", () => {
    const monaco = configureLocalMonaco();
    const filePath = "Mods/Campaign#2/Ability?draft.uc";
    const uri = monaco.Uri.parse(getMonacoModelPath(filePath));
    expect(uri.path).toBe(`/${filePath}`);
    expect(uri.query).toBe("");
    expect(uri.fragment).toBe("");
  });

  it("tokenizes XCOM-style declarations, macros, names, strings and multiline comments", () => {
    const source = [
      "Class X2Example Extends X2Ability config(GameData);",
      "var config int Damage; // class inside a comment",
      "`define EXAMPLE 1",
      "event OnInit() { local name EventId; EventId = 'Event.Name'; }",
      '  `log("class function");',
      "/* event inside",
      "   a multiline comment */",
      "defaultproperties { Damage = 10 }",
    ];
    const monaco = configureLocalMonaco();
    expect(monaco.languages.getLanguages().some(({ id }) => id === "unrealscript")).toBe(true);
    const lines = monaco.editor.tokenize(source.join("\n"), "unrealscript");
    const typeAt = (line: number, fragment: string) => {
      const offset = source[line].indexOf(fragment);
      expect(offset).toBeGreaterThanOrEqual(0);
      return [...lines[line]].reverse().find((token) => token.offset <= offset)?.type;
    };
    expect(typeAt(0, "Class")).toMatch(/^keyword/);
    expect(typeAt(0, "Extends")).toMatch(/^keyword/);
    expect(typeAt(1, "int")).toMatch(/^type/);
    expect(typeAt(1, "//")).toMatch(/^comment/);
    expect(typeAt(2, "`define")).toMatch(/^metatag/);
    expect(typeAt(3, "'Event.Name'")).toMatch(/^string/);
    expect(typeAt(4, '"class function"')).toMatch(/^string/);
    expect(typeAt(5, "event")).toMatch(/^comment/);
    expect(typeAt(6, "multiline")).toMatch(/^comment/);
    expect(typeAt(7, "defaultproperties")).toMatch(/^keyword/);
  });
});
