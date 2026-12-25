// ---------------------------------------------------------------------------
// @ide/ui – PanelLayout
// Main layout component: IDE shell layout with activity rail, sidebar, main
// editor area, optional bottom panel, and status bar. Features: smooth CSS
// transitions on collapse/expand and stable flex sizing for embedded editors.
// ---------------------------------------------------------------------------

import { type ReactNode, useId } from "react";
import type { PanelLayout as PanelLayoutType, ResizablePanel } from "@ide/contracts";
import { organiseActivities, type PanelLayoutActivityContribution } from "./activityContributions";
import { ActivityRail } from "./ActivityRail";
import { PanelResizeSeparator } from "./PanelResizeSeparator";
import { useBottomPanelDisclosure } from "./useBottomPanelDisclosure";
import { usePanelDimensions } from "./usePanelDimensions";

export type { PanelLayoutActivityContribution } from "./activityContributions";
export type PanelLayoutActivity = "explorer" | "search" | (string & {});

export interface PanelLayoutProps {
  /** Left sidebar content used by the default Explorer activity. */
  leftSidebar: ReactNode;
  /** Product-facing label for the existing explorer authority. Defaults to Explorer. */
  explorerActivityLabel?: string;
  /** Optional host-composed content for the generic Search activity. */
  searchActivityContent?: ReactNode;
  /** Immutable host-composed views, optionally sharing a primary activity. */
  activityContributions?: readonly Readonly<PanelLayoutActivityContribution>[];
  /** Host-controlled selected view. Defaults to Explorer. */
  activeActivity?: PanelLayoutActivity;
  /** Enables host-controlled activity selection. */
  onActivityChange?: (activity: PanelLayoutActivity) => void;
  /** Main content area (editor). */
  mainContent: ReactNode;
  /** Bottom content or a renderer that manages its own lifetime using panel visibility. */
  bottomContent: ReactNode | ((expanded: boolean) => ReactNode);
  /** Current layout state. */
  layout: PanelLayoutType;
  /** Called when the user resizes the left sidebar width. */
  onResizeLeft: (width: number) => void;
  /** Enables resize controls for the optional right dock. */
  onResizeRight?: (width: number) => void;
  /** Called when the user resizes the bottom panel height. */
  onResizeBottom: (height: number) => void;
  /** Called after a keyboard resize or when a changed drag ends. */
  onResizeCommit?: (panel: ResizablePanel) => void;
  /** Optional controlled request to toggle whole-sidebar visibility. */
  onToggleLeftSidebar?: () => void;
  /** Optional controlled request to toggle bottom-panel visibility. */
  onToggleBottomPanel?: () => void;
  /** Optional status bar content (left section). */
  statusBarLeft?: ReactNode;
  /** Optional status bar content (right section). */
  statusBarRight?: ReactNode;
  /** Optional side panel rendered directly next to the editor. */
  rightSidebarContent?: ReactNode;
  /** Shows the supplied side panel. Hidden content stays mounted. */
  rightSidebarOpen?: boolean;
  /** Independent activity rail control for the right side panel. */
  rightSidebarToggle?: { label: string; title: string; disabled?: boolean; onToggle: () => void };
  /** Width for the optional right side panel. */
  rightSidebarWidth?: number;
  /** Minimum width for the optional right side panel. */
  rightSidebarMinWidth?: number;
  /** Accessible label for the optional right side panel wrapper. */
  rightSidebarAriaLabel?: string;
  /**
   * Render the bottom panel when layout visibility also allows it.
   * Defaults to true so the terminal is visible in the default IDE layout.
   */
  showBottomPanel?: boolean;
}

export function PanelLayout({
  leftSidebar,
  explorerActivityLabel = "Explorer",
  searchActivityContent,
  activityContributions = [],
  activeActivity = "explorer",
  onActivityChange,
  mainContent,
  bottomContent,
  layout,
  onResizeLeft,
  onResizeRight,
  onResizeBottom,
  onResizeCommit,
  onToggleLeftSidebar,
  onToggleBottomPanel,
  statusBarLeft,
  statusBarRight,
  rightSidebarContent,
  rightSidebarOpen = true,
  rightSidebarToggle,
  rightSidebarWidth = layout.sizes.rightSidebarWidth,
  rightSidebarMinWidth = layout.minSizes.rightSidebarWidth,
  rightSidebarAriaLabel = "Secondary side panel",
  showBottomPanel = true,
}: PanelLayoutProps): JSX.Element {
  const activityIdPrefix = useId();
  const { visibility } = layout;
  const rightSidebarVisible = rightSidebarOpen && Boolean(rightSidebarContent);
  const { workspace, rail, leftSeparator, rightSeparator, sidebar, bottom, dock } = usePanelDimensions(
    layout,
    rightSidebarVisible ? { preferred: rightSidebarWidth, minimum: rightSidebarMinWidth } : undefined,
    Boolean(onResizeRight),
  );

  const { entries, entryByView } = organiseActivities(activityContributions);
  const searchEnabled = searchActivityContent !== undefined && Boolean(onActivityChange);
  const selectedEntry = entryByView.get(activeActivity);
  const selectedContribution = selectedEntry?.views.find((view) => view.id === activeActivity);
  const selectedActivity: PanelLayoutActivity =
    activeActivity === "search" && searchEnabled
      ? "search"
      : selectedEntry?.id ?? "explorer";
  const selectedActivityContent =
    selectedActivity === "search"
      ? searchActivityContent
      : selectedContribution
        ? selectedContribution.content
        : leftSidebar;
  const activityPanelId = `${activityIdPrefix}-activity-panel`;
  const activityTabs = [
    { id: "explorer", label: explorerActivityLabel },
    ...(searchEnabled ? [{ id: "search", label: "Search" }] : []),
    ...entries.values(),
  ];
  const selectActivity = (id: PanelLayoutActivity) => {
    const entry = entries.get(id);
    const view = entry === selectedEntry ? selectedContribution : entry?.views[0];
    onActivityChange?.(view?.id ?? id);
    if (!visibility.leftSidebar.visible) onToggleLeftSidebar?.();
  };

  const sidebarVisible = visibility.leftSidebar.visible;
  const bottomMounted = visibility.bottomPanel.visible;
  const bottomExpanded = showBottomPanel && bottomMounted;
  const bottomDisclosure = useBottomPanelDisclosure(bottomExpanded, onToggleBottomPanel);
  const sidebarWidth = sidebarVisible ? sidebar.size : 0;
  const bottomHeight = bottomExpanded ? bottom.size : 0;
  const rightSidebarId = `${activityIdPrefix}-right-sidebar`;
  const bottomPanelId = `${activityIdPrefix}-bottom-panel`;

  return (
    <div className="ide-shell h-full w-full min-h-0 min-w-0 overflow-hidden flex flex-col">
      {/* Main content area: activity rail + sidebar + editor */}
      <div ref={workspace} className="ide-workspace flex-1 min-h-0 min-w-0 flex overflow-hidden">
        <ActivityRail
          elementRef={rail}
          tabs={activityTabs}
          selectedId={selectedActivity}
          idPrefix={activityIdPrefix}
          panelId={activityPanelId}
          onSelect={selectActivity}
          agent={rightSidebarToggle && {
            ...rightSidebarToggle,
            expanded: rightSidebarVisible,
            controls: rightSidebarVisible ? rightSidebarId : undefined,
          }}
          sidebar={onToggleLeftSidebar && { expanded: sidebarVisible, onToggle: onToggleLeftSidebar }}
        />

        {/* Left sidebar with smooth width transition */}
        <div
          id={activityPanelId}
          className="ide-sidebar relative min-h-0 overflow-hidden bg-[var(--surface-sidebar)] panel-transition-width glass-panel panel-shadow"
          role="tabpanel"
          aria-labelledby={`${activityIdPrefix}-${selectedActivity}-tab`}
          aria-hidden={!sidebarVisible}
          style={{
            width: sidebarWidth,
            minWidth: sidebarWidth > 0 ? sidebar.min : 0,
            maxWidth: sidebar.max ?? "66.6667%",
            minHeight: 0,
            flexShrink: 0,
          }}
        >
          {sidebarVisible && selectedEntry && selectedEntry.views.length > 1 ? (
            <div className="flex h-full min-h-0 w-full min-w-0 flex-col panel-transition-opacity">
              <div className="shrink-0 border-b border-[var(--border-default)] p-2">
                <select
                  aria-label={`${selectedEntry.label} view`}
                  className="w-full rounded border border-[var(--border-default)] bg-[var(--surface-panel)] p-1 text-sm"
                  value={selectedContribution?.id}
                  onChange={(event) => onActivityChange?.(event.target.value)}
                >
                  {selectedEntry.views.map((view) => <option key={view.id} value={view.id}>{view.label}</option>)}
                </select>
              </div>
              <div className="min-h-0 flex-1 overflow-auto">{selectedActivityContent}</div>
            </div>
          ) : (
            <div className="h-full min-h-0 w-full min-w-0 panel-transition-opacity">
              {sidebarVisible ? selectedActivityContent : null}
            </div>
          )}
        </div>

        {/* Vertical resize handle (visible when sidebar is shown) */}
        {sidebarVisible && (
          <PanelResizeSeparator
            elementRef={leftSeparator}
            growsToward="right"
            label="Resize file explorer"
            controls={activityPanelId}
            dimension={sidebar}
            onResize={onResizeLeft}
            onCommit={() => onResizeCommit?.("leftSidebar")}
          />
        )}

        {/* Editor-side column: editor row above bottom tool windows. */}
        <div className="ide-content-column flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden">
          <div className="ide-editor-row flex flex-1 min-h-0 min-w-0 overflow-hidden">
            {/* Main editor area */}
            <main
              className="ide-main-editor-pane flex flex-col flex-1 min-h-0 min-w-0 overflow-hidden bg-[var(--surface-editor)] panel-shadow"
              aria-label="Editor area"
            >
              {mainContent}
            </main>

            {rightSidebarVisible && onResizeRight && (
              <PanelResizeSeparator
                elementRef={rightSeparator}
                growsToward="left"
                label={`Resize ${rightSidebarAriaLabel}`}
                controls={rightSidebarId}
                dimension={dock}
                onResize={onResizeRight}
                onCommit={() => onResizeCommit?.("rightSidebar")}
              />
            )}
            {Boolean(rightSidebarContent) && (
              <aside
                id={rightSidebarId}
                hidden={!rightSidebarVisible}
                className="ide-right-sidebar-pane min-h-0 min-w-0 max-w-full overflow-hidden bg-[var(--surface-sidebar)] panel-shadow"
                aria-label={rightSidebarAriaLabel}
                style={{
                  width: dock.size,
                  minWidth: dock.min,
                  maxWidth: dock.max ?? "50%",
                  flexShrink: 0,
                }}
              >
                {rightSidebarContent}
              </aside>
            )}
          </div>

          {/* Horizontal resize handle (visible only when bottom panel is expanded) */}
          {bottomExpanded && (
            <PanelResizeSeparator
              growsToward="up"
              label="Resize bottom panel"
              controls={bottomPanelId}
              dimension={bottom}
              onResize={onResizeBottom}
              onCommit={() => onResizeCommit?.("bottomPanel")}
            />
          )}

          {/* Bottom panel with smooth height transition */}
          <div
            ref={bottomDisclosure.panel}
            id={bottomPanelId}
            className="ide-bottom-panel min-w-0 overflow-hidden bg-[var(--surface-panel)] panel-transition-height glass-panel panel-shadow"
            role="region"
            aria-label="Bottom tool windows"
            tabIndex={-1}
            hidden={!bottomExpanded}
            aria-hidden={!bottomExpanded}
            style={{
              height: bottomHeight,
              minHeight: bottomHeight > 0 ? bottom.min : 0,
              maxHeight: "66.6667%",
              flexShrink: 0,
              boxSizing: "border-box",
              borderWidth: bottomExpanded ? undefined : 0,
            }}
          >
            <div className="h-full min-h-0 w-full min-w-0 panel-transition-opacity">
              {typeof bottomContent === "function" ? bottomContent(bottomExpanded) : bottomExpanded ? bottomContent : null}
            </div>
          </div>
        </div>
      </div>

      {/* Status bar */}
      <div className="statusbar">
        <div className="statusbar-left">{statusBarLeft}</div>
        <div className="statusbar-right">
          {onToggleBottomPanel ? (
            <button
              type="button"
              className="statusbar-item"
              aria-label={bottomExpanded ? "Collapse bottom panel" : "Expand bottom panel"}
              aria-expanded={bottomExpanded}
              aria-controls={bottomPanelId}
              onClick={bottomDisclosure.activate}
            >
              {bottomExpanded ? "Collapse bottom panel" : "Expand bottom panel"}
            </button>
          ) : null}
          {statusBarRight}
        </div>
      </div>
    </div>
  );
}
