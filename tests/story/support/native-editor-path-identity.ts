import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { remote } from "webdriverio";

export const NATIVE_PATH_LITERAL = "folder\\item#v?.uc";
export const NATIVE_PATH_SIBLING = "folder/item#v?.uc";
export const NATIVE_PATH_LITERAL_CONTENT = "class Unselected extends Object;";
export const NATIVE_PATH_DRAFT = "draft.txt";
export const NATIVE_PATH_DRAFT_CONTENT = "saved draft";
const NATIVE_PATH_DIRTY_CONTENT = "saved draft edited";

type Browser = Awaited<ReturnType<typeof remote>>;

/** Owned fixture and interactions for the editor path-identity scenario. */
export class NativeEditorPathIdentity {
  #observedLiteralPath?: string | null;

  constructor(
    private readonly root: string,
    private readonly browser: () => Browser,
    private readonly siblingContent: string,
    private readonly assertHighlighting: () => Promise<void>,
  ) {}

  private workspace(): string { return this.root; }

  async create(): Promise<void> {
    const literal = path.join(this.root, NATIVE_PATH_LITERAL);
    const sibling = path.join(this.root, NATIVE_PATH_SIBLING);
    await mkdir(path.dirname(sibling), { recursive: true });
    await writeFile(literal, NATIVE_PATH_LITERAL_CONTENT, { encoding: "utf8", flag: "wx" });
    await writeFile(sibling, this.siblingContent, { encoding: "utf8", flag: "wx" });
    await writeFile(path.join(this.root, NATIVE_PATH_DRAFT), NATIVE_PATH_DRAFT_CONTENT, { encoding: "utf8", flag: "wx" });
  }

  async editDraft(): Promise<void> {
    const item = this.browser().$(`[role="treeitem"][data-path="${NATIVE_PATH_DRAFT}"]`);
    await item.waitForDisplayed({ timeout: 10_000, interval: 50 });
    await item.click();
    await this.waitForRenderedText(NATIVE_PATH_DRAFT_CONTENT);
    await this.browser().$(".monaco-editor .view-lines .view-line").click();
    await this.browser().keys(["Control", "End"]);
    await this.browser().keys(" edited");
    await this.waitForRenderedText(NATIVE_PATH_DIRTY_CONTENT);
    await this.waitForPathDraftDirty(true);
    assert.equal(await readFile(path.join(this.workspace(), NATIVE_PATH_DRAFT), "utf8"), NATIVE_PATH_DRAFT_CONTENT);
  }

  async verifyAndRestoreDraft(): Promise<void> {
    const item = this.browser().$(`[role="treeitem"][data-path="${NATIVE_PATH_DRAFT}"]`);
    await item.click();
    await this.waitForRenderedText(NATIVE_PATH_DIRTY_CONTENT);
    await this.waitForPathDraftDirty(true);
    await this.browser().$(".monaco-editor .view-lines .view-line").click();
    await this.browser().keys(["Control", "z"]);
    await this.waitForRenderedText(NATIVE_PATH_DRAFT_CONTENT);
    await this.waitForPathDraftDirty(false);
    assert.equal(await readFile(path.join(this.workspace(), NATIVE_PATH_DRAFT), "utf8"), NATIVE_PATH_DRAFT_CONTENT);
  }

  private async waitForPathDraftDirty(dirty: boolean): Promise<void> {
    const tab = this.browser().$(`[role="tab"][data-path="${NATIVE_PATH_DRAFT}"]`);
    await this.browser().waitUntil(async () =>
      (await tab.$('[aria-label="Unsaved changes"]').isExisting()) === dirty,
    { timeout: 5_000, interval: 50, timeoutMsg: "The draft did not expose its expected saved state" });
  }

  private async waitForRenderedText(expected: string): Promise<void> {
    await this.browser().waitUntil(async () => {
      const text = await this.browser().execute(() =>
        Array.from(document.querySelectorAll(".monaco-editor .view-lines .view-line"))
          .map(line => line.textContent ?? "").join("\n").replaceAll("\u00a0", " ")
      );
      return text === expected;
    }, { timeout: 10_000, interval: 50, timeoutMsg: "The editor did not show the expected buffer" });
  }

  async selectLiteralBackslashFile(): Promise<void> {
    let observed: { text: string; path: string | null }[] = [];
    try {
      await this.browser().waitUntil(async () => {
        observed = await this.browser().execute(() =>
          Array.from(document.querySelectorAll('[role="treeitem"]')).map(item => ({
            text: (item.textContent ?? "").trim(), path: item.getAttribute("data-path"),
          }))
        );
        const index = observed.findIndex(item => item.text === NATIVE_PATH_LITERAL);
        if (index < 0) return false;
        this.#observedLiteralPath = observed[index].path;
        const items = await this.browser().$$('[role="treeitem"]').getElements();
        await items[index].click();
        return true;
      }, { timeout: 10_000, interval: 100 });
    } catch (error) {
      throw new Error(`The literal backslash file was not visible: ${JSON.stringify(observed)}`, { cause: error });
    }
  }

  async assertLiteralFileRefused(): Promise<void> {
    if (this.#observedLiteralPath !== NATIVE_PATH_LITERAL) {
      const sibling = this.browser().$(`[role="tab"][data-path="${NATIVE_PATH_SIBLING}"]`);
      await sibling.waitForExist({ timeout: 5_000, interval: 50 });
      assert.fail(`explorer changed the literal file path and opened its sibling: ${this.#observedLiteralPath}`);
    }
    await this.browser().waitUntil(async () => {
      const alerts = await this.browser().$$('[role="alert"]').getElements();
      for (const alert of alerts) {
        if ((await alert.getText()).includes("The file path must be a normalized workspace-relative path.")) return true;
      }
      return false;
    }, { timeout: 5_000, interval: 50, timeoutMsg: "The unsupported path was not refused" });
    assert.equal(await this.browser().$(`[role="tab"][data-path="${NATIVE_PATH_SIBLING}"]`).isExisting(), false);
  }

  async openSibling(): Promise<void> {
    const folder = this.browser().$('[role="treeitem"][data-path="folder"]');
    await folder.waitForDisplayed({ timeout: 5_000, interval: 50 });
    await folder.click();
    const item = this.browser().$(`[role="treeitem"][data-path="${NATIVE_PATH_SIBLING}"]`);
    await item.waitForDisplayed({ timeout: 5_000, interval: 50 });
    await item.click();
  }

  async assertSibling(): Promise<void> {
    const tab = this.browser().$(`[role="tab"][data-path="${NATIVE_PATH_SIBLING}"]`);
    await tab.waitForDisplayed({ timeout: 10_000, interval: 50 });
    assert.equal(await tab.getAttribute("aria-selected"), "true");
    await this.browser().waitUntil(async () => {
      const text = await this.browser().execute(() =>
        Array.from(document.querySelectorAll(".monaco-editor .view-lines .view-line"))
          .map(line => line.textContent ?? "").join("\n").replaceAll("\u00a0", " ")
      );
      return text === this.siblingContent;
    }, { timeout: 10_000, interval: 50, timeoutMsg: "The sibling source did not open with exact content" });
    await this.assertHighlighting();
    await this.browser().$(".monaco-editor .view-lines .view-line").click();
    await this.browser().keys(["Control", "End"]);
    await this.browser().keys(" changed");
    await this.waitForRenderedText(`${this.siblingContent} changed`);
    await this.browser().$(`[role="tab"][data-path="${NATIVE_PATH_DRAFT}"]`).click();
    await this.waitForRenderedText(NATIVE_PATH_DRAFT_CONTENT);
    await tab.click();
    await this.waitForRenderedText(`${this.siblingContent} changed`);
    await this.browser().$(".monaco-editor .view-lines .view-line").click();
    await this.browser().keys(["Control", "z"]);
    await this.waitForRenderedText(this.siblingContent);
    await this.browser().waitUntil(async () =>
      !(await tab.$('[aria-label="Unsaved changes"]').isExisting()),
    { timeout: 5_000, interval: 50, timeoutMsg: "The sibling source remained dirty after Undo" });
  }

}
