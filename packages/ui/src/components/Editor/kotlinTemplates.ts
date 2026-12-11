import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import { registerEditorTemplates } from "./editorTemplates";

export type KotlinTestTemplateFramework = "junit4" | "junit5" | "testng";

// Monaco's model tokenizer keeps the lexical state inherited from the preceding line.
// The pinned Monaco version uses this same character probe for automatic bracket insertion.
type TokenizedModel = Monaco.editor.ITextModel & { tokenization?: {
  readonly hasTokens: boolean;
  isCheapToTokenize(lineNumber: number): boolean;
  getTokenTypeIfInsertingCharacter(lineNumber: number, column: number, character: string): number;
} };

const KOTLIN_MAIN = {
  label: "main",
  detail: "Kotlin main function",
  insertText: "fun main() {\n\t$0\n}",
};

const KOTLIN_TEMPLATES = [
  {
    label: "fun",
    detail: "Kotlin function",
    insertText: "fun ${1:name}(${2:}) {\n\t$0\n}",
  },
  {
    label: "forin",
    detail: "Kotlin for loop",
    insertText: "for (${1:item} in ${2:items}) {\n\t$0\n}",
  },
  {
    label: "when",
    detail: "Kotlin when expression",
    insertText: "when (${1:value}) {\n\t${2:condition} -> ${3:TODO()}\n\telse -> ${4:TODO()}\n}$0",
  },
  {
    label: "trycatch",
    detail: "Kotlin try/catch block",
    insertText: "try {\n\t${1:TODO()}\n} catch (${2:error}: ${3:Exception}) {\n\t$0\n}",
  },
  {
    label: "println",
    detail: "Print to standard output",
    insertText: "println(${1:value})$0",
  },
] as const;

function testTemplates(
  label: string, assertion: string, detail: string, annotation: string, assertionCall: string,
) {
  return [
    { label, detail: `${detail} test class`,
      insertText: `class \${1:ExampleTest} {\n\t@${annotation}\n\tfun \${2:works}() {\n\t\t$0\n\t}\n}` },
    { label: assertion, detail: `${detail} equality assertion`, insertText: assertionCall },
  ];
}

const KOTLIN_TEST_TEMPLATES = {
  junit4: testTemplates("test4", "assert4", "JUnit 4", "org.junit.Test",
    "org.junit.Assert.assertEquals(${1:expected}, ${2:actual})$0"),
  junit5: testTemplates("test5", "assert5", "JUnit Jupiter", "org.junit.jupiter.api.Test",
    "org.junit.jupiter.api.Assertions.assertEquals(${1:expected}, ${2:actual})$0"),
  testng: testTemplates("testng", "assertng", "TestNG", "org.testng.annotations.Test",
    "org.testng.Assert.assertEquals(${1:actual}, ${2:expected})$0"),
};

export function registerKotlinTemplates({
  api, model, filePath, testFrameworks = [],
}: {
  api: typeof Monaco;
  model: Monaco.editor.ITextModel;
  filePath: string;
  testFrameworks?: readonly KotlinTestTemplateFramework[];
}): Monaco.IDisposable {
  const entries = filePath.endsWith(".kt")
    ? [KOTLIN_MAIN, ...KOTLIN_TEMPLATES, ...testFrameworks.flatMap(framework => KOTLIN_TEST_TEMPLATES[framework])]
    : KOTLIN_TEMPLATES;
  return registerEditorTemplates({
    api, model, language: "kotlin", templates: () => entries, standalone: true,
    canOffer: ({ lineNumber, column }) => {
      const tokens = (model as TokenizedModel).tokenization;
      if (!tokens?.isCheapToTokenize(lineNumber)) return false;
      const tokenType = tokens.getTokenTypeIfInsertingCharacter(lineNumber, column, "x");
      return tokens.hasTokens && tokenType === 0; // StandardTokenType.Other
    },
  });
}
