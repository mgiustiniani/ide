// ---------------------------------------------------------------------------
// @ide/ui – DocumentPreviewPanel
// Presentation-only Markdown/AsciiDoc preview with a small safe React parser.
// ---------------------------------------------------------------------------

import { useEffect, useState, type ReactNode } from "react";

export type DocumentPreviewKind = "markdown" | "asciidoc" | "rst" | "unknown";

export interface DocumentPreviewPanelProps {
  /** Raw document content supplied by the host application. */
  content: string;
  /** Lightweight parser mode used for the preview. */
  kind: DocumentPreviewKind;
  /** Full or display file path shown in the header. */
  filePath: string;
  /** Optional close action owned by the host application. */
  onClose?: () => void;
  /** Optional read-only resolver for AsciiDoc `include::target[]` relative paths. */
  resolveInclude?: (resolvedRelativePath: string) => Promise<string | null>;
  /** Optional read-only resolver for AsciiDoc `image::target[]` relative raster paths. */
  resolveImage?: (resolvedRelativePath: string) => Promise<string | null>;
}

type InlineNode =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "strong"; children: InlineNode[] }
  | { type: "em"; children: InlineNode[] }
  | { type: "link"; text: string; href: string; isSafe: boolean };

type AdmonitionKind = "NOTE" | "TIP" | "IMPORTANT" | "WARNING" | "CAUTION";

type DocumentBlock =
  | { type: "heading"; level: number; id?: string; children: InlineNode[] }
  | { type: "paragraph"; children: InlineNode[] }
  | { type: "list"; ordered: boolean; items: InlineNode[][] }
  | { type: "code"; language?: string; text: string }
  | { type: "table"; title?: string; headers: InlineNode[][]; rows: InlineNode[][][] }
  | { type: "admonition"; kind: AdmonitionKind; title?: string; blocks: DocumentBlock[] }
  | { type: "quote"; title?: string; children: InlineNode[] }
  | { type: "directive"; kind: "include" | "image"; target: string; label?: string }
  | { type: "rule" };

type InlineMode = "markdown" | "asciidoc";

interface InlineCandidate {
  start: number;
  end: number;
  priority: number;
  node: InlineNode;
}

const kindLabels: Record<DocumentPreviewKind, string> = {
  markdown: "Markdown",
  asciidoc: "AsciiDoc",
  rst: "reStructuredText",
  unknown: "Plain text",
};

const headingClassNames: Record<number, string> = {
  1: "text-2xl font-semibold tracking-tight text-[var(--text-primary)]",
  2: "text-xl font-semibold tracking-tight text-[var(--text-primary)]",
  3: "text-lg font-semibold text-[var(--text-primary)]",
  4: "text-base font-semibold text-[var(--text-primary)]",
  5: "text-sm font-semibold uppercase tracking-wide text-[var(--text-secondary)]",
  6: "text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]",
};

function normalizeContent(content: string): string {
  return content.replace(/\r\n?/g, "\n");
}

function getFileName(filePath: string): string {
  const trimmed = filePath.trim();
  if (!trimmed) return "Untitled document";

  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? trimmed;
}

function createTextNode(text: string): InlineNode {
  return { type: "text", text };
}

function isSafeHref(href: string): boolean {
  return /^(https?:|mailto:)/i.test(href.trim());
}

function getCodeCandidate(text: string, fromIndex: number): InlineCandidate | null {
  const start = text.indexOf("`", fromIndex);
  if (start === -1) return null;

  const end = text.indexOf("`", start + 1);
  if (end === -1 || end === start + 1) return null;

  return {
    start,
    end: end + 1,
    priority: 0,
    node: { type: "code", text: text.slice(start + 1, end) },
  };
}

function getLinkCandidate(text: string, fromIndex: number): InlineCandidate | null {
  let start = text.indexOf("[", fromIndex);

  while (start !== -1) {
    const textEnd = text.indexOf("]", start + 1);
    const hrefStart = textEnd === -1 ? -1 : textEnd + 1;
    const hrefEnd =
      hrefStart === -1 || text[hrefStart] !== "(" ? -1 : text.indexOf(")", hrefStart + 1);

    if (textEnd > start + 1 && hrefEnd > hrefStart + 1) {
      const href = text.slice(hrefStart + 1, hrefEnd).trim();
      const label = text.slice(start + 1, textEnd);

      return {
        start,
        end: hrefEnd + 1,
        priority: 1,
        node: { type: "link", text: label, href, isSafe: isSafeHref(href) },
      };
    }

    start = text.indexOf("[", start + 1);
  }

  return null;
}

function getDelimitedCandidate(
  text: string,
  fromIndex: number,
  marker: string,
  nodeType: "strong" | "em",
  mode: InlineMode,
  depth: number,
  priority: number,
): InlineCandidate | null {
  const start = text.indexOf(marker, fromIndex);
  if (start === -1) return null;

  const contentStart = start + marker.length;
  const end = text.indexOf(marker, contentStart);
  if (end === -1 || end === contentStart) return null;

  return {
    start,
    end: end + marker.length,
    priority,
    node: { type: nodeType, children: parseInline(text.slice(contentStart, end), mode, depth + 1) },
  };
}

function findSingleMarker(text: string, marker: string, fromIndex: number): number {
  let index = text.indexOf(marker, fromIndex);

  while (index !== -1) {
    if (text[index - 1] !== marker && text[index + 1] !== marker) return index;
    index = text.indexOf(marker, index + 1);
  }

  return -1;
}

function getSingleDelimitedCandidate(
  text: string,
  fromIndex: number,
  marker: string,
  nodeType: "strong" | "em",
  mode: InlineMode,
  depth: number,
  priority: number,
): InlineCandidate | null {
  const start = findSingleMarker(text, marker, fromIndex);
  if (start === -1) return null;

  const contentStart = start + 1;
  const end = findSingleMarker(text, marker, contentStart);
  if (end === -1 || end === contentStart) return null;

  return {
    start,
    end: end + 1,
    priority,
    node: { type: nodeType, children: parseInline(text.slice(contentStart, end), mode, depth + 1) },
  };
}

function slugifyHeading(nodes: InlineNode[]): string | undefined {
  const plain = nodes
    .map((node) => ("text" in node ? node.text : slugifyHeading(node.children) ?? ""))
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]+/g, "")
    .trim()
    .replace(/[\s_]+/g, "-");
  return plain || undefined;
}

function getAsciiDocAnchorId(line: string): string | null {
  const trimmed = line.trim();
  const match = trimmed.match(/^(?:\[\[([A-Za-z0-9_.:-]+)(?:,[^\]]*)?\]\]|\[#([A-Za-z0-9_.:-]+)\])$/);
  return match ? (match[1] ?? match[2] ?? null) : null;
}

function getAsciiDocLinkCandidate(text: string, fromIndex: number): InlineCandidate | null {
  const regex = /(?:(https?:\/\/[^\s\[\]]+)|(link|xref):([^\s\[\]]+))\[([^\]]*)\]/g;
  regex.lastIndex = fromIndex;
  const match = regex.exec(text);
  if (!match) return null;

  const fullUrl = match[1];
  const directive = match[2];
  const target = match[3];
  const label = match[4];
  const rawHref = fullUrl ?? target ?? "";
  const isInternalXref = directive === "xref" && rawHref.length > 0 && !rawHref.includes("/") && !rawHref.includes(":");
  const href = isInternalXref ? (rawHref.startsWith("#") ? rawHref : `#${rawHref}`) : rawHref;
  const isExternal = Boolean(fullUrl) && isSafeHref(href);

  return {
    start: match.index,
    end: match.index + match[0].length,
    priority: 1,
    node: {
      type: "link",
      text: label || (directive === "xref" ? target : rawHref),
      href,
      isSafe: isExternal || isInternalXref,
    },
  };
}

function getAsciiDocXrefCandidate(text: string, fromIndex: number): InlineCandidate | null {
  const start = text.indexOf("<<", fromIndex);
  if (start === -1) return null;
  const end = text.indexOf(">>", start + 2);
  if (end === -1 || end === start + 2) return null;
  const body = text.slice(start + 2, end);
  const comma = body.indexOf(",");
  const target = (comma === -1 ? body : body.slice(0, comma)).trim();
  const label = (comma === -1 ? target : body.slice(comma + 1)).trim();
  const isAnchor = /^[A-Za-z0-9_.:-]+$/.test(target);
  return {
    start,
    end: end + 2,
    priority: 1,
    node: { type: "link", text: label || target, href: `#${target}`, isSafe: isAnchor },
  };
}

function getNextInlineCandidate(
  text: string,
  fromIndex: number,
  mode: InlineMode,
  depth: number,
): InlineCandidate | null {
  const candidates: (InlineCandidate | null)[] = [getCodeCandidate(text, fromIndex)];

  if (mode === "markdown") {
    candidates.push(
      getLinkCandidate(text, fromIndex),
      getDelimitedCandidate(text, fromIndex, "**", "strong", mode, depth, 2),
      getDelimitedCandidate(text, fromIndex, "__", "strong", mode, depth, 2),
      getSingleDelimitedCandidate(text, fromIndex, "*", "em", mode, depth, 3),
      getSingleDelimitedCandidate(text, fromIndex, "_", "em", mode, depth, 3),
    );
  } else {
    candidates.push(
      getAsciiDocLinkCandidate(text, fromIndex),
      getAsciiDocXrefCandidate(text, fromIndex),
      getDelimitedCandidate(text, fromIndex, "**", "strong", mode, depth, 2),
      getSingleDelimitedCandidate(text, fromIndex, "*", "strong", mode, depth, 2),
      getSingleDelimitedCandidate(text, fromIndex, "_", "em", mode, depth, 3),
    );
  }

  return (
    candidates
      .filter((candidate): candidate is InlineCandidate => candidate !== null)
      .sort((left, right) => left.start - right.start || left.priority - right.priority)[0] ?? null
  );
}

function parseInline(text: string, mode: InlineMode, depth = 0): InlineNode[] {
  if (!text) return [];
  if (depth > 6) return [createTextNode(text)];

  const nodes: InlineNode[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const candidate = getNextInlineCandidate(text, cursor, mode, depth);

    if (!candidate) {
      nodes.push(createTextNode(text.slice(cursor)));
      break;
    }

    if (candidate.start > cursor) {
      nodes.push(createTextNode(text.slice(cursor, candidate.start)));
    }

    nodes.push(candidate.node);
    cursor = candidate.end;
  }

  return nodes;
}

function isMarkdownFence(line: string): boolean {
  return line.trimStart().startsWith("```");
}

function isMarkdownHeading(line: string): boolean {
  return /^#{1,6}\s+/.test(line.trimStart());
}

function getMarkdownListMatch(line: string): { ordered: boolean; text: string } | null {
  const unordered = line.match(/^\s{0,3}[-*+]\s+(.+)$/);
  if (unordered) return { ordered: false, text: unordered[1] };

  const ordered = line.match(/^\s{0,3}\d+[.)]\s+(.+)$/);
  if (ordered) return { ordered: true, text: ordered[1] };

  return null;
}

function isMarkdownBlockStart(line: string): boolean {
  return isMarkdownFence(line) || isMarkdownHeading(line) || getMarkdownListMatch(line) !== null;
}

function parseMarkdown(content: string): DocumentBlock[] {
  const lines = normalizeContent(content).split("\n");
  const blocks: DocumentBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    if (isMarkdownFence(line)) {
      const fence = line.trimStart().slice(0, 3);
      const language = line.trimStart().slice(3).trim() || undefined;
      const codeLines: string[] = [];
      index += 1;

      while (index < lines.length && !lines[index].trimStart().startsWith(fence)) {
        codeLines.push(lines[index]);
        index += 1;
      }

      if (index < lines.length) index += 1;
      blocks.push({ type: "code", language, text: codeLines.join("\n") });
      continue;
    }

    const heading = line.trimStart().match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      blocks.push({
        type: "heading",
        level: heading[1].length,
        children: parseInline(heading[2].trim(), "markdown"),
      });
      index += 1;
      continue;
    }

    const listMatch = getMarkdownListMatch(line);
    if (listMatch) {
      const items: InlineNode[][] = [];
      const ordered = listMatch.ordered;

      while (index < lines.length) {
        const itemMatch = getMarkdownListMatch(lines[index]);
        if (!itemMatch || itemMatch.ordered !== ordered) break;
        items.push(parseInline(itemMatch.text.trim(), "markdown"));
        index += 1;
      }

      blocks.push({ type: "list", ordered, items });
      continue;
    }

    const paragraphLines: string[] = [];
    while (index < lines.length && lines[index].trim() && !isMarkdownBlockStart(lines[index])) {
      paragraphLines.push(lines[index].trim());
      index += 1;
    }

    blocks.push({ type: "paragraph", children: parseInline(paragraphLines.join(" "), "markdown") });
  }

  return blocks;
}

function isAsciiDocHeading(line: string): boolean {
  return /^={1,6}\s+/.test(line.trimStart());
}

function isAsciiDocAttribute(line: string): boolean {
  return /^:[A-Za-z0-9_-]+!?:(?:\s.*)?$/.test(line.trim());
}

function isAsciiDocCommentLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("//") && !trimmed.startsWith("////");
}

function isAsciiDocBlockAttrLine(line: string): boolean {
  const trimmed = line.trim();
  return /^\[(?:cols|options|role|id|float|width|align|format|subs|caption|stem)[^\]]*\]$/i.test(
    trimmed,
  );
}

function isAsciiDocAdmonitionLine(line: string): { kind: AdmonitionKind; text: string } | null {
  const match = line.trim().match(/^(NOTE|TIP|IMPORTANT|WARNING|CAUTION):\s+(.+)$/);
  return match ? { kind: match[1] as AdmonitionKind, text: match[2] } : null;
}

function isAsciiDocAdmonitionBlockStart(lines: string[], index: number): AdmonitionKind | null {
  const match = lines[index].trim().match(/^\[(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/i);
  if (match && lines[index + 1]?.trim() === "====") {
    return match[1].toUpperCase() as AdmonitionKind;
  }
  return null;
}

function isAsciiDocSourceBlockStart(lines: string[], index: number): { language?: string } | null {
  const trimmed = lines[index].trim();
  if (trimmed === "----") return {};
  const match = trimmed.match(/^\[source(?:\s*,\s*([^,\]]+))?[^\]]*\]$/i);
  if (match && lines[index + 1]?.trim() === "----") {
    return { language: match[1]?.trim() || undefined };
  }
  return null;
}

function isAsciiDocDirective(
  line: string,
): { kind: "include" | "image"; target: string; label?: string } | null {
  const match = line.trim().match(/^(include|image)::([^\[]+)\[([^\]]*)\]$/);
  if (!match) return null;
  return {
    kind: match[1] as "include" | "image",
    target: match[2].trim(),
    label: match[3].trim() || undefined,
  };
}

function getAsciiDocListMatch(line: string): { ordered: boolean; text: string } | null {
  const unordered = line.match(/^\s*(?:\*+|-)\s+(.+)$/);
  if (unordered) return { ordered: false, text: unordered[1] };

  const ordered = line.match(/^\s*(?:\.+|\d+\.)\s+(.+)$/);
  if (ordered) return { ordered: true, text: ordered[1] };

  return null;
}

function parseAsciiDocTableCells(lines: string[]): string[] {
  const cells: string[] = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("|")) {
      const parts = trimmed.slice(1).split(/(?<!\\)\|/);
      for (const part of parts) {
        cells.push(part.trim());
      }
    } else if (cells.length > 0) {
      cells[cells.length - 1] = `${cells[cells.length - 1]} ${trimmed}`;
    }
  }
  return cells;
}

function isAsciiDocBlockStart(lines: string[], index: number): boolean {
  const trimmed = lines[index].trim();
  return (
    isAsciiDocSourceBlockStart(lines, index) !== null ||
    isAsciiDocAdmonitionBlockStart(lines, index) !== null ||
    isAsciiDocAdmonitionLine(lines[index]) !== null ||
    isAsciiDocHeading(lines[index]) ||
    isAsciiDocAttribute(lines[index]) ||
    isAsciiDocCommentLine(lines[index]) ||
    isAsciiDocBlockAttrLine(lines[index]) ||
    getAsciiDocAnchorId(lines[index]) !== null ||
    isAsciiDocDirective(lines[index]) !== null ||
    trimmed === "////" ||
    trimmed === "|===" ||
    trimmed === "____" ||
    trimmed === "'''" ||
    trimmed === "***" ||
    trimmed === "<<<<" ||
    getAsciiDocListMatch(lines[index]) !== null
  );
}

function parseAsciiDoc(content: string): DocumentBlock[] {
  const lines = normalizeContent(content).split("\n");
  const blocks: DocumentBlock[] = [];
  let index = 0;
  let pendingTitle: string | undefined;
  let pendingAnchorId: string | undefined;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    if (trimmed === "////") {
      index += 1;
      while (index < lines.length && lines[index].trim() !== "////") index += 1;
      if (index < lines.length) index += 1;
      continue;
    }

    if (isAsciiDocCommentLine(line) || isAsciiDocAttribute(line) || isAsciiDocBlockAttrLine(line)) {
      index += 1;
      continue;
    }

    const anchorId = getAsciiDocAnchorId(line);
    if (anchorId) {
      pendingAnchorId = anchorId;
      index += 1;
      continue;
    }

    if (/^\.[^.\s].*$/.test(trimmed)) {
      pendingTitle = trimmed.slice(1).trim();
      index += 1;
      continue;
    }

    if (trimmed === "'''" || trimmed === "***") {
      blocks.push({ type: "rule" });
      pendingTitle = undefined;
      index += 1;
      continue;
    }

    if (trimmed === "<<<<") {
      index += 1;
      continue;
    }

    const directive = isAsciiDocDirective(line);
    if (directive) {
      blocks.push({ type: "directive", ...directive });
      pendingTitle = undefined;
      index += 1;
      continue;
    }

    const sourceStart = isAsciiDocSourceBlockStart(lines, index);
    if (sourceStart !== null) {
      if (trimmed !== "----") index += 1;
      index += 1;
      const codeLines: string[] = [];
      while (index < lines.length && lines[index].trim() !== "----") {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: "code", language: sourceStart.language, text: codeLines.join("\n") });
      pendingTitle = undefined;
      continue;
    }

    const admonitionKind = isAsciiDocAdmonitionBlockStart(lines, index);
    if (admonitionKind !== null) {
      index += 2;
      const bodyLines: string[] = [];
      while (index < lines.length && lines[index].trim() !== "====") {
        bodyLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({
        type: "admonition",
        kind: admonitionKind,
        title: pendingTitle,
        blocks: parseAsciiDoc(bodyLines.join("\n")),
      });
      pendingTitle = undefined;
      continue;
    }

    const inlineAdmonition = isAsciiDocAdmonitionLine(line);
    if (inlineAdmonition) {
      blocks.push({
        type: "admonition",
        kind: inlineAdmonition.kind,
        title: pendingTitle,
        blocks: [{ type: "paragraph", children: parseInline(inlineAdmonition.text, "asciidoc") }],
      });
      pendingTitle = undefined;
      index += 1;
      continue;
    }

    if (trimmed === "____") {
      index += 1;
      const quoteLines: string[] = [];
      while (index < lines.length && lines[index].trim() !== "____") {
        quoteLines.push(lines[index].trim());
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({
        type: "quote",
        title: pendingTitle,
        children: parseInline(quoteLines.filter(Boolean).join(" "), "asciidoc"),
      });
      pendingTitle = undefined;
      continue;
    }

    if (trimmed === "|===") {
      index += 1;
      const rawGroups: string[][] = [];
      let currentGroup: string[] = [];
      while (index < lines.length && lines[index].trim() !== "|===") {
        if (!lines[index].trim()) {
          if (currentGroup.length > 0) {
            rawGroups.push(currentGroup);
            currentGroup = [];
          }
        } else {
          currentGroup.push(lines[index]);
        }
        index += 1;
      }
      if (currentGroup.length > 0) rawGroups.push(currentGroup);
      if (index < lines.length) index += 1;

      const parsedRows = rawGroups.map((group) =>
        parseAsciiDocTableCells(group).map((cell) => parseInline(cell, "asciidoc")),
      );
      const headers = parsedRows[0] ?? [];
      const rows = parsedRows.slice(1);
      blocks.push({ type: "table", title: pendingTitle, headers, rows });
      pendingTitle = undefined;
      continue;
    }

    const heading = line.trimStart().match(/^(={1,6})\s+(.+)$/);
    if (heading) {
      const children = parseInline(heading[2].trim(), "asciidoc");
      blocks.push({
        type: "heading",
        level: heading[1].length,
        id: pendingAnchorId ?? slugifyHeading(children),
        children,
      });
      pendingTitle = undefined;
      pendingAnchorId = undefined;
      index += 1;
      continue;
    }

    const listMatch = getAsciiDocListMatch(line);
    if (listMatch) {
      const items: InlineNode[][] = [];
      const ordered = listMatch.ordered;

      while (index < lines.length) {
        const itemMatch = getAsciiDocListMatch(lines[index]);
        if (!itemMatch || itemMatch.ordered !== ordered) break;
        items.push(parseInline(itemMatch.text.trim(), "asciidoc"));
        index += 1;
      }

      blocks.push({ type: "list", ordered, items });
      pendingTitle = undefined;
      continue;
    }

    const paragraphLines: string[] = [];
    while (index < lines.length && lines[index].trim() && !isAsciiDocBlockStart(lines, index)) {
      paragraphLines.push(lines[index].trim());
      index += 1;
    }

    blocks.push({ type: "paragraph", children: parseInline(paragraphLines.join(" "), "asciidoc") });
    pendingTitle = undefined;
  }

  return blocks;
}

function isRstHeadingLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.length >= 3 && (/^=+$/.test(trimmed) || /^-+$/.test(trimmed));
}

function parseRst(content: string): DocumentBlock[] {
  const lines = normalizeContent(content).split("\n");
  const blocks: DocumentBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    // RST heading: a text line immediately followed by an underline of only
    // "=" (section) or "-" (subsection) characters (length >= 3).
    const nextLine = lines[index + 1];
    if (nextLine && isRstHeadingLine(nextLine)) {
      const marker = nextLine.trim();
      const level = marker[0] === "=" ? 1 : 2;

      blocks.push({
        type: "heading",
        level,
        children: parseInline(trimmed, "asciidoc"),
      });
      index += 2;
      continue;
    }

    // Paragraph: accumulate consecutive non-blank lines (stopping before a
    // line that starts a heading, i.e. one followed by an underline).
    const paragraphLines: string[] = [];
    while (
      index < lines.length &&
      lines[index].trim() &&
      !(lines[index + 1] && isRstHeadingLine(lines[index + 1]))
    ) {
      paragraphLines.push(lines[index].trim());
      index += 1;
    }

    blocks.push({
      type: "paragraph",
      children: parseInline(paragraphLines.join(" "), "asciidoc"),
    });
  }

  return blocks;
}

function parseDocument(content: string, kind: DocumentPreviewKind): DocumentBlock[] {
  if (kind === "markdown") return parseMarkdown(content);
  if (kind === "asciidoc") return parseAsciiDoc(content);
  if (kind === "rst") return parseRst(content);

  const normalized = normalizeContent(content);
  return normalized ? [{ type: "code", text: normalized }] : [];
}

function renderInline(nodes: InlineNode[], keyPrefix: string): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;

    if (node.type === "text") return node.text;
    if (node.type === "code") {
      return (
        <code
          key={key}
          className="rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-1.5 py-0.5 font-mono text-[0.9em] text-[var(--text-primary)]"
        >
          {node.text}
        </code>
      );
    }
    if (node.type === "strong")
      return (
        <strong key={key} className="font-semibold text-[var(--text-primary)]">
          {renderInline(node.children, key)}
        </strong>
      );
    if (node.type === "em")
      return (
        <em key={key} className="text-[var(--text-primary)]">
          {renderInline(node.children, key)}
        </em>
      );

    if (!node.isSafe) {
      return (
        <span
          key={key}
          className="text-[var(--text-accent)] underline decoration-dotted"
          title={node.href}
        >
          {node.text}
        </span>
      );
    }

    if (node.href.startsWith("#")) {
      const targetId = node.href.slice(1);
      return (
        <a
          key={key}
          className="text-[var(--text-accent)] underline underline-offset-2 hover:text-blue-300 focus-visible:rounded-sm"
          href={node.href}
          onClick={(event) => {
            event.preventDefault();
            const targetEl = event.currentTarget.ownerDocument.getElementById(targetId);
            targetEl?.scrollIntoView({ behavior: "auto", block: "start" });
          }}
        >
          {node.text}
        </a>
      );
    }

    return (
      <a
        key={key}
        className="text-[var(--text-accent)] underline underline-offset-2 hover:text-blue-300 focus-visible:rounded-sm"
        href={node.href}
        target="_blank"
        rel="noreferrer noopener"
      >
        {node.text}
      </a>
    );
  });
}

const admonitionStyles: Record<AdmonitionKind, string> = {
  NOTE: "border-l-[#3574f0] bg-[var(--surface-panel)]",
  TIP: "border-l-[#57965c] bg-[var(--surface-panel)]",
  IMPORTANT: "border-l-[#a571e6] bg-[var(--surface-panel)]",
  WARNING: "border-l-[#f2c55c] bg-[var(--surface-panel)]",
  CAUTION: "border-l-[#db5c5c] bg-[var(--surface-panel)]",
};

function renderBlock(block: DocumentBlock, index: number): ReactNode {
  if (block.type === "heading") {
    const level = Math.min(Math.max(block.level, 1), 6);
    const HeadingTag = `h${level}` as keyof JSX.IntrinsicElements;

    return (
      <HeadingTag
        key={`heading-${index}`}
        id={block.id}
        className={`${headingClassNames[level]} mt-5 first:mt-0 ${level <= 2 ? "border-b border-[var(--border-default)] pb-1.5" : ""}`}
      >
        {renderInline(block.children, `heading-${index}`)}
      </HeadingTag>
    );
  }

  if (block.type === "paragraph") {
    return (
      <p key={`paragraph-${index}`} className="leading-7 text-[var(--text-primary)]">
        {renderInline(block.children, `paragraph-${index}`)}
      </p>
    );
  }

  if (block.type === "rule") {
    return <hr key={`rule-${index}`} className="my-2 border-[var(--border-default)]" />;
  }

  if (block.type === "directive") {
    return (
      <div
        key={`directive-${index}`}
        className="flex items-center gap-2 rounded-md border border-dashed border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]"
      >
        <span className="rounded bg-[var(--highlight-bg)] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-[var(--text-primary)]">
          {block.kind}
        </span>
        <span className="truncate font-mono">{block.target}</span>
        {block.label ? <span className="truncate text-[var(--text-muted)]">({block.label})</span> : null}
      </div>
    );
  }

  if (block.type === "quote") {
    return (
      <blockquote
        key={`quote-${index}`}
        className="space-y-1 border-l-2 border-[var(--border-default)] pl-4 italic text-[var(--text-secondary)]"
      >
        {block.title ? (
          <div className="text-xs font-semibold not-italic text-[var(--text-primary)]">
            {block.title}
          </div>
        ) : null}
        <p className="leading-7">{renderInline(block.children, `quote-${index}`)}</p>
      </blockquote>
    );
  }

  if (block.type === "admonition") {
    return (
      <aside
        key={`admonition-${index}`}
        className={`space-y-1.5 rounded-r-md border border-l-4 border-[var(--border-default)] px-4 py-3 ${admonitionStyles[block.kind]}`}
      >
        <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
          {block.title ?? block.kind}
        </div>
        <div className="space-y-2 text-sm">{block.blocks.map(renderBlock)}</div>
      </aside>
    );
  }

  if (block.type === "table") {
    return (
      <div key={`table-${index}`} className="space-y-1.5">
        {block.title ? (
          <div className="text-xs font-semibold text-[var(--text-secondary)]">{block.title}</div>
        ) : null}
        <div className="overflow-x-auto rounded-md border border-[var(--border-default)]">
          <table className="w-full border-collapse text-left text-sm">
            {block.headers.length > 0 ? (
              <thead className="bg-[var(--surface-header)]">
                <tr>
                  {block.headers.map((cell, colIndex) => (
                    <th
                      key={`th-${index}-${colIndex}`}
                      className="border-b border-r border-[var(--border-default)] px-3 py-2 font-semibold text-[var(--text-primary)] last:border-r-0"
                    >
                      {renderInline(cell, `th-${index}-${colIndex}`)}
                    </th>
                  ))}
                </tr>
              </thead>
            ) : null}
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr
                  key={`tr-${index}-${rowIndex}`}
                  className="border-b border-[var(--border-default)] bg-[var(--surface-editor)] last:border-b-0 odd:bg-[var(--surface-panel)]"
                >
                  {row.map((cell, colIndex) => (
                    <td
                      key={`td-${index}-${rowIndex}-${colIndex}`}
                      className="border-r border-[var(--border-default)] px-3 py-2 align-top text-[var(--text-primary)] last:border-r-0"
                    >
                      {renderInline(cell, `td-${index}-${rowIndex}-${colIndex}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (block.type === "list") {
    const ListTag = block.ordered ? "ol" : "ul";
    const className = block.ordered
      ? "list-decimal space-y-1 pl-6 leading-7 text-[var(--text-primary)]"
      : "list-disc space-y-1 pl-6 leading-7 text-[var(--text-primary)]";

    return (
      <ListTag key={`list-${index}`} className={className}>
        {block.items.map((item, itemIndex) => (
          <li key={`list-${index}-${itemIndex}`}>
            {renderInline(item, `list-${index}-${itemIndex}`)}
          </li>
        ))}
      </ListTag>
    );
  }

  return (
    <pre
      key={`code-${index}`}
      className="overflow-x-auto rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] p-3 text-xs leading-6 text-[var(--text-primary)]"
    >
      <code className="font-mono">
        {block.language ? (
          <span className="mb-2 block select-none text-[10px] uppercase tracking-wide text-[var(--text-muted)]">
            {block.language}
          </span>
        ) : null}
        {block.text}
      </code>
    </pre>
  );
}

const MAX_INCLUDE_DEPTH = 4;
const MAX_INCLUDED_FILES = 32;

function resolveRelativeIncludePath(baseFilePath: string, target: string): string | null {
  const trimmed = target.trim();
  if (!trimmed || trimmed.includes("\0") || trimmed.includes("\\")) return null;
  if (trimmed.startsWith("/") || /^[A-Za-z]:/.test(trimmed)) return null;
  const baseParts = baseFilePath.replace(/\\/g, "/").split("/");
  baseParts.pop();
  const combined = [...baseParts.filter((part) => part.length > 0 && part !== "."), ...trimmed.split("/")];
  const resolved: string[] = [];
  for (const part of combined) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (resolved.length === 0) return null;
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.length > 0 ? resolved.join("/") : null;
}

async function expandAsciiDocIncludes(
  content: string,
  baseFilePath: string,
  resolveInclude: (path: string) => Promise<string | null>,
  depth = 0,
  visited = new Set<string>([baseFilePath]),
  budget = { remaining: MAX_INCLUDED_FILES },
): Promise<string> {
  if (depth >= MAX_INCLUDE_DEPTH) return content;
  const lines = normalizeContent(content).split("\n");
  const out: string[] = [];
  for (const line of lines) {
    const directive = isAsciiDocDirective(line);
    if (!directive || directive.kind !== "include" || budget.remaining <= 0) {
      out.push(line);
      continue;
    }
    const targetPath = resolveRelativeIncludePath(baseFilePath, directive.target);
    if (!targetPath || visited.has(targetPath)) {
      out.push(line);
      continue;
    }
    let included: string | null = null;
    try {
      included = await resolveInclude(targetPath);
    } catch {
      included = null;
    }
    if (included === null) {
      out.push(line);
      continue;
    }
    budget.remaining -= 1;
    visited.add(targetPath);
    const expanded = await expandAsciiDocIncludes(
      included,
      targetPath,
      resolveInclude,
      depth + 1,
      visited,
      budget,
    );
    out.push(expanded);
  }
  return out.join("\n");
}

function isSafeImageDataUrl(value: string): boolean {
  return /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value);
}

function extractAsciiDocImagesDir(content: string): string | null {
  for (const line of normalizeContent(content).split("\n")) {
    const match = line.trim().match(/^:imagesdir:\s*(.+)$/);
    if (match) {
      const value = match[1].trim();
      return value || null;
    }
  }
  return null;
}

function renderBlockWithImages(
  block: DocumentBlock,
  index: number,
  images: ReadonlyMap<string, string>,
): ReactNode {
  if (block.type === "directive" && block.kind === "image") {
    const src = images.get(block.target);
    if (src && isSafeImageDataUrl(src)) {
      return (
        <figure key={`image-${index}`} className="space-y-1.5">
          <img
            src={src}
            alt={block.label ?? block.target}
            className="max-w-full rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)]"
          />
          {block.label ? (
            <figcaption className="text-xs text-[var(--text-secondary)]">{block.label}</figcaption>
          ) : null}
        </figure>
      );
    }
  }
  return renderBlock(block, index);
}

export function DocumentPreviewPanel({
  content,
  kind,
  filePath,
  onClose,
  resolveInclude,
  resolveImage,
}: DocumentPreviewPanelProps): JSX.Element {
  const [resolvedContent, setResolvedContent] = useState(content);
  const [resolvedImages, setResolvedImages] = useState<ReadonlyMap<string, string>>(() => new Map());

  useEffect(() => {
    setResolvedContent(content);
    if (kind !== "asciidoc" || !resolveInclude || !content.includes("include::")) {
      return;
    }
    let cancelled = false;
    void expandAsciiDocIncludes(content, filePath, resolveInclude).then((expanded) => {
      if (!cancelled) setResolvedContent(expanded);
    });
    return () => {
      cancelled = true;
    };
  }, [content, filePath, kind, resolveInclude]);

  const blocks = parseDocument(resolvedContent, kind);

  useEffect(() => {
    setResolvedImages(new Map());
    if (kind !== "asciidoc" || !resolveImage) return;
    const imageTargets = Array.from(
      new Set(
        blocks
          .filter(
            (block): block is Extract<DocumentBlock, { type: "directive" }> =>
              block.type === "directive" && block.kind === "image",
          )
          .map((block) => block.target),
      ),
    ).slice(0, 24);
    if (imageTargets.length === 0) return;

    const imagesDir = extractAsciiDocImagesDir(resolvedContent);
    let cancelled = false;
    void (async () => {
      const next = new Map<string, string>();
      for (const target of imageTargets) {
        const joined = imagesDir && !target.includes("/") ? `${imagesDir.replace(/\/+$/, "")}/${target}` : target;
        const relativePath = resolveRelativeIncludePath(filePath, joined);
        if (!relativePath) continue;
        try {
          const dataUrl = await resolveImage(relativePath);
          if (dataUrl && isSafeImageDataUrl(dataUrl)) {
            next.set(target, dataUrl);
          }
        } catch {
          // Leave directive fallback badge in place on unreadable or refused images.
        }
      }
      if (!cancelled && next.size > 0) setResolvedImages(next);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedContent, filePath, kind, resolveImage]);

  const fileName = getFileName(filePath);
  const kindLabel = kindLabels[kind];

  return (
    <section
      className="flex h-full min-h-0 flex-col overflow-hidden border border-[var(--border-default)] bg-[var(--surface-editor)] text-[var(--text-primary)]"
      aria-label="Document preview"
    >
      <header className="flex min-h-10 items-center gap-3 border-b border-[var(--border-default)] bg-[var(--surface-header)] px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-[var(--text-primary)]" title={filePath}>
            {fileName}
          </div>
          <div className="text-xs uppercase tracking-wide text-[var(--text-muted)]">
            {kindLabel}
          </div>
        </div>
        {onClose ? (
          <button
            type="button"
            className="inline-flex h-7 w-7 items-center justify-center rounded-sm border border-transparent text-[var(--text-secondary)] transition-colors hover:border-[var(--border-default)] hover:bg-[var(--highlight-bg)] hover:text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
            aria-label="Close document preview"
            onClick={onClose}
          >
            ×
          </button>
        ) : null}
      </header>

      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        {blocks.length > 0 ? (
          <article className="mx-auto flex w-full max-w-4xl flex-col gap-4">
            {blocks.map((block, index) => renderBlockWithImages(block, index, resolvedImages))}
          </article>
        ) : (
          <div className="rounded-md border border-dashed border-[var(--border-default)] bg-[var(--surface-panel)] p-6 text-center text-sm text-[var(--text-secondary)]">
            Empty document
          </div>
        )}
      </div>
    </section>
  );
}
