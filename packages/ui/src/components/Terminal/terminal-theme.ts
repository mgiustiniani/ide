import { useEffect, type RefObject } from "react";
import type { ITerminalOptions, ITheme, Terminal } from "@xterm/xterm";
import { colorScheme, useColorScheme } from "../../appearance";

const darkAnsi: ITheme = {
  black: "#161922", red: "#ef6b73", green: "#80c77b", yellow: "#e5c07b",
  blue: "#61afef", magenta: "#c678dd", cyan: "#56b6c2", white: "#d7dae0",
  brightBlack: "#9299a6", brightRed: "#ff7b83", brightGreen: "#98d893", brightYellow: "#f0d18f",
  brightBlue: "#78bdff", brightMagenta: "#d993ee", brightCyan: "#70cbd6", brightWhite: "#ffffff",
};

const lightAnsi: ITheme = {
  black: "#1e1e1e", red: "#a31515", green: "#216121", yellow: "#755900",
  blue: "#1749a0", magenta: "#782579", cyan: "#00656c", white: "#f1f1f1",
  brightBlack: "#686868", brightRed: "#bc2525", brightGreen: "#287428", brightYellow: "#856000",
  brightBlue: "#235cbd", brightMagenta: "#922694", brightCyan: "#00747e", brightWhite: "#ffffff",
};

function terminalTheme(host: HTMLElement): ITheme {
  const dark = colorScheme() === "dark";
  const style = getComputedStyle(host);
  const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  const foreground = token("--text-primary", dark ? "#d4d4d4" : "#1e1e1e");
  return {
    ...(dark ? darkAnsi : lightAnsi),
    background: token("--surface-editor", dark ? "#1e1e1e" : "#ffffff"),
    foreground,
    cursor: foreground,
    selectionBackground: token("--selection-bg", dark ? "#264f78" : "#d6e9ff"),
    selectionForeground: token("--selection-text", foreground),
  };
}

export function terminalAppearanceOptions(host: HTMLElement): Pick<ITerminalOptions, "theme" | "minimumContrastRatio"> {
  return { theme: terminalTheme(host), minimumContrastRatio: 4.5 };
}

/** Recolor the existing renderer without changing its buffer or process attachment. */
export function useTerminalTheme(terminal: RefObject<Terminal>, host: RefObject<HTMLElement>): void {
  const scheme = useColorScheme();
  useEffect(() => {
    if (terminal.current && host.current) terminal.current.options.theme = terminalTheme(host.current);
  }, [scheme, terminal, host]);
}
