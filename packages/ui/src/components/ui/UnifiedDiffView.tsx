import { Fragment, useMemo } from "react";

type HunkSize = { oldLines: number; newLines: number };
type LineStyle = "hunk" | "added" | "removed";
const HUNK_HEADER = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@(?:\s|$)/u;
const MAX_STYLED_LINES = 4_000;

function styleLines(text: string, initialHunk?: HunkSize) {
  const lines = text.split("\n", MAX_STYLED_LINES + 1);
  if (lines.length > MAX_STYLED_LINES) return null;

  let oldLines = initialHunk?.oldLines ?? 0;
  let newLines = initialHunk?.newLines ?? 0;
  return lines.map((line) => {
    let style: LineStyle | undefined;
    const header = HUNK_HEADER.exec(line);
    if (header) {
      oldLines = Number(header[1] ?? 1);
      newLines = Number(header[2] ?? 1);
      style = "hunk";
    } else if (line.startsWith("-") && oldLines > 0) {
      oldLines -= 1;
      style = "removed";
    } else if (line.startsWith("+") && newLines > 0) {
      newLines -= 1;
      style = "added";
    } else if (line.startsWith(" ") && oldLines > 0 && newLines > 0) {
      oldLines -= 1;
      newLines -= 1;
    } else if (!line.startsWith("\\")) {
      oldLines = newLines = 0;
    }
    return { line, style };
  });
}

/** Present a provider's patch verbatim. Styling cannot change the underlying review. */
export function UnifiedDiffView({
  text,
  label = "Unified diff",
  className = "",
  hunk,
  wrap = false,
  plain = false,
}: {
  text: string;
  label?: string;
  className?: string;
  hunk?: HunkSize;
  wrap?: boolean;
  plain?: boolean;
}) {
  const lines = useMemo(() => plain ? null : styleLines(text, hunk), [text, hunk, plain]);

  return (
    <pre aria-label={label} tabIndex={0} className={
      `ide-unified-diff overflow-auto ${wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre"} ${className}`
    }>
      {lines ? lines.map(({ line, style }, index) => (
        <Fragment key={index}>
          {style ? <span data-diff-line={style}>{line}</span> : line}
          {index < lines.length - 1 ? "\n" : null}
        </Fragment>
      )) : text}
    </pre>
  );
}
