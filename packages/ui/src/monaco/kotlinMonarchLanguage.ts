import type { languages } from "monaco-editor";

function lineStringText(token: string): languages.IExpandedMonarchLanguageAction {
  return {
    cases: {
      "@eos": { token: "string.invalid", next: "@pop" },
      "@default": token,
    },
  };
}

export function kotlinMonarchLanguage(language: languages.IMonarchLanguage): languages.IMonarchLanguage {
  return {
    ...language,
    unicode: true,
    start: "fileStart",
    identifierPart: /[\p{L}\p{Nd}_]/u,
    identifier: /[\p{L}_]@identifierPart*/u,
    decimalDigits: /\d+(?:_+\d+)*/,
    decimalExponent: /[eE][+-]?@decimalDigits/,
    integerSuffix: /(?:[uU][lL]?|[lL])/,
    tokenizer: {
      ...language.tokenizer,
      fileStart: [
        [/^#![^\r\n]*/, { token: "comment.shebang", switchTo: "@root" }],
        [/^/, { token: "@rematch", switchTo: "@root" }],
      ],
      root: [
        // Consume the whole range operator before looking for a leading-dot float.
        [/\.\.<?/, "delimiter"],
        [/(?:@decimalDigits)?\.@decimalDigits(?:@decimalExponent)?[fF]?/, "number.float"],
        [/@decimalDigits(?:@decimalExponent[fF]?|[fF])/, "number.float"],
        [/0[xX][\dA-Fa-f]+(?:_+[\dA-Fa-f]+)*(?:@integerSuffix)?/, "number.hex"],
        [/0[bB][01]+(?:_+[01]+)*(?:@integerSuffix)?/, "number.binary"],
        [/(?:0|[1-9](?:[\d_]*\d)?)(?:@integerSuffix)?/, "number"],
        [/[\p{Lu}\p{Lt}]@identifierPart*/u, "type.identifier"],
        [/@identifier/, { cases: { "@keywords": { token: "keyword.$0" }, "@default": "identifier" } }],
        [/[@][ \t]*@identifier/, "annotation"],
        // Keep identifier coloring and classify the quoted text as string content for bracket matching.
        [/`[^`\r\n]+`/, "identifier.escaped.string"],
        // Distinguish an opening raw string delimiter from the same quotes inside literal text.
        [/"""/, "delimiter.rawString", "@multistring"],
        // Enter the string state even while the closing quote is missing.
        // The stock unterminated-string rule would consume the template expression as text.
        [/"(?!"")/, { cases: { "@eos": "string.invalid", "@default": { token: "string", next: "@string" } } }],
        [/(')(\\(?:[tbrn'"\\$]|u[0-9A-Fa-f]{4}))(')/, ["string", "string.escape", "string"]],
        [/'[^'\\\r\n]'/, "string"],
        // Keep brackets inside a malformed character literal out of the Kotlin bracket stream.
        [/'(?:\\[^\r\n]?|[^'\\\r\n])*'?/, "string.invalid"],
        ...language.tokenizer.root.filter(rule =>
          !Array.isArray(rule) || typeof rule[1] !== "string" || !/^number(?:\.|$)/.test(rule[1])),
      ],
      string: [
        // An expression can return to this state just after the last character of a line.
        [/^/, { token: "@rematch", next: "@pop" }],
        { include: "@kotlinTemplateStart" },
        [/"/, "string", "@pop"],
        [/@escapes/, lineStringText("string.escape")],
        [/\\\$/, lineStringText("string.escape")],
        [/\\./, lineStringText("string.escape.invalid")],
        [/[^"\\$]+|[\\$]/, lineStringText("string")],
      ],
      multistring: [
        { include: "@kotlinTemplateStart" },
        // A raw string keeps backslashes literal, including next to the closing quotes.
        [/"{3,}/, "string", "@pop"],
        [/[^"$]+|["$]/, "string"],
      ],
      kotlinTemplateStart: [
        [/(\$)(\{)/, ["string", { token: "@brackets", next: "@kotlinTemplateExpression" }]],
        [/(\$)(`[^`\r\n]+`)/, ["string", "variable.escaped.string"]],
        [/(\$)(@identifier)/, ["string", {
          cases: { this: "keyword", "@default": "variable" },
        }]],
      ],
      kotlinTemplateExpression: [
        [/\{/, "@brackets", "@push"],
        [/\}/, "@brackets", "@pop"],
        { include: "@root" },
      ],
    },
  };
}
