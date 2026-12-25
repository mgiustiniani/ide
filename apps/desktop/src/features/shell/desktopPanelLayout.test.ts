import { expect, it, vi } from "vitest";
import { DEFAULT_PANEL_LAYOUT } from "@ide/contracts";
import { createDesktopPanelLayout } from "./desktopPanelLayout";

function memoryStorage(initial: string | null = null) {
  let current = initial;
  return {
    getItem: vi.fn(() => current),
    setItem: vi.fn((_key: string, value: string) => { current = value; }),
  };
}

it("remembers completed resizes and explicit visibility separately from transient panel state", () => {
  const storage = memoryStorage();
  const desktop = createDesktopPanelLayout(() => storage);
  const actions = desktop.store.getState();
  actions.setLeftSidebarWidth(460);
  actions.setRightSidebarWidth(510);
  expect(storage.setItem).not.toHaveBeenCalled();
  expect(desktop.resized("leftSidebar")).toBe(true);
  expect(desktop.resized("rightSidebar")).toBe(true);
  actions.setLeftSidebarWidth(490);
  actions.setRightSidebarWidth(525);
  actions.setBottomPanelHeight(410);
  expect(desktop.resized("bottomPanel")).toBe(true);
  expect(desktop.toggle("leftSidebar")).toBe(true);
  actions.setVisibility("leftSidebar", true);
  actions.setActivePanel("bottomPanel");

  const reopened = createDesktopPanelLayout(() => storage);
  const { layout } = reopened.store.getState();
  expect(layout.sizes).toEqual({ leftSidebarWidth: 460, rightSidebarWidth: 510, bottomPanelHeight: 410 });
  expect(Object.keys(layout.visibility)).not.toContain("rightSidebar");
  expect(layout.visibility.leftSidebar.visible).toBe(false);
  expect(layout.visibility.mainArea.active).toBe(true);
  reopened.store.getState().setVisibility("leftSidebar", true);
  expect(reopened.rememberVisibility("leftSidebar")).toBe(true);
  expect(createDesktopPanelLayout(() => storage).store.getState().layout.visibility.leftSidebar.visible).toBe(true);
  expect(reopened.reset()).toBe(true);
  expect(createDesktopPanelLayout(() => storage).store.getState().layout).toEqual(DEFAULT_PANEL_LAYOUT);
});

it.each([{}, { rightSidebarWidth: 12 }])("preserves earlier panel settings when the right dock width needs a default", (rightWidth) => {
  const storage = memoryStorage(JSON.stringify({
    version: 1,
    sizes: { leftSidebarWidth: 390, bottomPanelHeight: 280, ...rightWidth },
    visible: { leftSidebar: false, bottomPanel: true },
  }));
  const { layout } = createDesktopPanelLayout(() => storage).store.getState();
  expect(layout.sizes).toEqual({ leftSidebarWidth: 390, bottomPanelHeight: 280, rightSidebarWidth: 420 });
  expect(layout.visibility.leftSidebar.visible).toBe(false);
  expect(storage.setItem).not.toHaveBeenCalled();
});

it.each([
  "malformed",
  '{"version":2,"sizes":{"leftSidebarWidth":400,"bottomPanelHeight":310},"visible":{"leftSidebar":true,"bottomPanel":true}}',
  '{"version":1,"sizes":{"leftSidebarWidth":319,"bottomPanelHeight":0},"visible":{"leftSidebar":false,"bottomPanel":true}}',
])("ignores an invalid saved layout without writing it during startup", (raw) => {
  const storage = memoryStorage(raw);
  expect(createDesktopPanelLayout(() => storage).store.getState().layout).toEqual(DEFAULT_PANEL_LAYOUT);
  expect(storage.setItem).not.toHaveBeenCalled();
});

it("reports a refused write while retaining the current layout and permitting recovery", () => {
  const storage = memoryStorage();
  storage.setItem.mockImplementationOnce(() => { throw new Error("storage denied"); });
  const desktop = createDesktopPanelLayout(() => storage);
  expect(desktop.toggle("bottomPanel")).toBe(false);
  expect(desktop.store.getState().layout.visibility.bottomPanel.visible).toBe(false);
  desktop.store.getState().setLeftSidebarWidth(360);
  expect(desktop.resized("leftSidebar")).toBe(true);
  const reopened = createDesktopPanelLayout(() => storage).store.getState();
  expect(reopened.layout.visibility.bottomPanel.visible).toBe(false);
  expect(reopened.layout.sizes.leftSidebarWidth).toBe(360);
});
