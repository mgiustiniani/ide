import { useCallback, useState } from "react";
import type { ResizablePanel } from "@ide/contracts";
import { PanelLayout, type PanelLayoutProps } from "@ide/ui";
import { createDesktopPanelLayout } from "./desktopPanelLayout";

type CollapsiblePanel = Exclude<ResizablePanel, "rightSidebar">;

const desktopLayout = createDesktopPanelLayout();
const { store } = desktopLayout;

/** Tools can reveal a panel without overwriting the user's saved layout. */
export function revealWorkbenchPanel(panel: CollapsiblePanel) {
  store.getState().setVisibility(panel, true);
}

export function useDesktopPanelControls() {
  const leftSidebarVisible = store(state => state.layout.visibility.leftSidebar.visible);
  const [layoutSaveFailed, setLayoutSaveFailed] = useState(false);
  const [filesExpanded, onFilesExpandedChange] = useState(true);
  const [workspacesExpanded, onWorkspacesExpandedChange] = useState(true);

  const getPanelActions = useCallback(() => ({
    ...store.getState(),
    toggleVisibility: (panel: CollapsiblePanel) => setLayoutSaveFailed(!desktopLayout.toggle(panel)),
  }), []);
  const rememberPanelSize = useCallback((panel: ResizablePanel) => {
    setLayoutSaveFailed(!desktopLayout.resized(panel));
  }, []);
  const showPanel = useCallback((panel: CollapsiblePanel) => {
    revealWorkbenchPanel(panel);
    setLayoutSaveFailed(!desktopLayout.rememberVisibility(panel));
  }, []);
  const resetPanelLayout = useCallback(() => {
    setLayoutSaveFailed(!desktopLayout.reset());
  }, []);

  return {
    leftSidebarVisible, layoutSaveFailed, getPanelActions, rememberPanelSize, showPanel, resetPanelLayout,
    explorerSections: { filesExpanded, onFilesExpandedChange, workspacesExpanded, onWorkspacesExpandedChange },
  };
}

/** Keep live separator dimensions local to the workbench during a drag. */
export function DesktopWorkbenchLayout(props: Omit<PanelLayoutProps, "layout">) {
  const layout = store(state => state.layout);
  return <PanelLayout {...props} layout={layout} />;
}
