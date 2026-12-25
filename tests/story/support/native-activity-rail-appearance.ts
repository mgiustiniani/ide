import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { composite, contrast, rgb } from "./native-color-contrast.js";

export async function assertReadableActivityRail(browser: WebdriverIO.Browser, reportPath: string) {
  const styles = await browser.execute(() => {
    const rail = document.querySelector('nav[aria-label="Primary activity"]')!;
    const tabs = [...rail.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    return {
      surface: getComputedStyle(rail).backgroundColor,
      tabs: tabs.map(tab => {
        const label = tab.querySelector(".activity-rail-label")!;
        const selected = tab.getAttribute("aria-selected") === "true";
        const labelRange = document.createRange();
        labelRange.selectNodeContents(label);
        return {
          label: tab.getAttribute("aria-label"),
          text: label.textContent,
          writingMode: getComputedStyle(label).writingMode,
          lineCount: new Set([...labelRange.getClientRects()].map(rect => Math.round(rect.top))).size,
          foreground: getComputedStyle(label).color,
          background: getComputedStyle(tab).backgroundColor,
          selected,
          marker: selected ? getComputedStyle(tab, "::before").backgroundColor : null,
        };
      }),
    };
  });
  assert.ok(styles.tabs.some(tab => tab.label === "Files" && tab.selected));
  assert.ok(styles.tabs.some(tab => tab.label === "Search" && !tab.selected));
  const report = styles.tabs.map(tab => {
    assert.equal(tab.text?.trim(), tab.label);
    assert.equal(tab.writingMode, "horizontal-tb");
    const background = composite(rgb(tab.background), rgb(styles.surface));
    const labelContrast = contrast(composite(rgb(tab.foreground), background), background);
    const markerContrast = tab.marker ? contrast(composite(rgb(tab.marker), background), background) : null;
    return { ...tab, labelContrast, markerContrast };
  });
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  assert.equal(report.find(tab => tab.label === "Navigation")?.lineCount, 1,
    "Navigation must fit on one line in the default window");
  for (const tab of report) {
    assert.ok(tab.labelContrast >= 4.5, `${tab.label} text contrast ${tab.labelContrast}`);
    if (tab.markerContrast !== null) assert.ok(tab.markerContrast >= 3, `${tab.label} marker contrast ${tab.markerContrast}`);
  }
}
