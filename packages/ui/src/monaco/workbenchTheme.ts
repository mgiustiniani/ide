import type { editor } from "monaco-editor/esm/vs/editor/editor.api";
import { colorScheme, subscribeToAppearance, type ColorScheme } from "../appearance";

const syntax = {
  dark: {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "delimiter.rawString", foreground: "ce9178" },
      { token: "class", foreground: "4ec9b0" },
      { token: "interface", foreground: "4ec9b0" },
      { token: "enum", foreground: "b8d7a3" },
      { token: "method", foreground: "dcdcaa" },
      { token: "function", foreground: "dcdcaa" },
      { token: "parameter", foreground: "9cdcfe" },
      { token: "variable", foreground: "9cdcfe" },
      { token: "property", foreground: "9cdcfe" },
      { token: "typeParameter", foreground: "4ec9b0" },
      { token: "annotation", foreground: "dcdcaa" },
      { token: "*.static", foreground: "d4d4d4", fontStyle: "italic" },
      { token: "*.deprecated", foreground: "858585", fontStyle: "strikethrough" },
    ],
  },
  light: {
    base: "vs",
    inherit: true,
    rules: [
      { token: "delimiter.rawString", foreground: "a31515" },
      { token: "class", foreground: "267f99" },
      { token: "interface", foreground: "267f99" },
      { token: "enum", foreground: "098658" },
      { token: "method", foreground: "795e26" },
      { token: "function", foreground: "795e26" },
      { token: "parameter", foreground: "001080" },
      { token: "variable", foreground: "001080" },
      { token: "property", foreground: "001080" },
      { token: "typeParameter", foreground: "267f99" },
      { token: "annotation", foreground: "795e26" },
      { token: "*.static", foreground: "001080", fontStyle: "italic" },
      { token: "*.deprecated", foreground: "858585", fontStyle: "strikethrough" },
    ],
  },
} satisfies Record<ColorScheme, Omit<editor.IStandaloneThemeData, "colors">>;

const workbenchTokens = {
  "editor.background": "--surface-editor",
  "editor.foreground": "--text-primary",
  "editorCursor.foreground": "--text-primary",
  "editor.selectionBackground": "--selection-bg",
  "editorLineNumber.foreground": "--text-muted",
  "editorLineNumber.activeForeground": "--text-primary",
  "editorWidget.background": "--surface-overlay",
  "editorWidget.foreground": "--text-primary",
  "editorWidget.border": "--border-default",
  "focusBorder": "--border-focus",
};

export function monacoWorkbenchThemeName(scheme: ColorScheme): string {
  return `ide-${scheme}`;
}

export function registerMonacoWorkbenchTheme(defineTheme: typeof editor.defineTheme): void {
  const update = () => {
    const scheme = colorScheme();
    const style = getComputedStyle(document.documentElement);
    const colors: Record<string, string> = {};
    for (const [key, token] of Object.entries(workbenchTokens)) {
      const value = style.getPropertyValue(token).trim();
      // Standalone Monaco accepts hex colors. Use its base theme when styles have not loaded.
      if (/^#[0-9a-f]{6}$/iu.test(value)) colors[key] = value;
    }
    defineTheme(monacoWorkbenchThemeName(scheme), { ...syntax[scheme], colors });
  };
  update();
  subscribeToAppearance(update);
}
