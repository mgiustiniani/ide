import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { NativeEditorSurface } from "./native-editor-surface.js";
import { assertWebStructure } from "./native-web-structure.js";
import { snapshotWorkspace } from "./native-http-client.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";
import { pasteNativeText } from "./native-text-input.js";

const REQUIREMENT = "REQ-REFACTORKIT-TS-002";
const TYPESCRIPT = "/* 😀 */ export class TypeSample {}\n";
const JAVASCRIPT = "/* 😀 */ export class JsSample {}\n";
type StoppedSemanticDaemon = { daemonPid: number; daemonStartTime: string;
  serverPid: number; serverStartTime: string };

async function sameLiveProcess(pid: number, startTime: string): Promise<boolean> {
  try {
    const stat = await readFile(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/);
    assert.match(fields[19] ?? "", /^\d+$/, "process start time unavailable");
    return fields[0] !== "Z" && fields[19] === startTime;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** Exercises the public search panel against an explicitly selected packaged provider. */
export class NativeTypeScriptSymbolNavigation {
  #lease?: NativeScenarioEnvironmentLease;
  #app?: NativeDesktopApplication;
  #baseline = "";
  #daemon = "";
  #node = "";
  #server = "";
  #typescript = "";
  #stopped?: StoppedSemanticDaemon;
  #proof = { typescript: false, javascript: false, sourcePreserved: false, cleanExit: false,
    daemonStopped: false, staleResultRetired: false, serverRetired: false, recovery: false,
    serverOnlyStopped: false, serverOnlyResultRetired: false, serverOnlyDaemonRetired: false,
    serverOnlyRecovery: false, draftDiagnostics: false, staleDiagnosticRetired: false, forcedProviderCleanup: false,
    documentStructure: false };

  constructor(private readonly artifactKind: "release-no-bundle" | "appimage") {}

  private app(): NativeDesktopApplication {
    assert.ok(this.#app);
    return this.#app;
  }

  private lease(): NativeScenarioEnvironmentLease {
    assert.ok(this.#lease);
    return this.#lease;
  }

  private panel() {
    return this.app().browser().$('section[aria-label="Semantic symbol search"]');
  }

  async prepare(): Promise<void> {
    this.#lease = await NativeScenarioEnvironmentLease.acquire(REQUIREMENT);
    const sourceDaemon = await realpath(process.env.IDE_REAL_REFACTORKIT_DAEMON ?? "");
    const installRoot = path.join(this.lease().paths.home, ".local/share/refactorkit");
    await cp(path.dirname(path.dirname(sourceDaemon)), installRoot, { recursive: true });
    this.#daemon = path.join(installRoot, "bin/refactorkit-daemon");
    this.#node = await realpath(process.env.IDE_REAL_REFACTORKIT_NODE ?? "");
    this.#server = await realpath(process.env.IDE_REAL_REFACTORKIT_TSLSP ?? "");
    this.#typescript = await realpath(process.env.IDE_REAL_REFACTORKIT_TYPESCRIPT ?? "");
    const root = this.lease().paths.workspace;
    await mkdir(path.join(root, "src"), { recursive: true });
    await writeFile(path.join(root, "tsconfig.json"),
      '{"compilerOptions":{"allowJs":true},"include":["src/**/*"]}\n');
    await writeFile(path.join(root, "src/example.ts"), TYPESCRIPT);
    await writeFile(path.join(root, "src/example.js"), JAVASCRIPT);
    await writeFile(path.join(root, "package.json"), JSON.stringify({
      scripts: { canary: `node -e "require('fs').writeFileSync('CANARY_RAN','yes')"` },
    }));
    await this.lease().assertConfiguredPathsConfined();
    this.#app = new NativeDesktopApplication();
    await this.#app.launch({
      IDE_REFACTORKIT_DAEMON: this.#daemon,
      IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE: "1",
      IDE_REFACTORKIT_ENGINE: path.join(path.dirname(this.#daemon), "refactorkit"),
      IDE_ALLOW_REFACTORKIT_ENGINE_OVERRIDE: "1",
    });
    await this.#app.waitForFileExplorer();
    this.#baseline = await snapshotWorkspace(root);
    const tab = this.#app.browser().$('nav[aria-label="Primary activity"] [role="tab"][aria-label="Search"]');
    await tab.waitForDisplayed({ timeout: 15_000 });
    await tab.click();
    await this.panel().waitForDisplayed({ timeout: 10_000 });
    await this.#app.browser().waitUntil(async () =>
      (await this.panel().$('[aria-label="Experimental language-server evidence"]').getText()).includes("Accepted"),
    { timeout: 30_000, timeoutMsg: "The selected runtime did not advertise accepted semantic search evidence" });
    const fields = await this.panel().$$('fieldset input');
    assert.equal(fields.length, 3);
    await pasteNativeText(this.#app, fields[0]!, this.#node);
    await pasteNativeText(this.#app, fields[1]!, this.#server);
    await pasteNativeText(this.#app, fields[2]!, this.#typescript);
  }

  async navigate(language: "typescript" | "javascript"): Promise<void> {
    await this.search(language);
    await this.openResult(language);
  }

  async checkDocumentStructure(language: "TypeScript" | "JavaScript") {
    const file = language === "TypeScript" ? "src/example.ts" : "src/example.js";
    await assertWebStructure(this.app(), { language, file,
      saved: language === "TypeScript" ? TYPESCRIPT : JAVASCRIPT,
      name: language === "TypeScript" ? "TypeSample" : "JsSample",
      diskPath: path.join(this.lease().paths.workspace, file) });
    assert.equal(await snapshotWorkspace(this.lease().paths.workspace), this.#baseline);
    this.#proof.documentStructure = true;
  }

  async checkDraftDiagnostics(): Promise<void> {
    const file = "src/example.ts";
    const draft = '/* 😀 */ export class TypeSample { amount: number = "wrong"; }\n';
    const browser = this.app().browser();
    await browser.waitUntil(async () =>
      !(await this.panel().$('button[aria-label="Resolve definition for TypeSample, CLASS"]').isExisting()),
    { timeout: 10000, timeoutMsg: "The prior saved search was not retired after opening the file" });
    await this.search("typescript");
    const surface = new NativeEditorSurface(this.app());
    await surface.replace(file, draft);
    await browser.waitUntil(async () =>
      !(await this.panel().$('button[aria-label="Resolve definition for TypeSample, CLASS"]').isExisting()),
    { timeout: 10000, timeoutMsg: "The saved search result remained available after editing" });
    await browser.$("button=Settings").click();
    const settings = browser.$('[role="dialog"]');
    await settings.waitForDisplayed({ timeout: 5000 });
    await browser.$('nav[aria-label="Settings sections"]').$("button*=Languages").click();
    await browser.waitUntil(() => settings.$('[aria-label="Refresh RefactorKit availability"]').isEnabled(),
      { timeout: 30000, timeoutMsg: "Language provider discovery did not finish" });
    await settings.$("button=Request diagnostics").click();
    const status = settings.$('[data-diagnostics-state]');
    await browser.waitUntil(async () => {
      const state = await status.getAttribute("data-diagnostics-state");
      return state === "ready" || state === "refused" || state === "error";
    }, { timeout: 45000, timeoutMsg: "The diagnostics request did not finish" });
    assert.equal(await status.getAttribute("data-diagnostics-state"), "ready", await status.getText());
    assert.match(await status.getText(), /1 compiler diagnostic is available/);
    assert.equal(await readFile(path.join(this.lease().paths.workspace, file), "utf8"), TYPESCRIPT);
    await settings.$('[aria-label="Close settings"]').click();
    const problems = browser.$("#bottom-panel-tab-problems");
    await browser.waitUntil(async () => (await problems.getAttribute("aria-label"))?.includes("1 problem") === true,
      { timeout: 5000, timeoutMsg: "The compiler diagnostic was not shown in Problems" });
    await surface.replace(file, TYPESCRIPT, false);
    await browser.waitUntil(async () => !(await problems.isExisting()) ||
      (await problems.getAttribute("aria-label"))?.includes("0 problems") === true,
    { timeout: 5000, timeoutMsg: "Problems retained the diagnostic for the previous editor version" });
    this.#proof.staleDiagnosticRetired = true;
    assert.equal(await snapshotWorkspace(this.lease().paths.workspace), this.#baseline);
    this.#proof.draftDiagnostics = true;
  }

  async search(language: "typescript" | "javascript"): Promise<void> {
    const app = this.app();
    const panel = this.panel();
    const name = language === "typescript" ? "TypeSample" : "JsSample";
    await panel.$("select").selectByAttribute("value", language);
    await pasteNativeText(app, panel.$('input[type="text"]'), name);
    const approval = panel.$('input[type="checkbox"]');
    if (!(await approval.isSelected())) await approval.click();
    const submit = panel.$('button[type="submit"]');
    try {
      await app.browser().waitUntil(() => submit.isEnabled(), { timeout: 15_000 });
    } catch (error) {
      const state = await app.browser().execute(() => {
        const section = document.querySelector('section[aria-label="Semantic symbol search"]');
        return {
          text: section?.textContent?.replace(/\s+/g, " ").slice(0, 4000),
          inputs: [...(section?.querySelectorAll("input") ?? [])].map((input) => ({
            type: input.type, checked: input.checked, hasValue: input.value.length > 0,
          })),
        };
      });
      throw new Error(`Semantic search remained unavailable: ${JSON.stringify(state)}`, { cause: error });
    }
    await submit.click();
    const result = panel.$(`button[aria-label="Resolve definition for ${name}, CLASS"]`);
    await result.waitForDisplayed({ timeout: 45_000, timeoutMsg: "Saved symbol was not returned by the real provider" });
  }

  async openResult(language: "typescript" | "javascript"): Promise<void> {
    const app = this.app();
    const name = language === "typescript" ? "TypeSample" : "JsSample";
    const file = language === "typescript" ? "src/example.ts" : "src/example.js";
    const content = language === "typescript" ? TYPESCRIPT : JAVASCRIPT;
    const result = this.panel().$(`button[aria-label="Resolve definition for ${name}, CLASS"]`);
    await app.browser().execute(() => {
      document.body.setAttribute("data-native-java-navigation-diagnostics", "");
    });
    await result.click();
    const surface = new NativeEditorSurface(app);
    await surface.tab(file).waitForDisplayed({ timeout: 15_000 });
    await surface.assertBuffer(file, content);
    let cursor = "";
    try {
      await app.browser().waitUntil(async () => {
        cursor = (await app.browser().$('[data-testid="editor-cursor-position"]').getText()).trim();
        return cursor === "Ln 1, Col 23";
      }, { timeout: 10_000 });
    } catch (error) {
      const reveal = await app.browser().execute(() => {
        const host = document.querySelector('[data-testid="monaco-code-editor-host"]');
        return host ? Object.fromEntries([...host.attributes]
          .filter((attribute) => attribute.name.startsWith("data-reveal-") ||
            attribute.name.startsWith("data-editor-"))
          .map(({ name, value }) => [name, value])) : null;
      });
      const animationFrame = await app.browser().executeAsync((done: (ran: boolean) => void) => {
        const timer = setTimeout(() => { cancelAnimationFrame(frame); done(false); }, 500);
        const frame = requestAnimationFrame(() => { clearTimeout(timer); done(true); });
      });
      throw new Error(`Definition opened at an unexpected cursor position: ${cursor}; animation frame: ${animationFrame}; reveal: ${JSON.stringify(reveal)}`, { cause: error });
    }
    assert.equal(await readFile(path.join(this.lease().paths.workspace, file), "utf8"), content);
    this.#proof[language] = true;
  }

  async stopOwnedDaemon(): Promise<void> {
    await this.stopOwnedProvider("daemon");
  }

  async stopOwnedProvider(target: "daemon" | "server"): Promise<void> {
    const identity = await this.app().ownedIdentity();
    const expected = {
      application: identity,
      installation: path.dirname(path.dirname(this.#daemon)),
      node: this.#node,
      entrypoint: await realpath(path.join(this.#server, "lib/cli.mjs")),
      target,
    };
    const script = path.resolve("tests/story/support/native-owned-semantic-daemon.py");
    const { stdout } = await promisify(execFile)("/usr/bin/python3", [script, JSON.stringify(expected)],
      { timeout: 10_000, maxBuffer: 4096 });
    const stopped = JSON.parse(stdout) as StoppedSemanticDaemon;
    assert.ok(Number.isSafeInteger(stopped.daemonPid) && stopped.daemonPid > 1);
    assert.ok(Number.isSafeInteger(stopped.serverPid) && stopped.serverPid > 1);
    assert.match(stopped.daemonStartTime, /^\d+$/);
    assert.match(stopped.serverStartTime, /^\d+$/);
    this.#stopped = stopped;
    const pid = target === "daemon" ? stopped.daemonPid : stopped.serverPid;
    const startTime = target === "daemon" ? stopped.daemonStartTime : stopped.serverStartTime;
    await this.app().browser().waitUntil(
      async () => !(await sameLiveProcess(pid, startTime)),
      { timeout: 5000, interval: 50, timeoutMsg: "The owned semantic process did not exit" });
    if (target === "daemon") this.#proof.daemonStopped = true;
    else {
      assert.equal(await sameLiveProcess(stopped.daemonPid, stopped.daemonStartTime), true);
      this.#proof.serverOnlyStopped = true;
    }
  }

  async selectRetiredResult(): Promise<void> {
    await this.panel().$('button[aria-label="Resolve definition for TypeSample, CLASS"]').click();
    await this.app().browser().waitUntil(async () =>
      (await this.panel().getText()).includes("The semantic session ended. Run the search again."),
    { timeout: 15_000, timeoutMsg: "The ended semantic session was not reported" });
  }

  async verifyRetiredResult(): Promise<void> {
    const result = this.panel().$('button[aria-label="Resolve definition for TypeSample, CLASS"]');
    assert.equal(await result.isExisting(), false);
    assert.equal(await new NativeEditorSurface(this.app()).tab("src/example.js").getAttribute("aria-selected"), "true");
    assert.ok(this.#stopped);
    const stopped = this.#stopped;
    await this.app().browser().waitUntil(
      async () => !(await sameLiveProcess(stopped.serverPid, stopped.serverStartTime)),
      { timeout: 5000, interval: 50, timeoutMsg: "The old language server remained alive" });
    this.#proof.serverRetired = true;
    this.#proof.staleResultRetired = true;
  }

  async recover(): Promise<void> {
    await this.navigate("typescript");
    this.#proof.recovery = true;
  }

  async selectAfterServerExit(): Promise<void> {
    const panel = this.panel();
    await panel.$('button[aria-label="Resolve definition for JsSample, CLASS"]').click();
    await this.app().browser().waitUntil(async () =>
      (await panel.getText()).includes("The semantic session is no longer current."),
    { timeout: 15_000, timeoutMsg: "The language-server failure did not retire the session" });
    assert.equal(await panel.$('button[aria-label="Resolve definition for JsSample, CLASS"]').isExisting(), false);
    assert.equal(await new NativeEditorSurface(this.app()).tab("src/example.ts").getAttribute("aria-selected"), "true");
    assert.ok(this.#stopped);
    const stopped = this.#stopped;
    await this.app().browser().waitUntil(
      async () => !(await sameLiveProcess(stopped.daemonPid, stopped.daemonStartTime)),
      { timeout: 5000, interval: 50, timeoutMsg: "The old semantic daemon remained alive" });
    this.#proof.serverOnlyDaemonRetired = true;
    this.#proof.serverOnlyResultRetired = true;
  }

  async recoverAfterServerExit(): Promise<void> {
    await this.navigate("javascript");
    this.#proof.serverOnlyRecovery = true;
  }

  async verify(): Promise<void> {
    assert.equal(this.#proof.typescript, true);
    assert.equal(this.#proof.javascript, true);
    assert.equal(this.#proof.daemonStopped, true);
    assert.equal(this.#proof.staleResultRetired, true);
    assert.equal(this.#proof.serverRetired, true);
    assert.equal(this.#proof.recovery, true);
    assert.equal(this.#proof.serverOnlyStopped, true);
    assert.equal(this.#proof.serverOnlyResultRetired, true);
    assert.equal(this.#proof.serverOnlyDaemonRetired, true);
    assert.equal(this.#proof.serverOnlyRecovery, true);
    assert.equal(await snapshotWorkspace(this.lease().paths.workspace), this.#baseline);
    this.#proof.sourcePreserved = true;
  }

  async moveCursor(): Promise<void> {
    const surface = new NativeEditorSurface(this.app());
    await surface.focus("src/example.ts");
    await this.app().browser().keys("Home");
    await this.app().browser().waitUntil(async () =>
      (await this.app().browser().$('[data-testid="editor-cursor-position"]').getText()).trim() === "Ln 1, Col 1",
    { timeout: 5000, timeoutMsg: "The editor did not accept the cursor movement" });
  }

  async verifyCursor(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 850));
    assert.equal((await this.app().browser().$('[data-testid="editor-cursor-position"]').getText()).trim(),
      "Ln 1, Col 1");
  }

  async close(): Promise<void> {
    await this.app().closeNativeWindow();
    await this.cleanupOwnedServer();
    assert.equal(this.#proof.forcedProviderCleanup, false, "the provider required forced test cleanup");
    this.#proof.cleanExit = true;
  }

  evidence() {
    return { ...this.#proof, nativeGui: true, artifactKind: this.artifactKind,
      packagedApplication: this.artifactKind === "appimage", application: this.#app?.evidence(),
      scenarioEnvironment: this.#lease?.evidence() };
  }

  diagnostics(): string { return this.#app?.redactedDiagnostics() ?? ""; }

  async dispose(): Promise<void> {
    try { await this.#app?.dispose(); } finally {
      try { await this.cleanupOwnedServer(); } finally {
        try { await this.#lease?.dispose(); } finally {
          if (this.#lease) await writeFile(
            path.join(this.#lease.runnerArtifactPath, "typescript-symbol-recovery-evidence.json"),
            `${JSON.stringify({ ...this.#proof, artifactKind: this.artifactKind,
              application: this.#app?.evidence() }, null, 2)}\n`,
          );
        }
      }
    }
  }

  private async cleanupOwnedServer(): Promise<void> {
    if (!this.#stopped || !this.#lease) return;
    const request = { ...this.#stopped, cleanup: true, ideHome: this.#lease.paths.ideHome,
      node: this.#node, entrypoint: await realpath(path.join(this.#server, "lib/cli.mjs")) };
    const script = path.resolve("tests/story/support/native-owned-semantic-daemon.py");
    const { stdout } = await promisify(execFile)("/usr/bin/python3", [script, JSON.stringify(request)],
      { timeout: 10_000, maxBuffer: 4096 });
    this.#proof.forcedProviderCleanup ||= (JSON.parse(stdout) as { cleaned: boolean }).cleaned;
  }
}
