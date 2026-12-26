// ---------------------------------------------------------------------------
// @ide/ui – Document language registration for Monaco
// ---------------------------------------------------------------------------
// Monarch token definitions for AsciiDoc and reStructuredText so the editor
// applies syntax highlighting for markup/documentation files.

import type * as Monaco from "monaco-editor";

export const ASCII_DOC_LANGUAGE_ID = "asciidoc";
export const RST_LANGUAGE_ID = "rst";
export const MARKDOWN_LANGUAGE_ID = "markdown";
export const DIFF_LANGUAGE_ID = "diff";

/** Map a document kind to the Monaco language id used by the editor pane. */
export function getDocumentEditorLanguage(kind: string): string {
  if (kind === "asciidoc") return ASCII_DOC_LANGUAGE_ID;
  if (kind === "rst") return RST_LANGUAGE_ID;
  if (kind === "markdown") return MARKDOWN_LANGUAGE_ID;
  return "plaintext";
}

/** Register AsciiDoc, reStructuredText, and diff/patch languages with Monaco. */
export function registerDocumentLanguages(monaco: typeof Monaco): void {
  monaco.languages.register({
    id: ASCII_DOC_LANGUAGE_ID,
    extensions: [".adoc", ".asciidoc"],
    aliases: ["AsciiDoc", "asciidoc"],
  });
  monaco.languages.setMonarchTokensProvider(ASCII_DOC_LANGUAGE_ID, {
    defaultToken: "",
    tokenPostfix: ".adoc",
    tokenizer: {
      root: [
        [/^\/\/\/\/.*$/, "comment", "@commentBlock"],
        [/^\/\/.*$/, "comment"],
        [/^(=+)\s+.*$/, "type.identifier"],
        [/^:[A-Za-z0-9_-]+!?:.*$/, "attribute.name"],
        [/^\[(NOTE|TIP|IMPORTANT|WARNING|CAUTION|source|quote|mermaid|cols|options)[^\]]*\]$/, "keyword"],
        [/^(NOTE|TIP|IMPORTANT|WARNING|CAUTION):\s/, "keyword"],
        [/^(include|image|ifdef|ifndef|endif)::.*\[.*\]$/, "metatag"],
        [/^(\|===|----|====|____|\*\*\*\*|'''|\.{3})\s*$/, "delimiter"],
        [/^\.[^.\s].*$/, "variable.name"],
        [/https?:\/\/[^\s\[]+(?:\[[^\]]*\])?/, "string.link"],
        [/(link|xref):[^\s\[]+\[[^\]]*\]/, "string.link"],
        [/<<[^>]+>>/, "string.link"],
        [/`[^`]+`/, "string"],
        [/\*\*[^*]+\*\*/, "strong"],
        [/\*[^*\s][^*]*\*/, "strong"],
        [/_[^_\s][^_]*_/, "emphasis"],
      ],
      commentBlock: [
        [/^\/\/\/\/.*$/, "comment", "@pop"],
        [/.*/, "comment"],
      ],
    },
  });

  monaco.languages.register({
    id: RST_LANGUAGE_ID,
    extensions: [".rst", ".rest"],
    aliases: ["reStructuredText", "rst"],
  });
  monaco.languages.setMonarchTokensProvider(RST_LANGUAGE_ID, {
    defaultToken: "",
    tokenPostfix: ".rst",
    tokenizer: {
      root: [
        [/\.\.\s+.*$/, "comment"],
        [/^(={3,}|-{3,})\s*$/, "type.identifier"],
        [/`[^`]*`/, "emphasis"],
        [/\*\*[^*]*\*\*/, "strong"],
      ],
    },
  });

  monaco.languages.register({
    id: DIFF_LANGUAGE_ID,
    extensions: [".diff", ".patch"],
    aliases: ["Diff", "diff", "patch"],
  });
  monaco.languages.setMonarchTokensProvider(DIFF_LANGUAGE_ID, {
    defaultToken: "",
    tokenPostfix: ".diff",
    tokenizer: {
      root: [
        [/^(diff --git|index |--- |\+\+\+ ).*$/, "keyword"],
        [/^@@.*@@.*$/, "type.identifier"],
        [/^\+.*$/, "string"],
        [/^-.*$/, "invalid"],
      ],
    },
  });
}
