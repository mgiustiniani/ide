import assert from "node:assert/strict";
import { access, chmod, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pasteNativeText } from "./native-text-input.js";
import { textKeySequence } from "./native-editor-surface.js";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { nativeArtifactEvidence } from "./native-artifact-evidence.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";
import { verifyNativeLaunchRecovery } from "./native-terminal-launch-recovery.js";
const SOURCE = `class Main {
 public static void main(String[] args) throws Exception {
  if (args.length > 0) { java.nio.file.Files.writeString(java.nio.file.Path.of("java-pid.txt"), "" + ProcessHandle.current().pid()); Thread.sleep(60000); }
  java.nio.file.Files.writeString(java.nio.file.Path.of("result.txt"), "JAVA_PTY_こんにちは😀");
  System.out.println("JAVA_PTY_こんにちは😀");
 }
}\n`;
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
  #failure: unknown;
  #proof = {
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
    workbenchPiSessionPreserved: false,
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
  private async selectedPid() {
    const tab = this.panel().$('[role="tab"][aria-selected="true"]');
    await this.browser().waitUntil(async () => (await tab.getText()).includes("running"), {
      timeout: 10_000,
      interval: 50,
    });
    const pid = Number((await tab.getText()).split("·")[1].trim());
    assert.ok(pid > 1);
    return pid;
  }
  async prepare() {
    const selected = await promisify(execFile)("which", ["java"]);
    this.#javaExecutable = await realpath(selected.stdout.trim());
    this.#lease = await NativeScenarioEnvironmentLease.acquire("REQ-IDE-WORKSPACE-TERMINAL-001");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(this.file("nested"));
    await writeFile(this.file("Main.java"), SOURCE, { flag: "wx" });
    await this.lease().assertConfiguredPathsConfined();
  }
  async launch() {
    this.#app = new NativeDesktopApplication();
    await this.app().launch();
    await this.app().waitForFileExplorer();
    await this.panel().waitForDisplayed({ timeout: 10_000 });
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
  async startAndStopCodexFromWorkbench() {
    await this.untrusted();
    await this.browser().$('button[aria-label="Agent"]').click();
    const workbench = this.browser().$('[aria-label="AI Workbench"]');
    await workbench.waitForDisplayed({ timeout: 10_000 });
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
    assert.ok(before.processId);
    await this.alive(before.processId);
    const trust = workbench.$('button=Open terminal to trust Codex');
    await trust.waitForDisplayed({ timeout: 10_000 });
    await trust.click();
    await this.expandTerminal();
    assert.equal((await this.panel().$$('[role="tab"]').getElements()).length, 0);
    await this.panel().$('input[type="checkbox"]').click();
    const start = workbench.$('button=Start Codex');
    await start.waitForDisplayed({ timeout: 5_000 });
    if (process.env.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND !== "wayland") {
      await this.browser().saveScreenshot(path.join(this.lease().runnerArtifactPath, "agent-workbench.png"));
    }
    await start.click();
    await pi.waitForExist({ timeout: 5_000 });
    const after = await this.piIdentity(workspaceId);
    assert.deepEqual(after, before);
    await this.alive(before.processId);
    this.#proof.workbenchHarnessStarted = true;
    this.#proof.workbenchPiSessionPreserved = true;
    await this.verifyAndStopCodex();
    await this.gone(before.processId);
  }
  private async piIdentity(workspaceId: string) {
    return this.browser().execute(async (id) => {
      const bridge = (window as unknown as {
        __TAURI_INTERNALS__: { invoke(command: string, args: object): Promise<unknown> };
      }).__TAURI_INTERNALS__;
      const result = await bridge.invoke("get_pi_workspace_agent_snapshot", { workspaceId: id }) as {
        session: { processId?: number; processGeneration: number; processState: string };
      };
      return {
        processId: result.session.processId,
        processGeneration: result.session.processGeneration,
        processState: result.session.processState,
      };
    }, workspaceId);
  }
  private async verifyAndStopCodex() {
    const pid = await this.selectedPid();
    const discovered = await promisify(execFile)("which", ["codex"]);
    assert.equal(await realpath(`/proc/${pid}/exe`), await realpath(discovered.stdout.trim()));
    assert.equal(await realpath(`/proc/${pid}/cwd`), await realpath(this.lease().paths.workspace));
    const argv = (await readFile(`/proc/${pid}/cmdline`, "utf8")).split("\0").filter(Boolean);
    assert.deepEqual(argv.slice(1), ["--no-daemon"]);
    await this.panel().$(".xterm-screen").click();
    await this.browser().waitUntil(async () => {
      const rendered = await this.browser().execute(() =>
        document.querySelector("[data-workspace-terminal] .xterm-rows")?.textContent ?? "");
      return /Welcome to Codex|OpenAI Codex|Sign in with ChatGPT/iu.test(rendered + await this.text());
    }, {
      timeout: 20000, interval: 100, timeoutMsg: "Codex did not display its startup screen in the terminal",
    });
    this.#proof.codexStartedFromDiscoveredExecutable = true;
    await this.click("Stop terminal");
    await this.gone(pid);
    await this.click("Close terminal");
    await this.browser().waitUntil(async () =>
      (await this.panel().$$('[role="tab"]').getElements()).length === 0,
    { timeout: 5000, interval: 50, timeoutMsg: "The stopped terminal did not close" });
    assert.equal(await readFile(this.file("Main.java"), "utf8"), SOURCE);
    this.#proof.codexStopped = true;
    await this.app().closeNativeWindow();
    await this.app().assertExited();
    assert.equal(this.app().evidence().forcedTermination, false);
    await this.lease().assertConfiguredPathsConfined();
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
    await this.invokeTerminalCommand("Stop selected workspace terminal");
    await this.gone(this.#second);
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
        path.join(this.#lease.runnerArtifactPath, "workspace-terminal-evidence.json"),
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
