import assert from "node:assert/strict";
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { WorkspaceRegistry } from "../../../packages/contracts/src/workspace.js";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { NativeEditorSurface } from "./native-editor-surface.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";

const sourceFile = "FolderProof.ts";
const original = "export const from = 'original folder';";
const draft = "Export const from = 'original folder';";
const selected = "export const from = 'selected folder';";

export class NativeWorkspaceFolderOpening {
  private readonly app = new NativeDesktopApplication();
  private readonly editor = new NativeEditorSurface(this.app);
  private readonly target: string;
  private readonly registryPath: string;
  private initialRegistry = "";

  private constructor(private readonly lease: NativeScenarioEnvironmentLease) {
    this.target = path.join(lease.paths.workspace, "unregistered-project");
    this.registryPath = path.join(lease.paths.ideHome, "workspaces.json");
  }

  static async prepare() {
    const lease = await NativeScenarioEnvironmentLease.acquire("REQ-IDE-WORKSPACE-FOLDER-OPEN-001");
    const scenario = new NativeWorkspaceFolderOpening(lease);
    try {
      await scenario.start();
      return scenario;
    } catch (reason) {
      await scenario.dispose();
      throw reason;
    }
  }

  private async start() {
    await mkdir(this.target);
    await writeFile(path.join(this.target, sourceFile), selected, { flag: "wx" });
    await writeFile(path.join(this.lease.paths.workspace, sourceFile), original, { flag: "wx" });
    await this.app.launch();
    await this.app.waitForFileExplorer();
    await this.editor.open(sourceFile, original);
    this.initialRegistry = await readFile(this.registryPath, "utf8");
  }

  private browser() { return this.app.browser(); }
  private welcome() { return this.browser().$('[data-testid="welcome-page"]'); }
  private palette() { return this.browser().$('[role="dialog"][aria-label="Command palette"]'); }

  async cancel() {
    const open = this.browser().$("header").$("button=Open Folder…");
    await open.waitForDisplayed({ timeout: 10_000 });
    await open.click();
    await this.app.chooseWorkspaceFolder(null);
    await open.waitForEnabled({ timeout: 5_000 });
  }

  async assertUnchanged() {
    await this.editor.assertBuffer(sourceFile, original);
    assert.equal(await readFile(this.registryPath, "utf8"), this.initialRegistry);
    await assert.rejects(() => stat(path.join(this.target, ".ide")), { code: "ENOENT" });
  }

  async requestWhileDirty() {
    await this.editor.replaceCharacter(sourceFile, 0, "E", draft);
    await this.browser().$("button=Commands").click();
    await this.palette().waitForDisplayed({ timeout: 5_000 });
    await this.palette().$('input[aria-label="Search commands"]').setValue("Open Folder");
    await this.palette().$('[role="option"][aria-label^="Open Folder"]').click();
  }

  async assertDirtyPreserved() {
    const error = this.palette().$('[role="alert"]');
    await error.waitForDisplayed({ timeout: 5_000 });
    assert.match(await error.getText(), /Save modified files before switching workspaces/);
    await this.browser().keys("Escape");
    await this.palette().waitForExist({ reverse: true, timeout: 5_000 });
    await this.editor.assertBuffer(sourceFile, draft);
    await this.editor.assertDirty(sourceFile, true);
    assert.equal(await readFile(this.registryPath, "utf8"), this.initialRegistry);
    await assert.rejects(() => stat(path.join(this.target, ".ide")), { code: "ENOENT" });
  }

  async choose() {
    await this.editor.discardUsingDisk(sourceFile, original);
    await this.browser().$('[aria-label="Close FolderProof.ts"]').click();
    const open = this.welcome().$("button=Open Folder…");
    await open.waitForDisplayed({ timeout: 5_000 });
    await open.click();
    await this.app.chooseWorkspaceFolder(this.target);
  }

  async assertOpened() {
    const workspaceLabel = this.browser().$("span=Workspace: unregistered-project");
    try {
      await workspaceLabel.waitForDisplayed({ timeout: 15_000 });
    } catch (reason) {
      const state = await this.browser().execute(() => ({
        header: document.querySelector("header")?.textContent?.trim(),
        alerts: Array.from(document.querySelectorAll('[role="alert"]'), (element) => element.textContent),
      }));
      const registry = JSON.parse(await readFile(this.registryPath, "utf8")) as WorkspaceRegistry;
      throw new Error(`The selected workspace did not open: ${JSON.stringify({ state, registry })}`, { cause: reason });
    }
    await this.editor.open(sourceFile, selected);
    const registry = JSON.parse(await readFile(this.registryPath, "utf8")) as WorkspaceRegistry;
    const record = registry.workspaces.find((workspace) => workspace.id === registry.currentWorkspaceId);
    assert.equal(record?.rootPath, await realpath(this.target));
    const marker = JSON.parse(await readFile(path.join(this.target, ".ide/workspace.json"), "utf8"));
    assert.equal(marker.id, record?.id);
    assert.equal(marker.path, record?.rootPath);
    assert.ok(registry.workspaces.some((workspace) => workspace.rootPath === this.lease.paths.workspace));
  }

  async close() {
    await this.app.closeNativeWindow();
    assert.equal(await readFile(path.join(this.lease.paths.workspace, sourceFile), "utf8"), original);
    assert.equal(await readFile(path.join(this.target, sourceFile), "utf8"), selected);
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
