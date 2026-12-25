import type { EditorLanguageContribution } from "@ide/ui/components/Editor/monacoLanguage";

/** Lexical highlighting only; project analysis remains the engine's responsibility. */
export const unrealScriptLanguage: EditorLanguageContribution = {
  id: "unrealscript",
  extensions: [".uc", ".uci"],
  aliases: ["UnrealScript"],
  tokenizer: {
    ignoreCase: true,
    tokenPostfix: ".uc",
    keywords: [
      "class", "extends", "within", "abstract", "config", "const", "default", "defaultproperties",
      "delegate", "do", "else", "enum", "event", "false", "final", "for", "foreach", "function",
      "if", "interface", "local", "native", "none", "out", "private", "protected", "public", "return",
      "self", "simulated", "state", "static", "struct", "super", "switch", "true", "var", "while",
    ],
    types: ["array", "bool", "byte", "float", "int", "name", "object", "rotator", "string", "vector"],
    tokenizer: {
      root: [
        [/\/\/.*$/, "comment"],
        [/\/\*/, "comment", "@comment"],
        [/`[a-zA-Z_]\w*/, "metatag"],
        [/"/, "string.quote", "@string"],
        [/'(?:[^'\\]|\\.)*'/, "string"],
        [/[a-zA-Z_]\w*/, { cases: { "@keywords": "keyword", "@types": "type", "@default": "identifier" } }],
        [/0x[0-9a-f]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?/i, "number"],
        [/[{}()[\]]/, "@brackets"],
      ],
      comment: [
        [/[^/*]+/, "comment"],
        [/\*\//, "comment", "@pop"],
        [/[/*]/, "comment"],
      ],
      string: [
        [/[^\\"]+/, "string"],
        [/\\./, "string.escape"],
        [/"/, "string.quote", "@pop"],
        [/$/, "string", "@pop"],
      ],
    },
  },
};
