import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { NativeEditorSurface } from "./native-editor-surface.js";
import {
  reopenBottomPanelWithKeyboard, returnToHttpDraft,
  selectProblemsWithRequestDraft, selectedBottomTabGeometry,
} from "./native-bottom-tool-tabs.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";

const FILE = "Layout.java";
const SOURCE = "class Layout { int value = 1; }";
const DRAFT = "class Layout { int value = 2; }";
const EDITED_IN_NARROW_WINDOW = "class Layout { int value = 3; }";

export class NativePanelLayoutPreferences {
  private lease?: NativeScenarioEnvironmentLease;
  private app?: NativeDesktopApplication;
  private preferred = { sidebar: 0, bottom: 0 };
  private preferredAgent = 0;

  private environment() { assert.ok(this.lease); return this.lease; }
  private application() { assert.ok(this.app); return this.app; }
  private browser() { return this.application().browser(); }
  private editor() { return new NativeEditorSurface(this.application()); }
  private sourcePath() { return path.join(this.environment().paths.workspace, FILE); }
  private sidebar() { return this.browser().$('[aria-label="Resize file explorer"]'); }
  private bottom() { return this.browser().$('[aria-label="Resize bottom panel"]'); }
  private agent() { return this.browser().$('button[aria-label="Agent"]'); }
  private agentDivider() { return this.browser().$('[aria-label="Resize Agent tool window"]'); }

  async prepare() {
    this.lease = await NativeScenarioEnvironmentLease.acquire("REQ-IDE-LAYOUT-PREFERENCES-001");
    await writeFile(this.sourcePath(), SOURCE, { flag: "wx" });
    await this.launch();
    await this.application().waitForFileExplorer();
    await this.assertSizes({ sidebar: 320, bottom: 300 });
  }

  private async launch() {
    this.app = new NativeDesktopApplication();
    await this.app.launch();
    await this.browser().$("button=Commands").waitForDisplayed({ timeout: 15_000 });
    await this.browser().$(".ide-workspace").waitForDisplayed({ timeout: 15_000 });
  }

  private async assertSizes(expected: { sidebar: number; bottom: number }) {
    await this.browser().waitUntil(async () => {
      const actual = await this.browser().execute(() => {
        const bounds = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
        return {
          sidebar: bounds(".ide-sidebar")?.width ?? 0,
          bottom: bounds(".ide-bottom-panel")?.height ?? 0,
          editor: bounds(".ide-main-editor-pane")?.height ?? 0,
        };
      });
      return Math.abs(actual.sidebar - expected.sidebar) < 1
        && Math.abs(actual.bottom - expected.bottom) < 1 && actual.editor > 120;
    }, { timeout: 6_000, timeoutMsg: `Expected panel sizes ${JSON.stringify(expected)} with space for the editor.` });
    assert.equal(await this.sidebar().getAttribute("aria-valuenow"), String(expected.sidebar));
    assert.equal(await this.bottom().getAttribute("aria-valuenow"), String(expected.bottom));
  }

  private async recordWorkbenchLayout(name = "workbench-layout") {
    const geometry = await this.browser().execute(() => {
      const bounds = (selector: string) => {
        const element = document.querySelector(selector);
        if (!element) throw new Error(`Missing workbench region ${selector}`);
        const { top, right, bottom, left, width, height } = element.getBoundingClientRect();
        return { top, right, bottom, left, width, height };
      };
      return {
        rail: bounds(".activity-rail"),
        files: bounds(".ide-sidebar"),
        editor: bounds(".ide-main-editor-pane"),
        agent: bounds(".ide-right-sidebar-pane"),
        bottom: bounds(".ide-bottom-panel"),
      };
    });
    const { rail, files, editor, agent, bottom } = geometry;
    const aligned = (first: number, second: number) => Math.abs(first - second) < 1;
    assert.ok(Object.values(geometry).every(box => box.width > 0 && box.height > 0));
    assert.ok(aligned(rail.top, files.top) && aligned(rail.bottom, files.bottom));
    assert.ok(files.right <= editor.left && editor.right <= agent.left);
    assert.ok(aligned(editor.top, agent.top) && aligned(editor.bottom, agent.bottom));
    assert.ok(editor.bottom <= bottom.top && aligned(bottom.bottom, files.bottom));
    assert.ok(aligned(editor.left, bottom.left) && aligned(agent.right, bottom.right));
    const artifacts = this.environment().runnerArtifactPath;
    await writeFile(path.join(artifacts, `${name}.json`), JSON.stringify(geometry, null, 2));
    if (process.env.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND !== "wayland") {
      await this.browser().saveScreenshot(path.join(artifacts, `${name}.png`));
    }
    return geometry;
  }

  async resize() {
    await this.browser().execute(() => document.querySelector<HTMLElement>('[aria-label="Resize file explorer"]')!.focus());
    for (let count = 0; count < 10; count += 1) await this.browser().keys("ArrowRight");
    await this.assertSizes({ sidebar: 420, bottom: 300 });
    await this.dragDivider("Resize bottom panel", 0, -80);
    this.preferred = { sidebar: 420, bottom: 380 };
    await this.assertSizes(this.preferred);
  }

  private async dragDivider(label: string, horizontal: number, vertical: number) {
    const position = await this.browser().execute((label: string) => {
      const rect = document.querySelector(`[aria-label="${label}"]`)!.getBoundingClientRect();
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
    }, label);
    await this.browser().action("pointer").move({ ...position, origin: "viewport" }).down()
      .move({ x: position.x + horizontal, y: position.y + vertical, origin: "viewport", duration: 350 }).up().perform();
  }

  async resizeAgent() {
    await this.agent().click();
    await this.assertAgentWidth(420);
    await this.browser().execute(() => document.querySelector<HTMLElement>('[aria-label="Resize Agent tool window"]')!.focus());
    await this.browser().keys("ArrowRight");
    await this.assertAgentWidth(410);
    await this.dragDivider("Resize Agent tool window", 36, 0);
    this.preferredAgent = 374;
    await this.assertAgentWidth(this.preferredAgent);
    await this.assertSizes({ sidebar: 320, bottom: 300 });
    await this.agent().click();
    await this.agentDivider().waitForExist({ reverse: true });
    await this.agent().click();
    await this.assertAgentWidth(this.preferredAgent);
  }

  private async assertAgentWidth(width: number) {
    await this.agentDivider().waitForDisplayed();
    assert.equal(await this.agentDivider().getAttribute("aria-valuenow"), String(width));
    const dock = this.browser().$('aside[aria-label="Agent tool window"]');
    assert.equal(await this.agentDivider().getAttribute("aria-controls"), await dock.getAttribute("id"));
    assert.equal(await dock.getSize("width"), width);
  }

  async restartWithAgentClosed() {
    await this.agent().click();
    await this.agentDivider().waitForExist({ reverse: true });
    await this.restart();
  }

  async assertAgentRestored() {
    assert.equal(await this.agent().getAttribute("aria-expanded"), "false");
    assert.equal(await this.agentDivider().isExisting(), false);
    await this.agent().click();
    await this.assertAgentWidth(this.preferredAgent);
  }

  async restartCollapsed() {
    await this.browser().$('button[aria-label="Collapse sidebar"]').click();
    await this.browser().$('button[aria-label="Collapse bottom panel"]').click();
    await this.assertCollapsed();
    await this.restart();
  }

  private async assertCollapsed() {
    await this.browser().$('button[aria-label="Expand sidebar"]').waitForDisplayed({ timeout: 5_000 });
    await this.browser().$('button[aria-label="Expand bottom panel"]').waitForDisplayed({ timeout: 5_000 });
    assert.equal(await this.sidebar().isExisting(), false);
    assert.equal(await this.bottom().isExisting(), false);
  }

  async assertRestored() {
    await this.assertCollapsed();
    const files = 'button[role="tab"][aria-label="Files"]';
    const search = 'button[role="tab"][aria-label="Search"]';
    await this.browser().execute(selector => document.querySelector<HTMLElement>(selector)!.focus(), files);
    await this.browser().keys("ArrowDown");
    await this.sidebar().waitForDisplayed({ timeout: 5_000 });
    assert.equal(await this.browser().$(search).getAttribute("aria-selected"), "true");
    assert.equal(await this.browser().execute(selector => document.activeElement?.matches(selector), search), true);
    await this.browser().$(files).click();
    await this.application().waitForFileExplorer();
    await this.browser().$('button[aria-label="Expand bottom panel"]').click();
    await this.assertSizes(this.preferred);
  }

  async toggleSearchSidebar() {
    await this.editor().open(FILE, SOURCE);
    await this.editor().replaceCharacter(FILE, SOURCE.indexOf("1"), "2", DRAFT);
    await this.browser().$("button=Workspace Explorer").click();
    await this.agent().click();
    await this.assertAgentWidth(420);
    const search = 'button[role="tab"][aria-label="Search"]';
    await this.browser().$(search).click();
    const collapse = '.activity-rail button[aria-label="Collapse sidebar"]';
    assert.ok(await this.browser().$(collapse).isDisplayed(), "Search has no sidebar collapse control in the activity rail.");
    await this.focusAndPress(collapse, "Space");
    const expand = '.activity-rail button[aria-label="Expand sidebar"]';
    await this.browser().$(expand).waitForDisplayed();
    assert.equal(await this.browser().execute(selector => document.activeElement?.matches(selector), expand), true);
    assert.equal(await this.browser().$(search).getAttribute("aria-selected"), "true");
    assert.equal(await this.sidebar().isExisting(), false);
    assert.equal(await this.bottom().getAttribute("aria-valuenow"), "300");
    assert.equal(await this.agent().getAttribute("aria-expanded"), "true");
    await this.browser().keys("Enter");
    await this.sidebar().waitForDisplayed();
    assert.equal(await this.browser().execute(selector => document.activeElement?.matches(selector), search), true);
    await this.assertSizes({ sidebar: 320, bottom: 300 });
    await this.assertAgentWidth(420);
  }

  private async focusAndPress(selector: string, key: string) {
    await this.browser().execute(selector => document.querySelector<HTMLElement>(selector)!.focus(), selector);
    await this.browser().keys(key);
  }

  async assertSidebarContextPreserved() {
    await this.browser().$('button[role="tab"][aria-label="Files"]').click();
    await this.application().waitForFileExplorer();
    assert.equal(await this.browser().$("button=Workspace Explorer").getAttribute("aria-expanded"), "false");
    await this.assertShowFilesReopensFileTree();
    await this.editor().assertBuffer(FILE, DRAFT);
    await this.editor().assertDirty(FILE, true);
    assert.equal(await readFile(this.sourcePath(), "utf8"), SOURCE);
    await this.recordWorkbenchLayout();
    await this.editor().replaceCharacter(FILE, SOURCE.indexOf("1"), "1", SOURCE, { dirty: false });
    await this.application().closeNativeWindow();
  }

  async narrowEditorColumn() {
    await this.resizeWindow(1440, 900);
    await this.editor().open(FILE, SOURCE);
    await this.editor().replaceCharacter(FILE, SOURCE.indexOf("1"), "2", DRAFT);
    await this.agent().click();
    await this.dragDivider("Resize file explorer", 150, 0);
    this.preferred = { sidebar: 470, bottom: 300 };
    this.preferredAgent = 420;
    await this.assertSizes(this.preferred);
    await this.assertAgentWidth(this.preferredAgent);
    await selectProblemsWithRequestDraft(this.browser());
    await this.resizeWindow(1024, 800);
  }

  private async resizeWindow(width: number, height: number) {
    await this.browser().setWindowSize(width, height);
    await this.browser().waitUntil(() => this.browser().execute(
      (expected) => document.documentElement.clientWidth === expected, width),
    { timeout: 5_000, timeoutMsg: `The native WebView did not resize to ${width} logical pixels.` });
  }

  async editInNarrowWorkbench() {
    await this.browser().waitUntil(() => this.browser().execute(() =>
      (document.querySelector(".ide-main-editor-pane")?.getBoundingClientRect().width ?? 0) >= 440),
    { timeout: 5_000, timeoutMsg: "The resized window did not reserve 440 logical pixels for the editor." });
    const layout = await this.recordWorkbenchLayout("narrow-workbench-before-resize");
    assert.ok(layout.editor.width >= 440, `The editor only has ${layout.editor.width} logical pixels.`);
    assert.ok(layout.files.width < this.preferred.sidebar && layout.agent.width < this.preferredAgent);
    await this.focusAndPress('[aria-label="Resize file explorer"]', "ArrowRight");
    await this.focusAndPress('[aria-label="Resize Agent tool window"]', "ArrowLeft");
    const clamped = await this.recordWorkbenchLayout("narrow-workbench-layout");
    assert.ok(clamped.editor.width >= 440);
    assert.equal(clamped.files.width, layout.files.width);
    assert.equal(clamped.agent.width, layout.agent.width);
    assert.equal(await this.sidebar().getAttribute("aria-valuenow"), String(clamped.files.width));
    assert.equal(await this.agentDivider().getAttribute("aria-valuenow"), String(clamped.agent.width));
    await this.editor().assertBuffer(FILE, DRAFT);
    await this.editor().replaceCharacter(FILE, SOURCE.indexOf("1"), "3", EDITED_IN_NARROW_WINDOW);
    assert.equal(await readFile(this.sourcePath(), "utf8"), SOURCE);
    await reopenBottomPanelWithKeyboard(this.browser());
    const geometry = await selectedBottomTabGeometry(this.browser());
    assert.ok(geometry.selected === "bottom-panel-tab-problems" && geometry.visible);
  }

  async assertWideWorkbenchRestored() {
    await returnToHttpDraft(this.browser());
    await this.resizeWindow(1440, 900);
    await this.assertSizes(this.preferred);
    await this.assertAgentWidth(this.preferredAgent);
    assert.equal(await this.agent().getAttribute("aria-expanded"), "true");
    await this.editor().assertBuffer(FILE, EDITED_IN_NARROW_WINDOW);
    await this.editor().assertDirty(FILE, true);
    assert.equal(await readFile(this.sourcePath(), "utf8"), SOURCE);
    await this.recordWorkbenchLayout("restored-wide-workbench-layout");
    await this.editor().replaceCharacter(FILE, SOURCE.indexOf("1"), "1", SOURCE, { dirty: false });
    await this.application().closeNativeWindow();
  }

  private async assertShowFilesReopensFileTree() {
    await this.browser().$("button=File Explorer").click();
    assert.equal(await this.browser().$("button=File Explorer").getAttribute("aria-expanded"), "false");
    await this.browser().$("button=Commands").click();
    const palette = this.browser().$('[aria-label="Command palette"]');
    await palette.$('input[aria-label="Search commands"]').setValue("Show Files");
    await palette.$('[role="option"][aria-label^="Show Files"]').click();
    await this.browser().waitUntil(async () =>
      await this.browser().$("button=File Explorer").getAttribute("aria-expanded") === "true",
    { timeout: 5_000, timeoutMsg: "Show Files did not reopen the collapsed File Explorer section." });
    assert.equal(await this.browser().$("button=Workspace Explorer").getAttribute("aria-expanded"), "false");
  }

  async resetWithDraft(checkAgent = false) {
    await this.editor().open(FILE, SOURCE);
    await this.editor().replaceCharacter(FILE, SOURCE.indexOf("1"), "2", DRAFT);
    await this.browser().$("button=Commands").click();
    const palette = this.browser().$('[aria-label="Command palette"]');
    await palette.$('input[aria-label="Search commands"]').setValue("Reset Panel Layout");
    await palette.$('[role="option"][aria-label^="Reset Panel Layout"]').click();
    await this.assertSizes({ sidebar: 320, bottom: 300 });
    if (checkAgent) await this.assertAgentWidth(420);
    await this.editor().assertBuffer(FILE, DRAFT);
    await this.editor().assertDirty(FILE, true);
    assert.equal(await readFile(this.sourcePath(), "utf8"), SOURCE);
    if (checkAgent) await this.recordWorkbenchLayout();
    await this.editor().replaceCharacter(FILE, SOURCE.indexOf("1"), "1", SOURCE, { dirty: false });
    await this.restart();
    await this.assertSizes({ sidebar: 320, bottom: 300 });
    if (checkAgent) {
      assert.equal(await this.agent().getAttribute("aria-expanded"), "false");
      await this.agent().click();
      await this.assertAgentWidth(420);
    }
    await this.application().closeNativeWindow();
  }

  private async restart() {
    await this.application().closeNativeWindow();
    await this.application().dispose();
    await this.launch();
  }

  async dispose() {
    try { await this.app?.dispose(); } finally { await this.lease?.dispose(); }
  }
}
