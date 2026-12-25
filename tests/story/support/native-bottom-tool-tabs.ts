import assert from "node:assert/strict";
import type { NativeDesktopApplication } from "./native-desktop-application.js";

type Browser = ReturnType<NativeDesktopApplication["browser"]>;
const header = '[role="tablist"][aria-label="Tool windows"]';
const problems = "#bottom-panel-tab-problems";
const httpClient = "#bottom-panel-tab-http-client";
const requestUrl = 'input[aria-label="Request URL"]';
const draft = "https://example.invalid/unsent";

export async function selectProblemsWithRequestDraft(browser: Browser) {
  await browser.$(httpClient).click();
  await browser.$(requestUrl).setValue(draft);
  await browser.$(problems).waitForDisplayed();
  await browser.$(problems).click();
  assert.equal(await browser.$(problems).getAttribute("aria-selected"), "true");
}

export async function selectedBottomTabGeometry(browser: Browser) {
  return browser.execute((selector) => {
    const list = document.querySelector<HTMLElement>(selector)!;
    const selected = list.querySelector('[aria-selected="true"]')!;
    const tab = selected.getBoundingClientRect();
    const left = list.getBoundingClientRect().left;
    return {
      viewportWidth: document.documentElement.clientWidth,
      overflow: list.scrollWidth - list.clientWidth,
      scrollLeft: list.scrollLeft,
      selected: selected.id,
      visible: tab.left >= left - 1 && tab.right <= left + list.clientWidth + 1,
    };
  }, header);
}

export async function reopenBottomPanelWithKeyboard(browser: Browser) {
  const collapse = 'button[aria-label="Collapse bottom panel"]';
  await browser.execute((selector) => document.querySelector<HTMLElement>(selector)!.focus(), collapse);
  await browser.keys("Space");
  const expand = 'button[aria-label="Expand bottom panel"]';
  await browser.$(expand).waitForDisplayed();
  await assertFocused(browser, expand);
  await browser.keys("Enter");
  await browser.$(problems).waitForDisplayed();
  await assertFocused(browser, problems);
}

export async function returnToHttpDraft(browser: Browser) {
  await browser.keys("Home");
  await assertFocused(browser, "#bottom-panel-tab-terminal");
  await browser.keys("ArrowRight");
  await assertFocused(browser, httpClient);
  assert.equal(await browser.$(httpClient).getAttribute("aria-selected"), "true");
  assert.equal(await browser.$(requestUrl).getValue(), draft);
  const tab = await selectedBottomTabGeometry(browser);
  assert.equal(tab.visible, true);
}

async function assertFocused(browser: Browser, selector: string) {
  await browser.waitUntil(
    () => browser.execute((target) => document.activeElement?.matches(target) === true, selector),
    { timeout: 3_000, timeoutMsg: `Keyboard focus did not reach ${selector}.` },
  );
}
