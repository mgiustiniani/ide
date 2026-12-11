import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";

type Template = { label: string; detail: string; insertText: string };

export function registerEditorTemplates({
  api, model, language, templates, standalone = false, canOffer,
}: {
  api: typeof Monaco;
  model: Monaco.editor.ITextModel;
  language: "java" | "kotlin";
  templates: () => readonly Template[];
  standalone?: boolean;
  canOffer?: (position: Monaco.Position) => boolean;
}): Monaco.IDisposable {
  return api.languages.registerCompletionItemProvider(language, {
    provideCompletionItems(candidate, position, context) {
      if (candidate !== model || model.isDisposed()) return { suggestions: [] };

      const { lineNumber, column } = position;
      const word = model.getWordAtPosition(position);
      const startColumn = word?.startColumn ?? column;
      const endColumn = word?.endColumn ?? column;
      if (standalone) {
        const line = model.getLineContent(lineNumber);
        if (line.slice(0, startColumn - 1).trim() || line.slice(endColumn - 1).trim())
          return { suggestions: [] };
      }

      const prefix = column > startColumn
        ? model.getValueInRange({ startLineNumber: lineNumber, endLineNumber: lineNumber,
            startColumn, endColumn: column })
        : "";
      if (!prefix && context.triggerKind !== 0) return { suggestions: [] };

      const matches = templates().filter(template => template.label.startsWith(prefix.toLowerCase()));
      if (!matches.length || (canOffer && !canOffer(position))) return { suggestions: [] };
      const range = new api.Range(lineNumber, startColumn, lineNumber, endColumn);
      return {
        suggestions: matches.map(template => ({
          ...template,
          kind: api.languages.CompletionItemKind.Snippet,
          filterText: template.label,
          sortText: `${language === "java" ? "00" : "zz"}-template-${template.label}`,
          insertTextRules: api.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          range,
        })),
      };
    },
  });
}
