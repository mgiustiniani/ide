import assert from "node:assert/strict";
import { access, mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";
import { NativeInferenceLie } from "./native-inference-lie.js";
import { snapshotWorkspace } from "./native-http-client.js";
import { textKeySequence } from "./native-editor-surface.js";

const EMPTY_MODELS = "{\"providers\":{}}\n";
const PRESET_NAME = "Local Qwen";
const PRESET_OUTPUT_TOKENS = 480;

export class NativeLocalModelTerminal {
  private app?: NativeDesktopApplication;
  private readonly model = new NativeInferenceLie();
  private lease?: NativeScenarioEnvironmentLease;
  private pi = "";
  private workspace = "";
  private defaultProfile = "";
  private port = 0;
  private baseline = "";
  private terminalPid = 0;
  private profile = "";
  private usage?: { input: number; output: number };
  private originalPi?: { pid: number; generation: number };
  private recalledPreset = false;

  private application() { assert.ok(this.app); return this.app; }
  private browser() { return this.application().browser(); }
  private workbench() { return this.browser().$('[aria-label="AI Workbench"]'); }
  private panel() { return this.browser().$('[aria-label="Workspace terminal"]'); }
  private form() { return this.workbench().$('form[aria-label="Local model terminal"]'); }
  private presets() { return this.workbench().$(".//label[text()[normalize-space(.)='Saved profiles']]/select"); }
  private formField(label: string, element: "select" | "input") {
    return this.form().$(`.//label[text()[normalize-space(.)='${label}']]/${element}`);
  }

  async prepare() {
    const executable = process.env.IDE_REAL_PI_EXECUTABLE;
    assert.ok(executable && path.isAbsolute(executable), "Select an installed Pi executable.");
    this.pi = await realpath(executable);
    this.lease = await NativeScenarioEnvironmentLease.acquire("REQ-IDE-WORKSPACE-TERMINAL-001");
    const { workspace, home } = this.lease.paths;
    this.workspace = workspace;
    this.defaultProfile = path.join(home, "existing-pi-profile");
    await mkdir(this.defaultProfile, { mode: 0o700 });
    await writeFile(path.join(this.defaultProfile, "models.json"), EMPTY_MODELS, { flag: "wx" });
    this.port = await this.model.startServer(home, workspace,
      path.join(this.lease.runnerArtifactPath, "workbench-local-model.log"));
    await this.launchApplication();
    this.baseline = await snapshotWorkspace(workspace);
  }

  private async launchApplication() {
    this.app = new NativeDesktopApplication();
    await this.app.launch({
      PATH: `${path.dirname(this.pi)}:/usr/bin:/bin`,
      PI_CODING_AGENT_DIR: this.defaultProfile, PI_OFFLINE: "1", PI_TELEMETRY: "0", PI_SKIP_VERSION_CHECK: "1",
      OPENAI_API_KEY: undefined, ANTHROPIC_API_KEY: undefined, CODEX_API_KEY: undefined,
    });
    await this.app.waitForFileExplorer();
  }

  private async piIdentity() {
    const root = this.workbench().$('[data-workspace-id]');
    await root.waitForExist({ timeout: 10_000 });
    const workspaceId = await root.getAttribute("data-workspace-id");
    assert.ok(workspaceId);
    return this.browser().execute(async (id) => {
      const { invoke } = (window as unknown as { __TAURI_INTERNALS__: {
        invoke(command: string, args: object): Promise<{ session: { processId: number; processGeneration: number } }>;
      } }).__TAURI_INTERNALS__;
      const { session } = await invoke("get_pi_workspace_agent_snapshot", { workspaceId: id });
      return { pid: session.processId, generation: session.processGeneration };
    }, workspaceId);
  }

  private async openConfiguration() {
    const browser = this.browser();
    await browser.$('nav[aria-label="Primary activity"] [aria-label="Agent"]').click();
    await browser.waitUntil(async () => (await this.piIdentity()).pid > 1, { timeout: 15_000 });
    this.originalPi = await this.piIdentity();
    await this.workbench().$('button=Open terminal to trust Pi with a local model').click();
    const tabs = this.panel().$$('[role="tab"]');
    assert.equal((await tabs.getElements()).length, 0);
    await this.panel().$('input[type="checkbox"]').click();
    await this.workbench().$('button=Configure Pi with a local model').click();
  }

  private async discover() {
    await this.form().$('button=Discover models').click();
    const model = this.formField("Model", "select");
    await model.waitForDisplayed({ timeout: 10_000 });
    assert.equal(await model.getValue(), this.model.modelId);
    assert.equal((await this.panel().$$('[role="tab"]').getElements()).length, 0);
  }

  async configureAndLaunch() {
    await this.openConfiguration();
    await this.formField("Local server port", "input").setValue(String(this.port));
    await this.discover();
    await this.launchConfiguredTerminal();
  }

  async savePresetAndRestart() {
    await this.openConfiguration();
    await this.formField("Local server port", "input").setValue(String(this.port));
    await this.discover();
    await this.formField("Output tokens", "input").setValue(String(PRESET_OUTPUT_TOKENS));
    await this.formField("Profile name", "input").setValue(PRESET_NAME);
    await this.form().$("button=Save profile").click();
    await this.browser().waitUntil(async () => await this.presets().getValue() === PRESET_NAME);
    await this.assertPresetOnDisk(true);
    assert.equal((await this.panel().$$('[role="tab"]').getElements()).length, 0);
    assert.equal(await snapshotWorkspace(this.workspace), this.baseline);
    const sources = await snapshotWorkspace(this.workspace, true);
    const markerPath = path.join(this.workspace, ".ide/workspace.json");
    const markerBefore = JSON.parse(await readFile(markerPath, "utf8")) as Record<string, unknown>;
    await this.form().$("button=Cancel").click();
    await this.application().closeNativeWindow();
    await this.application().dispose();
    await this.launchApplication();
    const markerAfter = JSON.parse(await readFile(markerPath, "utf8")) as Record<string, unknown>;
    assert.equal(await snapshotWorkspace(this.workspace, true), sources);
    assert.deepEqual({ ...markerAfter, updatedAt: markerBefore.updatedAt }, markerBefore);
    assert.ok(typeof markerBefore.updatedAt === "string" && typeof markerAfter.updatedAt === "string");
    assert.ok(Date.parse(markerAfter.updatedAt) >= Date.parse(markerBefore.updatedAt));
    this.baseline = await snapshotWorkspace(this.workspace);
  }

  async recallPresetAndLaunch() {
    await this.openConfiguration();
    const presets = this.presets();
    assert.equal(await presets.getValue(), "");
    await presets.selectByVisibleText(PRESET_NAME);
    assert.equal(await this.formField("Local server port", "input").getValue(), String(this.port));
    assert.equal(await this.formField("Context tokens", "input").getValue(), "8192");
    assert.equal(await this.formField("Output tokens", "input").getValue(), String(PRESET_OUTPUT_TOKENS));
    assert.ok((await this.form().$('[role="status"]').getText()).includes(this.model.modelId));
    assert.equal(await this.form().$("button=Start local model terminal").isEnabled(), false);
    await this.discover();
    this.recalledPreset = true;
    await this.launchConfiguredTerminal();
  }

  private async launchConfiguredTerminal() {
    assert.ok(this.originalPi);
    const browser = this.browser();
    await this.form().$('button=Start local model terminal').click();
    const selected = this.panel().$('[role="tab"][aria-selected="true"]');
    await browser.waitUntil(async () => (await selected.getText()).includes("running"), { timeout: 15_000 });
    this.terminalPid = Number((await selected.getText()).split("·")[1]?.trim());
    assert.ok(this.terminalPid > 1 && this.terminalPid !== this.originalPi.pid);
    assert.equal(await realpath(`/proc/${this.terminalPid}/exe`), this.pi);
    assert.deepEqual(await this.piIdentity(), this.originalPi);
    const env = (await readFile(`/proc/${this.terminalPid}/environ`, "utf8")).split("\0");
    this.profile = env.find((entry) => entry.startsWith("PI_CODING_AGENT_DIR="))?.slice("PI_CODING_AGENT_DIR=".length) ?? "";
    assert.ok(path.isAbsolute(this.profile) && this.profile !== this.defaultProfile);
    assert.equal((await stat(this.profile)).mode & 0o777, 0o700);
    assert.equal((await stat(path.join(this.profile, "models.json"))).mode & 0o777, 0o600);
    const config = JSON.parse(await readFile(path.join(this.profile, "models.json"), "utf8"));
    const provider = config.providers["ide-local-model"];
    assert.equal(provider.baseUrl, `http://127.0.0.1:${this.port}/v1`);
    assert.equal(provider.models[0].maxTokens, this.recalledPreset ? PRESET_OUTPUT_TOKENS : 512);
  }

  private async terminalText() {
    const text = await this.browser().execute(() => {
      const terminal = document.querySelector("[data-workspace-terminal]");
      const rows = [...(terminal?.querySelectorAll(".xterm-rows > div") ?? [])]
        .map((row) => row.textContent ?? "").join("\n");
      const accessible = terminal?.querySelector(".xterm-accessibility-tree")?.textContent ?? "";
      return rows || accessible;
    });
    return text.replace(/\s+/gu, " ");
  }

  async readWithModel() {
    const browser = this.browser();
    const separator = browser.$('[role="separator"][aria-label="Resize bottom panel"]');
    await separator.click();
    await browser.performActions([{ type: "key", id: "expand-local-terminal", actions: textKeySequence("\uE013".repeat(22)) }]);
    await browser.releaseActions();
    await browser.waitUntil(async () => (await this.terminalText()).includes("Do not trust (this session only)"), {
      timeout: 15_000, timeoutMsg: "The workspace terminal did not show Pi's trust choices.",
    });
    await this.panel().$(".xterm-screen").click();
    for (let index = 0; index < 4; index += 1) await browser.keys("ArrowDown");
    await browser.waitUntil(async () => (await this.terminalText()).includes("→ Do not trust (this session only)"),
      { timeout: 5_000 });
    await browser.keys("Enter");
    await browser.waitUntil(async () => (await this.terminalText()).includes(this.model.modelId), { timeout: 25_000 });
    const prompt = this.model.prompt + " Call read exactly once. After a successful tool result, answer without calling any tool again.";
    await browser.performActions([{ type: "key", id: "local-model-read", actions: textKeySequence(prompt) }]);
    await browser.releaseActions();
    await browser.keys("Enter");
    let failure: unknown;
    await browser.waitUntil(async () => {
      try {
        this.usage = (await this.model.observedRead(path.join(this.profile, "sessions"), "ide-local-model")) ?? undefined;
        return Boolean(this.usage && (await this.terminalText()).includes(this.model.value));
      } catch (error) {
        failure = error;
        return true;
      }
    }, { timeout: 155_000, timeoutMsg: "The configured agent did not complete its read and response." });
    if (failure) throw failure;
    assert.ok(this.usage);
  }

  async close() {
    const sessions = this.workbench().$('[aria-label="Agent terminal sessions"]');
    await sessions.$("button=Stop Pi with a local model terminal").click();
    const close = sessions.$("button=Close Pi with a local model terminal");
    await close.waitForDisplayed({ timeout: 10_000 });
    await close.click();
    await sessions.waitForExist({ reverse: true, timeout: 5_000 });
    await this.browser().waitUntil(async () => {
      const exists = (target: string) => access(target).then(() => true, (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return false;
        throw error;
      });
      return !await exists(`/proc/${this.terminalPid}`) && !await exists(this.profile);
    }, { timeout: 10_000, timeoutMsg: "The local model terminal or its profile survived Close." });
    assert.deepEqual(await this.piIdentity(), this.originalPi);
    assert.equal(await readFile(path.join(this.defaultProfile, "models.json"), "utf8"), EMPTY_MODELS);
    if (this.recalledPreset) await this.removePreset();
    assert.equal(await snapshotWorkspace(this.workspace), this.baseline);
    await this.application().closeNativeWindow();
    await this.application().assertExited();
    assert.ok(await this.model.stop(), "The owned local model server did not stop cleanly.");
    assert.ok(this.lease);
    await writeFile(path.join(this.lease.runnerArtifactPath, "workbench-local-model-evidence.json"), JSON.stringify({
      inference: this.usage, modelFile: this.model.modelFile, buildId: this.model.buildId,
      originalPiPreserved: true, profileRemoved: true, workspacePreserved: true, serverStopped: true,
      stoppedAndClosedFromWorkbench: true,
      savedPresetRecalledAfterRestart: this.recalledPreset,
      savedPresetRemoved: this.recalledPreset,
      application: this.application().evidence(),
    }, null, 2));
  }

  private async removePreset() {
    const configure = this.workbench().$("button=Configure Pi with a local model");
    await configure.click();
    const presets = this.presets();
    await presets.selectByVisibleText(PRESET_NAME);
    await this.workbench().$("button=Remove profile").click();
    await this.browser().waitUntil(async () => (await presets.$$("option").getElements()).length === 1);
    await this.assertPresetOnDisk(false);
    await this.form().$("button=Cancel").click();
    await configure.click();
    assert.equal((await this.presets().$$("option").getElements()).length, 1);
    assert.deepEqual(await this.piIdentity(), this.originalPi);
    await this.form().$("button=Cancel").click();
  }

  private async assertPresetOnDisk(present: boolean) {
    assert.ok(this.lease);
    const directory = path.join(this.lease.paths.ideHome, "local-model-profiles");
    const files = (await readdir(directory)).filter((file) => file.endsWith(".json"));
    assert.equal(files.length, 1);
    const content = JSON.parse(await readFile(path.join(directory, files[0]), "utf8"));
    assert.deepEqual(content, { version: 1, presets: present ? [{
      name: PRESET_NAME,
      profile: { port: this.port, contextWindow: 8192, maxTokens: PRESET_OUTPUT_TOKENS, modelId: this.model.modelId },
    }] : [] });
  }

  async dispose() {
    try { await this.app?.dispose(); } finally {
      try { await this.model.stop(); } finally { await this.lease?.dispose(); }
    }
  }

  async captureFailure() {
    if (!this.lease || !this.app) return;
    const text = await this.terminalText().catch(() => "");
    await writeFile(path.join(this.lease.runnerArtifactPath, "workbench-local-model-failure.txt"), text.slice(-4000))
      .catch(() => undefined);
  }
}
