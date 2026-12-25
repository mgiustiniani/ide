import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { NativeEditorSurface } from "./native-editor-surface.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";

const main = "src/main/java/example/Engine.java";
const test = "src/test/java/example/Engine.java";
const i32 = "example.Engine#findExact(int)";
const str = "example.Engine#findExact(java.lang.String)";
const i64 = "example.Engine#findExact(long)";
const inputs = {
  "pom.xml": `<project><modelVersion>4.0.0</modelVersion><groupId>example</groupId><artifactId>scoped-search</artifactId>
  <version>1</version><properties><maven.compiler.release>17</maven.compiler.release></properties>
  <build><plugins><plugin><groupId>org.apache.maven.plugins</groupId><artifactId>maven-compiler-plugin</artifactId>
  <version>3.13.0</version></plugin></plugins></build></project>\n`,
  [main]: "package example;\nclass Engine {\n    /* 😀 */ static int findExact(int value) { return value; }\n    static String findExact(String text) { return text; }\n}\n",
  [test]: "package example;\nclass Engine { static long findExact(long value) { return value; } }\n",
};
const changed = inputs[test].replace("return value;", "return value + 1;");

const gradleBuild = "plugins { id 'java' }\ntasks.withType(JavaCompile).configureEach { options.release = 17 }\n";
const gradleScopes = [
  { module: "app", set: "main", parameter: "int" },
  { module: "app", set: "test", parameter: "short" },
  { module: "tools/app", set: "main", parameter: "long" },
  { module: "tools/app", set: "test", parameter: "byte" },
].map(scope => ({
  ...scope,
  file: `nested/${scope.module}/src/${scope.set}/java/example/Engine.java`,
  label: `:app (nested/${scope.module}) · ${scope.set === "main" ? "Main" : "Test"}`,
  id: `example.Engine#findExact(${scope.parameter})`,
  content: `package example;\r\nclass Engine {\r\n    /* 😀 */ static ${scope.parameter} findExact(${scope.parameter} value) { return value; }\r\n}\r\n`,
}));
const gradleInputs = {
  "nested/settings.gradle": "rootProject.name = 'workspace'\ninclude ':app'\nincludeBuild 'tools'\n",
  "nested/tools/settings.gradle": "rootProject.name = 'tools'\ninclude ':app'\n",
  "nested/app/build.gradle": gradleBuild,
  "nested/tools/app/build.gradle": gradleBuild,
  ...Object.fromEntries(gradleScopes.map(scope => [scope.file, scope.content])),
};

async function configuredPath(name: string) {
  const value = process.env[name];
  assert.ok(value && path.isAbsolute(value), `Set ${name} to an absolute path.`);
  return realpath(value);
}

export class NativeJavaSavedSymbols {
  private lease?: NativeScenarioEnvironmentLease;
  private app?: NativeDesktopApplication;
  private trace = "";
  private application() { assert.ok(this.app); return this.app; }
  private browser() { return this.application().browser(); }
  private dialog() { return this.browser().$('dialog[open]'); }
  private file(relative: string) { assert.ok(this.lease); return path.join(this.lease.paths.workspace, relative); }

  private waitForDialogClosure(timeoutMsg: string) {
    return this.browser().waitUntil(() => this.browser().execute(() => !document.querySelector("dialog[open]")),
      { timeout: 12_000, timeoutMsg });
  }

  private async launch(materials: Record<string, string>) {
    const daemon = await configuredPath("IDE_REAL_REFACTORKIT_DAEMON");
    const jdk = await configuredPath("IDE_JAVA_CONTEXT_TEST_JDK");
    this.lease = await NativeScenarioEnvironmentLease.acquire("REQ-IDE-JAVA-SAVED-SYMBOLS-001");
    for (const [file, text] of Object.entries(materials)) {
      const target = this.file(file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, text, { flag: "wx" });
    }
    this.trace = path.join(this.lease.runnerArtifactPath, "java-project-context-snapshot-trace.jsonl");
    this.app = new NativeDesktopApplication();
    await this.app.launch({ IDE_REFACTORKIT_DAEMON: daemon, IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE: "1",
      IDE_REFACTORKIT_ENGINE: path.join(path.dirname(daemon), "refactorkit"), IDE_ALLOW_REFACTORKIT_ENGINE_OVERRIDE: "1",
      IDE_JAVA_CONTEXT_TRACE: "1", IDE_JAVA_CONTEXT_TRACE_PATH: this.trace });
    await this.app.waitForFileExplorer();
    await this.browser().$('[role="tab"][aria-label="Project"]').click();
    const project = this.browser().$('[aria-label="Java project context"]');
    await project.waitForDisplayed();
    await project.$('input[placeholder="Full JDK directory"]').setValue(jdk);
    return project;
  }

  async open() {
    const project = await this.launch(inputs);
    await project.$("button=Synchronize project").click();
    await this.browser().waitUntil(async () => (await project.getText()).includes("maven-effective-v1 · available"),
      { timeout: 45_000, timeoutMsg: "The Maven compiler context did not synchronize." });
  }

  async openGradle() {
    const executable = await configuredPath("IDE_JAVA_CONTEXT_TEST_GRADLE");
    const project = await this.launch(gradleInputs);
    assert.ok(this.lease);
    const userHome = path.join(this.lease.runnerArtifactPath, "gradle-home");
    await mkdir(userHome);
    await project.$('input[placeholder="Workspace root"]').setValue("nested");
    const settings = project.$(".//details[summary='Gradle settings']");
    await settings.$("summary").click();
    await settings.$('input[placeholder="Absolute Gradle or wrapper executable"]').setValue(executable);
    await settings.$('input[placeholder="Gradle default user home"]').setValue(userHome);
    await project.$("button=Evaluate Gradle project").click();
    await this.browser().waitUntil(async () => (await project.getText()).includes("gradle-effective-v1 · available"),
      { timeout: 110_000, timeoutMsg: "The evaluated Gradle composite did not synchronize." })
      .catch(async error => { throw new Error(await project.getText(), { cause: error }); });
  }

  async searchGradle() {
    await this.openWithShortcut();
    const select = this.dialog().$("select");
    const labels = await select.$$("option").map(option => option.getText());
    assert.deepEqual(labels.toSorted(), gradleScopes.map(scope => scope.label).toSorted());
    for (const scope of gradleScopes) {
      await select.selectByVisibleText(scope.label);
      await this.dialog().$("button=Search").click();
      await this.waitForResult(scope.id);
      assert.ok((await this.row(scope.id).getText()).includes(scope.file));
      for (const other of gradleScopes.filter(other => other !== scope))
        assert.equal(await this.row(other.id).isExisting(), false);
    }
    const last = gradleScopes.at(-1)!;
    await this.row(last.id).click();
    await this.waitForDialogClosure("The Gradle result did not open.");
    await new NativeEditorSurface(this.application()).assertBuffer(last.file, last.content.replaceAll("\r\n", "\n"));
    const column = last.content.split("\r\n")[2].indexOf("findExact") + "findExact".length + 1;
    await this.waitForCursor(column);
    await this.openWithShortcut();
    await this.dialog().$("select").selectByVisibleText(last.label);
    await this.dialog().$("button=Search").click();
    await this.waitForResult(last.id);
  }

  async assertGradleAuthority() {
    const rows = await this.traceRows();
    const queries = rows.filter(row => row.event === "refactorkit.daemon.rpc.request" && row.details?.params?.javaSavedWorkspaceSymbols);
    assert.equal(queries.length, 5);
    const moduleIds = new Map<string, string>();
    for (const [index, query] of queries.entries()) {
      const expected = gradleScopes[Math.min(index, gradleScopes.length - 1)];
      const params = query.details.params;
      const scope = params.javaSavedWorkspaceSymbols;
      assert.equal(scope.providerId, "gradle-effective-v1");
      assert.equal(scope.sourceSetId, expected.set);
      assert.notEqual(scope.moduleId, ":app");
      if (moduleIds.has(expected.module)) assert.equal(scope.moduleId, moduleIds.get(expected.module));
      moduleIds.set(expected.module, scope.moduleId);
      const response = rows.find(row => row.event === "refactorkit.daemon.rpc.response" &&
        row.details?.response?.result?.requestId === params.requestId)?.details.response.result;
      assert.equal(response?.status, "ready");
      assert.equal(response.snapshotHash, params.expectedSnapshotHash);
      assert.equal(response.indexGeneration, params.expectedIndexGeneration);
      assert.equal(response.contextHash, params.javaContext.expectedContextHash);
      const method = response.items.find((item: { id: string }) => item.id === expected.id);
      assert.equal(`nested/${method?.location.path}`, expected.file);
      assert.equal(method.contentSha256, createHash("sha256").update(expected.content).digest("hex"));
    }
    assert.equal(new Set(moduleIds.values()).size, 2);
    assert.equal(rows.filter(row => row.event === "refactorkit.daemon.rpc.request" &&
      row.details?.method === "project.sync").length, 1);
  }

  async closeGradle() {
    const edited = "nested/tools/app/build.gradle";
    const changedBuild = gradleBuild + "// external build edit\n";
    await writeFile(this.file(edited), changedBuild);
    await this.waitForDialogClosure("The search still shows results from the previous Gradle context.");
    for (const [file, text] of Object.entries(gradleInputs))
      assert.equal(await readFile(this.file(file), "utf8"), file === edited ? changedBuild : text);
    const last = gradleScopes.at(-1)!;
    await new NativeEditorSurface(this.application()).assertBuffer(last.file, last.content.replaceAll("\r\n", "\n"));
    await assert.rejects(access(this.file("nested/.refactorkit/transactions")), { code: "ENOENT" });
    await this.application().closeNativeWindow();
  }

  async searchMain() {
    await this.browser().$("button=Commands").click();
    const palette = this.browser().$('[role="dialog"][aria-label="Command palette"]');
    await palette.waitForDisplayed();
    await palette.$('input[aria-label="Search commands"]').setValue("Go to Java Symbol");
    await palette.$('[role="option"][aria-label^="Go to Java Symbol"]').waitForExist();
    await this.browser().keys("Escape");
    await this.openWithShortcut();
    await this.dialog().$("button=Search").click();
  }

  private async openWithShortcut() {
    await this.browser().keys(["Control", "t"]);
    await this.dialog().waitForDisplayed();
    assert.equal(await this.dialog().getComputedLabel(), "Saved Java Symbols");
    await this.dialog().$("input").setValue("example.Engine");
    assert.equal(await this.dialog().$("input").getValue(), "example.Engine");
  }

  private row(id: string) {
    return this.dialog().$(`.//button[.//span[normalize-space(.)="${id}"]]`);
  }

  private async waitForResult(id: string) {
    const alert = this.dialog().$('[role="alert"]');
    await this.browser().waitUntil(async () => await this.row(id).isDisplayed() || await alert.isDisplayed(),
      { timeout: 15_000 }).catch(async error => {
      throw new Error(`Missing ${id}. Dialog contents: ${await this.dialog().getText()}`, { cause: error });
    });
    assert.equal(await alert.isDisplayed(), false, await this.dialog().getText());
  }

  async assertMain() {
    await this.waitForResult(str);
    assert.ok((await this.row(i32).getText()).includes(main));
    assert.equal(await this.row(i64).isExisting(), false);
    if (this.lease && process.env.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND !== "wayland") {
      await this.browser().saveScreenshot(path.join(this.lease.runnerArtifactPath, "saved-java-symbols.png"));
    }
    await this.row(i32).click();
    await this.waitForDialogClosure("The search remained open after revealing the declaration.");
    await new NativeEditorSurface(this.application()).assertBuffer(main, inputs[main]);
    const column = inputs[main].split("\n")[2].indexOf("findExact") + "findExact".length + 1;
    await this.waitForCursor(column);
  }

  private async waitForCursor(column: number) {
    await this.browser().waitUntil(() => this.browser().execute(expected =>
      document.querySelector('[data-testid="editor-cursor-position"]')?.textContent?.trim() === expected,
    `Ln 3, Col ${column}`), {
      timeout: 5_000, timeoutMsg: "The editor did not select the declaration at its UTF-16 position.",
    });
  }

  async searchTest() {
    await this.browser().$('button[title^="Search commands, files"]').click();
    const everywhere = this.browser().$('[aria-label="Search Everywhere"]');
    await everywhere.$('input[role="combobox"]').setValue("example.Engine");
    await everywhere.$("button=Search Saved Java Symbols").click();
    await this.dialog().waitForDisplayed();
    assert.equal(await this.dialog().$("input").getValue(), "example.Engine");
    const select = this.dialog().$("select");
    const labels = await select.$$("option").map(option => option.getText());
    const label = labels.find(option => option.endsWith(" · Test"));
    assert.ok(label, "No qualified test source set was offered.");
    await select.selectByVisibleText(label);
    await this.dialog().$("button=Search").click();
  }

  async assertTestStale() {
    await this.waitForResult(i64);
    assert.ok((await this.row(i64).getText()).includes(test));
    assert.equal(await this.row(i32).isExisting(), false);
    await writeFile(this.file(test), changed);
    await this.waitForDialogClosure("The search still shows results from the previous Java project context.");
    await new NativeEditorSurface(this.application()).assertBuffer(main, inputs[main]);
  }

  async close() {
    for (const [file, text] of Object.entries(inputs))
      assert.equal(await readFile(this.file(file), "utf8"), file === test ? changed : text);
    await assert.rejects(access(this.file(".refactorkit/transactions")), { code: "ENOENT" });
    const rows = await this.traceRows();
    const requests = rows.filter(row => row.event === "refactorkit.daemon.rpc.request" && row.details?.params?.javaSavedWorkspaceSymbols);
    assert.deepEqual(requests.map(row => row.details.params.javaSavedWorkspaceSymbols.sourceSetId), ["main", "test"]);
    const responses = rows.filter(row => row.event === "refactorkit.daemon.rpc.response" && row.details?.method === "intelligence.query");
    assert.deepEqual(responses.map(row => row.details.response.result?.items?.length), [3, 2]);
    for (const [index, response] of responses.entries()) {
      const request = requests[index].details.params;
      const result = response.details.response.result;
      assert.equal(result.status, "ready");
      assert.equal(result.requestId, request.requestId);
      assert.equal(result.snapshotHash, request.expectedSnapshotHash);
      assert.equal(result.indexGeneration, request.expectedIndexGeneration);
    }
    assert.ok(rows.some(row => row.event === "project.context.watch.change" && row.details?.change === "source"));
    await this.application().closeNativeWindow();
  }

  private async traceRows() {
    return (await readFile(this.trace, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  }

  async dispose() {
    try { await this.app?.dispose(); } finally { await this.lease?.dispose(); }
  }
}
