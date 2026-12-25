import { useCallback, useEffect, useState } from "react";

export interface DesktopPanelActions {
  setLeftSidebarWidth(width: number): void;
  setRightSidebarWidth(width: number): void;
  setBottomPanelHeight(height: number): void;
  toggleVisibility(panel: "leftSidebar" | "bottomPanel"): void;
  setActivePanel(panel: "bottomPanel"): void;
}

export interface UseDesktopShellControllerDependencies {
  getPanelActions: () => DesktopPanelActions;
  availableToolIds: readonly string[];
}

/** Routes panel commands and selects from the tools supplied by desktop composition. */
export function useDesktopShellController({
  getPanelActions,
  availableToolIds,
}: UseDesktopShellControllerDependencies) {
  const [selectedTool, setSelectedTool] = useState<string | null>(null);
  const activeBottomTab = selectedTool !== null && availableToolIds.includes(selectedTool)
    ? selectedTool : availableToolIds[0] ?? null;

  useEffect(() => {
    if (selectedTool !== null && selectedTool !== activeBottomTab) setSelectedTool(null);
  }, [activeBottomTab, selectedTool]);

  const resizeLeft = useCallback(
    (width: number): void => getPanelActions().setLeftSidebarWidth(width),
    [getPanelActions],
  );
  const resizeRight = useCallback(
    (width: number): void => getPanelActions().setRightSidebarWidth(width),
    [getPanelActions],
  );
  const resizeBottom = useCallback(
    (height: number): void => getPanelActions().setBottomPanelHeight(height),
    [getPanelActions],
  );
  const toggleLeftSidebar = useCallback(
    (): void => getPanelActions().toggleVisibility("leftSidebar"),
    [getPanelActions],
  );
  const toggleBottomPanel = useCallback(
    (): void => getPanelActions().toggleVisibility("bottomPanel"),
    [getPanelActions],
  );
  const activateBottomTab = useCallback(
    (tabId: string): void => {
      if (!availableToolIds.includes(tabId)) return;
      setSelectedTool(tabId);
      getPanelActions().setActivePanel("bottomPanel");
    },
    [availableToolIds, getPanelActions],
  );

  return {
    activeBottomTab,
    resizeLeft,
    resizeRight,
    resizeBottom,
    toggleLeftSidebar,
    toggleBottomPanel,
    activateBottomTab,
  };
}
