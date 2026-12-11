import { useCallback, useEffect, useRef, useState } from "react";
import type { KotlinSearchLocation } from "./KotlinSearchResultLink";

type UsageLocation = { results: readonly KotlinSearchLocation[]; index: number };

export function useKotlinUsageNavigation(results: readonly KotlinSearchLocation[] | undefined, options: {
  enabled: boolean;
  isCurrent?: () => boolean;
  open(location: KotlinSearchLocation): Promise<boolean>;
}) {
  const [opened, setOpened] = useState<UsageLocation>();
  const destination = useRef<UsageLocation>();
  const currentIndex = opened && opened.results === results ? opened.index : -1;
  const { enabled, isCurrent, open } = options;

  const select = useCallback(async (location: KotlinSearchLocation) => {
    if (!results || !enabled || !isCurrent?.()) return;
    const index = results.indexOf(location);
    if (index < 0) return;
    const request = { results, index };
    destination.current = request;
    let success = false;
    try {
      success = await open(location) && isCurrent();
      if (success && destination.current === request) setOpened(request);
    } finally {
      if (!success && destination.current === request) destination.current = undefined;
    }
  }, [enabled, isCurrent, open, results]);

  const step = useCallback((direction: -1 | 1) => {
    if (!results?.length || !enabled || !isCurrent?.()) return;
    const from = destination.current?.results === results ? destination.current.index : currentIndex;
    const index = from < 0 ? (direction === 1 ? 0 : results.length - 1)
      : (from + direction + results.length) % results.length;
    return select(results[index]);
  }, [currentIndex, enabled, isCurrent, results, select]);

  useEffect(() => {
    if (!enabled || !results?.length) return;
    const handle = (event: KeyboardEvent) => {
      if (event.key !== "F4" || event.altKey || event.ctrlKey || event.metaKey ||
          event.defaultPrevented || event.repeat || event.isComposing || !isCurrent?.()) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest('.monaco-editor, section[aria-label="Kotlin Usages"]') ||
          document.querySelector('[role="dialog"]:not([hidden]):not([aria-hidden="true"]), [role="alertdialog"]:not([hidden]):not([aria-hidden="true"])')) return;
      event.preventDefault();
      event.stopPropagation();
      void step(event.shiftKey ? -1 : 1);
    };
    window.addEventListener("keydown", handle, true);
    return () => window.removeEventListener("keydown", handle, true);
  }, [enabled, isCurrent, results, step]);

  return { currentIndex, select, step };
}
