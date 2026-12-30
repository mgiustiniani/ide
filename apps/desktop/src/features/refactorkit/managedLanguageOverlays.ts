import type { LanguageUnsavedOverlay, ManagedRefactorLanguageId } from "@ide/contracts";
import { managedLanguageForFile } from "./useMultiLanguageDiagnosticsController";

const MAX_OVERLAY_FILES = 16;
const MAX_OVERLAY_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_OVERLAY_BYTES = 4 * 1024 * 1024;
const UTF8_ENCODER = new TextEncoder();

export interface EditorOverlaySourceState {
  readonly tabs: readonly {
    readonly filePath: string;
    readonly isDirty: boolean;
  }[];
  readonly contents: Readonly<Record<string, string>>;
}

function sameLanguageFamily(
  targetLanguage: ManagedRefactorLanguageId,
  candidateLanguage: ManagedRefactorLanguageId | null,
): boolean {
  if (!candidateLanguage) return false;
  if (targetLanguage === candidateLanguage) return true;
  if (
    (targetLanguage === "cpp" || targetLanguage === "objc") &&
    (candidateLanguage === "cpp" || candidateLanguage === "objc")
  ) {
    return true;
  }
  const isWeb = (id: ManagedRefactorLanguageId) =>
    id === "html" || id === "css" || id === "typescript";
  return isWeb(targetLanguage) && isWeb(candidateLanguage);
}

/**
 * Collects bounded in-memory unsaved editor buffers for a managed language LSP
 * operation without writing any dirty buffer to disk.
 */
export function collectManagedUnsavedOverlays(
  state: EditorOverlaySourceState,
  languageId: ManagedRefactorLanguageId,
  primaryFile: string,
  explicitPrimaryUnsavedContent?: string,
): {
  readonly unsavedContent?: string;
  readonly unsavedOverlays?: readonly LanguageUnsavedOverlay[];
} {
  let totalBytes = 0;
  let fileCount = 0;
  let unsavedContent: string | undefined;

  const primaryTab = state.tabs.find((tab) => tab.filePath === primaryFile);
  const candidatePrimary =
    explicitPrimaryUnsavedContent !== undefined
      ? explicitPrimaryUnsavedContent
      : primaryTab?.isDirty && typeof state.contents[primaryFile] === "string"
        ? state.contents[primaryFile]
        : undefined;

  if (candidatePrimary !== undefined) {
    const bytes = UTF8_ENCODER.encode(candidatePrimary).byteLength;
    if (bytes <= MAX_OVERLAY_FILE_BYTES) {
      unsavedContent = candidatePrimary;
      totalBytes += bytes;
      fileCount += 1;
    }
  }

  const companions: LanguageUnsavedOverlay[] = [];
  for (const tab of state.tabs) {
    if (!tab.isDirty || tab.filePath === primaryFile) continue;
    if (fileCount >= MAX_OVERLAY_FILES) break;
    if (!sameLanguageFamily(languageId, managedLanguageForFile(tab.filePath))) continue;
    const text = state.contents[tab.filePath];
    if (typeof text !== "string") continue;
    const bytes = UTF8_ENCODER.encode(text).byteLength;
    if (bytes > MAX_OVERLAY_FILE_BYTES || totalBytes + bytes > MAX_TOTAL_OVERLAY_BYTES) {
      continue;
    }
    companions.push({ file: tab.filePath, content: text });
    totalBytes += bytes;
    fileCount += 1;
  }

  return {
    ...(unsavedContent !== undefined ? { unsavedContent } : {}),
    ...(companions.length > 0 ? { unsavedOverlays: companions } : {}),
  };
}
