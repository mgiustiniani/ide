import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { assertReadableActivityRail } from "./native-activity-rail-appearance.js";
import { composite, contrast, rgb } from "./native-color-contrast.js";
import { assertReadablePatch } from "./native-diff-review.js";
import { NativeEditorSurface, textKeySequence } from "./native-editor-surface.js";
import { assertWorkbenchControlContrast, inspectWorkbenchControl } from "./native-field-appearance.js";
import {
  assertRenderedContrast, inspectStatusBarContrast, inspectTerminalContrast, terminalContrastScript,
} from "./native-rendered-contrast.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";

type Scheme = "light" | "dark";
const FILE = "Appearance.java";
const SOURCE = "class Appearance { int value = 1; }";
const DRAFT = "class Appearance { int value = 2; }";
const TERMINAL_MARKER = "IDE_THEME_" + "PRESENT";
const PALETTE_FIXTURE = ".appearance-colors.sh";
const colors = {
  light: { foreground: "rgb(30, 30, 30)", background: "rgb(255, 255, 255)", selection: "rgb(214, 233, 255)", monaco: "vs" },
  dark: { foreground: "rgb(212, 212, 212)", background: "rgb(30, 30, 30)", selection: "rgb(38, 79, 120)", monaco: "vs-dark" },
};

export class NativeAppearance {
  private lease?: NativeScenarioEnvironmentLease;
  private app?: NativeDesktopApplication;
  private terminalPid?: string;

  private environment() { assert.ok(this.lease); return this.lease; }
  private application() { assert.ok(this.app); return this.app; }
  private browser() { return this.application().browser(); }
  private editor() { return new NativeEditorSurface(this.application()); }
  private terminal() { return this.browser().$('[aria-label="Workspace terminal"]'); }
  private settings() { return this.browser().$('[aria-labelledby="settings-panel-title"]'); }
  private selectedTerminal() { return this.terminal().$('[role="tab"][aria-selected="true"]'); }

  async prepare() {
    this.lease = await NativeScenarioEnvironmentLease.acquire("REQ-IDE-APPEARANCE-001");
    await writeFile(this.sourcePath(), SOURCE.replace("= 1", "= 0"), { flag: "wx" });
    await this.git("init", "--quiet", "--template=");
    await this.git("add", "--", FILE);
    await this.git("-c", "user.name=Appearance fixture", "-c", "user.email=appearance@example.invalid",
      "commit", "--quiet", "--no-gpg-sign", "-m", "Original source");
    await writeFile(this.sourcePath(), SOURCE);
    await writeFile(path.join(this.environment().paths.workspace, PALETTE_FIXTURE), terminalContrastScript(), { flag: "wx" });
    await this.launch();
  }

  private async git(...args: string[]) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
    const { stdout } = await promisify(execFile)("/usr/bin/git", args, {
      cwd: this.environment().paths.workspace,
      env: { ...env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_OPTIONAL_LOCKS: "0" },
      timeout: 5_000,
    });
    return stdout;
  }

  private sourcePath() { return path.join(this.environment().paths.workspace, FILE); }

  private async launch() {
    this.app = new NativeDesktopApplication();
    await this.app.launch();
    await this.app.waitForFileExplorer();
  }

  private async openSettings() {
    await this.browser().$("button=Settings").click();
    await this.settings().waitForDisplayed({ timeout: 5_000 });
  }

  private async closeSettings() {
    await this.settings().$('button[aria-label="Close settings"]').click();
    await this.settings().waitForExist({ reverse: true, timeout: 5_000 });
  }

  private async screenshot(filename: string) {
    if (process.env.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND !== "wayland") {
      await this.browser().saveScreenshot(path.join(this.environment().runnerArtifactPath, filename));
    }
  }

  async checkInitialSettings() {
    await this.openSettings();
    await this.checkNotice("initial");
    await this.closeSettings();
  }

  private async checkNotice(label: string) {
    const notice = this.settings().$("h5=Native Agent authority");
    await notice.waitForDisplayed({ timeout: 5_000 });
    const styles = await this.browser().execute(() => {
      const settings = document.querySelector('[aria-labelledby="settings-panel-title"]')!;
      const heading = [...settings.querySelectorAll("h5")].find((item) => item.textContent?.trim() === "Native Agent authority")!;
      const card = heading.parentElement!;
      return {
        palette: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
        surface: getComputedStyle(card).backgroundColor,
        parentSurface: getComputedStyle(card.closest("section")!).backgroundColor,
        heading: getComputedStyle(heading).color,
        body: getComputedStyle(card.querySelector("p")!).color,
        appearanceSettingsAvailable: [...settings.querySelectorAll('[role="tab"]')]
          .some((tab) => tab.textContent?.includes("Appearance")),
      };
    });
    const surface = composite(rgb(styles.surface), rgb(styles.parentSurface));
    const headingContrast = contrast(composite(rgb(styles.heading), surface), surface);
    const bodyContrast = contrast(composite(rgb(styles.body), surface), surface);
    const report = { ...styles, headingContrast, bodyContrast };
    await writeFile(path.join(this.environment().runnerArtifactPath, `settings-contrast-${label}.json`),
      JSON.stringify(report, null, 2));
    await this.screenshot(`settings-${label}.png`);
    assert.ok(headingContrast >= 4.5 && bodyContrast >= 4.5, JSON.stringify(report));
  }

  async openEditorAndTerminal() {
    await this.editor().open(FILE, SOURCE);
    await this.editor().replaceCharacter(FILE, SOURCE.indexOf("1"), "2", DRAFT);
    await this.terminal().$('input[type="checkbox"]').click();
    const create = this.terminal().$("button=New terminal");
    await create.waitForEnabled({ timeout: 8_000 });
    await create.click();
    await this.browser().waitUntil(async () => (await this.selectedTerminal().getText()).includes("running"),
      { timeout: 10_000 });
    this.terminalPid = (await this.selectedTerminal().getText()).split("·")[1]?.trim();
    assert.match(this.terminalPid ?? "", /^[1-9]\d+$/u);
    await this.terminal().$(".xterm-screen").click();
    await this.browser().performActions([{ type: "key", id: "appearance-shell",
      actions: textKeySequence(`sh ./${PALETTE_FIXTURE}`) }]);
    await this.browser().releaseActions();
    await this.browser().keys("Enter");
    const text = () => this.terminal().$(".xterm-rows").getText();
    await this.browser().waitUntil(async () => (await text()).includes(TERMINAL_MARKER),
      { timeout: 10_000, timeoutMsg: "The workspace terminal did not show the shell's output." })
      .catch(async (error) => {
        await writeFile(path.join(this.environment().runnerArtifactPath, "terminal-startup.txt"), await text());
        throw error;
      });
  }

  private async showAppearance() {
    await this.openSettings();
    await this.settings().$('.//button[@role="tab" and span[normalize-space(.)="Appearance"]]').click();
    const select = this.settings().$('select[aria-label="Color theme"]');
    await select.waitForDisplayed({ timeout: 5_000 });
    return select;
  }

  private async choose(mode: Scheme | "system") {
    const select = await this.showAppearance();
    await select.selectByAttribute("value", mode);
    assert.equal(await select.getValue(), mode);
    await this.closeSettings();
  }

  private async checkWorkbenchControls(scheme: Scheme) {
    const browser = this.browser();
    const inspect = (selector: string) => inspectWorkbenchControl(browser, selector);
    await this.showAppearance();
    const report = [await inspect('select[aria-label="Color theme"]')];
    await this.closeSettings();

    await browser.$("button=HTTP Client").click();
    const method = 'select[aria-label="HTTP method"]';
    const url = 'input[aria-label="Request URL"]';
    report.push(await inspect(method));
    const requestLineVisible = await browser.execute((selector) => {
      const panel = document.querySelector('section[aria-label="HTTP client"]')!;
      const line = panel.querySelector(selector)!.closest("form")!.getBoundingClientRect();
      const sources = panel.querySelector("details")!.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      return line.top >= bounds.top && line.bottom <= bounds.bottom && line.bottom <= sources.top;
    }, method);
    assert.ok(requestLineVisible, "The request line must be visible above request sources when HTTP Client opens.");
    await browser.execute(selector => document.querySelector<HTMLElement>(selector)!.focus(), method);
    await browser.keys("Tab");
    await browser.waitUntil(() => browser.execute(selector => document.activeElement?.matches(selector), url));
    report.push(await inspectWorkbenchControl(browser, url, true));
    await browser.$(url).setValue("http://127.0.0.1:8080/example");
    report.push(await inspect('section[aria-label="HTTP client"] form > button[type="submit"]'));
    await this.screenshot(`http-controls-${scheme}.png`);

    await browser.$("button=Database").click();
    report.push(await inspect('select[aria-label="Database provider"]'));
    report.push(await inspect('input[aria-label="JDBC URL"]'));
    await browser.$("button=Terminal").click();
    await assertWorkbenchControlContrast(report,
      path.join(this.environment().runnerArtifactPath, `workbench-controls-${scheme}.json`));
  }

  async checkFormSchemes() {
    for (const scheme of ["light", "dark"] as const) {
      await this.choose(scheme);
      await this.checkWorkbenchControls(scheme);
    }
  }

  private async checkPalette(scheme: Scheme) {
    const expected = colors[scheme];
    await this.editor().focus(FILE);
    await this.browser().keys(["Control", "a"]);
    await this.browser().waitUntil(async () => {
      const actual = await this.browser().execute(() => {
        const editor = document.querySelector(".monaco-editor");
        const rows = document.querySelector('[aria-label="Workspace terminal"] .xterm-rows');
        return {
          foreground: getComputedStyle(document.body).color,
          editor: editor?.className ?? "",
          terminal: rows ? getComputedStyle(rows).color : "",
        };
      });
      return actual.foreground === expected.foreground
        && actual.editor.split(/\s+/u).includes(expected.monaco)
        && actual.terminal === expected.foreground;
    }, { timeout: 8_000, timeoutMsg: `The shell, Monaco and xterm did not all apply ${scheme}.` });
    await this.checkEditorSelection(scheme);
    await this.browser().keys("ArrowRight");
  }

  private async checkEditorSelection(scheme: Scheme) {
    const expected = colors[scheme];
    await this.browser().$(".monaco-editor .selected-text").waitForExist({ timeout: 8_000 });
    const palette = await this.browser().execute(() => {
      const read = (selector: string, property: "backgroundColor" | "color") => {
        const element = document.querySelector(selector);
        return element && getComputedStyle(element)[property];
      };
      const selectedIdentifier = [...document.querySelectorAll(".monaco-editor .view-line span")]
        .find((span) => span.childElementCount === 0 && span.textContent?.includes("value"));
      return {
        editorBackground: read(".monaco-editor .monaco-editor-background", "backgroundColor"),
        terminalBackground: read('[aria-label="Workspace terminal"] .xterm-scrollable-element', "backgroundColor"),
        selectionBackground: read(".monaco-editor .selected-text", "backgroundColor"),
        identifierForeground: selectedIdentifier && getComputedStyle(selectedIdentifier).color,
      };
    });
    assert.deepEqual(palette, {
      editorBackground: expected.background,
      terminalBackground: expected.background,
      selectionBackground: expected.selection,
      identifierForeground: expected.foreground,
    });
    assert.ok(palette.identifierForeground && palette.selectionBackground);
    const selectionContrast = contrast(rgb(palette.identifierForeground), rgb(palette.selectionBackground));
    assert.ok(selectionContrast >= 4.5);
    await writeFile(path.join(this.environment().runnerArtifactPath, `editor-selection-${scheme}.json`),
      JSON.stringify({ ...palette, selectionContrast }, null, 2));
    await this.screenshot(`selection-${scheme}.png`);
  }

  private async openComparison(scheme: Scheme) {
    await this.browser().$("button=Compare with disk").click();
    const dialog = this.browser().$('[role="dialog"]');
    await dialog.waitForDisplayed({ timeout: 8_000 });
    assert.equal(await dialog.getComputedLabel(), "Compare with disk");
    for (const [label, expectedText] of [["Current editor buffer", DRAFT], ["Inspected disk version", SOURCE]]) {
      const text = dialog.$(`[aria-label="${label}"] pre`);
      assert.equal(await text.getText(), expectedText);
      const { parsed: foreground } = await text.getCSSProperty("color");
      const { parsed: background } = await text.getCSSProperty("background-color");
      assert.equal(foreground.hex, scheme === "light" ? "#1e1e1e" : "#d4d4d4");
      assert.equal(background.hex, scheme === "light" ? "#ffffff" : "#1e1e1e");
    }
    await this.screenshot(`comparison-${scheme}.png`);
    return dialog;
  }

  private async assertComparisonFocus() {
    const keep = this.browser().$("button=Keep editor buffer");
    await this.browser().waitUntil(() => this.browser().execute(
      () => document.activeElement?.textContent?.trim() === "Keep editor buffer",
    ), { timeout: 2_000, timeoutMsg: "Disk comparison did not focus the safe action." });
    const focus = await this.browser().execute(() => {
      const opener = [...document.querySelectorAll("button")]
        .find((button) => button.textContent?.trim() === "Compare with disk");
      opener?.focus();
      return document.activeElement?.textContent?.trim();
    });
    assert.equal(focus, "Keep editor buffer", "The background toolbar took focus from disk comparison.");
    await this.browser().keys("Tab");
    await this.browser().waitUntil(() => this.browser().execute(
      () => document.activeElement?.textContent?.trim() === "Discard buffer edits and use disk version",
    ), { timeout: 2_000, timeoutMsg: "Tab did not reach the explicit replacement action." });
    await this.browser().keys("Tab");
    await this.browser().waitUntil(() => this.browser().execute(
      () => document.activeElement?.matches('[aria-label="Current editor buffer"] pre') === true,
    ), { timeout: 2_000, timeoutMsg: "Tab did not wrap to the first read-only buffer." });
    await keep.click();
    await this.browser().$('[role="dialog"]').waitForExist({ reverse: true, timeout: 5_000 });
    await this.browser().waitUntil(() => this.browser().execute(
      () => document.activeElement?.textContent?.trim() === "Compare with disk",
    ), { timeout: 2_000, timeoutMsg: "Closing comparison did not restore focus to its opener." });
  }

  async checkBothSchemes() {
    const initial = await this.showAppearance();
    assert.equal(await initial.getValue(), "system");
    await this.closeSettings();
    const retainedRows = (await this.terminal().$(".xterm-rows")).elementId;
    const retainedEditor = (await this.browser().$(".monaco-editor")).elementId;
    const measurements = [];
    for (const scheme of ["light", "dark"] as const) {
      await this.choose(scheme);
      await this.checkPalette(scheme);
      await assertReadableActivityRail(this.browser(), path.join(this.environment().runnerArtifactPath, `activity-rail-${scheme}.json`));
      await this.editor().assertBuffer(FILE, DRAFT);
      await this.editor().assertDirty(FILE, true);
      assert.equal((await this.selectedTerminal().getText()).split("·")[1]?.trim(), this.terminalPid);
      assert.ok((await this.terminal().$(".xterm-rows").getText()).includes(TERMINAL_MARKER));
      assert.equal((await this.terminal().$(".xterm-rows")).elementId, retainedRows);
      assert.equal((await this.browser().$(".monaco-editor")).elementId, retainedEditor);
      await this.screenshot(`workspace-${scheme}.png`);
      await this.openSettings();
      await this.settings().$('.//button[@role="tab" and span[normalize-space(.)="AI Agents"]]').click();
      await this.checkNotice(scheme);
      await this.closeSettings();
      await this.openComparison(scheme);
      await this.assertComparisonFocus();
      const terminal = await inspectTerminalContrast(this.browser());
      const status = await inspectStatusBarContrast(this.browser());
      measurements.push({ scheme, terminal, status });
      await this.screenshot(`terminal-and-status-${scheme}.png`);
      assert.equal(await readFile(this.sourcePath(), "utf8"), SOURCE);
    }
    await writeFile(path.join(this.environment().runnerArtifactPath, "terminal-and-status-contrast.json"),
      JSON.stringify(measurements, null, 2));
    for (const { terminal, status } of measurements) assertRenderedContrast(terminal, status);
  }

  async checkRestart() {
    const dialog = await this.openComparison("dark");
    await dialog.$("button=Discard buffer edits and use disk version").click();
    await this.editor().assertDirty(FILE, false);
    await this.terminal().$("button=Close terminal").click();
    await this.selectedTerminal().waitForExist({ reverse: true, timeout: 8_000 });
    const preference = () => this.browser().execute(() => ({
      origin: location.origin,
      scheme: document.documentElement.dataset.colorScheme,
      savedMode: localStorage.getItem("ide.appearance.v1"),
    }));
    const before = await preference();
    await this.application().closeNativeWindow();
    await this.application().dispose();
    await this.launch();
    const mode = await this.showAppearance();
    await writeFile(path.join(this.environment().runnerArtifactPath, "appearance-restart.json"),
      JSON.stringify({ before, after: await preference() }, null, 2));
    assert.equal(await mode.getValue(), "dark");
    assert.equal(await this.browser().execute(() => getComputedStyle(document.body).color), colors.dark.foreground);
    await this.closeSettings();
    await this.choose("system");
    const system = await this.browser().execute(() => matchMedia("(prefers-color-scheme: dark)").matches);
    assert.equal(await this.browser().execute(() => getComputedStyle(document.body).color),
      colors[system ? "dark" : "light"].foreground);
    assert.equal(await readFile(this.sourcePath(), "utf8"), SOURCE);
  }

  async checkGitPatch() {
    const originalIndex = await readFile(path.join(this.environment().paths.workspace, ".git", "index"));
    const expected = await this.git("diff", "--no-ext-diff", "--no-textconv", "--no-color", "--unified=3", "--", FILE);
    await this.openGitReview();
    const selector = 'pre[aria-label="Git changes review"]';
    await this.verifyPatchKeyboardScroll(selector);
    const proof = {};
    for (const scheme of ["light", "dark"] as const) {
      await this.choose(scheme);
      Object.assign(proof, { [scheme]: await assertReadablePatch(this.application(), selector, expected) });
      await this.captureGitPatch(selector, scheme);
    }
    await writeFile(path.join(this.environment().runnerArtifactPath, "git-diff-contrast.json"), JSON.stringify(proof, null, 2));
    assert.equal(await readFile(this.sourcePath(), "utf8"), SOURCE);
    assert.deepEqual(await readFile(path.join(this.environment().paths.workspace, ".git", "index")), originalIndex);
    await this.application().closeNativeWindow();
  }

  private async captureGitPatch(selector: string, scheme: Scheme) {
    if (process.env.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND === "wayland") return;
    await this.browser().execute((query) => {
      document.querySelector(query)!.scrollIntoView({ block: "center", behavior: "instant" });
    }, selector);
    await this.browser().waitUntil(() => this.browser().execute((query) => {
      const patch = document.querySelector(query)!;
      const { x, y, width, height } = patch.getBoundingClientRect();
      return patch.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }, selector), { timeout: 2_000, timeoutMsg: "The patch was clipped by the tool window." });
    await this.screenshot(`git-diff-${scheme}.png`);
  }

  private async verifyPatchKeyboardScroll(selector: string) {
    await this.browser().execute((query) => {
      const patch = document.querySelector<HTMLElement>(query)!;
      patch.focus();
      patch.scrollLeft = 0;
    }, selector);
    await this.browser().keys("ArrowRight");
    await this.browser().waitUntil(() => this.browser().execute((query) => {
      const patch = document.querySelector<HTMLElement>(query);
      return patch === document.activeElement && (patch?.scrollLeft ?? 0) > 0;
    }, selector), { timeout: 2_000, timeoutMsg: "The focused patch did not scroll with the keyboard." });
  }

  private async openGitReview() {
    await this.browser().$("button=Commands").click();
    const palette = this.browser().$('[role="dialog"][aria-label="Command palette"]');
    await palette.waitForDisplayed({ timeout: 5_000 });
    await palette.$('input[aria-label="Search commands"]').setValue("Open Git Source Control");
    const command = palette.$('[role="option"][aria-label^="Open Git Source Control"]');
    await command.waitForDisplayed({ timeout: 5_000 });
    await command.click();
    const sourceControl = this.browser().$('[aria-label="Git source control"]');
    await sourceControl.waitForDisplayed({ timeout: 8_000 });
    await sourceControl.$('input[type="checkbox"]').click();
    const refresh = sourceControl.$("button=Refresh Git");
    await refresh.waitForEnabled({ timeout: 8_000 });
    await refresh.click();
    const review = sourceControl.$(`button[aria-label="Review saved changes in ${FILE}"]`);
    await review.waitForEnabled({ timeout: 8_000 });
    await review.click();
    await sourceControl.$('[aria-label="Git changes review"]').waitForDisplayed({ timeout: 8_000 });
  }

  async dispose() {
    try { await this.app?.dispose(); } finally { await this.lease?.dispose(); }
  }
}
