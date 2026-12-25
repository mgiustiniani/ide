import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdir, readFile, readlink, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { NativeDesktopApplication, ownedApplicationDescendant } from "./native-desktop-application.js";
import { textKeySequence } from "./native-editor-surface.js";
import { snapshotWorkspace } from "./native-http-client.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";
import { NativeSyntheticLie } from "./native-synthetic-lie.js";
import { NativeInferenceLie } from "./native-inference-lie.js";

const WORKSPACE = "pi-real-a";
const MARKER = "PI-UNSENT-CANARY";
const INHERITED_ENVIRONMENT = new Set([
  "PATH", "HOME", "DISPLAY", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS", "GDK_BACKEND",
  "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_RUNTIME_DIR",
  "XDG_DATA_DIRS", "XDG_SESSION_TYPE", "XDG_CURRENT_DESKTOP", "IDE_HOME", "IDE_WORKSPACE_ROOT",
  "IDE_STORY_NATIVE_GUI_SANDBOX_PATH", "TMPDIR", "TEMP", "TMP", "APPIMAGE_EXTRACT_AND_RUN",
  "LD_LIBRARY_PATH", "LIBGL_ALWAYS_SOFTWARE", "GDK_PIXBUF_MODULE_FILE", "FONTCONFIG_FILE",
  "FONTCONFIG_PATH", "LANG", "TERM", "TZ",
]);
const LOCALE_VARIABLE = /^LC_(?:ALL|COLLATE|CTYPE|MESSAGES|MONETARY|NUMERIC|TIME|PAPER|NAME|ADDRESS|TELEPHONE|MEASUREMENT|IDENTIFICATION)$/u;
const LAUNCHER_ENVIRONMENT = ["APPDIR", "APPIMAGE", "ARGV0", "GIO_MODULE_DIR", "GI_TYPELIB_PATH",
  "GSETTINGS_SCHEMA_DIR", "GST_PLUGIN_SYSTEM_PATH", "GST_PLUGIN_SYSTEM_PATH_1_0", "GTK_DATA_PREFIX",
  "GTK_EXE_PREFIX", "GTK_IM_MODULE_FILE", "GTK_OVERLAY_SCROLLING", "GTK_PATH", "GTK_THEME", "PERLLIB",
  "PWD", "PYTHONDONTWRITEBYTECODE", "PYTHONHOME", "PYTHONPATH", "QT_PLUGIN_PATH", "SHELL", "SHLVL",
  "TAURI_AUTOMATION", "TAURI_WEBVIEW_AUTOMATION", "WEBKIT_INSPECTOR_SERVER"];

function showsProjectTrustChoices(terminalText: string): boolean {
  const text = terminalText.replace(/\s+/gu, " ");
  return text.includes("Trust (this session only)") && text.includes("Do not trust (this session only)");
}

/** Native GUI acceptance with the selected Pi executable and an isolated home. */
export class NativeRealPiAgent {
  private lease?: NativeScenarioEnvironmentLease;
  private app?: NativeDesktopApplication;
  private executable = "";
  private baseline = "";
  private pid = 0;
  private startTime = "";
  private syntheticLie?: NativeSyntheticLie;
  private inferenceLie?: NativeInferenceLie;
  private inferenceReplyUsage?: { input: number; output: number };
  private inferenceUsage?: { input: number; output: number };
  private proof = { piVersion: "", actualPi: false, inputRetained: false, workspacePreserved: false,
    processStopped: false, cleanExit: false, lieSyntheticRoundTrip: false, lieSyntheticStopped: false,
    lieInferenceReply: false, lieInferenceRoundTrip: false, lieInferenceStopped: false,
    staleStartRefused: false, staleInputRefused: false, staleStopRefused: false,
    staleDialogRefused: false, currentInputAccepted: false };

  private application(): NativeDesktopApplication {
    assert.ok(this.app);
    return this.app;
  }

  private environment(): NativeScenarioEnvironmentLease {
    assert.ok(this.lease);
    return this.lease;
  }

  async prepare(mode: "standalone" | "synthetic-lie" | "inference-lie" = "standalone"): Promise<void> {
    const selected = process.env.IDE_REAL_PI_EXECUTABLE;
    assert.ok(selected && path.isAbsolute(selected), "Select an absolute IDE_REAL_PI_EXECUTABLE.");
    this.executable = await realpath(selected);
    assert.equal(path.basename(this.executable), "pi");
    await access(this.executable, constants.X_OK);
    this.lease = await NativeScenarioEnvironmentLease.acquire("REQ-PI-WORKSPACE-AGENT-001");
    const { workspace, ideHome } = this.environment().paths;
    const timestamp = "2026-08-09T00:00:00Z";
    await mkdir(path.join(workspace, ".ide"), { recursive: true });
    await writeFile(path.join(workspace, ".ide/workspace.json"), JSON.stringify({
      id: WORKSPACE, path: workspace, name: WORKSPACE, createdAt: timestamp, updatedAt: timestamp,
    }));
    await writeFile(path.join(workspace, "sample.ts"), "export const value = 42;\n");
    await writeFile(path.join(ideHome, "workspaces.json"), JSON.stringify({ version: 1,
      workspaces: [{ id: WORKSPACE, name: WORKSPACE, rootPath: workspace, markerFolder: ".ide",
        createdAt: timestamp, lastOpenedAt: timestamp }], currentWorkspaceId: WORKSPACE }));
    const sanitized: NodeJS.ProcessEnv = {};
    for (const key of Object.keys(process.env))
      if (!INHERITED_ENVIRONMENT.has(key) && !LOCALE_VARIABLE.test(key)) sanitized[key] = undefined;
    const agentDir = path.join(this.environment().paths.home, "pi-agent");
    const sessionDir = path.join(agentDir, "sessions");
    await mkdir(sessionDir, { recursive: true });
    if (mode === "synthetic-lie") {
      this.syntheticLie = new NativeSyntheticLie();
      await this.syntheticLie.start(this.environment().paths.home, agentDir, workspace);
    } else if (mode === "inference-lie") {
      this.inferenceLie = new NativeInferenceLie();
      const log = `lie-inference-${path.basename(this.environment().paths.root)}.log`;
      await this.inferenceLie.start(this.environment().paths.home, agentDir, workspace,
        path.join(this.environment().runnerArtifactPath, log));
    }
    if (mode !== "standalone") {
      Object.assign(sanitized, { PI_OFFLINE: "1", PI_SKIP_VERSION_CHECK: "1", PI_TELEMETRY: "0",
        HIP_VISIBLE_DEVICES: "-1", ROCR_VISIBLE_DEVICES: "-1", CUDA_VISIBLE_DEVICES: "-1" });
    }
    sanitized.PI_CODING_AGENT_DIR = agentDir;
    sanitized.PI_CODING_AGENT_SESSION_DIR = sessionDir;
    sanitized.PATH = `${path.dirname(this.executable)}:/usr/bin:/bin`;
    const version = await promisify(execFile)(this.executable, ["--version"], {
      cwd: this.environment().paths.home, env: { ...process.env, ...sanitized }, timeout: 5_000, maxBuffer: 8_192,
    });
    this.proof.piVersion = version.stdout.trim();
    assert.match(this.proof.piVersion, /^[a-z\d][a-z\d.+_-]{0,79}$/iu);
    this.app = new NativeDesktopApplication();
    await this.app.launch(sanitized);
    await this.app.waitForFileExplorer();
    assert.equal(await this.app.environmentValue("HOME"), this.environment().paths.home);
    this.baseline = await snapshotWorkspace(workspace);
  }

  private async setAgentDockOpen(open: boolean): Promise<void> {
    const browser = this.application().browser();
    const button = browser.$('nav[aria-label="Primary activity"] button[aria-label="Agent"]');
    await button.waitForEnabled({ timeout: 15_000 });
    const target = String(open);
    if (await button.getAttribute("aria-expanded") !== target) await button.click();
    await browser.waitUntil(async () => await button.getAttribute("aria-expanded") === target,
      { timeout: 5_000 });
  }

  private async terminalText(): Promise<string> {
    return this.application().browser().execute(() => {
      const host = document.querySelector('[data-pi-native-terminal="true"]');
      return [...(host?.querySelectorAll(".xterm-rows > div") ?? [])]
        .map((row) => row.textContent ?? "").join("\n").replaceAll("\u00a0", " ");
    });
  }

  private async waitForProjectTrust(): Promise<void> {
    const browser = this.application().browser();
    try {
      await browser.waitUntil(async () => showsProjectTrustChoices(await this.terminalText()),
        { timeout: 30_000, timeoutMsg: "Pi did not display its session trust choices." });
    } catch (error) {
      const visibleText = (await this.terminalText()).slice(0, 1000)
        .replaceAll(this.environment().paths.root, "<SCENARIO>");
      throw new Error(`Pi's trust choices were unavailable. Terminal text: ${visibleText}`, { cause: error });
    }
  }

  private async declineProjectTrust(): Promise<void> {
    const browser = this.application().browser();
    const selected = async () => (await this.terminalText()).replace(/\s+/gu, " ")
      .includes("→ Do not trust (this session only)");
    for (let index = 0; index < 5 && !(await selected()); index += 1) {
      const previous = await this.terminalText();
      await browser.keys("ArrowDown");
      await browser.waitUntil(async () => (await this.terminalText()) !== previous,
        { timeout: 5_000, timeoutMsg: "Pi did not move to the next trust choice." });
    }
    assert.equal(await selected(), true, "Pi's session-only distrust option was not selected.");
    await browser.keys("Enter");
  }

  private async currentProcess(): Promise<boolean> {
    try {
      const [executable, stat] = await Promise.all([
        readlink(`/proc/${this.pid}/exe`), readFile(`/proc/${this.pid}/stat`, "utf8"),
      ]);
      const fields = stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/);
      return executable === this.executable && fields[0] !== "Z" && fields[19] === this.startTime;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }

  private async type(text: string, id: string): Promise<void> {
    const browser = this.application().browser();
    try { await browser.performActions([{ type: "key", id, actions: textKeySequence(text) }]); }
    finally { await browser.releaseActions(); }
  }

  private async exerciseSyntheticLie(): Promise<void> {
    const browser = this.application().browser();
    await browser.waitUntil(async () => (await this.terminalText()).includes("cpu-test-fixture"),
      { timeout: 30_000, timeoutMsg: "Pi did not select the synthetic LIE profile." });
    await this.type("PI-SYNTHETIC-READ", "lie-fixture-input");
    await browser.keys("Enter");
    await browser.waitUntil(async () => (await this.terminalText()).replace(/\s+/gu, " ")
      .includes("CPU fixture tool result received."),
    { timeout: 30_000, timeoutMsg: "The synthetic LIE tool round trip did not finish in Pi." });
    this.proof.lieSyntheticRoundTrip = true;
  }

  private async exerciseInferenceLie(inference: NativeInferenceLie): Promise<void> {
    const browser = this.application().browser();
    await browser.waitUntil(async () => (await this.terminalText()).includes(inference.modelId),
      { timeout: 30_000, timeoutMsg: "Pi did not select the local inference model." });
    this.inferenceReplyUsage = await this.awaitInferenceTurn(
      inference.replyPrompt, inference.reply, () => inference.observedReply(), 75_000);
    this.proof.lieInferenceReply = true;
    this.inferenceUsage = await this.awaitInferenceTurn(
      inference.prompt, inference.value, () => inference.observedRead(), 155_000);
    this.proof.lieInferenceRoundTrip = true;
  }

  private async awaitInferenceTurn(prompt: string, answer: string,
    observe: () => Promise<{ input: number; output: number } | null>, timeout: number) {
    const browser = this.application().browser();
    await this.type(prompt, "lie-inference-input");
    await browser.keys("Enter");
    let usage: Awaited<ReturnType<typeof observe>> = null;
    let failure: unknown;
    await browser.waitUntil(async () => {
      try {
        usage = await observe();
        return Boolean(usage && (await this.terminalText()).includes(answer));
      } catch (error) {
        failure = error;
        return true;
      }
    }, { timeout, timeoutMsg: "The local model reply did not appear in Pi." });
    if (failure) throw failure;
    assert.ok(usage);
    return usage;
  }

  async openAndType(): Promise<void> {
    const browser = this.application().browser();
    await this.setAgentDockOpen(true);
    const screen = browser.$(`section[data-workspace-id="${WORKSPACE}"]`);
    await screen.waitForDisplayed({ timeout: 15_000 });
    try {
      await browser.waitUntil(async () => String(await screen.getProperty("textContent")).includes(`Running · ide-${WORKSPACE}`),
        { timeout: 30_000, timeoutMsg: "The installed Pi process did not reach Running." });
    } catch (error) {
      const state = (await screen.getText()).slice(0, 1200).replaceAll(this.environment().paths.root, "<SCENARIO>");
      throw new Error(`The installed Pi did not reach Running. Screen: ${state}`, { cause: error });
    }
    const owner = await this.application().ownedIdentity();
    const child = await ownedApplicationDescendant(owner.pid, this.executable);
    assert.ok(child, "The selected Pi executable was not a descendant of the IDE.");
    this.pid = child.pid;
    const stat = await readFile(`/proc/${this.pid}/stat`, "utf8");
    this.startTime = stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/)[19] ?? "";
    assert.match(this.startTime, /^\d+$/u);
    assert.equal(await realpath(`/proc/${this.pid}/cwd`), await realpath(this.environment().paths.workspace));
    const variables = (await readFile(`/proc/${this.pid}/environ`, "utf8")).split("\0");
    assert.ok(variables.includes(`HOME=${this.environment().paths.home}`));
    assert.ok(variables.includes(`PI_CODING_AGENT_DIR=${path.join(this.environment().paths.home, "pi-agent")}`));
    assert.ok(variables.includes(`PI_CODING_AGENT_SESSION_DIR=${path.join(this.environment().paths.home, "pi-agent/sessions")}`));
    const allowed = new Set([...INHERITED_ENVIRONMENT, ...LAUNCHER_ENVIRONMENT,
      "PI_CODING_AGENT_DIR", "PI_CODING_AGENT_SESSION_DIR", "COLORTERM",
      ...(this.syntheticLie || this.inferenceLie ? ["PI_OFFLINE", "PI_SKIP_VERSION_CHECK", "PI_TELEMETRY",
        "HIP_VISIBLE_DEVICES", "ROCR_VISIBLE_DEVICES", "CUDA_VISIBLE_DEVICES"] : [])]);
    const unexpected = variables.map((entry) => entry.split("=", 1)[0] ?? "").filter((key) => {
      return key && !allowed.has(key) && !LOCALE_VARIABLE.test(key);
    });
    assert.deepEqual(unexpected, [], "Pi inherited unexpected variable names.");
    const host = browser.$('[data-pi-native-terminal="true"]');
    await host.waitForDisplayed({ timeout: 15_000 });
    await this.waitForProjectTrust();
    await host.$(".xterm-screen").click();
    await this.declineProjectTrust();
    if (this.syntheticLie) {
      await this.exerciseSyntheticLie();
    } else if (this.inferenceLie) {
      await this.exerciseInferenceLie(this.inferenceLie);
    } else {
      await browser.waitUntil(async () => (await this.terminalText()).includes("No models available"),
        { timeout: 30_000, timeoutMsg: "Pi did not display its unauthenticated startup." });
    }
    await this.type(MARKER, "real-pi-input");
    await browser.waitUntil(async () => (await this.terminalText()).includes(MARKER),
      { timeout: 10_000, timeoutMsg: "The unsent input did not appear in Pi." });
    this.proof.actualPi = true;
  }

  async reopen(): Promise<void> {
    await this.setAgentDockOpen(false);
    assert.equal(await this.currentProcess(), true);
    await this.setAgentDockOpen(true);
    await this.application().browser().waitUntil(async () => (await this.terminalText()).includes(MARKER),
      { timeout: 15_000, timeoutMsg: "Pi did not retain the unsent input after reopening." });
    assert.equal(await this.currentProcess(), true);
    this.proof.inputRetained = true;
  }

  async restartAndTestStaleInput(): Promise<void> {
    const browser = this.application().browser();
    const snapshot = () => browser.execute(async (workspaceId) => {
      const { invoke } = (window as unknown as { __TAURI_INTERNALS__: {
        invoke(command: string, args: Record<string, unknown>): Promise<{ attachmentGeneration: number; session: { processState: string; processGeneration: number } }>;
      } }).__TAURI_INTERNALS__;
      return invoke("get_pi_workspace_agent_snapshot", { workspaceId });
    }, WORKSPACE);
    const old = await snapshot();
    await browser.$("button=Stop Pi").click();
    const dialog = browser.$('[role="dialog"][aria-labelledby="pi-stop-confirm-title"]');
    await dialog.waitForDisplayed({ timeout: 5_000 });
    await dialog.$("button=Stop Pi").click();
    await browser.waitUntil(async () => !(await this.currentProcess()), { timeout: 15_000 });
    const staleStart = await browser.execute(async (workspaceId, previous) => {
      try {
        const { invoke } = (window as unknown as { __TAURI_INTERNALS__: {
          invoke(command: string, args: Record<string, unknown>): Promise<unknown>;
        } }).__TAURI_INTERNALS__;
        await invoke("start_pi_workspace_agent", { workspaceId, cols: 80, rows: 24,
          expectedProcessGeneration: previous.session.processGeneration,
          expectedAttachmentGeneration: previous.attachmentGeneration, expectedProcessState: "stopped" });
        return false;
      } catch (error) { return String(error).includes("Pi process changed"); }
    }, WORKSPACE, old);
    assert.equal(staleStart, true, "Start from the previous process was accepted.");
    this.proof.staleStartRefused = true;
    await browser.$("button=Restart Pi").click();
    await browser.waitUntil(async () => {
      const next = await snapshot();
      return next.session.processState === "running" && next.session.processGeneration > old.session.processGeneration;
    }, { timeout: 30_000, timeoutMsg: "The new Pi process did not start." });
    let current = await snapshot();
    await browser.$("button=Stop Pi").waitForEnabled({ timeout: 10_000 });
    await browser.$("button=Stop Pi").click();
    await dialog.waitForDisplayed({ timeout: 5_000 });
    await browser.execute(async (workspaceId, authority) => {
      const { invoke } = (window as unknown as { __TAURI_INTERNALS__: {
        invoke(command: string, args: Record<string, unknown>): Promise<{ session: { processGeneration: number; processState: string }; attachmentGeneration: number }>;
      } }).__TAURI_INTERNALS__;
      const stopped = await invoke("stop_pi_workspace_agent", { workspaceId, confirmed: true,
        expectedProcessGeneration: authority.session.processGeneration,
        expectedAttachmentGeneration: authority.attachmentGeneration });
      await invoke("start_pi_workspace_agent", { workspaceId, cols: 80, rows: 24,
        expectedProcessGeneration: stopped.session.processGeneration,
        expectedAttachmentGeneration: stopped.attachmentGeneration,
        expectedProcessState: stopped.session.processState });
    }, WORKSPACE, current);
    await browser.waitUntil(async () => {
      const next = await snapshot();
      return next.session.processState === "running" && next.session.processGeneration > current.session.processGeneration;
    }, { timeout: 30_000, timeoutMsg: "Pi did not restart while confirmation was open." });
    await browser.waitUntil(async () => (await dialog.getText()).includes("The Pi session changed."),
      { timeout: 10_000, timeoutMsg: "The stale confirmation did not become unavailable." });
    assert.equal(await dialog.$("button=Stop Pi").isEnabled(), false);
    await dialog.$("button=Cancel").click();
    this.proof.staleDialogRefused = true;
    current = await snapshot();
    const owner = await this.application().ownedIdentity();
    const child = await ownedApplicationDescendant(owner.pid, this.executable);
    assert.ok(child, "The restarted Pi process was not owned by the IDE.");
    this.pid = child.pid;
    const stat = await readFile(`/proc/${this.pid}/stat`, "utf8");
    this.startTime = stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/)[19] ?? "";
    const refused = await browser.execute(async (workspaceId, generation, attachmentGeneration) => {
      try {
        const { invoke } = (window as unknown as { __TAURI_INTERNALS__: {
          invoke(command: string, args: Record<string, unknown>): Promise<unknown>;
        } }).__TAURI_INTERNALS__;
        await invoke("write_pi_workspace_agent", {
          workspaceId, expectedProcessGeneration: generation, expectedAttachmentGeneration: attachmentGeneration,
          dataBase64: btoa("PI-STALE-INPUT"),
        });
        return false;
      } catch (error) { return String(error).includes("Pi process changed"); }
    }, WORKSPACE, old.session.processGeneration, current.attachmentGeneration);
    assert.equal(refused, true, "Input from the previous process was accepted.");
    const stopRefused = await browser.execute(async (workspaceId, generation, attachmentGeneration) => {
      try {
        const { invoke } = (window as unknown as { __TAURI_INTERNALS__: {
          invoke(command: string, args: Record<string, unknown>): Promise<unknown>;
        } }).__TAURI_INTERNALS__;
        await invoke("stop_pi_workspace_agent", {
          workspaceId, confirmed: true, expectedProcessGeneration: generation,
          expectedAttachmentGeneration: attachmentGeneration,
        });
        return false;
      } catch (error) { return String(error).includes("Pi process changed"); }
    }, WORKSPACE, old.session.processGeneration, current.attachmentGeneration);
    assert.equal(stopRefused, true, "Stop from the previous process was accepted.");
    this.proof.staleStopRefused = true;
    this.proof.staleInputRefused = true;
    const host = browser.$('[data-pi-native-terminal="true"]');
    await browser.waitUntil(async () => {
      const text = await this.terminalText();
      return showsProjectTrustChoices(text) || text.includes("No models available");
    }, { timeout: 30_000 });
    await host.$(".xterm-screen").click();
    if (showsProjectTrustChoices(await this.terminalText())) {
      await this.declineProjectTrust();
      await browser.waitUntil(async () => !showsProjectTrustChoices(await this.terminalText()),
        { timeout: 30_000, timeoutMsg: "Pi did not leave its trust prompt after Restart." });
    }
    await this.type("PI-CURRENT-INPUT", "real-pi-current-input");
    try {
      await browser.waitUntil(async () => (await this.terminalText()).includes("PI-CURRENT-INPUT"),
        { timeout: 10_000, timeoutMsg: "Current input was not rendered after Pi restarted." });
    } catch (error) {
      const visibleText = (await this.terminalText()).slice(0, 1000)
        .replaceAll(this.environment().paths.root, "<SCENARIO>");
      throw new Error(`Pi's current input was unavailable. Terminal text: ${visibleText}`, { cause: error });
    }
    assert.equal((await this.terminalText()).includes("PI-STALE-INPUT"), false);
    assert.equal(await this.currentProcess(), true);
    this.proof.currentInputAccepted = true;
  }

  async stopAndClose(): Promise<void> {
    const browser = this.application().browser();
    await browser.$("button=Stop Pi").click();
    const dialog = browser.$('[role="dialog"][aria-labelledby="pi-stop-confirm-title"]');
    await dialog.waitForDisplayed({ timeout: 5_000 });
    await dialog.$("button=Stop Pi").click();
    await browser.waitUntil(async () => !(await this.currentProcess()),
      { timeout: 15_000, timeoutMsg: "The owned Pi process did not exit after confirmed stop." });
    this.proof.processStopped = true;
    if (this.syntheticLie) {
      this.proof.lieSyntheticStopped = await this.syntheticLie.stop();
      assert.equal(this.proof.lieSyntheticStopped, true, "Synthetic LIE did not exit cleanly.");
    }
    if (this.inferenceLie) {
      this.proof.lieInferenceStopped = await this.inferenceLie.stop();
      assert.equal(this.proof.lieInferenceStopped, true, "Synapse-LIE did not exit cleanly.");
    }
    assert.equal(await snapshotWorkspace(this.environment().paths.workspace), this.baseline);
    this.proof.workspacePreserved = true;
    await this.application().closeNativeWindow();
    this.proof.cleanExit = true;
  }

  async closeWhileRunning(): Promise<void> {
    assert.equal(await this.currentProcess(), true);
    await this.application().closeNativeWindow();
    assert.equal(await this.currentProcess(), false, "Pi remained alive after IDE exit.");
    this.proof.processStopped = true;
    assert.equal(await snapshotWorkspace(this.environment().paths.workspace), this.baseline);
    this.proof.workspacePreserved = true;
    this.proof.cleanExit = true;
  }

  evidence() {
    const inference = this.inferenceLie && {
      buildId: this.inferenceLie.buildId, modelFile: this.inferenceLie.modelFile,
      replyUsage: this.inferenceReplyUsage, usage: this.inferenceUsage,
    };
    return { ...this.proof, inference, application: this.app?.evidence() };
  }

  async dispose(): Promise<void> {
    try { await this.app?.dispose(); } finally {
      try {
        await this.syntheticLie?.stop();
        await this.inferenceLie?.stop();
        if (this.lease) {
          const evidence = `${JSON.stringify(this.evidence(), null, 2)}\n`;
          const name = `real-pi-agent-evidence-${path.basename(this.lease.paths.root)}.json`;
          await writeFile(path.join(this.lease.runnerArtifactPath, name), evidence);
        }
      } finally { await this.lease?.dispose(); }
    }
  }
}
