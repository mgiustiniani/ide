import assert from "node:assert/strict";
import { access, chmod, copyFile, mkdir, readFile, realpath, rename, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { pasteNativeText } from "./native-text-input.js";
import { textKeySequence } from "./native-editor-surface.js";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { nativeArtifactEvidence } from "./native-artifact-evidence.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";
import { verifyNativeLaunchRecovery } from "./native-terminal-launch-recovery.js";
import { followUpPrompts, foreignPrompt, historyPrompt, historyReply, newConversationPrompt, openCodexFollowUpPeer, prepareCodexHistory, savedHistoryBytes } from "./native-codex-history.js";
import { replayCodexFollowUps } from "./native-codex-follow-up-scenario.js";
import { pathsWithoutAgent } from "./native-agent-path.js";
const SOURCE = `class Main {
 public static void main(String[] args) throws Exception {
  if (args.length > 0) { java.nio.file.Files.writeString(java.nio.file.Path.of("java-pid.txt"), "" + ProcessHandle.current().pid()); Thread.sleep(60000); }
  java.nio.file.Files.writeString(java.nio.file.Path.of("result.txt"), "JAVA_PTY_こんにちは😀");
  System.out.println("JAVA_PTY_こんにちは😀");
 }
}\n`;
interface PiProcessIdentity {
  processId?: number;
  processGeneration: number;
  processState: string;
}

interface WorkbenchProcesses {
  workspaceId: string;
  dedicatedPi: PiProcessIdentity;
  pi: number;
  codex: number;
}

const CATALOG_MODEL = "workbench/fixture";
async function withModelCatalogue<T>(use: (port: string, setAvailable: (available: boolean) => void) => Promise<T>): Promise<T> {
  let available = true;
  const catalog = createServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/v1/models") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ data: available ? [{ id: CATALOG_MODEL }] : [] }));
  });
  try {
    await new Promise<void>((resolve, reject) => catalog.once("error", reject).listen(0, "127.0.0.1", resolve));
    const address = catalog.address();
    assert.ok(address && typeof address !== "string");
    return await use(String(address.port), (next) => { available = next; });
  } finally {
    if (catalog.listening) await new Promise<void>((resolve, reject) => catalog.close((error) => error ? reject(error) : resolve()));
  }
}

export class NativeWorkspaceTerminalSession {
  #lease?: NativeScenarioEnvironmentLease;
  #app?: NativeDesktopApplication;
  #shell = 0;
  #second = 0;
  #background = 0;
  #java = 0;
  #finalShell = 0;
  #finalJob = 0;
  #initialSize = "";
  #javaExecutable = "";
  #harnesses?: WorkbenchProcesses;
  #deferredCodex?: { executable: string; link: string };
  #piRecovery?: {
    executable: string;
    link: string;
    workspaceId?: string;
    codex?: number;
  };
  #failure: unknown;
  #proof = {
    localModelDraftPreserved: false,
    localModelLaunchRetried: false,
    localModelProfileRetired: false,
    requirement: "REQ-IDE-WORKSPACE-TERMINAL-001",
    nativeGui: true,
    e2e: true,
    ...nativeArtifactEvidence(),
    codexStartedFromDiscoveredExecutable: false,
    codexStopped: false,
    trustRequired: false,
    terminalCommands: [] as string[],
    commandRootVerified: false,
    commandClearPreservedShell: false,
    commandStopRetainedFinalOutput: false,
    realJavaAndShellState: false,
    hiddenSessionRetained: false,
    nativeResize: false,
    longTaskCtrlC: false,
    independentSessions: false,
    selectedJobsExited: false,
    reloadRevoked: false,
    nativeCloseExited: false,
    launchRecoveryIpcVerified: false,
    trustWithdrawalDuringLaunch: false,
    trustWithdrawalSpawnObserved: false,
    workbenchHarnessStarted: false,
    workbenchHarnessReopened: false,
    workbenchStoppedWithoutSelecting: false,
    workbenchReopenedStoppedTranscript: false,
    workbenchClosedWithoutSelecting: false,
    workbenchPiSessionPreserved: false,
    workbenchBesideEditor: false,
    workbenchMultipleHarnessesIndependent: false,
    discoveryRefreshPreservedRunningPi: false,
    changedAgentExecutableRefused: false,
    workbenchPiAttachmentRecovered: false,
    launchErrorPreservedDuringOutput: false,
    codexHistoryVersion: undefined as string | undefined,
    codexHistoryScopeVerified: false,
    codexHistoryRetainedOnDisk: false,
    codexFollowUpAndInterruptVerified: false,
    unrelatedPiDiscoveryPreservedCodex: false,
    codexNewConversationVerified: false,
  };
  private lease() {
    assert.ok(this.#lease);
    return this.#lease;
  }
  private app() {
    assert.ok(this.#app);
    return this.#app;
  }
  private browser() {
    return this.app().browser();
  }
  private file(name: string) {
    return path.join(this.lease().paths.workspace, name);
  }
  private panel() {
    return this.browser().$('[aria-label="Workspace terminal"]');
  }
  private button(label: string) {
    return this.panel().$(`button=${label}`);
  }
  private async click(label: string) {
    const button = this.button(label);
    await button.scrollIntoView();
    await button.click();
  }
  private async invokeTerminalCommand(label: string) {
    await this.browser().$("button=Commands").click();
    const palette = this.browser().$('[role="dialog"][aria-label="Command palette"]');
    await palette.waitForDisplayed({ timeout: 5_000 });
    await pasteNativeText(this.app(), palette.$('input[aria-label="Search commands"]'), label);
    const option = palette.$(`[role="option"][aria-label="${label} Terminal"]`);
    await option.waitForDisplayed({ timeout: 5_000 });
    await option.click();
    await palette.waitForExist({ reverse: true, timeout: 15_000 });
    this.#proof.terminalCommands.push(label);
  }
  private async text() {
    return this.panel().$(".xterm-accessibility-tree").getText();
  }
  private async waitText(expected: string) {
    await this.browser().waitUntil(async () => (await this.text()).includes(expected), {
      timeout: 15_000,
      interval: 100,
      timeoutMsg: `real terminal did not display ${expected}`,
    });
  }
  private async command(text: string) {
    await this.panel().$(".xterm-screen").click();
    await this.browser().performActions([
      { type: "key", id: "terminal-command-typing", actions: textKeySequence(text) },
    ]);
    await this.browser().releaseActions();
    await this.browser().keys("Enter");
  }
  private async pidFile(name: string) {
    let pid = 0;
    await this.browser().waitUntil(
      async () => {
        try {
          pid = Number((await readFile(this.file(name), "utf8")).trim());
          return Number.isSafeInteger(pid) && pid > 1;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
          throw error;
        }
      },
      { timeout: 10_000, interval: 50 },
    );
    return pid;
  }
  private async gone(pid: number) {
    assert.ok(pid > 1);
    await this.browser().waitUntil(
      async () =>
        access(`/proc/${pid}`).then(
          () => false,
          (error: NodeJS.ErrnoException) => {
            if (error.code === "ENOENT") return true;
            throw error;
          },
        ),
      { timeout: 5_000, interval: 50, timeoutMsg: `owned terminal process ${pid} survived` },
    );
  }
  private async alive(pid: number) {
    assert.ok(pid > 1);
    await access(`/proc/${pid}`);
  }
  private async selectedPid(state: "running" | "stopped" = "running") {
    const tab = this.panel().$('[role="tab"][aria-selected="true"]');
    await this.browser().waitUntil(async () => (await tab.getText()).split("·")[2]?.trim().startsWith(state) === true, {
      timeout: 10_000,
      interval: 50,
      timeoutMsg: `The selected terminal did not reach ${state}`,
    });
    const pid = Number((await tab.getText()).split("·")[1].trim());
    assert.ok(pid > 1);
    return pid;
  }
  async prepare() {
    const selected = await promisify(execFile)("which", ["java"]);
    this.#javaExecutable = await realpath(selected.stdout.trim());
    this.#lease = await NativeScenarioEnvironmentLease.acquire("REQ-IDE-WORKSPACE-TERMINAL-001");
    await mkdir(this.file("nested"));
    await writeFile(this.file("Main.java"), SOURCE, { flag: "wx" });
    await this.lease().assertConfiguredPathsConfined();
  }
  async launch(environment?: NodeJS.ProcessEnv) {
    this.#app = new NativeDesktopApplication();
    await this.app().launch(environment);
    await this.app().waitForFileExplorer();
    await this.panel().waitForDisplayed({ timeout: 10_000 });
  }
  async launchWithDeferredCodex() {
    const which = async (name: string) => realpath((await promisify(execFile)("which", [name])).stdout.trim());
    const executablePath = process.env.IDE_STORY_NATIVE_AGENT_EXECUTABLE;
    const [pi, executable] = await Promise.all([which("pi"), executablePath ? realpath(executablePath) : which("codex")]);
    const bin = path.join(this.lease().paths.root, "agent-bin");
    await mkdir(bin);
    await symlink(pi, path.join(bin, "pi"));
    this.#deferredCodex = { executable, link: path.join(bin, "codex") };
    const searchPath = [bin, ...await pathsWithoutAgent(this.lease().paths.root, process.env.PATH ?? "", "codex")];
    await this.launch({ PATH: searchPath.join(path.delimiter) });
  }

  async launchWithDeferredPi() {
    const executable = await realpath((await promisify(execFile)("which", ["pi"])).stdout.trim());
    const bin = path.join(this.lease().paths.root, "agent-bin");
    await mkdir(bin);
    this.#piRecovery = { executable, link: path.join(bin, "pi") };
    const searchPath = [bin, ...await pathsWithoutAgent(this.lease().paths.root, process.env.PATH ?? "", "pi")];
    await this.launch({ PATH: searchPath.join(path.delimiter) });
  }

  private piAttachmentView() {
    return this.browser().$('[aria-label^="Pi Agent for "]');
  }

  async startCodexBeforePiIsAvailable() {
    assert.ok(this.#piRecovery);
    const pi = this.piAttachmentView();
    const retry = pi.$("button=Retry Pi attachment");
    await retry.waitForDisplayed({ timeout: 8_000 });
    const explanation = await pi.$('[role="status"]').getText();
    assert.match(explanation, /Pi is unavailable/);
    assert.match(explanation, /Install Pi outside the workspace/);
    assert.equal(await pi.$('[role="tablist"]').isExisting(), false);
    assert.equal(await pi.$("button=Detach").isExisting(), false);
    assert.equal(await pi.$("summary=Technical details").isExisting(), false);
    const workspaceId = await pi.getAttribute("data-workspace-id");
    assert.ok(workspaceId);
    this.#piRecovery.workspaceId = workspaceId;
    await this.browser().$('button=Open terminal to trust Codex').click();
    assert.equal((await this.panel().$$('[role="tab"]').getElements()).length, 0);
    await this.panel().$('.//label[contains(., "Trust workspace terminal execution")]').click();
    await this.browser().$("button=Start Codex").click();
    this.#piRecovery.codex = await this.selectedPid();
    await this.browser().waitUntil(() => this.codexStartupVisible(), { timeout: 20_000 });
    await retry.waitForDisplayed({ timeout: 5_000 });
    if (process.env.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND !== "wayland") {
      await this.browser().saveScreenshot(path.join(this.lease().runnerArtifactPath, "agent-workbench-pi-recovery.png"));
    }
  }

  async retryWorkbenchPiAttachment() {
    assert.ok(this.#piRecovery);
    const retry = this.piAttachmentView().$("button=Retry Pi attachment");
    await symlink(this.#piRecovery.executable, this.#piRecovery.link);
    await retry.click();
    await this.piAttachmentView().$("button=Stop Pi").waitForDisplayed({ timeout: 15_000 });
  }

  async verifyRecoveredPiAttachment() {
    const original = this.#piRecovery;
    assert.ok(original?.workspaceId && original.codex);
    const pi = await this.piIdentity(original.workspaceId);
    assert.equal(pi.processState, "running");
    assert.ok(pi.processId && pi.processId !== original.codex);
    assert.equal(await realpath(`/proc/${pi.processId}/exe`), original.executable);
    assert.equal(await this.selectedPid(), original.codex);
    await this.alive(original.codex);
    await this.browser().$("button=Open Codex terminal").click();
    assert.equal(await this.selectedPid(), original.codex);
    assert.equal(await readFile(this.file("Main.java"), "utf8"), SOURCE);
    await this.app().closeNativeWindow();
    await this.app().assertExited();
    await this.gone(pi.processId);
    await this.gone(original.codex);
    assert.equal(this.app().evidence().forcedTermination, false);
    this.#proof.workbenchPiAttachmentRecovered = true;
    this.#proof.nativeCloseExited = true;
  }
  async untrusted() {
    await this.browser().waitUntil(
      async () => !(await this.panel().$('[role="status"]').getText()).includes("Checking"),
      { timeout: 10_000, interval: 50 },
    );
    assert.equal(await this.button("New terminal").isEnabled(), false);
    assert.equal((await this.panel().$$('[role="tab"]').getElements()).length, 0);
    this.#proof.trustRequired = true;
  }
  async verifyLaunchRecovery() {
    await this.untrusted();
    const pids = await verifyNativeLaunchRecovery(this.browser());
    for (const pid of pids) await this.gone(pid);
    assert.equal(await readFile(this.file("Main.java"), "utf8"), SOURCE);
    this.#proof.launchRecoveryIpcVerified = true;
  }
  async startAndStopCodex() {
    const label = "Start Codex in Workspace Terminal";
    const option = this.browser().$('[role="option"][aria-label^="Start Codex in Workspace Terminal"]');
    const search = async () => {
      await this.browser().$("button=Commands").click();
      const input = this.browser().$('[role="dialog"][aria-label="Command palette"] input[aria-label="Search commands"]');
      await input.waitForDisplayed({ timeout: 5000 });
      await input.setValue(label);
      assert.equal(await input.getValue(), label);
    };
    await this.untrusted();
    await this.expandTerminal();
    await search();
    assert.equal(await option.isExisting(), false);
    await this.browser().keys("Escape");
    await this.panel().$('input[type="checkbox"]').click();
    await search();
    await option.waitForDisplayed({ timeout: 5000 });
    await option.click();
    await this.verifyAndStopCodex();
  }
  private async expandTerminal() {
    const separator = this.browser().$('[role="separator"][aria-label="Resize bottom panel"]');
    await separator.click();
    await this.browser().performActions([{ type: "key", id: "expand-agent-terminal", actions: textKeySequence("\uE013".repeat(22)) }]);
    await this.browser().releaseActions();
  }
  async openWorkbenchBesideEditor() {
    const browser = this.browser();
    const toggle = browser.$('button[aria-label="Agent"]');
    await toggle.click();
    const dock = browser.$('aside[aria-label="Agent tool window"]');
    await dock.waitForDisplayed({ timeout: 5_000 });
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    const files = browser.$('[role="tab"][aria-label="Files"]');
    assert.equal(await files.getAttribute("aria-selected"), "true");
    await browser.$('[aria-label="File Explorer"] [role="treeitem"][data-path="Main.java"]').click();
    await browser.$('[aria-label="Editor tabs"] [role="tab"][data-path="Main.java"]').waitForDisplayed({ timeout: 5_000 });
    await browser.$('[role="tab"][aria-label="Search"]').click();
    assert.equal(await dock.isDisplayed(), true);
    await files.click();
    await this.app().waitForFileExplorer();
    await this.panel().waitForDisplayed({ timeout: 5_000 });
    await this.verifyWorkbenchGeometry();
    this.#proof.workbenchBesideEditor = true;
  }
  private async verifyWorkbenchGeometry() {
    const [left, editor, divider, dock, bottom] = await this.browser().execute(() => {
      return [".ide-sidebar", ".ide-main-editor-pane", '[aria-label="Resize Agent tool window"]',
        ".ide-right-sidebar-pane", ".ide-bottom-panel"]
        .map((selector) => {
          const box = document.querySelector(selector)?.getBoundingClientRect();
          if (!box) throw new Error(`Missing layout region: ${selector}`);
          const { left, right, top, bottom, width, height } = box;
          return { left, right, top, bottom, width, height };
        });
    });
    assert.ok([left, editor, divider, dock, bottom].every((box) => box.width > 0 && box.height > 0));
    assert.ok(left.right <= editor.left);
    assert.ok(Math.abs(editor.right - divider.left) < 1 && Math.abs(divider.right - dock.left) < 1);
    assert.ok(Math.abs(editor.top - dock.top) < 1 && Math.abs(divider.top - dock.top) < 1);
    assert.ok(dock.bottom <= bottom.top && left.bottom > bottom.top);
    assert.ok(Math.abs(bottom.left - editor.left) < 1 && Math.abs(bottom.right - dock.right) < 1);
  }
  async startAndStopCodexFromWorkbench() {
    await this.untrusted();
    const workbench = this.browser().$('[aria-label="AI Workbench"]');
    const pi = workbench.$('[aria-label^="Pi Agent for "]');
    await pi.waitForExist({ timeout: 10_000 });
    const workspaceId = await pi.getAttribute("data-workspace-id");
    assert.ok(workspaceId);
    await this.browser().waitUntil(async () => {
      try {
        const current = await this.piIdentity(workspaceId);
        return current.processState === "running" && Number.isSafeInteger(current.processId);
      } catch {
        return false;
      }
    }, { timeout: 10_000, interval: 100 });
    const before = await this.piIdentity(workspaceId);
    const piPid = before.processId;
    assert.ok(piPid);
    await this.alive(piPid);
    const trust = workbench.$('button=Open terminal to trust Codex');
    await trust.waitForDisplayed({ timeout: 10_000 });
    await trust.click();
    assert.equal((await this.panel().$$('[role="tab"]').getElements()).length, 0);
    const trustLabel = this.panel().$('.//label[contains(., "Trust workspace terminal execution")]');
    await trustLabel.click();
    const start = workbench.$('button=Start Codex');
    await start.waitForDisplayed({ timeout: 5_000 });
    await this.expandTerminal();
    if (process.env.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND !== "wayland") {
      await this.browser().saveScreenshot(path.join(this.lease().runnerArtifactPath, "agent-workbench.png"));
    }
    await start.click();
    await pi.waitForExist({ timeout: 5_000 });
    const after = await this.piIdentity(workspaceId);
    assert.deepEqual(after, before);
    await this.alive(piPid);
    this.#proof.workbenchHarnessStarted = true;
    const shell = await this.reopenCodexFromWorkbench();
    assert.deepEqual(await this.piIdentity(workspaceId), before);
    await this.verifyAndStopCodex(shell, async () => {
      assert.deepEqual(await this.piIdentity(workspaceId), before);
      await this.alive(piPid);
      this.#proof.workbenchPiSessionPreserved = true;
    });
    await this.gone(piPid);
  }

  async readSavedCodexHistory() {
    const lease = this.lease();
    const fixture = await prepareCodexHistory(lease.paths.root, lease.paths.workspace);
    this.#proof.codexHistoryVersion = fixture.version;
    await this.launch(fixture.environment);
    await this.untrusted();
    const browser = this.browser();
    await browser.$('button[aria-label="Agent"]').click();
    const workbench = browser.$('[aria-label="AI Workbench"]');
    const history = workbench.$('[aria-label="Codex conversation history"]');
    const show = workbench.$("button=Show Codex conversations");
    const trust = workbench.$("button=Open terminal to trust Codex");
    await trust.waitForDisplayed({ timeout: 10_000 });
    assert.equal(await show.isExisting(), false);
    await trust.click();
    await this.panel().$('input[type="checkbox"]').click();
    await show.waitForDisplayed({ timeout: 5_000 });
    await show.click();
    const entry = history.$(`button=${historyPrompt}`);
    await entry.waitForDisplayed({ timeout: 12_000 });
    assert.equal(await history.$(`button=${foreignPrompt}`).isExisting(), false);
    await entry.click();
    const transcript = history.$('[aria-label="Saved messages"]');
    await transcript.$(`p=${historyReply}`).waitForDisplayed({ timeout: 12_000 });
    assert.equal(await transcript.$(`p=${historyPrompt}`).isDisplayed(), true);
    assert.equal((await this.panel().$$('[role="tab"]').getElements()).length, 0);
    await this.panel().$('input[type="checkbox"]').click();
    await history.waitForExist({ reverse: true, timeout: 5_000 });
    await this.panel().$('input[type="checkbox"]').click();
    await show.waitForDisplayed({ timeout: 5_000 });
    assert.equal(await transcript.isExisting(), false);
    this.#proof.codexHistoryScopeVerified = true;
    await this.app().closeNativeWindow();
    await this.app().assertExited();
    assert.equal(this.app().evidence().forcedTermination, false);
    assert.deepEqual(await savedHistoryBytes(fixture.home), fixture.logs);
    assert.equal(await readFile(this.file("Main.java"), "utf8"), SOURCE);
    this.#proof.codexHistoryRetainedOnDisk = true;
    this.#proof.nativeCloseExited = true;
  }

  async runCodexConversation(mode: "start" | "resume") {
    const lease = this.lease();
    const fixture = await prepareCodexHistory(lease.paths.root, lease.paths.workspace);
    this.#proof.codexHistoryVersion = fixture.version;
    const peer = await openCodexFollowUpPeer(fixture.home);
    try {
      const deferredPi = mode === "resume" ? await this.deferPi(fixture.environment.PATH) : undefined;
      await this.launch(deferredPi ? { ...fixture.environment, PATH: deferredPi.searchPath } : fixture.environment);
      await this.untrusted();
      await replayCodexFollowUps(this.app(), peer, mode, deferredPi?.setAvailable);
      this.#proof.unrelatedPiDiscoveryPreservedCodex = !!deferredPi;
      await this.app().closeNativeWindow();
      await this.app().assertExited();
      assert.equal(this.app().evidence().forcedTermination, false);
      const after = await savedHistoryBytes(fixture.home);
      assert.equal(after.length, fixture.logs.length + (mode === "start" ? 1 : 0));
      for (const previous of fixture.logs) {
        if (mode === "start" || previous[1].includes(foreignPrompt)) {
          assert.deepEqual(after.find(([file]) => file === previous[0]), previous);
        }
      }
      const firstPrompt = mode === "start" ? newConversationPrompt : historyPrompt;
      const continued = after.find(([, bytes]) => bytes.includes(firstPrompt));
      assert.ok(continued);
      const prompts = mode === "start" ? followUpPrompts.slice(1) : followUpPrompts;
      assert.ok(prompts.every(prompt => continued[1].includes(prompt)));
      assert.equal(await readFile(this.file("Main.java"), "utf8"), SOURCE);
      this.#proof.codexFollowUpAndInterruptVerified = true;
      if (mode === "start") this.#proof.codexNewConversationVerified = true;
      this.#proof.nativeCloseExited = true;
    } finally { await peer.close(); }
  }

  private async deferPi(searchPath: string) {
    const root = this.lease().paths.root;
    const bin = path.join(root, "deferred-pi-bin");
    const executable = await realpath((await promisify(execFile)("which", ["pi"])).stdout.trim());
    await mkdir(bin);
    const link = path.join(bin, "pi");
    return {
      searchPath: [bin, ...await pathsWithoutAgent(root, searchPath, "pi")].join(path.delimiter),
      setAvailable: (available: boolean) => available ? symlink(executable, link) : unlink(link),
    };
  }

  private async reopenCodexFromWorkbench(): Promise<number> {
    const codex = await this.selectedPid();
    await this.click("New terminal");
    const tabs = this.panel().$$('[role="tab"]');
    await this.browser().waitUntil(async () => (await tabs.getElements()).length === 2,
      { timeout: 10_000, timeoutMsg: "The separate workspace shell did not open" });
    const shell = await this.selectedPid();
    assert.notEqual(shell, codex);
    const reopen = this.browser().$('[aria-label="Agent terminal sessions"]').$('button=Open Codex terminal');
    await reopen.waitForDisplayed({ timeout: 10_000 });
    if (process.env.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND !== "wayland") {
      await this.browser().saveScreenshot(path.join(this.lease().runnerArtifactPath, "agent-workbench-retained-session.png"));
    }
    await reopen.click();
    assert.equal(await this.selectedPid(), codex);
    assert.equal((await tabs.getElements()).length, 2);
    await this.alive(shell);
    this.#proof.workbenchHarnessReopened = true;
    return shell;
  }
  async startWorkbenchHarnesses(withConfiguredPi = false) {
    await this.untrusted();
    await this.browser().$('button[aria-label="Agent"]').click();
    const workbench = this.browser().$('[aria-label="AI Workbench"]');
    const dedicated = workbench.$('[aria-label^="Pi Agent for "]');
    await dedicated.waitForExist({ timeout: 10_000 });
    const workspaceId = await dedicated.getAttribute("data-workspace-id");
    assert.ok(workspaceId);
    await this.browser().waitUntil(async () =>
      (await this.piIdentity(workspaceId).catch(() => undefined))?.processState === "running", { timeout: 10_000 });
    const dedicatedPi = await this.piIdentity(workspaceId);
    assert.ok(dedicatedPi.processId);

    await workbench.$("button=Open terminal to trust Pi").click();
    assert.equal((await this.panel().$$('[role="tab"]').getElements()).length, 0);
    await this.panel().$('.//label[contains(., "Trust workspace terminal execution")]').click();
    await this.expandTerminal();
    await workbench.$("button=Start Pi").click();
    const pi = await this.selectedPid();
    assert.notEqual(pi, dedicatedPi.processId);
    const executable = (await promisify(execFile)("which", ["pi"])).stdout.trim();
    assert.equal(await realpath(`/proc/${pi}/exe`), await realpath(executable));
    assert.equal(await realpath(`/proc/${pi}/cwd`), await realpath(this.lease().paths.workspace));
    await this.browser().waitUntil(() => this.piStartupVisible(), {
      timeout: 20_000, timeoutMsg: "The discovered Pi terminal did not show its startup text",
    });

    if (this.#deferredCodex) {
      await this.refreshWorkbenchDiscovery(pi, workspaceId, dedicatedPi);
      await this.replaceDiscoveredCodex(pi);
    }
    const codex = withConfiguredPi
      ? await this.startCodexAndTestConfiguredPi(pi)
      : await this.startWorkbenchCodex(pi);
    this.#harnesses = { workspaceId, dedicatedPi, pi, codex };
  }

  private async startWorkbenchCodex(pi: number) {
    const workbench = this.browser().$('[aria-label="AI Workbench"]');
    await workbench.$("button=Start Codex").click();
    await this.browser().waitUntil(async () => (await this.panel().$$('[role="tab"]').getElements()).length === 2);
    const codex = await this.selectedPid();
    assert.notEqual(codex, pi);
    if (this.#deferredCodex) assert.equal(await realpath(`/proc/${codex}/exe`), this.#deferredCodex.executable);
    await this.browser().waitUntil(() => this.codexStartupVisible(), { timeout: 20_000 });
    return codex;
  }

  private async startCodexAndTestConfiguredPi(pi: number) {
    return withModelCatalogue(async (port, setAvailable) => {
      const assertDraft = await this.fillLocalModelDraft(port);
      const codex = await this.startWorkbenchCodex(pi);
      await assertDraft();
      this.#proof.localModelDraftPreserved = true;
      setAvailable(false);
      await this.assertRefusedModelLaunch(codex);
      await assertDraft();
      setAvailable(true);
      await this.startAndCloseConfiguredPi(port, pi, codex);
      this.#proof.localModelLaunchRetried = true;
      return codex;
    });
  }

  private async assertRefusedModelLaunch(codex: number) {
    const workbench = this.browser().$('[aria-label="AI Workbench"]');
    await workbench.$("button=Start local model terminal").click();
    const error = workbench.$('[role="alert"]');
    await error.waitForDisplayed({ timeout: 10_000 });
    assert.match(await error.getText(), /selected model is no longer available/i);
    assert.equal((await this.panel().$$('[role="tab"]').getElements()).length, 2);
    assert.equal(await this.selectedPid(), codex);
  }

  private async fillLocalModelDraft(port: string) {
    const workbench = this.browser().$('[aria-label="AI Workbench"]');
    const form = workbench.$('form[aria-label="Local model terminal"]');
    const portField = form.$('.//label[contains(., "Local server port")]/input');
    const output = form.$('.//label[contains(., "Output tokens")]/input');
    const selectedModel = form.$('.//label[contains(., "Model")]/select');
    await workbench.$("button=Configure Pi with a local model").click();
    await portField.setValue(port);
    await form.$("button=Discover models").click();
    await selectedModel.waitForDisplayed({ timeout: 10_000 });
    await output.setValue("480");
    const assertValues = async () => {
      await form.$("button=Start local model terminal").waitForEnabled({ timeout: 5_000 });
      assert.equal(await selectedModel.getValue(), CATALOG_MODEL);
      assert.equal(await portField.getValue(), port);
      assert.equal(await output.getValue(), "480");
      assert.equal(await form.$("button=Start local model terminal").isEnabled(), true);
    };
    await assertValues();
    await workbench.$("button=Refresh agents").click();
    await workbench.$("button=Refresh agents").waitForEnabled({ timeout: 10_000 });
    await assertValues();
    return assertValues;
  }

  private async startAndCloseConfiguredPi(port: string, pi: number, codex: number) {
    const browser = this.browser();
    await browser.$("button=Start local model terminal").click();
    await browser.waitUntil(async () => (await this.panel().$$('[role="tab"]').getElements()).length === 3);
    await browser.$('form[aria-label="Local model terminal"]').waitForExist({ reverse: true, timeout: 5_000 });
    const pid = await this.selectedPid();
    assert.notEqual(pid, codex);
    assert.notEqual(pid, pi);
    assert.equal(await realpath(`/proc/${pid}/exe`), await realpath(`/proc/${pi}/exe`));
    const directory = await this.assertPrivatePiProfile(pid, port);
    const sessions = browser.$('[aria-label="Agent terminal sessions"]');
    await sessions.$("button=Open Codex terminal").click();
    await sessions.$("button=Stop Pi with a local model terminal").click();
    await this.gone(pid);
    assert.ok((await stat(directory)).isDirectory());
    await sessions.$("button=Close Pi with a local model terminal").click();
    await browser.waitUntil(() => stat(directory).then(() => false, (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return true;
      throw error;
    }), { timeout: 5_000, timeoutMsg: "The configured agent's private profile survived Close." });
    assert.equal(await this.selectedPid(), codex);
    await this.alive(codex);
    await this.alive(pi);
    this.#proof.localModelProfileRetired = true;
  }

  private async assertPrivatePiProfile(pid: number, port: string) {
    const environment = (await readFile(`/proc/${pid}/environ`, "utf8")).split("\0");
    const key = "PI_CODING_AGENT_DIR=";
    const directory = environment.find((entry) => entry.startsWith(key))?.slice(key.length);
    assert.ok(directory && path.isAbsolute(directory));
    const relative = path.relative(await realpath(this.lease().paths.workspace), directory);
    assert.ok(relative === ".." || relative.startsWith("../"), "The profile must be outside the workspace.");
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
    const models = path.join(directory, "models.json");
    assert.equal((await stat(models)).mode & 0o777, 0o600);
    const config = JSON.parse(await readFile(models, "utf8")).providers["ide-local-model"];
    assert.equal(config.baseUrl, `http://127.0.0.1:${port}/v1`);
    assert.deepEqual(config.models.map(({ id, maxTokens }: { id: string; maxTokens: number }) => ({ id, maxTokens })),
      [{ id: CATALOG_MODEL, maxTokens: 480 }]);
    return directory;
  }

  private async refreshWorkbenchDiscovery(pi: number, workspaceId: string, dedicatedPi: PiProcessIdentity) {
    assert.ok(this.#deferredCodex);
    const workbench = this.browser().$('[aria-label="AI Workbench"]');
    const startCodex = workbench.$("button=Start Codex");
    assert.equal(await startCodex.isExisting(), false);
    await symlink(this.#deferredCodex.executable, this.#deferredCodex.link);
    const refresh = workbench.$("button=Refresh agents");
    await refresh.waitForEnabled({ timeout: 5_000 });
    await refresh.click();
    await startCodex.waitForDisplayed({ timeout: 5_000 });
    assert.equal(await this.selectedPid(), pi);
    assert.equal(await this.piStartupVisible(), true);
    assert.deepEqual(await this.piIdentity(workspaceId), dedicatedPi);
    this.#proof.discoveryRefreshPreservedRunningPi = true;
  }

  private async replaceDiscoveredCodex(pi: number) {
    assert.ok(this.#deferredCodex);
    const updated = path.join(this.lease().paths.root, "updated-codex");
    const replacement = this.#deferredCodex.link + ".next";
    await copyFile(this.#deferredCodex.executable, updated, constants.COPYFILE_FICLONE);
    await chmod(updated, 0o700);
    await symlink(updated, replacement);
    await rename(replacement, this.#deferredCodex.link);
    const workbench = this.browser().$('[aria-label="AI Workbench"]');
    const start = workbench.$("button=Start Codex");
    const problem = workbench.$('[role="alert"]');
    const tabCount = async () => (await this.panel().$$('[role="tab"]').getElements()).length;
    await start.click();
    await this.browser().waitUntil(async () => await problem.isExisting() || await tabCount() > 1,
      { timeout: 10_000, timeoutMsg: "The changed executable was neither refused nor started" });
    assert.equal(await tabCount(), 1, "The changed executable started before another refresh");
    assert.match(await problem.getText(), /agent executable changed.*refresh agents/i);
    assert.equal(await this.selectedPid(), pi);
    this.#proof.changedAgentExecutableRefused = true;
    await workbench.$("button=Refresh agents").click();
    await start.waitForEnabled({ timeout: 5_000 });
    this.#deferredCodex.executable = updated;
  }

  async manageWorkbenchPi() {
    assert.ok(this.#harnesses);
    const { workspaceId, dedicatedPi, pi, codex } = this.#harnesses;
    const list = this.browser().$('[aria-label="Agent terminal sessions"]');
    await list.$("button=Open Pi terminal").click();
    assert.equal(await this.selectedPid(), pi);
    assert.equal(await this.piStartupVisible(), true);
    await list.$("button=Open Codex terminal").click();
    assert.equal(await this.selectedPid(), codex);
    await list.$("button=Stop Pi terminal").click();
    await this.gone(pi);
    assert.equal(await this.selectedPid(), codex);
    await this.alive(codex);
    assert.deepEqual(await this.piIdentity(workspaceId), dedicatedPi);
    assert.ok(dedicatedPi.processId);
    await this.alive(dedicatedPi.processId);
    await list.$("button=Open Pi terminal").click();
    assert.equal(await this.selectedPid("stopped"), pi);
    await this.browser().waitUntil(() => this.piStartupVisible(), { timeout: 5_000 });
    this.#proof.workbenchMultipleHarnessesIndependent = true;
  }

  async closeWorkbenchHarnesses() {
    assert.ok(this.#harnesses);
    const { workspaceId, dedicatedPi, codex } = this.#harnesses;
    assert.ok(dedicatedPi.processId);
    const list = this.browser().$('[aria-label="Agent terminal sessions"]');
    await list.$("button=Open Codex terminal").click();
    const closePi = list.$("button=Close Pi terminal");
    await closePi.click();
    await closePi.waitForExist({ reverse: true, timeout: 5000 });
    assert.equal(await this.selectedPid(), codex);
    await list.$("button=Stop Codex terminal").click();
    await this.gone(codex);
    await list.$("button=Close Codex terminal").click();
    await list.waitForExist({ reverse: true, timeout: 5000 });
    assert.deepEqual(await this.piIdentity(workspaceId), dedicatedPi);
    await this.alive(dedicatedPi.processId);
    assert.equal(await readFile(this.file("Main.java"), "utf8"), SOURCE);
    await this.app().closeNativeWindow();
    await this.app().assertExited();
    await this.gone(dedicatedPi.processId);
    assert.equal(this.app().evidence().forcedTermination, false);
    this.#proof.nativeCloseExited = true;
  }

  private async piIdentity(workspaceId: string) {
    return this.browser().execute(async (id) => {
      const bridge = (window as unknown as {
        __TAURI_INTERNALS__: { invoke(command: string, args: object): Promise<unknown> };
      }).__TAURI_INTERNALS__;
      const result = await bridge.invoke("get_pi_workspace_agent_snapshot", { workspaceId: id }) as {
        session: PiProcessIdentity;
      };
      return {
        processId: result.session.processId,
        processGeneration: result.session.processGeneration,
        processState: result.session.processState,
      };
    }, workspaceId);
  }
  private async codexStartupVisible() {
    return /Welcome to Codex|OpenAI Codex|Sign in with ChatGPT/iu.test(await this.renderedTerminal());
  }
  private async piStartupVisible() {
    return /Trust project folder\?|No models available/u.test(await this.renderedTerminal());
  }
  private async renderedTerminal() {
    const rendered = await this.browser().execute(() =>
      document.querySelector("[data-workspace-terminal] .xterm-rows")?.textContent ?? "");
    return rendered + await this.text();
  }
  private async verifyAndStopCodex(independentShell?: number, afterManagement?: () => Promise<void>) {
    const pid = await this.selectedPid();
    const discovered = await promisify(execFile)("which", ["codex"]);
    assert.equal(await realpath(`/proc/${pid}/exe`), await realpath(discovered.stdout.trim()));
    assert.equal(await realpath(`/proc/${pid}/cwd`), await realpath(this.lease().paths.workspace));
    const argv = (await readFile(`/proc/${pid}/cmdline`, "utf8")).split("\0").filter(Boolean);
    assert.deepEqual(argv.slice(1), ["--no-daemon"]);
    await this.panel().$(".xterm-screen").click();
    await this.browser().waitUntil(() => this.codexStartupVisible(), {
      timeout: 20000, interval: 100, timeoutMsg: "Codex did not display its startup screen in the terminal",
    });
    this.#proof.codexStartedFromDiscoveredExecutable = true;
    if (independentShell) await this.stopAndCloseWorkbenchCodex(pid, independentShell);
    else {
      await this.click("Stop terminal");
      await this.gone(pid);
      await this.click("Close terminal");
    }
    await this.browser().waitUntil(async () =>
      (await this.panel().$$('[role="tab"]').getElements()).length === (independentShell ? 1 : 0),
    { timeout: 5000, interval: 50, timeoutMsg: "The stopped terminal did not close" });
    if (independentShell) {
      assert.equal(await this.selectedPid(), independentShell);
      await this.alive(independentShell);
    }
    await afterManagement?.();
    assert.equal(await readFile(this.file("Main.java"), "utf8"), SOURCE);
    this.#proof.codexStopped = true;
    await this.app().closeNativeWindow();
    await this.app().assertExited();
    if (independentShell) await this.gone(independentShell);
    assert.equal(this.app().evidence().forcedTermination, false);
    await this.lease().assertConfiguredPathsConfined();
  }
  private async stopAndCloseWorkbenchCodex(codex: number, shell: number) {
    const list = this.browser().$('[aria-label="Agent terminal sessions"]');
    const shellTab = this.panel().$(`.//button[@role="tab" and contains(., " · ${shell} · ")]`);
    await shellTab.click();
    assert.equal(await this.selectedPid(), shell);
    const stop = list.$('button=Stop Codex terminal');
    await stop.waitForDisplayed({ timeout: 5_000 });
    await stop.click();
    await this.gone(codex);
    assert.equal(await this.selectedPid(), shell);
    await this.alive(shell);
    this.#proof.workbenchStoppedWithoutSelecting = true;
    const reopen = list.$('button=Open Codex terminal');
    await reopen.click();
    assert.equal(await this.selectedPid("stopped"), codex);
    await this.browser().waitUntil(() => this.codexStartupVisible(),
      { timeout: 5_000, timeoutMsg: "The stopped Codex terminal did not retain its startup screen" });
    this.#proof.workbenchReopenedStoppedTranscript = true;
    await shellTab.click();
    await list.$('button=Close Codex terminal').click();
    await list.waitForExist({ reverse: true, timeout: 5_000 });
    assert.equal(await this.selectedPid(), shell);
    await this.command("printf 'WORKBENCH_%s\\n' SHELL");
    await this.waitText("WORKBENCH_SHELL");
    this.#proof.workbenchClosedWithoutSelecting = true;
  }
  async compile() {
    await this.panel().$('input[type="checkbox"]').click();
    await this.panel().$('[aria-label="Terminal directory"]').setValue("nested");
    await this.panel().$('[aria-label="Terminal shell"]').setValue("/bin/bash");
    await this.click("New terminal");
    this.#shell = await this.selectedPid();
    await this.command("stty -echo; printf 'READY_%s\\n' PTY");
    await this.waitText("READY_PTY");
    await this.command(
      "cd ..; export IDE_PTY_MARK=retained; test -t 0 && test -t 1 && printf 'IS_%s\\n' TTY; javac Main.java && java Main; printf 'STATE_%s\\n' \"$IDE_PTY_MARK\"; stty size > size-before.txt",
    );
    await this.waitText("STATE_retained");
  }
  async javaResult() {
    const text = await this.text();
    assert.ok(text.includes("IS_TTY"));
    assert.ok(text.includes("JAVA_PTY_こんにちは😀"));
    assert.equal(await readFile(this.file("result.txt"), "utf8"), "JAVA_PTY_こんにちは😀");
    await access(this.file("Main.class"));
    this.#initialSize = (await readFile(this.file("size-before.txt"), "utf8")).trim();
    assert.match(this.#initialSize, /^\d+ \d+$/);
    const colors = await this.browser().execute(() => ({
      foreground: getComputedStyle(document.body).color,
      terminal: getComputedStyle(document.querySelector("[data-workspace-terminal] .xterm-rows")!).color,
    }));
    assert.equal(colors.terminal, colors.foreground);
    this.#proof.realJavaAndShellState = true;
  }
  async failLaunch() {
    await this.panel().$('[aria-label="Terminal directory"]').setValue("missing-terminal-directory");
    await this.click("New terminal");
    const alert = this.panel().$('[role="alert"]');
    await alert.waitForDisplayed({ timeout: 10_000 });
    assert.match(await alert.getText(), /terminal directory is unavailable/i);
    assert.equal(await this.selectedPid(), this.#shell);
  }
  async verifyLaunchError() {
    await this.command("printf 'ERROR_%s\\n' PRESERVED");
    await this.waitText("ERROR_PRESERVED");
    const alert = this.panel().$('[role="alert"]');
    assert.match(await alert.getText(), /terminal directory is unavailable/i);
    await this.button("Dismiss").click();
    await alert.waitForExist({ reverse: true, timeout: 5_000 });
    await this.alive(this.#shell);
    this.#proof.launchErrorPreservedDuringOutput = true;
  }
  async withdrawTrustDuringLaunch() {
    const probe = this.file("trust-launch.sh");
    await writeFile(probe, "#!/bin/sh\nprintf '%s' \"$$\" > trust-launch.pid\nexec /bin/bash -i\n", { flag: "wx" });
    await chmod(probe, 0o700);
    await this.panel().$('[aria-label="Terminal directory"]').setValue(".");
    await this.panel().$('[aria-label="Terminal shell"]').setValue(probe);
    await this.browser().execute(() => {
      const panel = document.querySelector<HTMLElement>('[aria-label="Workspace terminal"]');
      const trust = panel?.querySelector<HTMLInputElement>('input[type="checkbox"]');
      const start = [...(panel?.querySelectorAll<HTMLButtonElement>("button") ?? [])]
        .find((button) => button.textContent?.trim() === "New terminal");
      if (!trust?.checked || !start || start.disabled) throw new Error("Terminal launch is not ready.");
      start.click();
      trust.click();
      if (trust.checked) throw new Error("Terminal trust was not withdrawn.");
    });
    await this.panel().$('input[type="checkbox"]').click();
    await this.button("New terminal").waitForEnabled({ timeout: 15_000 });
    await this.panel().$('[aria-label="Terminal shell"]').setValue("/bin/bash");
  }
  async trustWithdrawalResult() {
    assert.equal((await this.panel().$$('[role="tab"]').getElements()).length, 1);
    assert.equal(await this.panel().$('[role="alert"]').isExisting(), false);
    assert.equal(await this.selectedPid(), this.#shell);
    await this.alive(this.#shell);
    try {
      const pid = Number((await readFile(this.file("trust-launch.pid"), "utf8")).trim());
      assert.ok(Number.isSafeInteger(pid) && pid > 1);
      this.#proof.trustWithdrawalSpawnObserved = true;
      await this.gone(pid);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    this.#proof.trustWithdrawalDuringLaunch = true;
  }
  async hideResize() {
    await this.browser().$('button[aria-label="Collapse bottom panel"]').click();
    await this.alive(this.#shell);
    await this.invokeTerminalCommand("Show workspace terminal");
    assert.equal(await this.selectedPid(), this.#shell);
    await this.waitText("STATE_retained");
    this.#proof.hiddenSessionRetained = true;
    await this.browser().setWindowSize(1100, 760);
    await this.browser().waitUntil(
      async () =>
        this.browser().execute(
          () => document.querySelector("[data-workspace-terminal]")!.clientWidth < 850,
        ),
      { timeout: 5000, interval: 50 },
    );
    await this.command("stty size > size-after.txt; printf 'SIZE_%s\\n' CHANGED");
    await this.waitText("SIZE_CHANGED");
  }
  async resized() {
    const size = (await readFile(this.file("size-after.txt"), "utf8")).trim();
    assert.match(size, /^\d+ \d+$/);
    assert.notEqual(size, this.#initialSize);
    this.#proof.nativeResize = true;
  }
  async interrupt() {
    await this.command("java Main wait");
    this.#java = await this.pidFile("java-pid.txt");
    assert.equal(await realpath(`/proc/${this.#java}/exe`), this.#javaExecutable);
    await this.browser().pause(11_000);
    await this.alive(this.#java);
    await this.panel().$(".xterm-screen").click();
    await this.browser().keys(["Control", "c"]);
    await this.command("printf 'AFTER_%s\\n' CTRL");
    await this.waitText("AFTER_CTRL");
  }
  async interrupted() {
    await this.gone(this.#java);
    await this.alive(this.#shell);
    this.#proof.longTaskCtrlC = true;
  }
  async twoSessions() {
    await this.command("sleep 60 & echo $! > bg.pid; printf 'BG_%s\\n' READY");
    await this.waitText("BG_READY");
    this.#background = await this.pidFile("bg.pid");
    await this.invokeTerminalCommand("New terminal at workspace root");
    this.#second = await this.selectedPid();
    assert.notEqual(this.#second, this.#shell);
    await this.command("stty -echo; pwd > command-root.txt; printf 'COMMAND_%s\\n' ROOT");
    await this.waitText("COMMAND_ROOT");
    assert.equal((await readFile(this.file("command-root.txt"), "utf8")).trim(), this.lease().paths.workspace);
    this.#proof.commandRootVerified = true;
    await this.invokeTerminalCommand("Clear selected terminal display");
    await this.browser().waitUntil(async () => !(await this.text()).includes("COMMAND_ROOT"), { timeout: 5_000, interval: 50 });
    await this.command("printf 'CLEAR_%s\\n' ALIVE");
    await this.waitText("CLEAR_ALIVE");
    await this.alive(this.#second);
    this.#proof.commandClearPreservedShell = true;
    await writeFile(this.file("terminal-shutdown.sh"), [
      "trap 'read -r -t 0.1 unused || :; printf \"STOPPED_%s\\n\" CLEANLY; exit 37' TERM",
      "printf 'STOP_%s\\n' ARMED",
      "while :; do read -r unused || break; done",
      "",
    ].join("\n"));
    await this.command("/bin/bash ./terminal-shutdown.sh");
    await this.waitText("STOP_ARMED");
    await this.invokeTerminalCommand("Stop selected workspace terminal");
    await this.gone(this.#second);
    await this.waitText("STOPPED_CLEANLY");
    this.#proof.commandStopRetainedFinalOutput = true;
    await this.alive(this.#shell);
    await this.alive(this.#background);
    this.#proof.independentSessions = true;
    await this.invokeTerminalCommand("Close selected workspace terminal");
    assert.equal(await this.selectedPid(), this.#shell);
    await this.invokeTerminalCommand("Stop selected workspace terminal");
  }
  async selectedStopped() {
    await this.gone(this.#shell);
    await this.gone(this.#background);
    this.#proof.selectedJobsExited = true;
  }
  async reloadClose() {
    await this.click("Close terminal");
    await this.click("New terminal");
    const old = await this.selectedPid();
    await this.browser().refresh();
    await this.app().waitForFileExplorer();
    await this.untrusted();
    await this.gone(old);
    this.#proof.reloadRevoked = true;
    await this.panel().$('input[type="checkbox"]').click();
    await this.panel().$('[aria-label="Terminal shell"]').setValue("/bin/bash");
    await this.click("New terminal");
    this.#finalShell = await this.selectedPid();
    await this.command("stty -echo; sleep 60 & echo $! > final-bg.pid; printf 'FINAL_%s\\n' READY");
    await this.waitText("FINAL_READY");
    this.#finalJob = await this.pidFile("final-bg.pid");
    await this.app().closeNativeWindow();
  }
  async final() {
    await this.app().assertExited();
    await this.gone(this.#finalShell);
    await this.gone(this.#finalJob);
    assert.equal(this.app().evidence().forcedTermination, false);
    await this.lease().assertConfiguredPathsConfined();
    this.#proof.nativeCloseExited = true;
  }
  async captureFailure(message?: string) {
    let visibleText: string | null = null;
    try {
      visibleText = await this.browser().execute(() => document.body.innerText.slice(-4096));
    } catch {
      /* retain original failure */
    }
    this.#failure = { message, visibleText };
  }
  async cleanup() {
    const errors: unknown[] = [];
    try {
      await this.#app?.dispose();
    } catch (error) {
      errors.push(error);
    }
    try {
      await this.#lease?.dispose();
    } catch (error) {
      errors.push(error);
    }
    if (this.#lease)
      await writeFile(
        path.join(this.#lease.runnerArtifactPath, this.#deferredCodex
          ? "workspace-terminal-discovery-evidence.json" : "workspace-terminal-evidence.json"),
        JSON.stringify(
          {
            ...this.#proof,
            failureObservation: this.#failure,
            application: this.#app?.evidence(),
            scenarioEnvironment: this.#lease.evidence(),
          },
          null,
          2,
        ),
        { mode: 0o600 },
      );
    if (errors.length) throw new AggregateError(errors, "native terminal cleanup failed");
  }
}
