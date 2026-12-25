import assert from "node:assert/strict";
import { access, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import type { WorkspaceInfo, WorkspaceRegistry } from "../../../packages/contracts/src/workspace.js";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { NativeEditorSurface } from "./native-editor-surface.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";

const primary = "welcome-current";
const recent = "welcome-recent";
const older = "welcome-older";
const unopened = "welcome-unopened";
const recentDate = "2026-01-03T00:00:00Z";
const sourceFile = "workspace-source.txt";
const original = "Source from the recently opened workspace";
const draft = "source from the recently opened workspace";
const primaryText = "Source from the initial workspace";

export class NativeRecentWorkspaces {
  private readonly app = new NativeDesktopApplication();
  private readonly editor = new NativeEditorSurface(this.app);
  private readonly lease: NativeScenarioEnvironmentLease;

  private constructor(lease: NativeScenarioEnvironmentLease) {
    this.lease = lease;
  }

  static async prepare(): Promise<NativeRecentWorkspaces> {
    const lease = await NativeScenarioEnvironmentLease.acquire("REQ-DESKTOP-FILE-OPEN-001", {
      workspaceName: primary,
    });
    const scenario = new NativeRecentWorkspaces(lease);
    try {
      await scenario.seedWorkspaces();
      await scenario.app.launch();
      await scenario.app.waitForFileExplorer();
      return scenario;
    } catch (error) {
      await scenario.dispose();
      throw error;
    }
  }

  private root(name: string) { return path.join(path.dirname(this.lease.paths.workspace), name); }
  private registryPath() { return path.join(this.lease.paths.ideHome, "workspaces.json"); }
  private browser() { return this.app.browser(); }
  private welcome() { return this.browser().$('[data-testid="welcome-page"]'); }
  private dialog() { return this.browser().$('dialog[open]'); }
  private recentButton() { return this.welcome().$("button=Recent Workspaces"); }
  private toolbarWorkspace(name: string) { return this.browser().$(`button=Workspace: ${name}`); }

  private async seedWorkspaces() {
    const workspaces = await Promise.all([
      this.register(older, "2026-01-02T00:00:00Z"),
      this.register(recent, recentDate),
      this.register(unopened),
    ]);
    await writeFile(this.registryPath(), JSON.stringify({ version: 1, workspaces }), { flag: "wx" });
    await writeFile(path.join(this.root(primary), sourceFile), primaryText, { flag: "wx" });
    await writeFile(path.join(this.root(recent), sourceFile), original, { flag: "wx" });
  }

  private async register(name: string, lastOpenedAt?: string): Promise<WorkspaceInfo> {
    const root = this.root(name);
    await mkdir(path.join(root, ".ide"), { recursive: true });
    const rootPath = await realpath(root);
    const time = lastOpenedAt ?? "2026-01-01T00:00:00Z";
    await writeFile(path.join(root, ".ide/workspace.json"), JSON.stringify({
      id: name, name, path: rootPath, createdAt: time, updatedAt: time,
    }), { flag: "wx" });
    return { id: name, name, rootPath, lastOpenedAt };
  }

  private async registry(): Promise<WorkspaceRegistry> {
    return JSON.parse(await readFile(this.registryPath(), "utf8")) as WorkspaceRegistry;
  }

  async inspectAndCancel() {
    const registry = await readFile(this.registryPath(), "utf8");
    const button = this.recentButton();
    await button.waitForDisplayed({ timeout: 10_000 });
    await button.click();
    await this.dialog().waitForDisplayed({ timeout: 5_000 });
    assert.equal(await this.dialog().getComputedLabel(), "Recent Workspaces");
    const names = await this.dialog().$$("li button").map((row) => row.getComputedLabel());
    assert.deepEqual(names, [
      `Open ${recent}, ${await realpath(this.root(recent))}`,
      `Open ${older}, ${await realpath(this.root(older))}`,
    ]);
    if (process.env.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND !== "wayland") {
      await this.browser().saveScreenshot(path.join(this.lease.runnerArtifactPath, "recent-workspaces.png"));
    }
    await this.browser().keys("Escape");
    await this.dialog().waitForExist({ reverse: true, timeout: 5_000 });
    await this.browser().waitUntil(async () => button.isFocused(), { timeout: 5_000 });
    assert.equal(await readFile(this.registryPath(), "utf8"), registry);
  }

  async reopenRecent() {
    const rows = await this.welcome().$$('li button').map(row => row.getComputedLabel());
    assert.deepEqual(rows, [
      `Open ${recent}, ${await realpath(this.root(recent))}`,
      `Open ${older}, ${await realpath(this.root(older))}`,
    ]);
    await this.welcome().$(`button[aria-label^="Open ${recent},"]`).click();
    await this.browser().$("span=Workspace: welcome-recent").waitForDisplayed({ timeout: 15_000 });
    await this.editor.open(sourceFile, original);
    const registry = await this.registry();
    assert.equal(registry.currentWorkspaceId, recent);
    const lastOpenedAt = registry.workspaces.find((workspace) => workspace.id === recent)?.lastOpenedAt;
    assert.ok(Date.parse(lastOpenedAt ?? "") > Date.parse(recentDate));
  }

  private async select(name: string) {
    const row = this.dialog().$(`button[aria-label^="Open ${name},"]`);
    await row.waitForDisplayed({ timeout: 5_000 });
    await row.click();
  }

  private async openToolbar(name: string) {
    const trigger = this.toolbarWorkspace(name);
    await trigger.waitForDisplayed({ timeout: 5_000, timeoutMsg: "The workspace name is not an actionable toolbar control." });
    assert.equal(await trigger.getAttribute("aria-haspopup"), "dialog");
    if (await trigger.isFocused()) await this.browser().keys("Enter");
    else await trigger.click();
    await this.dialog().waitForDisplayed({ timeout: 5_000 });
    assert.equal(await this.dialog().getComputedLabel(), "Workspaces");
  }

  private async cancelToolbarDialog(name: string) {
    await this.browser().keys("Escape");
    await this.dialog().waitForExist({ reverse: true, timeout: 5_000 });
    await this.browser().waitUntil(() => this.toolbarWorkspace(name).isFocused(), { timeout: 5_000 });
  }

  async openToolbarWithSource() {
    await this.editor.open(sourceFile, primaryText);
    await this.openToolbar(primary);
    assert.equal(await this.dialog().$("button=Open Folder…").isEnabled(), true);
    const rows = await this.dialog().$$("li button").map(item => item.getComputedLabel());
    assert.deepEqual(rows, [
      `Open ${recent}, ${await realpath(this.root(recent))}`,
      `Open ${older}, ${await realpath(this.root(older))}`,
    ]);
    if (process.env.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND !== "wayland") {
      await this.browser().saveScreenshot(path.join(this.lease.runnerArtifactPath, "workspace-switcher.png"));
    }
  }

  async visitToolbarActions() {
    const before = await readFile(this.registryPath(), "utf8");
    await this.cancelToolbarDialog(primary);
    await this.openToolbar(primary);
    await this.dialog().$("button=Open Folder…").click();
    await this.app.chooseWorkspaceFolder(null);
    await this.dialog().waitForExist({ reverse: true, timeout: 5_000 });
    await this.toolbarWorkspace(primary).waitForEnabled({ timeout: 5_000 });
    await this.browser().waitUntil(() => this.toolbarWorkspace(primary).isFocused(), { timeout: 5_000 });
    for (const [action, title] of [["New Project…", "New Project"], ["Clone Repository…", "Clone Repository"]]) {
      await this.openToolbar(primary);
      await this.dialog().$(`button=${action}`).click();
      await this.browser().waitUntil(async () => await this.dialog().getComputedLabel() === title, { timeout: 5_000 });
      if (title === "New Project")
        for (const starter of ["Maven", "Gradle", "XCOM 2"])
          assert.equal(await this.dialog().$(`button=${starter}`).isEnabled(), true);
      await this.cancelToolbarDialog(primary);
    }
    assert.equal(await readFile(this.registryPath(), "utf8"), before);
    await this.editor.assertBuffer(sourceFile, primaryText);
  }

  async openRecentFromToolbar() {
    await this.openToolbar(primary);
    await this.select(recent);
    await this.dialog().waitForExist({ reverse: true, timeout: 8_000 });
    await this.toolbarWorkspace(recent).waitForDisplayed({ timeout: 12_000 });
    await this.editor.open(sourceFile, original);
    assert.equal((await this.registry()).currentWorkspaceId, recent);
  }

  async refuseDirtyToolbarSwitch() {
    await this.editor.replaceCharacter(sourceFile, 0, "s", draft);
    await this.openToolbar(recent);
    await this.select(primary);
    const alert = this.dialog().$('[role="alert"]');
    await alert.waitForDisplayed({ timeout: 5_000 });
    assert.match(await alert.getText(), /Save modified files before switching workspaces/);
    await this.cancelToolbarDialog(recent);
    assert.equal((await this.registry()).currentWorkspaceId, recent);
    await this.editor.assertBuffer(sourceFile, draft);
    await this.editor.assertDirty(sourceFile, true);
  }

  private async openStarter(name: string) {
    const trigger = this.welcome().$("button=New Project…");
    await trigger.waitForEnabled({ timeout: 10_000 });
    await trigger.click();
    const chooser = this.dialog();
    await chooser.waitForDisplayed({ timeout: 5_000 });
    assert.equal(await chooser.getComputedLabel(), "New Project");
    await chooser.$(`button=${name}`).click();
  }

  async visitStarters() {
    const layout = await this.browser().execute(() => {
      const welcome = document.querySelector<HTMLElement>('[data-testid="welcome-page"]');
      return {
        headings: Array.from(welcome?.querySelectorAll("h3") ?? [], heading => heading.textContent),
        overflows: Boolean(welcome && welcome.scrollWidth > welcome.clientWidth),
      };
    });
    assert.deepEqual(layout.headings, ["Current workspace", "Open or create a project"]);
    assert.equal(layout.overflows, false);
    if (process.env.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND !== "wayland") {
      await this.browser().saveScreenshot(path.join(this.lease.runnerArtifactPath, "workspace-welcome.png"));
    }
    const registry = await readFile(this.registryPath(), "utf8");
    await this.openStarter("Gradle");
    const java = this.browser().$('[role="dialog"][aria-labelledby="java-project-wizard-title"]');
    await java.waitForDisplayed({ timeout: 5_000 });
    assert.equal(await java.getComputedLabel(), "New Gradle Java project");
    await this.browser().keys("Escape");
    await this.browser().waitUntil(() => this.browser().execute(() =>
      !document.querySelector('dialog[open][aria-labelledby="java-project-wizard-title"]')), { timeout: 5_000 });
    await this.openStarter("XCOM 2");
    const foundry = this.browser().$('[data-testid="xcom2-project-foundry-scroll-content"]');
    await foundry.waitForDisplayed({ timeout: 5_000 });
    await this.browser().keys("Escape");
    await this.browser().waitUntil(() => this.browser().execute(() =>
      !document.querySelector('[data-testid="xcom2-project-foundry-scroll-content"]')), { timeout: 5_000 });
    await assert.rejects(access(path.join(this.root(primary), "my-java-app")), { code: "ENOENT" });
    assert.equal(await readFile(this.registryPath(), "utf8"), registry);
  }

  async createMavenStarter() {
    const before = await this.registry();
    await this.openStarter("Maven");
    const java = this.browser().$('[role="dialog"][aria-labelledby="java-project-wizard-title"]');
    await java.waitForDisplayed({ timeout: 5_000 });
    await java.$("label=Project folder and artifact ID").$("input").setValue("welcome-starter");
    await java.$("button=Create project").click();
    await this.browser().waitUntil(() => this.browser().execute(() =>
      !document.querySelector('dialog[open][aria-labelledby="java-project-wizard-title"]')), { timeout: 20_000 });
    const destination = this.browser().$("#java-project-directory");
    await destination.waitForDisplayed({ timeout: 8_000 });
    assert.equal(await destination.getValue(), "welcome-starter");
    const starter = path.join(this.root(primary), "welcome-starter");
    assert.match(await readFile(path.join(starter, "pom.xml"), "utf8"), /<artifactId>welcome-starter<\/artifactId>/);
    assert.match(await readFile(path.join(starter, "src/main/java/com/example/app/App.java"), "utf8"), /package com\.example\.app;/);
    const after = await this.registry();
    assert.ok(before.currentWorkspaceId, "The original workspace was never activated.");
    assert.equal(after.currentWorkspaceId, before.currentWorkspaceId);
    assert.equal(after.workspaces.find(workspace => workspace.id === after.currentWorkspaceId)?.rootPath,
      await realpath(this.root(primary)));
    await this.app.closeNativeWindow();
    assert.equal(await readFile(path.join(this.root(primary), sourceFile), "utf8"), primaryText);
    await this.lease.assertConfiguredPathsConfined();
  }

  async refuseDirtySwitch() {
    await this.editor.replaceCharacter(sourceFile, 0, "s", draft);
    await this.browser().$("button=Commands").click();
    const palette = this.browser().$('[role="dialog"][aria-label="Command palette"]');
    await palette.waitForDisplayed({ timeout: 5_000 });
    await palette.$('input[aria-label="Search commands"]').setValue("Open Recent Workspace");
    await palette.$('[role="option"][aria-label^="Open Recent Workspace"]').click();
    await this.select(primary);
    const message = this.dialog().$('[role="alert"]');
    await message.waitForDisplayed({ timeout: 5_000 });
    assert.match(await message.getText(), /Save modified files before switching workspaces/);
    assert.equal((await this.registry()).currentWorkspaceId, recent);
    await this.browser().keys("Escape");
    await this.dialog().waitForExist({ reverse: true, timeout: 5_000 });
    await this.editor.assertBuffer(sourceFile, draft);
    await this.editor.assertDirty(sourceFile, true);
  }

  async close() {
    await this.editor.discardUsingDisk(sourceFile, original);
    await this.app.closeNativeWindow();
    assert.equal(await readFile(path.join(this.root(primary), sourceFile), "utf8"), primaryText);
    assert.equal(await readFile(path.join(this.root(recent), sourceFile), "utf8"), original);
    assert.equal((await this.registry()).currentWorkspaceId, recent);
    await this.lease.assertConfiguredPathsConfined();
  }

  async dispose() {
    try {
      await this.app.dispose();
    } finally {
      await this.lease.dispose();
    }
  }
}
