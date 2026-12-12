export interface FormattingEdit {
  range: {
    start: { line: number; character: number };
    end: { line: number; character: number };
  };
  newText: string;
}

/** Independently reconstruct the reviewed draft from the server's UTF-16 edits. */
export function applyFormattingEdits(source: string, edits: FormattingEdit[]): string {
  const lines = source.split("\n");
  const offset = ({ line, character }: { line: number; character: number }) => {
    if (!Number.isSafeInteger(line) || line < 0 || line >= lines.length ||
        !Number.isSafeInteger(character) || character < 0)
      throw new Error("Invalid formatting position");
    const text = lines[line].endsWith("\r") ? lines[line].slice(0, -1) : lines[line];
    if (character > text.length) throw new Error("Invalid formatting position");
    return lines.slice(0, line).reduce((sum, item) => sum + item.length + 1, 0) + character;
  };
  const ranges = edits.map(({ range, newText }) => ({
    start: offset(range.start), end: offset(range.end), newText,
  })).sort((a, b) => a.start - b.start || a.end - b.end);
  for (let index = 0; index < ranges.length; index += 1) {
    const current = ranges[index], previous = ranges[index - 1];
    if (typeof current.newText !== "string" || current.start > current.end ||
        (previous && (current.start < previous.end ||
          (current.start === previous.start && current.end === current.start && previous.end === previous.start))))
      throw new Error("Invalid or overlapping formatting edits");
  }
  return ranges.reverse().reduce(
    (text, edit) => text.slice(0, edit.start) + edit.newText + text.slice(edit.end), source,
  );
}
