// ---------------------------------------------------------------------------
// @ide/contracts – Panel Layout Types
// ---------------------------------------------------------------------------
// Shared types describing the IDE layout.

/** Identifies one of the three IDE panels. */
export type PanelId = "leftSidebar" | "mainArea" | "bottomPanel";
export type ResizablePanel = "leftSidebar" | "rightSidebar" | "bottomPanel";

/** Visibility state for a single panel. */
export interface PanelVisibility {
  /** Whether the panel is visible. */
  visible: boolean;
  /** Whether the panel is the currently focused / active panel. */
  active: boolean;
}

/** Size information for a panel (in pixels or CSS‑compatible unit). */
export interface PanelSize {
  /** Width of the left sidebar (pixels). */
  leftSidebarWidth: number;
  /** Preferred width of the optional right dock (pixels). */
  rightSidebarWidth: number;
  /** Height of the bottom panel (pixels). */
  bottomPanelHeight: number;
}

/** The overall panel layout of the IDE. */
export interface PanelLayout {
  /** Visibility and focus for each panel. */
  visibility: Record<PanelId, PanelVisibility>;
  /** Current sizes. */
  sizes: PanelSize;
  /** Minimum sizes to enforce during resizing. */
  minSizes: PanelSize;
}

/** Default panel layout values. */
export const DEFAULT_PANEL_LAYOUT: PanelLayout = {
  visibility: {
    leftSidebar: { visible: true, active: false },
    mainArea: { visible: true, active: true },
    bottomPanel: { visible: true, active: false },
  },
  sizes: {
    leftSidebarWidth: 320,
    rightSidebarWidth: 420,
    bottomPanelHeight: 300,
  },
  minSizes: {
    leftSidebarWidth: 220,
    rightSidebarWidth: 320,
    bottomPanelHeight: 120,
  },
};
