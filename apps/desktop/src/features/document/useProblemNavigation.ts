import { useCallback, useEffect, useRef } from "react";
import type { LanguagePosition } from "@ide/contracts";
import type { ProblemItem } from "@ide/ui";

type Direction = 1 | -1;
type Cursor = { path: string; position?: LanguagePosition };

const comparePosition = (left: LanguagePosition, right: LanguagePosition) =>
  left.line - right.line || left.character - right.character;
const compareProblem = (left: ProblemItem, right: ProblemItem) =>
  left.filePath.localeCompare(right.filePath) || comparePosition(left.range.start, right.range.start);

export function stepProblem(items: readonly ProblemItem[], direction: Direction, cursor?: Cursor, last?: ProblemItem) {
  const sorted = [...items].sort(compareProblem);
  const locations = sorted.filter((item, index) => !index || compareProblem(item, sorted[index - 1]) !== 0);
  if (!locations.length) return;
  const ordered = direction === 1 ? locations : locations.reverse();
  if (!cursor) return ordered[0];
  const { path, position } = cursor;
  if (last && last.filePath === path && position &&
      [last.range.start, last.range.end].some(endpoint => comparePosition(position, endpoint) === 0)) {
    const index = ordered.findIndex(item => compareProblem(item, last) === 0);
    if (index >= 0) return ordered[(index + 1) % ordered.length];
  }
  return ordered.find(item => {
    const fileOrder = item.filePath.localeCompare(path);
    if (fileOrder) return fileOrder * direction > 0;
    if (!position) return true;
    const { start, end } = item.range;
    return direction === 1 ? comparePosition(start, position) > 0
      : comparePosition(start, position) < 0 && comparePosition(end, position) <= 0;
  }) ?? ordered[0];
}

export function useProblemNavigation(options: {
  scope: string;
  items: readonly ProblemItem[];
  getCursor(): Cursor | undefined;
  navigate(item: ProblemItem): Promise<boolean>;
}) {
  const latest = useRef(options);
  latest.current = options;
  const last = useRef<{ item: ProblemItem; scope: string }>();
  const pending = useRef(false);
  const navigate = useCallback(async (item: ProblemItem) => {
    if (pending.current) return;
    pending.current = true;
    const { scope, navigate } = latest.current;
    try {
      if (await navigate(item) && scope === latest.current.scope) last.current = { item, scope };
    } finally {
      pending.current = false;
    }
  }, []);
  const step = useCallback(async (direction: Direction) => {
    const { items, getCursor, scope } = latest.current;
    const item = stepProblem(items, direction, getCursor(), last.current?.scope === scope ? last.current.item : undefined);
    if (item) await navigate(item);
  }, [navigate]);
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (!latest.current.items.length || event.key !== "F8" || event.defaultPrevented || event.repeat ||
          event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest('.monaco-editor, [data-testid="problems-scroll-region"]') ||
          document.querySelector('[role="dialog"]:not([hidden]):not([aria-hidden="true"]), [role="alertdialog"]:not([hidden]):not([aria-hidden="true"])')) return;
      event.preventDefault();
      event.stopPropagation();
      void step(event.shiftKey ? -1 : 1);
    };
    window.addEventListener("keydown", handle, true);
    return () => window.removeEventListener("keydown", handle, true);
  }, [step]);
  return { navigate, step };
}
