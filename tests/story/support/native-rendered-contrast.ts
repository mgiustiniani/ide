import assert from "node:assert/strict";
import type { NativeDesktopApplication } from "./native-desktop-application.js";
import { composite, contrast, rgb } from "./native-color-contrast.js";

type Browser = ReturnType<NativeDesktopApplication["browser"]>;
const samples = [
  { label: "BLACK", attributes: "30" },
  { label: "WHITE", attributes: "37" },
  { label: "INDEXED", attributes: "38;5;226" },
  { label: "TRUECOLOR", attributes: "38;2;122;122;122;48;2;128;128;128", background: "rgb(128, 128, 128)" },
  { label: "DISTINCT", attributes: "38;2;163;21;21;48;2;255;255;255", background: "rgb(255, 255, 255)" },
];

export function terminalContrastScript() {
  const rows = samples.map(({ attributes }) => "\\033[" + attributes + "mTERM_COL_%s\\033[0m\\n").join("");
  return "printf 'IDE_THEME_%s\\n" + rows + "' PRESENT " + samples.map(({ label }) => label).join(" ") + "\n";
}

export async function inspectTerminalContrast(browser: Browser) {
  const measured = await browser.execute((labels) => {
    const region = document.querySelector('[aria-label="Workspace terminal"]')!;
    const background = getComputedStyle(region.querySelector(".xterm-scrollable-element")!).backgroundColor;
    const spans = [...region.querySelectorAll(".xterm-rows > div span")];
    return labels.map((label) => {
      const sample = spans.find(element => element.textContent?.trim() === "TERM_COL_" + label);
      if (!sample) return { label, foreground: "", cellBackground: "", background };
      const style = getComputedStyle(sample);
      return { label, foreground: style.color, cellBackground: style.backgroundColor, background };
    });
  }, samples.map(({ label }) => label));
  return measured.map(({ cellBackground, background, foreground, label }) => {
    assert.ok(foreground, "The shell's styled sample " + label + " was not rendered.");
    const cell = composite(rgb(cellBackground), rgb(background));
    return { label, foreground, cellBackground, background, ratio: contrast(composite(rgb(foreground), cell), cell) };
  });
}

export async function inspectStatusBarContrast(browser: Browser) {
  const selector = '.statusbar button[aria-expanded]';
  await browser.execute(query => document.querySelector<HTMLButtonElement>(query)!.focus(), selector);
  await browser.keys("Tab");
  return browser.execute((query) => {
    const button = document.querySelector<HTMLButtonElement>(query)!;
    button.focus();
    const surface = getComputedStyle(button.closest(".statusbar")!);
    const control = getComputedStyle(button);
    return {
      background: surface.backgroundColor,
      backgroundImage: surface.backgroundImage,
      paletteBackground: surface.getPropertyValue("--statusbar-bg").trim(),
      controlBackground: control.backgroundColor,
      text: control.color,
      outline: control.outlineColor,
      outlineWidth: control.outlineWidth,
      outlineStyle: control.outlineStyle,
      outlineOffset: control.outlineOffset,
      keyboardFocus: button.matches(":focus-visible"),
    };
  }, selector);
}

export function assertRenderedContrast(
  terminal: Awaited<ReturnType<typeof inspectTerminalContrast>>,
  status: Awaited<ReturnType<typeof inspectStatusBarContrast>>,
) {
  for (const [index, cell] of terminal.entries()) {
    assert.ok(cell.ratio >= 4.5, cell.label + " terminal contrast " + cell.ratio.toFixed(2) + ":1");
    const expectedBackground = samples[index].background;
    if (expectedBackground) assert.equal(cell.cellBackground, expectedBackground);
    if (cell.label === "DISTINCT") assert.equal(cell.foreground, "rgb(163, 21, 21)");
  }
  assert.equal(status.backgroundImage, "none", "The status bar must use its palette surface.");
  assert.equal(status.paletteBackground.toLowerCase(), toHex(rgb(status.background)));
  const surface = composite(rgb(status.controlBackground), rgb(status.background));
  assert.ok(contrast(rgb(status.text), surface) >= 4.5, "Status bar text contrast is below 4.5:1.");
  assert.ok(status.keyboardFocus && status.outlineStyle === "solid" && Number.parseFloat(status.outlineWidth) >= 2);
  assert.ok(Number.parseFloat(status.outlineOffset) <= -2, "The status bar focus indicator must fit inside the bar.");
  assert.ok(contrast(rgb(status.outline), surface) >= 3, "Status bar focus contrast is below 3:1.");
}

function toHex([r, g, b]: number[]) {
  return "#" + [r, g, b].map(channel => channel.toString(16).padStart(2, "0")).join("");
}
