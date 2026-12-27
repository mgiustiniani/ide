import { useSyncExternalStore } from "react";

export type ColorScheme = "light" | "dark";
export type AppearanceMode = ColorScheme | "system";
export type MenuBarStyle = "compact" | "classic";

const query = "(prefers-color-scheme: dark)";
const key = "ide.appearance.v1";
const menuBarKey = "ide.menubar.v1";
const subscribers = new Set<() => void>();
const menuBarSubscribers = new Set<() => void>();
let mode: AppearanceMode = "system";
let menuBarStyle: MenuBarStyle = "compact";
let system: MediaQueryList | undefined;
let initialized = false;
let menuBarInitialized = false;

function readMenuBarStyle(): MenuBarStyle {
  try {
    const saved = window.localStorage.getItem(menuBarKey);
    if (saved === "classic" || saved === "compact") return saved;
  } catch {
    // Preference must still work when storage is unavailable.
  }
  return "compact";
}

function ensureMenuBarInitialized(): void {
  if (menuBarInitialized || typeof window === "undefined") return;
  menuBarInitialized = true;
  menuBarStyle = readMenuBarStyle();
  window.addEventListener("storage", (event) => {
    if (event.key !== menuBarKey && event.key !== null) return;
    menuBarStyle = readMenuBarStyle();
    for (const listener of menuBarSubscribers) listener();
  });
}

export function getMenuBarStyle(): MenuBarStyle {
  ensureMenuBarInitialized();
  return menuBarStyle;
}

export function changeMenuBarStyle(next: MenuBarStyle): boolean {
  ensureMenuBarInitialized();
  menuBarStyle = next;
  for (const listener of menuBarSubscribers) listener();
  try {
    window.localStorage.setItem(menuBarKey, next);
    return true;
  } catch {
    return false;
  }
}

export function useMenuBarStyle(): MenuBarStyle {
  return useSyncExternalStore(
    (onChange) => {
      ensureMenuBarInitialized();
      menuBarSubscribers.add(onChange);
      return () => { menuBarSubscribers.delete(onChange); };
    },
    getMenuBarStyle,
    () => "compact",
  );
}

function readMode(): AppearanceMode {
  try {
    const saved = window.localStorage.getItem(key);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Appearance must still work when the renderer cannot read preferences.
  }
  return "system";
}

export function colorScheme(): ColorScheme {
  if (mode !== "system") return mode;
  const media = system ?? (typeof window !== "undefined" ? window.matchMedia?.(query) : undefined);
  return media?.matches ? "dark" : "light";
}

function publish() {
  document.documentElement.dataset.colorScheme = colorScheme();
  for (const listener of subscribers) listener();
}

/** Apply the preference before mounting the workbench or a detached window. */
export function initializeAppearance(): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  mode = readMode();
  system = window.matchMedia?.(query);
  system?.addEventListener?.("change", publish);
  window.addEventListener("storage", (event) => {
    if (event.key !== key && event.key !== null) return;
    mode = readMode();
    publish();
  });
  publish();
}

export function changeAppearance(next: AppearanceMode): boolean {
  initializeAppearance();
  mode = next;
  publish();
  try {
    window.localStorage.setItem(key, next);
    return true;
  } catch {
    return false;
  }
}

export function subscribeToAppearance(onChange: () => void): () => void {
  subscribers.add(onChange);
  return () => { subscribers.delete(onChange); };
}

export function useColorScheme(): ColorScheme {
  return useSyncExternalStore(subscribeToAppearance, colorScheme, () => "light");
}

export function useAppearanceMode(): AppearanceMode {
  return useSyncExternalStore(subscribeToAppearance, () => mode, () => "system");
}
