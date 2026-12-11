import { useEffect, useId, useRef } from "react";
import type { KotlinDraftOverlayDocument, LanguageRange } from "@ide/contracts";

type Excerpt = { before: string; match: string; after: string };

export type KotlinSearchLocation = { path: string; range: LanguageRange; name?: string; excerpt?: Excerpt };
export type KotlinSearchEntry = KotlinSearchLocation & {
  callSites?: KotlinSearchLocation[];
  accessKind?: "read" | "write" | "read-write" | "callable-reference" | "copy-argument";
};
export interface KotlinSearchResults {
  groups: Array<{ title?: string; locations: KotlinSearchEntry[] }>;
  savedFiles: Record<string, string>;
  draftVersions?: Record<string, number>;
}

export const kotlinUsageFilters = [
  { value: "all", label: "All usages" },
  { value: "read", label: "Reads" },
  { value: "write", label: "Writes" },
  { value: "callable-reference", label: "Callable references" },
  { value: "copy-argument", label: "Copy arguments" },
] as const;
export type KotlinUsageFilter = typeof kotlinUsageFilters[number]["value"];

export function matchesKotlinUsageFilter(location: KotlinSearchEntry, filter: KotlinUsageFilter): boolean {
  return filter === "all" || location.accessKind === filter ||
    (location.accessKind === "read-write" && (filter === "read" || filter === "write"));
}

function splitsSurrogatePair(line: string, offset: number) {
  const first = line.charCodeAt(offset - 1);
  const second = line.charCodeAt(offset);
  return first >= 0xd800 && first <= 0xdbff && second >= 0xdc00 && second <= 0xdfff;
}

/** Present excerpts of the saved text or overlay that supplied the result range. */
export function withKotlinSearchExcerpts(result: KotlinSearchResults, capturedDrafts: readonly KotlinDraftOverlayDocument[]) {
  const drafts = new Map(capturedDrafts.map(document => [document.path, document]));
  const linesByPath = new Map<string, string[] | undefined>();
  const excerpt = ({ path, range: { start, end } }: KotlinSearchLocation): Excerpt | undefined => {
    if (start.line !== end.line || !Number.isSafeInteger(start.line)) return;
    if (!linesByPath.has(path)) {
      const draft = drafts.get(path);
      const versions = result.draftVersions;
      const text = versions && Object.hasOwn(versions, path)
        ? draft && draft.version === versions[path] ? draft.text : undefined
        : Object.hasOwn(result.savedFiles, path) ? result.savedFiles[path] : undefined;
      linesByPath.set(path, text?.split(/\r\n|\r|\n/u));
    }
    const line = linesByPath.get(path)?.[start.line];
    const from = start.character, to = end.character;
    if (line === undefined || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) ||
        from < 0 || from >= to || to > line.length || to - from > 100 ||
        splitsSurrogatePair(line, from) || splitsSurrogatePair(line, to)) return;
    const left = Math.max(0, from - 48), right = Math.min(line.length, to + 48);
    const first = splitsSurrogatePair(line, left) ? left - 1 : left;
    const last = splitsSurrogatePair(line, right) ? right + 1 : right;
    return {
      before: (first > 0 ? "…" : "") + line.slice(first, from),
      match: line.slice(from, to),
      after: line.slice(to, last) + (last < line.length ? "…" : ""),
    };
  };
  return {
    ...result,
    groups: result.groups.map(group => ({
      ...group,
      locations: group.locations.map(location => ({
        ...location,
        excerpt: excerpt(location),
        callSites: location.callSites?.map(site => ({ ...site, excerpt: excerpt(site) })),
      })),
    })),
  };
}

export function kotlinUsageHighlights(
  result: KotlinSearchResults,
  active: { path: string; text: string; dirty: boolean; draftVersion?: number },
  capturedDraft?: KotlinDraftOverlayDocument,
) {
  const { path, text, dirty, draftVersion } = active;
  const versions = result.draftVersions;
  const matches = versions && Object.hasOwn(versions, path)
    ? capturedDraft?.path === path && capturedDraft.version === draftVersion &&
      versions[path] === draftVersion && capturedDraft.text === text
    : !dirty && Object.hasOwn(result.savedFiles, path) && result.savedFiles[path] === text;
  if (!matches) return;
  const ranges = result.groups.filter(group => group.title !== "Declaration").flatMap(({ locations }) => locations
    .filter(location => location.path === path && location.excerpt)
    .map(location => location.range));
  if (ranges.length > 0) return { text, ranges };
}

export function KotlinSearchResultLink({ location, current, onOpen }: {
  location: KotlinSearchLocation;
  current?: boolean;
  onOpen(location: KotlinSearchLocation): void;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (current) button.current?.scrollIntoView?.({ block: "nearest" });
  }, [current]);
  const { line, character } = location.range.start;
  const { excerpt } = location;
  return <>
    <button ref={button} type="button" className="w-full break-all py-1 text-left hover:underline aria-[current=location]:bg-[var(--highlight-bg)]"
      aria-current={current ? "location" : undefined} aria-describedby={excerpt ? id : undefined}
      onClick={() => onOpen(location)}>
      {location.name ? `${location.name} · ` : ""}{location.path}:{line + 1}:{character + 1}
    </button>
    {excerpt && <code id={id} className="mb-1 block whitespace-pre-wrap break-all rounded bg-[var(--surface-editor)] px-2 py-1 text-xs">
      {excerpt.before}<mark className="rounded bg-[var(--selection-bg)] text-[var(--selection-text)]">{excerpt.match}</mark>{excerpt.after}
    </code>}
  </>;
}
