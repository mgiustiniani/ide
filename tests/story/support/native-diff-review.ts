import assert from "node:assert/strict";
import type { NativeDesktopApplication } from "./native-desktop-application.js";
import { contrast, rgb } from "./native-color-contrast.js";

export async function assertReadablePatch(app: NativeDesktopApplication, selector: string, expected: string) {
  const actual = await app.browser().execute((query) => {
    const diff = document.querySelector<HTMLElement>(query);
    if (!diff) throw new Error("The patch preview is missing.");
    const rows = [...diff.querySelectorAll<HTMLElement>("[data-diff-line]")].map((line) => ({
      role: line.dataset.diffLine,
      background: getComputedStyle(line).backgroundColor,
      foreground: getComputedStyle(line).color,
    }));
    return { text: diff.textContent, tabIndex: diff.tabIndex, rows };
  }, selector);
  assert.equal(actual.text, expected, "The preview must preserve the provider's exact patch text.");
  assert.equal(actual.tabIndex, 0, "The patch must be a keyboard-accessible scroll region.");
  const measurements = actual.rows.map((row) => ({
    ...row,
    contrast: contrast(rgb(row.foreground), rgb(row.background)),
  }));
  for (const role of ["hunk", "added", "removed"]) {
    assert.ok(measurements.some((line) => line.role === role), `The patch has no styled ${role} line.`);
  }
  assert.ok(measurements.every((line) => line.contrast >= 4.5), JSON.stringify(measurements));
  assert.ok(new Set(measurements.map((line) => line.background)).size >= 3);
  return measurements;
}
