import assert from "node:assert/strict";
import { access, mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";
import { pasteNativeText } from "./native-text-input.js";

export type BuildTool = "maven" | "gradle";
const requirement = "REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001";
export async function configuredPath(name: string) {
  const value = process.env[name];
  assert.ok(value && path.isAbsolute(value), `Set ${name} to an absolute path.`);
  return realpath(value);
}

/** Isolated saved workspace, native Java Project entry point and daemon trace. */
export class NativeJavaProjectFixture {
  #lease?: NativeScenarioEnvironmentLease;
  #app?: NativeDesktopApplication;
  #trace = "";
  #traceStart = 0;

  constructor(readonly tool: BuildTool, readonly inputs: Record<string, string>) {}

  async open(selectLauncher?: (daemon: string, lease: NativeScenarioEnvironmentLease) => Promise<string>) {
    const daemon = await configuredPath("IDE_REAL_REFACTORKIT_DAEMON");
    const jdk = await configuredPath("IDE_JAVA_CONTEXT_TEST_JDK");
    const lease = await NativeScenarioEnvironmentLease.acquire(requirement);
    this.#lease = lease;
    for (const [file, text] of Object.entries(this.inputs)) {
      const target = this.file(file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, text);
    }
    this.#trace = path.join(lease.runnerArtifactPath, "java-project-context-snapshot-trace.jsonl");
    try {
      this.#traceStart = (await stat(this.#trace)).size;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const launcher = selectLauncher ? await selectLauncher(daemon, lease) : daemon;
    const app = new NativeDesktopApplication();
    this.#app = app;
    await app.launch({
      IDE_REFACTORKIT_DAEMON: launcher,
      IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE: "1",
      IDE_REFACTORKIT_ENGINE: path.join(path.dirname(daemon), "refactorkit"),
      IDE_ALLOW_REFACTORKIT_ENGINE_OVERRIDE: "1",
      IDE_JAVA_CONTEXT_TRACE: "1",
      IDE_JAVA_CONTEXT_TRACE_PATH: this.#trace,
    });
    await app.waitForFileExplorer();
    await this.browser().$('[role="tab"][aria-label="Project"]').click();
    await this.panel().waitForDisplayed({ timeout: 10_000 });
    await this.fill('input[placeholder="Workspace root"]', this.tool);
    await this.fill('input[placeholder="Full JDK directory"]', jdk);
    if (this.tool === "maven") {
      await this.settings("Maven");
      await this.fill('input[placeholder="Engine default local repository"]',
        await configuredPath("IDE_JAVA_CONTEXT_MAVEN_REPOSITORY"));
    } else {
      await this.settings("Gradle");
      await this.fill('input[placeholder="Absolute Gradle or wrapper executable"]',
        await configuredPath("IDE_JAVA_CONTEXT_TEST_GRADLE"));
      const userHome = path.join(lease.paths.root, "gradle-cache");
      await mkdir(userHome);
      await this.fill('input[placeholder="Gradle default user home"]', userHome);
    }
  }

  async synchronize() {
    const action = this.panel().$(this.tool === "maven" ?
      "button=Synchronize project" : "button=Evaluate Gradle project");
    await action.waitForEnabled({ timeout: 25_000 });
    await action.click();
    await this.waitForText(`${this.tool}-effective-v1 · available`);
  }

  async assertSavedInputs(outputs: readonly string[]) {
    for (const [file, text] of Object.entries(this.inputs))
      assert.equal(await readFile(this.file(file), "utf8"), text, file);
    for (const relative of outputs)
      await assert.rejects(access(this.file(relative)), { code: "ENOENT" });
  }

  async capturedTrace() {
    const captured = (await readFile(this.#trace)).subarray(this.#traceStart).toString("utf8");
    return captured.split("\n").slice(0, -1).filter(Boolean);
  }

  async writeEvidence(name: string, contents: string) {
    await writeFile(path.join(this.#lease!.runnerArtifactPath, name), contents);
  }

  async close() {
    await this.#app!.closeNativeWindow();
    const evidence = this.#app!.evidence();
    assert.ok(evidence.windowClosed && !evidence.forcedTermination);
    return evidence;
  }

  async dispose() {
    try {
      await this.#app?.dispose();
    } finally {
      await this.#lease?.dispose();
    }
  }

  file(relative: string) {
    return path.join(this.#lease!.paths.workspace, this.tool, relative);
  }
  browser() { return this.#app!.browser(); }
  panel() { return this.browser().$('section[aria-label="Java project context"]'); }
  private async fill(selector: string, value: string) {
    await pasteNativeText(this.#app!, this.panel().$(selector), value);
  }
  private async settings(name: "Maven" | "Gradle") {
    const settings = this.panel().$(`.//details[summary='${name} settings']`);
    if ((await settings.getAttribute("open")) === null) await settings.$("summary").click();
  }
  async waitForText(message: string) {
    await this.browser().waitUntil(async () => (await this.panel().getText()).includes(message), {
      timeout: 100_000,
      timeoutMsg: `The Java Project panel did not show "${message}".`,
    });
  }
}
