import { useLayoutEffect, useRef } from "react";

type Orientation = "horizontal" | "vertical";

function scrollOffset(start: number, end: number, viewportStart: number, viewportSize: number) {
  if (start < viewportStart || end - start > viewportSize) return start - viewportStart;
  return Math.max(0, end - viewportStart - viewportSize);
}

function revealTab(list: HTMLDivElement, tab: HTMLElement, orientation: Orientation) {
  const viewport = list.getBoundingClientRect();
  const bounds = tab.getBoundingClientRect();
  if (orientation === "horizontal") {
    list.scrollLeft += scrollOffset(bounds.left, bounds.right, viewport.left + list.clientLeft, list.clientWidth);
  } else {
    list.scrollTop += scrollOffset(bounds.top, bounds.bottom, viewport.top + list.clientTop, list.clientHeight);
  }
}

/** Reveal the tab stop within its own strip when selection, labels or the available space change. */
export function useVisibleToolTab(orientation: Orientation, selectedId: string | undefined, tabIds: readonly string[]) {
  const listRef = useRef<HTMLDivElement>(null);
  const order = JSON.stringify(tabIds);

  useLayoutEffect(() => {
    const list = listRef.current;
    const selected = list?.querySelector<HTMLElement>('[role="tab"][tabindex="0"]');
    if (!list || !selected) return;
    const revealSelection = () => revealTab(list, selected, orientation);
    revealSelection();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(revealSelection);
    observer.observe(list);
    for (const tab of list.children) observer.observe(tab);
    return () => observer.disconnect();
  }, [order, orientation, selectedId]);

  function focusTab(tab: HTMLButtonElement | null | undefined) {
    const list = listRef.current;
    if (!tab || !list) return;
    tab.focus({ preventScroll: true });
    revealTab(list, tab, orientation);
  }

  return { listRef, focusTab };
}
