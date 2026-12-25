// ---------------------------------------------------------------------------
// @ide/web-core – Panel Layout Store (Zustand)
// ---------------------------------------------------------------------------
// Manages panel sizes and the shared visibility and focus state.

import { create } from "zustand";
import type { PanelLayout, PanelId, PanelSize } from "@ide/contracts";
import { DEFAULT_PANEL_LAYOUT } from "@ide/contracts";

/** Slice of the store exposed to consumers. */
export interface PanelStoreSlice {
  /** Current layout configuration. */
  layout: PanelLayout;

  // ── Actions ────────────────────────────────────────────────────────

  /** Toggle visibility of a panel. */
  toggleVisibility(panel: PanelId): void;
  /** Set visibility of a panel explicitly. */
  setVisibility(panel: PanelId, visible: boolean): void;
  /** Set the active / focused panel. */
  setActivePanel(panel: PanelId): void;
  /** Update left sidebar width. */
  setLeftSidebarWidth(width: number): void;
  /** Update right dock width without changing its visibility. */
  setRightSidebarWidth(width: number): void;
  /** Update bottom panel height. */
  setBottomPanelHeight(height: number): void;
  /** Reset layout to defaults. */
  resetLayout(): void;
}

export type PanelStore = PanelStoreSlice;

export type { PanelId } from "@ide/contracts";

function resizedLayout(layout: PanelLayout, key: keyof PanelSize, size: number): PanelLayout {
  return {
    ...layout,
    sizes: { ...layout.sizes, [key]: Math.max(size, layout.minSizes[key]) },
  };
}

export function createPanelStore(initialLayout: PanelLayout = DEFAULT_PANEL_LAYOUT) {
  return create<PanelStoreSlice>((set) => ({
    layout: { ...initialLayout },

    toggleVisibility(panel: PanelId) {
      set((state) => ({
        layout: {
          ...state.layout,
          visibility: {
            ...state.layout.visibility,
            [panel]: {
              ...state.layout.visibility[panel],
              visible: !state.layout.visibility[panel].visible,
            },
          },
        },
      }));
    },

    setVisibility(panel: PanelId, visible: boolean) {
      set((state) => ({
        layout: {
          ...state.layout,
          visibility: {
            ...state.layout.visibility,
            [panel]: {
              ...state.layout.visibility[panel],
              visible,
            },
          },
        },
      }));
    },

    setActivePanel(panel: PanelId) {
      set((state) => {
        const visibility = { ...state.layout.visibility };
        for (const key in visibility) {
          const id = key as PanelId;
          visibility[id] = { ...visibility[id], active: id === panel };
        }
        return {
          layout: { ...state.layout, visibility },
        };
      });
    },

    setLeftSidebarWidth(width: number) {
      set(({ layout }) => ({ layout: resizedLayout(layout, "leftSidebarWidth", width) }));
    },

    setRightSidebarWidth(width: number) {
      set(({ layout }) => ({ layout: resizedLayout(layout, "rightSidebarWidth", width) }));
    },

    setBottomPanelHeight(height: number) {
      set(({ layout }) => ({ layout: resizedLayout(layout, "bottomPanelHeight", height) }));
    },

    resetLayout() {
      set({ layout: { ...DEFAULT_PANEL_LAYOUT } });
    },
  }));
}
