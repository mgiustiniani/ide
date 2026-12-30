import type {
  LanguageCodeActionTextEdit,
  LanguageRefactoringPreviewResult,
} from "@ide/contracts";

export interface OpenEditorBuffersSnapshot {
  readonly tabs: readonly {
    readonly filePath: string;
    readonly isNew?: boolean;
  }[];
  readonly contents: Readonly<Record<string, string>>;
}

export interface OpenDocumentContentChange {
  readonly filePath: string;
  readonly before: string;
  readonly after: string;
}

export function applyUtf16TextEdits(
  source: string,
  edits: readonly LanguageCodeActionTextEdit[],
): string | null {
  if (edits.length === 0) return source;
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lineStarts: number[] = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === "\n") {
      lineStarts.push(i + 1);
    }
  }
  const lineEndOffset = (lineIndex: number): number => {
    if (lineIndex + 1 < lineStarts.length) {
      const nextStart = lineStarts[lineIndex + 1]!;
      return nextStart >= 2 && source[nextStart - 2] === "\r" ? nextStart - 2 : nextStart - 1;
    }
    return source.length;
  };
  const toOffset = (line: number, character: number): number | null => {
    if (
      !Number.isInteger(line) ||
      !Number.isInteger(character) ||
      line < 0 ||
      character < 0 ||
      line >= lineStarts.length
    ) {
      return null;
    }
    const start = lineStarts[line]!;
    const end = lineEndOffset(line);
    if (start + character > end) return null;
    return start + character;
  };

  const resolved: { start: number; end: number; text: string }[] = [];
  for (const edit of edits) {
    const start = toOffset(edit.startLine, edit.startCharacter);
    const end = toOffset(edit.endLine, edit.endCharacter);
    if (start === null || end === null || end < start || typeof edit.newText !== "string") {
      return null;
    }
    resolved.push({
      start,
      end,
      text: edit.newText.replace(/\r\n|\r|\n/g, eol),
    });
  }
  resolved.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < resolved.length; i += 1) {
    if (resolved[i]!.start < resolved[i - 1]!.end) {
      return null;
    }
  }

  let updated = source;
  for (let i = resolved.length - 1; i >= 0; i -= 1) {
    const r = resolved[i]!;
    updated = `${updated.slice(0, r.start)}${r.text}${updated.slice(r.end)}`;
  }
  return updated;
}

/**
 * Applies an overlay refactoring preview (`applyAuthority === "editor-draft"`)
 * directly into open Monaco buffers in memory without writing any file to disk.
 * Refuses if any affected file is closed or if buffer contents changed incompatibly.
 */
export function applyDraftRefactoringPreviewToOpenBuffers(
  preview: LanguageRefactoringPreviewResult,
  snapshot: OpenEditorBuffersSnapshot,
  commitOpenDocumentChanges: (changes: readonly OpenDocumentContentChange[]) => boolean,
): readonly string[] {
  if (!preview.isOverlayPreview || preview.draftBufferApplySupported === false) {
    throw new Error(
      "This preview requires saved files on disk (file move/create/delete cannot be applied purely in editor memory).",
    );
  }
  const draftFiles = preview.draftFileEdits ?? [];
  if (draftFiles.length === 0) {
    throw new Error("No in-memory draft file edits were included in this preview.");
  }

  const openPaths = new Set(
    snapshot.tabs.filter((t) => !t.isNew).map((t) => t.filePath),
  );
  for (const fe of draftFiles) {
    if (!openPaths.has(fe.file) || typeof snapshot.contents[fe.file] !== "string") {
      throw new Error(
        `Cannot apply draft preview in memory because '${fe.file}' is not currently open in the editor. Open '${fe.file}' or save your unsaved tabs to run a disk WAL apply.`,
      );
    }
  }

  const changes: OpenDocumentContentChange[] = [];
  for (const fe of draftFiles) {
    const before = snapshot.contents[fe.file]!;
    const after = applyUtf16TextEdits(before, fe.textEdits);
    if (after === null) {
      throw new Error(
        `Editor buffer '${fe.file}' changed since the preview was generated. Run a fresh preview.`,
      );
    }
    if (after !== before) {
      changes.push({ filePath: fe.file, before, after });
    }
  }

  if (changes.length === 0) {
    return [];
  }

  const committed = commitOpenDocumentChanges(changes);
  if (!committed) {
    throw new Error(
      "Open editor buffers changed before the draft refactoring could be committed. Run a fresh preview.",
    );
  }
  return changes.map((c) => c.filePath);
}
