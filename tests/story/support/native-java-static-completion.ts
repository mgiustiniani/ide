import assert from "node:assert/strict";
import { mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { NativeEditorSurface, textKeySequence } from "./native-editor-surface.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";
import { pasteNativeText } from "./native-text-input.js";

const PACKAGE = "src/main/java/pkg";
const RUNNER = `${PACKAGE}/Runner.java`;
const CONSUMER = `${PACKAGE}/Consumer.java`;
const SAVED_RUNNER = 'package pkg;\npublic class Runner { public static String original() { return "saved"; } }';
const SAVED_CONSUMER = "package pkg;\npublic class Consumer { String result = /* 😀 */ Runner.original(); }";
const DRAFT_RUNNER = SAVED_RUNNER.replace("original", "pending");
const DRAFT_CONSUMER = SAVED_CONSUMER.replace("original()", "pen");
const MAVEN_CLASS_OUTPUTS = ["target/classes", "target/test-classes"];
const POM = "<project><modelVersion>4.0.0</modelVersion><groupId>pkg</groupId><artifactId>app</artifactId><version>1</version><properties><maven.compiler.release>8</maven.compiler.release></properties></project>";

function buildInputs(buildTool: "Maven" | "Gradle", jdk: string): Record<string, string> {
  if (buildTool === "Maven") return { "pom.xml": POM };
  return {
    "settings.gradle": "rootProject.name = 'static-completion'\n",
    "build.gradle": "plugins { id 'java' }\njava { toolchain { languageVersion = JavaLanguageVersion.of(21) } }\n"
      + "tasks.withType(JavaCompile).configureEach { options.release = 8 }\n",
    "gradle.properties": "org.gradle.daemon=false\norg.gradle.workers.max=2\n"
      + "org.gradle.java.installations.auto-detect=false\norg.gradle.java.installations.auto-download=false\n"
      + `org.gradle.java.installations.paths=${jdk}\n`,
  };
}

export class NativeJavaStaticCompletion {
  private app!: NativeDesktopApplication;
  private editor!: NativeEditorSurface;
  private lease?: NativeScenarioEnvironmentLease;
  private inputs: Record<string, string> = {};

  private file(relative: string) {
    assert.ok(this.lease);
    return path.join(this.lease.paths.workspace, relative);
  }

  private tracePath() {
    assert.ok(this.lease);
    return path.join(this.lease.runnerArtifactPath, "java-project-context-snapshot-trace.jsonl");
  }

  async open(buildTool: "Maven" | "Gradle", testRecovery = false) {
    const daemon = process.env.IDE_REAL_REFACTORKIT_DAEMON;
    const jdk = process.env.IDE_JAVA_CONTEXT_TEST_JDK;
    assert.ok(daemon && path.isAbsolute(daemon), "The extracted RefactorKit daemon is required.");
    assert.ok(jdk && path.isAbsolute(jdk), "A full project JDK is required.");
    const sdk = await realpath(jdk);
    this.lease = await NativeScenarioEnvironmentLease.acquire("REQ-IDE-JAVA-STATIC-COMPLETION-001");
    this.inputs = { ...buildInputs(buildTool, sdk), [RUNNER]: SAVED_RUNNER, [CONSUMER]: SAVED_CONSUMER };
    await mkdir(this.file(PACKAGE), { recursive: true });
    await Promise.all(Object.entries(this.inputs).map(([file, text]) => writeFile(this.file(file), text)));
    this.app = new NativeDesktopApplication();
    this.editor = new NativeEditorSurface(this.app);
    const trace = testRecovery || process.env.IDE_JAVA_CONTEXT_TRACE === "1" ? {
      IDE_JAVA_CONTEXT_TRACE: "1",
      IDE_JAVA_CONTEXT_TRACE_PATH: this.tracePath(),
    } : {};
    await this.app.launch({ IDE_REFACTORKIT_DAEMON: daemon, IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE: "1", ...trace });
    assert.equal(await this.app.environmentValue("IDE_REFACTORKIT_DAEMON"), daemon);
    await this.app.waitForFileExplorer();
    await this.synchronize(sdk, buildTool);
    if (testRecovery) {
      for (const directory of MAVEN_CLASS_OUTPUTS) {
        await assert.rejects(readdir(this.file(directory)), { code: "ENOENT" });
      }
    }
  }

  private async command(label: string) {
    const browser = this.app.browser();
    await browser.$("button=Commands").click();
    const palette = browser.$('[role="dialog"][aria-label="Command palette"]');
    await palette.waitForDisplayed({ timeout: 5000 });
    await palette.$('input[aria-label="Search commands"]').setValue(label);
    await palette.$(`[role="option"][aria-label^="${label}"]`).click();
  }

  private async synchronize(jdk: string, buildTool: "Maven" | "Gradle") {
    await this.command("Open Java Project");
    const panel = this.app.browser().$('section[aria-label="Java project context"]');
    await panel.waitForDisplayed({ timeout: 10_000 });
    await pasteNativeText(this.app, panel.$("#java-project-sdk-home"), jdk);
    if (buildTool === "Gradle") await this.evaluateGradle(jdk);
    else await panel.$("button=Synchronize project").click();
    const model = buildTool === "Gradle" ? "gradle-effective-v1" : "maven-effective-v1";
    await this.app.browser().waitUntil(async () => (await panel.getText()).includes(`${model} · available`),
      { timeout: 90_000, interval: 200 });
  }

  private async evaluateGradle(jdk: string) {
    const gradle = process.env.IDE_JAVA_CONTEXT_TEST_GRADLE;
    assert.ok(gradle && path.isAbsolute(gradle), "The installed Gradle executable is required.");
    const gradleHome = this.file(".ide/gradle-cache");
    await mkdir(gradleHome, { recursive: true });
    const panel = this.app.browser().$('section[aria-label="Java project context"]');
    const details = panel.$(".//details[summary='Gradle settings']");
    if (await details.getAttribute("open") === null) await details.$("summary").click();
    await pasteNativeText(this.app, panel.$("#java-gradle-executable"), gradle);
    await pasteNativeText(this.app, panel.$("#java-gradle-runtime-home"), jdk);
    await pasteNativeText(this.app, panel.$("#java-gradle-user-home"), gradleHome);
    await panel.$("button=Evaluate Gradle project").click();
  }

  async prepareDrafts() {
    await this.openJavaFile(RUNNER, SAVED_RUNNER);
    await this.typeReplacement(RUNNER, "original", "pending", DRAFT_RUNNER);
    await this.openJavaFile(CONSUMER, SAVED_CONSUMER);
    await this.typeReplacement(CONSUMER, "original()", "pen", DRAFT_CONSUMER);
  }

  private async typeReplacement(file: string, search: string, replacement: string, expected: string) {
    await this.editor.selectText(file, search);
    const browser = this.app.browser();
    try {
      await browser.performActions([{ type: "key", id: "static-completion-draft", actions: textKeySequence(replacement) }]);
    } finally {
      await browser.releaseActions();
    }
    await this.editor.assertBuffer(file, expected);
    await this.editor.assertDirty(file, true);
  }

  private async openJavaFile(file: string, expected: string) {
    const browser = this.app.browser();
    await this.command("Go to File");
    const dialog = browser.$('[role="dialog"][aria-label="Go to File"]');
    await dialog.waitForDisplayed({ timeout: 5000 });
    await dialog.$('[aria-label="Search workspace files"]').setValue(path.basename(file));
    const option = dialog.$('[role="option"]');
    await option.waitForDisplayed({ timeout: 10_000 });
    await option.click();
    await this.editor.assertBuffer(file, expected);
  }

  private notice() {
    return this.app.browser().$('section[aria-label="Java static method completion"]');
  }

  async query() {
    await this.command("Complete Java Static Method");
    try {
      await this.notice().$("button=String pending()").waitForDisplayed({ timeout: 30_000 });
    } catch (error) {
      const notice = this.notice();
      const message = await notice.isDisplayed() ? await notice.getText() : "No completion notice was displayed.";
      throw new Error(message, { cause: error });
    }
  }

  async awaitMavenClassOutputs() {
    if (!await this.app.environmentValue("IDE_JDTLS_HOME")) {
      for (const directory of MAVEN_CLASS_OUTPUTS) await mkdir(this.file(directory), { recursive: true });
    }
    await this.app.browser().waitUntil(async () => {
      try {
        for (const directory of MAVEN_CLASS_OUTPUTS) if ((await readdir(this.file(directory))).length) return false;
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw error;
      }
    }, { timeout: 25_000, interval: 100, timeoutMsg: "Expected empty Maven class output directories" });
    await this.assertSavedInputs();
  }

  async refuseStaleCompletion() {
    const projectPanel = this.app.browser().$('section[aria-label="Java project context"]');
    await this.app.browser().$('button[role="tab"][aria-label="Files"]').click();
    await projectPanel.waitForDisplayed({ reverse: true, timeout: 5000 });
    await this.command("Complete Java Static Method");
    await this.notice().$("button=Open Java Project").waitForDisplayed({ timeout: 15_000 });
    assert.equal(await this.notice().$("button=String pending()").isExisting(), false);
    const trace = (await readFile(this.tracePath(), "utf8")).trim().split("\n").map(line => JSON.parse(line) as {
      event: string;
      details: { method?: string; params?: { kind?: string }; response?: { result?: { refusal?: { code?: string } } } };
    });
    assert.ok(trace.some(({ event, details }) => event === "refactorkit.daemon.rpc.response" &&
      details.method === "project.context" && details.response?.result?.refusal?.code === "java.context.snapshotStale"),
    "The daemon must reject the old saved snapshot");
    assert.ok(!trace.some(({ event, details }) => event === "refactorkit.daemon.rpc.request" &&
      details.method === "intelligence.query" && details.params?.kind === "completion"),
    "The stale snapshot must never reach the completion query");
    await this.editor.assertBuffer(CONSUMER, DRAFT_CONSUMER);
    await this.editor.assertDirty(CONSUMER, true);
  }

  async synchronizeFromCompletion() {
    await this.notice().$("button=Open Java Project").click();
    const browser = this.app.browser();
    const panel = browser.$('section[aria-label="Java project context"]');
    await panel.waitForDisplayed({ timeout: 10_000 });
    await panel.$("button=Synchronize project").click();
    await browser.waitUntil(async () => (await panel.getText()).includes("maven-effective-v1 · available"),
      { timeout: 45_000, interval: 200 });
    await this.editor.assertBuffer(CONSUMER, DRAFT_CONSUMER);
    await this.editor.assertDirty(CONSUMER, true);
    await this.editor.selectText(CONSUMER, "Runner.pen");
    await browser.keys("ArrowRight");
  }

  async moveCaretAndQueryAgain() {
    await this.editor.selectText(CONSUMER, "Runner.pen");
    await this.app.browser().keys("ArrowLeft");
    await this.notice().waitForExist({ reverse: true, timeout: 5_000 });
    await this.editor.assertBuffer(CONSUMER, DRAFT_CONSUMER);
    await this.editor.selectText(CONSUMER, "Runner.pen");
    await this.app.browser().keys("ArrowRight");
    await this.query();
  }

  async insert() {
    await this.notice().$("button=String pending()").click();
    await this.assertInsertion();
  }

  async showSignature() {
    await this.command("Show Resolved Java Signature");
    await this.app.browser().$('[role="status"][aria-label="Java Signature Help"]').waitForDisplayed({ timeout: 15_000 });
  }

  async assertProposalWithdrawn() {
    await this.notice().waitForExist({ reverse: true, timeout: 5_000 });
    await this.editor.assertBuffer(CONSUMER, DRAFT_CONSUMER);
  }

  async queryAfterSwitch() {
    await this.query();
    assert.equal(await this.app.browser().$('[role="status"][aria-label="Java Signature Help"]').isExisting(), false);
  }

  async dismissWithEscape() {
    await this.assertProposalFocused();
    await this.app.browser().keys("Escape");
    await this.assertProposalWithdrawn();
    await this.app.browser().waitUntil(async () => await this.editor.input(CONSUMER).isFocused(), { timeout: 5000 });
  }

  async insertWithEnter() {
    await this.assertProposalFocused();
    await this.app.browser().keys("Enter");
    await this.assertInsertion();
  }

  private async assertProposalFocused() {
    await this.app.browser().waitUntil(async () => await this.notice().$("button=String pending()").isFocused(),
      { timeout: 5_000 });
  }

  private async assertInsertion() {
    await this.editor.assertBuffer(CONSUMER, DRAFT_CONSUMER.replace("Runner.pen", "Runner.pending"));
    await this.editor.assertDirty(CONSUMER, true);
    await this.assertSavedInputs();
  }

  async undoAndClose() {
    await this.editor.focus(CONSUMER);
    await this.app.browser().keys(["Control", "z"]);
    await this.editor.assertBuffer(CONSUMER, DRAFT_CONSUMER);
    await this.editor.assertDirty(CONSUMER, true);
    await this.editor.discardUsingDisk(CONSUMER, SAVED_CONSUMER);
    await this.editor.tab(RUNNER).click();
    await this.editor.assertBuffer(RUNNER, DRAFT_RUNNER);
    await this.editor.discardUsingDisk(RUNNER, SAVED_RUNNER);
    await this.app.closeNativeWindow();
    await this.app.assertExited();
    await this.assertSavedInputs();
  }

  private async assertSavedInputs() {
    for (const [file, text] of Object.entries(this.inputs))
      assert.equal(await readFile(this.file(file), "utf8"), text, file);
  }

  async dispose() {
    try { await this.app?.dispose(); }
    finally { await this.lease?.dispose(); }
  }
}
