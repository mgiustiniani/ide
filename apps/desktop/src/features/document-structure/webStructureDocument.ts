import type { TypeScriptJavaScriptLanguageId } from "@ide/contracts";
import type { EditorStoreSlice } from "@ide/web-core/state";
import type { EditorViewModel } from "@ide/web-core/view-models";

export interface WebStructureDocument {
  path: string;
  languageId: TypeScriptJavaScriptLanguageId;
  text: string;
  savedBase: string;
  lifetime: symbol;
  version: number;
  dirty: boolean;
  otherDrafts: boolean;
}

function languageForPath(path: string): TypeScriptJavaScriptLanguageId | null {
  if (/\.(?:[cm]?ts|tsx)$/u.test(path)) return "typescript";
  if (/\.(?:[cm]?js|jsx)$/u.test(path)) return "javascript";
  return null;
}

export function readWebStructureDocument(state: EditorStoreSlice, editor: EditorViewModel): WebStructureDocument | null {
  const path = state.activeFilePath;
  const languageId = path && languageForPath(path);
  if (!path || !languageId) return null;
  const tab = state.tabs.find(tab => tab.filePath === path);
  const lifetime = editor.bufferLifetime(path);
  const text = state.contents[path], savedBase = state.lastSavedContents[path];
  if (!tab || tab.isNew || !lifetime || text === undefined || savedBase === undefined) return null;
  return { path, languageId, text, savedBase, lifetime, version: editor.bufferVersion(path) + 1,
    dirty: tab.isDirty, otherDrafts: state.tabs.some(tab => tab.filePath !== path &&
      languageForPath(tab.filePath) && (tab.isDirty || tab.isNew)) };
}

export function sameWebStructureDocument(previous: WebStructureDocument, current: WebStructureDocument | null) {
  return current?.path === previous.path && current.lifetime === previous.lifetime &&
    current.version === previous.version && current.text === previous.text &&
    current.savedBase === previous.savedBase && current.dirty === previous.dirty && !current.otherDrafts;
}
