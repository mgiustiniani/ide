import type { EditorStoreSlice } from "@ide/web-core/state";
import type { EditorViewModel } from "@ide/web-core/view-models";
import { noKotlinDraftCompanions, type KotlinDraftBuffer } from "./kotlinDraftOverlay";

type BufferIdentity = Pick<EditorViewModel, "bufferLifetime" | "bufferVersion">;

export function isStandaloneKotlinScript(path: string): boolean {
  return path.endsWith(".kts") && !/\.(?:gradle|main)\.kts$/u.test(path);
}

function dirtyJvmCompanions(state: EditorStoreSlice, path: string, prefix: string) {
  return state.tabs.filter(tab => tab.isDirty && tab.filePath !== path &&
    tab.filePath.startsWith(prefix) && /\.(kt|java)$/.test(tab.filePath));
}

export function readKotlinDraftCompanions(
  state: EditorStoreSlice, editor: BufferIdentity, path: string, prefix: string,
  allowCompanions: boolean, suffixes: readonly string[] = [".kt"],
) {
  return captureCompanions(state, editor, dirtyJvmCompanions(state, path, prefix), allowCompanions, suffixes);
}

function captureCompanions(
  state: EditorStoreSlice, editor: BufferIdentity, tabs: EditorStoreSlice["tabs"],
  allowCompanions: boolean, suffixes: readonly string[] = [".kt"],
) {
  if (tabs.length === 0) return noKotlinDraftCompanions;
  if (!allowCompanions) return null;
  const companions: KotlinDraftBuffer[] = [];
  for (const { filePath, isNew } of tabs) {
    const lifetime = editor.bufferLifetime(filePath);
    const text = state.contents[filePath];
    const savedBase = state.lastSavedContents[filePath];
    if (isNew || !suffixes.some(suffix => filePath.endsWith(suffix)) || !lifetime ||
      text === undefined || savedBase === undefined) return null;
    companions.push({ path: filePath, text, savedBase, lifetime, version: editor.bufferVersion(filePath) + 1 });
  }
  return companions.sort((left, right) => left.path.localeCompare(right.path));
}

interface DocumentCapture {
  path?: string;
  projectPrefix: string;
  allowCompanions: boolean;
  includeJava: boolean;
  gradleSyntax: boolean;
  buildInputsRevision: number;
  getBuildInputBlock(path: string): string | undefined;
}

/** Captures the editor inputs a Kotlin operation must recheck before publishing its result. */
export function readKotlinEditorDocument(state: EditorStoreSlice, editor: BufferIdentity, capture: DocumentCapture) {
  const path = capture.path ?? state.activeFilePath;
  if (!path || !/\.kts?$/.test(path)) return null;
  const tab = state.tabs.find(candidate => candidate.filePath === path);
  const lifetime = editor.bufferLifetime(path);
  const text = state.contents[path];
  if (!tab || !lifetime || text === undefined) return null;

  const { projectPrefix, allowCompanions, includeJava, gradleSyntax } = capture;
  const script = path.endsWith(".kts");
  const inProject = path.startsWith(projectPrefix);
  const canCheckScript = isStandaloneKotlinScript(path) || (gradleSyntax && path.endsWith(".gradle.kts"));
  const otherTabs = script ? [] : dirtyJvmCompanions(state, path, projectPrefix);
  const companions = captureCompanions(
    state, editor, otherTabs, allowCompanions, includeJava ? [".kt", ".java"] : undefined,
  );
  const buildInputBlock = capture.getBuildInputBlock(path);
  return {
    path, text, lifetime, version: editor.bufferVersion(path) + 1, companions,
    savedBase: tab.isDirty ? state.lastSavedContents[path] : text,
    buildInputBlock,
    buildInputsRevision: script ? undefined : capture.buildInputsRevision,
    bufferDirty: tab.isDirty,
    dirty: tab.isDirty || Boolean(tab.isNew) || otherTabs.length > 0 || Boolean(buildInputBlock),
    canCheckDraft: Boolean(!buildInputBlock && !tab.isNew && companions &&
      (tab.isDirty || companions.length > 0) && (script ? canCheckScript : inProject)),
  };
}
