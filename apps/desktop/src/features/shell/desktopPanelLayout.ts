import { DEFAULT_PANEL_LAYOUT, type PanelSize, type ResizablePanel } from "@ide/contracts";
import { createPanelStore } from "@ide/web-core/state";

type RememberedVisibility = Exclude<ResizablePanel, "rightSidebar">;
type LayoutStorage = Pick<Storage, "getItem" | "setItem">;
type PanelPreferences = { version: 1; sizes: PanelSize; visible: Record<RememberedVisibility, boolean> };

const storageKey = "ide.desktop.panel-layout.v1";
const defaults: PanelPreferences = {
  version: 1,
  sizes: DEFAULT_PANEL_LAYOUT.sizes,
  visible: { leftSidebar: true, bottomPanel: true },
};
const sizeKeys = {
  leftSidebar: "leftSidebarWidth",
  rightSidebar: "rightSidebarWidth",
  bottomPanel: "bottomPanelHeight",
} as const;

function readPreferences(storage: () => LayoutStorage): PanelPreferences {
  try {
    const raw = storage().getItem(storageKey);
    if (!raw || raw.length > 1024) return defaults;
    const value = JSON.parse(raw) as Partial<PanelPreferences> | null;
    if (value?.version !== 1 || typeof value.visible?.leftSidebar !== "boolean" ||
        typeof value.visible.bottomPanel !== "boolean" || !value.sizes) return defaults;
    const { leftSidebarWidth, rightSidebarWidth, bottomPanelHeight } = value.sizes;
    const minimum = DEFAULT_PANEL_LAYOUT.minSizes;
    if (!Number.isSafeInteger(leftSidebarWidth) || !Number.isSafeInteger(bottomPanelHeight) ||
        leftSidebarWidth < minimum.leftSidebarWidth || bottomPanelHeight < minimum.bottomPanelHeight) return defaults;
    return {
      version: 1,
      sizes: {
        leftSidebarWidth,
        rightSidebarWidth: Number.isSafeInteger(rightSidebarWidth) && rightSidebarWidth >= minimum.rightSidebarWidth
          ? rightSidebarWidth : defaults.sizes.rightSidebarWidth,
        bottomPanelHeight,
      },
      visible: { leftSidebar: value.visible.leftSidebar, bottomPanel: value.visible.bottomPanel },
    };
  } catch {
    return defaults;
  }
}

/** Persists deliberate user layout choices in the desktop renderer profile. */
export function createDesktopPanelLayout(storage: () => LayoutStorage = () => window.localStorage) {
  let preferences = readPreferences(storage);
  const { visibility } = DEFAULT_PANEL_LAYOUT;
  const store = createPanelStore({
    ...DEFAULT_PANEL_LAYOUT,
    sizes: preferences.sizes,
    visibility: {
      ...visibility,
      leftSidebar: { ...visibility.leftSidebar, visible: preferences.visible.leftSidebar },
      bottomPanel: { ...visibility.bottomPanel, visible: preferences.visible.bottomPanel },
    },
  });

  function remember(next: PanelPreferences): boolean {
    preferences = next;
    try {
      storage().setItem(storageKey, JSON.stringify(next));
      return true;
    } catch {
      return false;
    }
  }

  function rememberVisibility(panel: RememberedVisibility): boolean {
    const { visible } = store.getState().layout.visibility[panel];
    return remember({ ...preferences, visible: { ...preferences.visible, [panel]: visible } });
  }

  return {
    store,
    rememberVisibility,
    toggle(panel: RememberedVisibility): boolean {
      store.getState().toggleVisibility(panel);
      return rememberVisibility(panel);
    },
    resized(panel: ResizablePanel): boolean {
      const key = sizeKeys[panel];
      const size = Math.round(store.getState().layout.sizes[key]);
      return remember({ ...preferences, sizes: { ...preferences.sizes, [key]: size } });
    },
    reset(): boolean {
      store.getState().resetLayout();
      return remember(defaults);
    },
  };
}
