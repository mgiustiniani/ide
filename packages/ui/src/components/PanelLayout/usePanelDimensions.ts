import { useLayoutEffect, useRef, useState } from "react";
import type { PanelLayout } from "@ide/contracts";
import { allocateWorkbenchWidth, constrainPanel } from "./workbenchDimensions";

export function usePanelDimensions(
  { sizes, minSizes, visibility }: PanelLayout,
  dock: { preferred: number; minimum: number } | undefined,
  dockResizable: boolean,
) {
  const workspace = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLElement>(null);
  const leftSeparator = useRef<HTMLDivElement>(null);
  const rightSeparator = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState<{ width: number; height: number; contentWidth?: number }>({ width: 0, height: 0 });
  const showLeftSeparator = visibility.leftSidebar.visible;
  const showRightSeparator = Boolean(dock) && dockResizable;

  useLayoutEffect(() => {
    const element = workspace.current;
    if (!element) return;
    const fixedWidth = [rail.current, leftSeparator.current, rightSeparator.current];
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      const occupied = fixedWidth.reduce((total, item) => total + (item?.getBoundingClientRect().width ?? 0), 0);
      const contentWidth = width ? Math.max(0, Math.floor(width - occupied)) : undefined;
      setAvailable(current => current.width === width && current.height === height && current.contentWidth === contentWidth
        ? current : { width, height, contentWidth });
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const item of fixedWidth) {
      if (item) observer.observe(item);
    }
    return () => observer.disconnect();
  }, [showLeftSeparator, showRightSeparator]);

  const left = showLeftSeparator ? { preferred: sizes.leftSidebarWidth, minimum: minSizes.leftSidebarWidth } : undefined;
  return {
    workspace,
    rail,
    leftSeparator,
    rightSeparator,
    ...allocateWorkbenchWidth(available.contentWidth, Math.floor(available.width * 2 / 3), left, dock),
    bottom: constrainPanel(
      { preferred: sizes.bottomPanelHeight, minimum: minSizes.bottomPanelHeight },
      available.height ? Math.floor(available.height * 2 / 3) : undefined,
    ),
  };
}
