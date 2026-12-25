export const workbenchActions = {
  "workbench.commands": "Open Commands",
  "workspace.go-to-file": "Go to File",
  "workbench.search-everywhere": "Search Everywhere",
  "workbench.settings": "Open Settings",
  "workbench.show-files": "Show Files",
  "workbench.navigate-back": "Navigate Back",
  "workbench.navigate-forward": "Navigate Forward",
} as const;

export type WorkbenchAction = keyof typeof workbenchActions;
export type KeymapPreset = "default" | "idea";
export type ShortcutOverrides = Partial<Record<WorkbenchAction, string | null>>;
export type KeymapPreference = { preset: KeymapPreset; overrides: Record<KeymapPreset, ShortcutOverrides> };

export const actions = Object.keys(workbenchActions) as WorkbenchAction[];
export const keymapStorageKey = "ide.desktop.keymap.v1";
export const doubleShift = "Double Shift";
const defaults: KeymapPreference = { preset: "default", overrides: { default: {}, idea: {} } };
const either = (chord: string) => [`Control+${chord}`, `Meta+${chord}`];

const presets: Record<KeymapPreset, Record<WorkbenchAction, readonly string[]>> = {
  default: {
    "workbench.commands": either("Shift+P"),
    "workspace.go-to-file": either("P"),
    "workbench.search-everywhere": either("Shift+E"),
    "workbench.settings": [],
    "workbench.show-files": [],
    "workbench.navigate-back": either("Alt+ArrowLeft"),
    "workbench.navigate-forward": either("Alt+ArrowRight"),
  },
  idea: {
    "workbench.commands": ["Control+Shift+A"],
    "workspace.go-to-file": ["Control+Shift+N"],
    "workbench.search-everywhere": [doubleShift],
    "workbench.settings": ["Control+Alt+S"],
    "workbench.show-files": ["Alt+1"],
    "workbench.navigate-back": ["Control+Alt+ArrowLeft"],
    "workbench.navigate-forward": ["Control+Alt+ArrowRight"],
  },
};

const reserved = new Map([
  ...either("Shift+F").map((key) => [key, "Find in Java Project"] as const),
  ...either("Shift+I").map((key) => [key, "Format Kotlin Document"] as const),
  ...either("Shift+O").map((key) => [key, "Go to Kotlin Symbol in File"] as const),
  ...either("Alt+J").map((key) => [key, "Go to Definition with JDT LS"] as const),
  ...either("Alt+R").map((key) => [key, "Find References with JDT LS"] as const),
  ...either("Alt+Shift+R").map((key) => [key, "Rename with JDT LS"] as const),
]);

export function bindingFor(preference: KeymapPreference, action: WorkbenchAction): readonly string[] {
  const override = preference.overrides[preference.preset][action];
  if (override === undefined) return presets[preference.preset][action];
  return override === null ? [] : [override];
}

export function shortcutLabel(preference: KeymapPreference, action: WorkbenchAction): string | undefined {
  const bindings = bindingFor(preference, action);
  if (!bindings.length) return undefined;
  const label = (key: string) => key.replace("Control+", "Ctrl+").replace("Meta+", "Cmd+").replace("Arrow", "");
  const [first, second] = bindings.map(label);
  return second && first.startsWith("Ctrl+") && second === first.replace("Ctrl+", "Cmd+")
    ? first.replace("Ctrl+", "Ctrl/Cmd+")
    : bindings.map(label).join(" / ");
}

export function ariaShortcut(preference: KeymapPreference, action: WorkbenchAction): string | undefined {
  return bindingFor(preference, action).filter((key) => key !== doubleShift).join(" ") || undefined;
}

export function shortcutTitle(preference: KeymapPreference, action: WorkbenchAction, title: string): string {
  const shortcut = shortcutLabel(preference, action);
  return shortcut ? `${title} (${shortcut})` : title;
}

export function stroke(event: KeyboardEvent): string | undefined {
  if (event.isComposing || event.repeat || (event.ctrlKey && event.metaKey) ||
      event.getModifierState?.("AltGraph")) return undefined;
  if (!/^[A-Za-z0-9]$/u.test(event.key) && !["ArrowLeft", "ArrowRight"].includes(event.key)) return undefined;
  return [
    event.ctrlKey && "Control", event.metaKey && "Meta", event.altKey && "Alt",
    event.shiftKey && "Shift", event.key.length === 1 ? event.key.toUpperCase() : event.key,
  ].filter(Boolean).join("+");
}

function isCustomShortcut(key: unknown): key is string {
  return typeof key === "string" &&
    /^(Control|Meta)\+(Alt\+(Shift\+)?|Shift\+)([A-Z0-9]|ArrowLeft|ArrowRight)$/u.test(key);
}

export function assignmentError(preference: KeymapPreference, action: WorkbenchAction, key: string): string | null {
  if (!isCustomShortcut(key)) return "Use Ctrl or Command with Alt or Shift and a letter, number, Left or Right.";
  return shortcutConflict(preference, action, key);
}

export function shortcutConflict(preference: KeymapPreference, action: WorkbenchAction, key: string): string | null {
  const other = actions.find((candidate) => candidate !== action && bindingFor(preference, candidate).includes(key));
  const owner = other ? workbenchActions[other] : reserved.get(key);
  return owner ? `This shortcut is already used by ${owner}.` : null;
}

function readOverrides(value: unknown): ShortcutOverrides {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const result: ShortcutOverrides = {};
  for (const action of actions) {
    const key = record[action];
    if (key === null || isCustomShortcut(key)) result[action] = key;
  }
  return result;
}

export function readKeymap(raw: string | null): KeymapPreference {
  if (!raw || raw.length > 4096) return defaults;
  try {
    const value = JSON.parse(raw);
    if (value?.version !== 1 || (value.preset !== "default" && value.preset !== "idea")) return defaults;
    const preference: KeymapPreference = {
      preset: value.preset,
      overrides: { default: readOverrides(value.overrides?.default), idea: readOverrides(value.overrides?.idea) },
    };
    for (const preset of ["default", "idea"] as const) {
      if (actions.some((action) => {
        const key = preference.overrides[preset][action];
        return key && assignmentError({ ...preference, preset }, action, key);
      })) preference.overrides[preset] = {};
    }
    return preference;
  } catch {
    return defaults;
  }
}
