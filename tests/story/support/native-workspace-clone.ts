import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { WorkspaceRegistry } from "../../../packages/contracts/src/workspace.js";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { NativeEditorSurface } from "./native-editor-surface.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";
import { nativeCloneGitServer } from "./native-clone-git-server.js";

const git = promisify(execFile);
const original = "Original editor source\n";
const draft = "original editor source\n";
const sourceFile = "README.md";
const repositoryText = "# Git clone fixture\n";

export class NativeWorkspaceClone {
  private readonly app = new NativeDesktopApplication();
  private readonly editor = new NativeEditorSurface(this.app);
  private readonly source: string;
  private readonly parent: string;
  private server?: Awaited<ReturnType<typeof nativeCloneGitServer>>;
  private commit = "";
  private originalRegistry = "";

  private constructor(private readonly lease: NativeScenarioEnvironmentLease) {
    this.source = path.join(path.dirname(lease.paths.workspace), "fixture-repository");
    this.parent = path.join(path.dirname(lease.paths.workspace), "clone-parent");
  }

  static async prepare() {
    const lease = await NativeScenarioEnvironmentLease.acquire("REQ-IDE-WORKSPACE-CLONE-001");
    const scenario = new NativeWorkspaceClone(lease);
    try { await scenario.start(); return scenario; }
    catch (error) { await scenario.dispose(); throw error; }
  }

  private async runGit(cwd: string, ...args: string[]) {
    const env = { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
    return (await git("git", args, { cwd, env, timeout: 10_000 })).stdout.trim();
  }

  private registryPath() { return path.join(this.lease.paths.ideHome, "workspaces.json"); }
  private browser() { return this.app.browser(); }
  private dialog() { return this.browser().$('dialog[open]'); }
  private target(name: string) { return path.join(this.parent, name); }

  private async start() {
    await mkdir(this.source);
    await mkdir(this.parent);
    await this.runGit(this.source, "init", "--quiet");
    await writeFile(path.join(this.source, sourceFile), repositoryText);
    await this.runGit(this.source, "add", sourceFile);
    await this.runGit(this.source, "-c", "user.name=Clone Test", "-c", "user.email=clone@example.invalid",
      "commit", "--quiet", "-m", "Checked out by the desktop");
    this.commit = await this.runGit(this.source, "rev-parse", "HEAD");
    await writeFile(path.join(this.lease.paths.workspace, "original.txt"), original);
    await this.app.launch();
    await this.app.waitForFileExplorer();
    this.originalRegistry = await readFile(this.registryPath(), "utf8");
  }

  private async openClone(fromPalette: boolean) {
    if (fromPalette) {
      await this.browser().$("button=Commands").click();
      const palette = this.browser().$('[role="dialog"][aria-label="Command palette"]');
      await palette.$('input[aria-label="Search commands"]').setValue("Clone Repository");
      await palette.$('[role="option"][aria-label^="Clone Repository"]').click();
    } else {
      const welcome = this.browser().$('[data-testid="welcome-page"]');
      await welcome.$("button=Clone Repository…").waitForDisplayed({ timeout: 10_000 });
      await welcome.$("button=Clone Repository…").click();
    }
    await this.dialog().waitForDisplayed({ timeout: 10_000 });
    assert.equal(await this.dialog().getComputedLabel(), "Clone Repository");
  }

  private async chooseParent(destination: string | null) {
    await this.dialog().$("button=Choose Parent Folder…").click();
    await this.app.chooseCloneParentFolder(destination);
    await this.dialog().$("button=Choose Parent Folder…").waitForEnabled({ timeout: 8_000 });
    if (destination) {
      const observed = await this.dialog().$('.//button[contains(normalize-space(.),"Choose Parent Folder")]/following-sibling::span').getProperty("textContent");
      assert.equal(observed, await realpath(destination), "The native chooser returned a different parent.");
    }
  }

  private async fill(source: string, name: string) {
    const fields = await this.dialog().$$("input");
    assert.equal(fields.length, 2);
    await fields[0].setValue(source);
    await fields[1].setValue(name);
    assert.equal(await fields[0].getValue(), source);
    assert.equal(await fields[1].getValue(), name);
  }

  private async assertCheckout(name: string) {
    await this.dialog().$("button=Open Workspace").waitForDisplayed({ timeout: 20_000 });
    const observed = await this.dialog().getText();
    assert.ok(observed.includes(this.target(name)), "The checkout was published to a different path: " + observed);
    assert.equal(await readFile(path.join(this.target(name), sourceFile), "utf8"), repositoryText);
    assert.equal(await this.runGit(this.target(name), "rev-parse", "HEAD"), this.commit);
    await assert.rejects(access(path.join(this.target(name), ".ide")), { code: "ENOENT" });
    assert.equal(await readFile(this.registryPath(), "utf8"), this.originalRegistry);
    assert.ok((await readdir(this.parent)).every(name => !name.startsWith(".ide-clone-")));
  }

  async localClone() {
    await this.openClone(false);
    await this.fill(this.source, "local-checkout");
    await this.chooseParent(null);
    assert.equal(await this.dialog().$("button=Clone").isEnabled(), false);
    assert.deepEqual(await readdir(this.parent), []);
    await mkdir(this.target("occupied"));
    await writeFile(path.join(this.target("occupied"), "keep.txt"), "Keep this file");
    const fields = await this.dialog().$$("input");
    await fields[1].setValue("occupied");
    assert.equal(await fields[1].getValue(), "occupied");
    await this.chooseParent(this.parent);
    await this.dialog().$("button=Clone").click();
    const alert = this.dialog().$('[role="alert"]');
    await alert.waitForDisplayed({ timeout: 10_000 });
    assert.match(await alert.getText(), /destination folder already exists/);
    assert.equal(await readFile(path.join(this.target("occupied"), "keep.txt"), "utf8"), "Keep this file");
    await this.fill(this.source, "local-checkout");
    await this.chooseParent(this.parent);
    await this.dialog().$("button=Clone").click();
  }

  async openLocalClone() {
    await this.assertCheckout("local-checkout");
    await this.dialog().$("button=Open Workspace").click();
    await this.browser().$("span=Workspace: local-checkout").waitForDisplayed({ timeout: 15_000 });
    await this.editor.open(sourceFile, repositoryText);
    const registry = JSON.parse(await readFile(this.registryPath(), "utf8")) as WorkspaceRegistry;
    const selected = registry.workspaces.find(entry => entry.id === registry.currentWorkspaceId);
    assert.equal(selected?.rootPath, await realpath(this.target("local-checkout")));
    const marker = JSON.parse(await readFile(path.join(this.target("local-checkout"), ".ide/workspace.json"), "utf8"));
    assert.equal(marker.id, selected?.id);
    await this.close();
  }

  async cancelTransferAndRetry() {
    await this.editor.open("original.txt", original);
    await this.editor.replaceCharacter("original.txt", 0, "o", draft);
    const remote = path.join(this.parent, "fixture.git");
    await this.runGit(this.parent, "clone", "--bare", "--quiet", this.source, remote);
    await this.runGit(remote, "update-server-info");
    this.server = await nativeCloneGitServer(remote);
    await this.openClone(true);
    await this.fill(this.server.url, "remote-checkout");
    await this.chooseParent(this.parent);
    await this.dialog().$("button=Clone").click();
    await this.server.firstRequest;
    await this.dialog().$("button=Cancel Clone").click();
    await this.server.firstDisconnect;
    const alert = this.dialog().$('[role="alert"]');
    await alert.waitForDisplayed({ timeout: 12_000 });
    assert.match(await alert.getText(), /clone was cancelled/);
    assert.deepEqual(await readdir(this.parent), ["fixture.git"]);
    assert.equal(await readFile(this.registryPath(), "utf8"), this.originalRegistry);
    await this.chooseParent(this.parent);
    await this.dialog().$("button=Clone").click();
  }

  async assertDirtyRefusal() {
    await this.assertCheckout("remote-checkout");
    assert.ok((this.server?.requestCount() ?? 0) > 1);
    await this.dialog().$("button=Open Workspace").click();
    const alert = this.dialog().$('[role="alert"]');
    await alert.waitForDisplayed({ timeout: 8_000 });
    assert.match(await alert.getText(), /Save modified files before switching workspaces/);
    await this.dialog().$("button=Close").click();
    await this.browser().waitUntil(() => this.browser().execute(() => !document.querySelector("dialog[open]")));
    await this.editor.assertBuffer("original.txt", draft);
    await this.editor.assertDirty("original.txt", true);
    assert.equal(await readFile(this.registryPath(), "utf8"), this.originalRegistry);
    await this.editor.discardUsingDisk("original.txt", original);
    await this.close();
  }

  private async close() {
    await this.app.closeNativeWindow();
    assert.equal(await readFile(path.join(this.lease.paths.workspace, "original.txt"), "utf8"), original);
    assert.equal(await this.runGit(this.source, "rev-parse", "HEAD"), this.commit);
    await this.lease.assertConfiguredPathsConfined();
  }

  async dispose() {
    try { await this.app.dispose(); }
    finally {
      try { await this.server?.close(); }
      finally { await this.lease.dispose(); }
    }
  }
}
