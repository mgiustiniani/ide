import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { composite, contrast, rgb } from "./native-color-contrast.js";

export async function inspectWorkbenchControl(browser: WebdriverIO.Browser, selector: string, requiresFocus = false) {
  const control = browser.$(selector);
  await control.waitForDisplayed();
  await control.waitForEnabled();
  const styles = await browser.execute((target) => {
    const element = document.querySelector<HTMLElement>(target)!;
    const style = getComputedStyle(element);
    const surfaces: string[] = [];
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      surfaces.unshift(getComputedStyle(parent).backgroundColor);
    }
    return {
      surfaces,
      background: style.backgroundColor,
      foreground: style.color,
      isField: element.tagName !== "BUTTON",
      placeholder: element.hasAttribute("placeholder") ? getComputedStyle(element, "::placeholder").color : null,
      border: style.borderTopColor,
      borderWidth: style.borderTopWidth,
      focus: element.matches(":focus-visible") && style.outlineStyle !== "none" && style.outlineWidth !== "0px"
        ? style.outlineColor : null,
    };
  }, selector);
  const surface = styles.surfaces.reduce((background, css) => composite(rgb(css), background), [255, 255, 255]);
  const fill = composite(rgb(styles.background), surface);
  return {
    selector,
    isField: styles.isField,
    requiresFocus,
    textContrast: contrast(composite(rgb(styles.foreground), fill), fill),
    placeholderContrast: styles.placeholder ? contrast(composite(rgb(styles.placeholder), fill), fill) : null,
    borderContrast: styles.borderWidth !== "0px" ? contrast(composite(rgb(styles.border), surface), surface) : 1,
    focusContrast: styles.focus ? contrast(composite(rgb(styles.focus), surface), surface) : null,
  };
}

export async function assertWorkbenchControlContrast(
  report: Awaited<ReturnType<typeof inspectWorkbenchControl>>[],
  reportPath: string,
) {
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  for (const control of report) {
    assert.ok(control.textContrast >= 4.5, `${control.selector} text contrast ${control.textContrast}`);
    if (control.placeholderContrast !== null) {
      assert.ok(control.placeholderContrast >= 4.5, `${control.selector} placeholder contrast ${control.placeholderContrast}`);
    }
    if (control.requiresFocus) {
      assert.ok(control.focusContrast !== null && control.focusContrast >= 3, `${control.selector} keyboard focus contrast ${control.focusContrast}`);
    }
    if (control.isField) {
      assert.ok(control.borderContrast >= 3, `${control.selector} border contrast ${control.borderContrast}`);
    }
  }
}
