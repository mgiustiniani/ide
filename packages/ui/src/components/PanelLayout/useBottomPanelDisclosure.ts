import { useLayoutEffect, useRef, type MouseEvent } from "react";

/** A keyboard expansion enters the tool window if the disclosure still owns focus. */
export function useBottomPanelDisclosure(expanded: boolean, toggle?: () => void) {
  const panel = useRef<HTMLDivElement>(null);
  const requestedBy = useRef<HTMLButtonElement>();

  useLayoutEffect(() => {
    const button = requestedBy.current;
    if (!expanded || !button) return;
    requestedBy.current = undefined;
    if (button.ownerDocument.activeElement !== button) return;
    const region = panel.current;
    const tab = region?.querySelector<HTMLElement>('[role="tablist"] > [role="tab"][tabindex="0"]');
    (tab ?? region)?.focus({ preventScroll: true });
  }, [expanded]);

  function activate(event: MouseEvent<HTMLButtonElement>) {
    requestedBy.current = !expanded && event.detail === 0 ? event.currentTarget : undefined;
    toggle?.();
  }

  return { panel, activate };
}
