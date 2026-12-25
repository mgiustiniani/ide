import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { NativeEditorSurface, textKeySequence } from "./native-editor-surface.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";

const FILE = "Shortcut.java";
const SOURCE = "class Shortcut { int value = 1; }";
const CUSTOM = ["Control", "Alt", "Shift", "k"];

export class NativeWorkbenchKeymap {
  private lease?: NativeScenarioEnvironmentLease;
  private app?: NativeDesktopApplication;

  private environment() { assert.ok(this.lease); return this.lease; }
  private application() { assert.ok(this.app); return this.app; }
  private browser() { return this.application().browser(); }
  private settings() { return this.browser().$('[aria-labelledby="settings-panel-title"]'); }
  private dialog(name: string) { return this.browser().$('[role="dialog"][aria-label="' + name + '"]'); }
  private terminal() { return this.browser().$('[aria-label="Workspace terminal"]'); }
  private sourcePath() { return path.join(this.environment().paths.workspace, FILE); }

  async prepare() {
    this.lease = await NativeScenarioEnvironmentLease.acquire("REQ-IDE-WORKBENCH-KEYMAP-001");
    await writeFile(this.sourcePath(), SOURCE, { flag: "wx" });
    await this.launch();
    await this.browser().keys(["Control", "p"]);
    await this.closeDialog("Go to File");
  }

  private async launch() {
    this.app = new NativeDesktopApplication();
    await this.app.launch();
    await this.app.waitForFileExplorer();
  }

  private async showKeymap() {
    await this.browser().$("button=Settings").click();
    await this.settings().waitForDisplayed({ timeout: 5_000 });
    await this.settings().$('.//button[@role="tab" and span[normalize-space(.)="Keymap"]]').click();
    return this.settings().$('select[aria-label="Keymap preset"]');
  }

  private async closeSettings() {
    await this.settings().$('button[aria-label="Close settings"]').click();
    await this.settings().waitForExist({ reverse: true, timeout: 5_000 });
  }

  private async closeDialog(name: string) {
    const dialog = this.dialog(name);
    await dialog.waitForDisplayed({ timeout: 5_000 });
    await this.browser().keys("Escape");
    await dialog.waitForExist({ reverse: true, timeout: 5_000 });
  }

  async selectIntelliJ() {
    const select = await this.showKeymap();
    assert.equal(await select.getValue(), "default");
    await select.selectByAttribute("value", "idea");
    assert.equal(await select.getValue(), "idea");
    await this.closeSettings();
  }

  async verifyPreset() {
    const browser = this.browser();
    const commands = browser.$("button=Commands");
    assert.equal(await commands.getAttribute("aria-keyshortcuts"), "Control+Shift+A");
    await browser.keys(["Control", "Shift", "a"]);
    const palette = this.dialog("Command palette");
    await palette.waitForDisplayed({ timeout: 5_000 });
    await palette.$('input[aria-label="Search commands"]').setValue("Go to File");
    assert.match(await palette.$('[role="option"]').getText(), /Ctrl\+Shift\+N/u);
    await this.closeDialog("Command palette");

    await browser.keys(["Control", "Shift", "n"]);
    const quickOpen = this.dialog("Go to File");
    await quickOpen.waitForDisplayed({ timeout: 5_000 });
    await quickOpen.$('[aria-label="Search workspace files"]').setValue(FILE);
    const file = quickOpen.$('[role="option"]');
    await file.waitForDisplayed({ timeout: 5_000 });
    await file.click();
    const editor = new NativeEditorSurface(this.application());
    await editor.assertBuffer(FILE, SOURCE);
    await editor.focus(FILE);
    await browser.performActions([{ type: "key", id: "search-everywhere-key",
      actions: textKeySequence("\uE008".repeat(2)) }]);
    await browser.releaseActions();
    await this.closeDialog("Search Everywhere");

    await browser.keys(["Control", "Alt", "s"]);
    await this.settings().waitForDisplayed({ timeout: 5_000 });
    await this.closeSettings();
    await browser.$('button[aria-label="Collapse sidebar"]').click();
    await browser.keys(["Alt", "1"]);
    await browser.$('[aria-label="Resize file explorer"]').waitForDisplayed({ timeout: 5_000 });
  }

  async customize() {
    await this.showKeymap();
    const row = this.settings().$('[aria-label="Open Commands shortcut"]');
    await row.$("button=Change").click();
    await this.browser().keys(["Control", "Shift", "n"]);
    const error = row.$('[role="alert"]');
    await error.waitForDisplayed({ timeout: 5_000 });
    assert.match(await error.getText(), /Go to File/u);
    await this.browser().keys(CUSTOM);
    await row.$("button=Change").waitForDisplayed({ timeout: 5_000 });
    await this.closeSettings();
    await this.browser().keys(CUSTOM);
    await this.closeDialog("Command palette");
  }

  async restartAndVerifyTerminal() {
    await this.application().closeNativeWindow();
    await this.application().dispose();
    await this.launch();
    const browser = this.browser();
    assert.equal(await browser.$("button=Commands").getAttribute("aria-keyshortcuts"), "Control+Alt+Shift+K");
    await browser.keys(CUSTOM);
    await this.closeDialog("Command palette");
    await browser.keys(["Control", "Shift", "a"]);
    assert.equal(await this.dialog("Command palette").isExisting(), false);
    await this.terminal().$('input[type="checkbox"]').click();
    const create = this.terminal().$("button=New terminal");
    await create.waitForEnabled({ timeout: 8_000 });
    await create.click();
    const shell = this.terminal().$(".xterm-screen");
    await shell.waitForDisplayed({ timeout: 12_000 });
    await shell.click();
    await browser.keys(CUSTOM);
    assert.equal(await this.dialog("Command palette").isExisting(), false);
    await browser.keys(["Control", "u"]);
    await browser.performActions([{ type: "key", id: "keymap-terminal-probe",
      actions: textKeySequence("printf 'KEYMAP_%s\\n' SHELL") }]);
    await browser.releaseActions();
    await browser.keys("Enter");
    await browser.waitUntil(async () => (await this.terminal().$(".xterm-rows").getText()).includes("KEYMAP_SHELL"),
      { timeout: 10_000 });
    assert.equal(await readFile(this.sourcePath(), "utf8"), SOURCE);
    await this.application().closeNativeWindow();
  }

  async dispose() {
    try { await this.app?.dispose(); } finally { await this.lease?.dispose(); }
  }
}
