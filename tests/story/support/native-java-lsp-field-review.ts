import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, lstat, mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { NativeEditorSurface } from "./native-editor-surface.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";
import { pasteNativeText } from "./native-text-input.js";

const requirement = "REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001";
const project = "maven";
const sourceRoot = "maven/src/main/java/com/acme";
const counter = `${sourceRoot}/Counter.java`;
const reader = `${sourceRoot}/Reader.java`;
const mutable = `${sourceRoot}/AttemptCounter.java`;
const worker = `${sourceRoot}/Worker.java`;
const oversizedPeer = `${sourceRoot}/WireBudgetPeer.java`;
const sources = {
  [counter]: "package com.acme;\npublic class Counter {\n    public final int count = 7;\n}\n",
  [reader]: "package com.acme;\npublic class Reader {\n    public int read(Counter source) { return source.count; }\n}\n",
  [mutable]: "package com.acme;\npublic class AttemptCounter {\n    private int count = 1;\n    public long value() { return count; }\n}\n",
  [worker]: "package com.acme;\npublic class Worker {\n    public String execute(String value) { return helper(value); }\n    private final String helper(String value) { return value; }\n}\n",
};
const pom = "<project><modelVersion>4.0.0</modelVersion><groupId>com.acme</groupId><artifactId>members</artifactId><version>1</version><properties><maven.compiler.release>8</maven.compiler.release></properties></project>\n";
const widen = "Review Java Field Widening in Editor";
const encapsulate = "Review Java Field Encapsulation in Editor";
const visibility = "Review Java Visibility Change";

async function configuredPath(name: string) {
  const value = process.env[name];
  assert.ok(value && path.isAbsolute(value), `Set ${name} to an absolute path.`);
  return realpath(value);
}

export class NativeJavaLspFieldReview {
  #lease?: NativeScenarioEnvironmentLease;
  #app?: NativeDesktopApplication;
  #editor?: NativeEditorSurface;
  #jdk = "";
  #savedPom = pom;
  #usesJdtLs = false;
  #recoveredLanguageImportContext = false;
  #drafts = new Map<string, string>();
  #postimages = new Map<string, string>();
  #unresolvedReaderRefused = false;
  #wireBudget?: { source: string; projectLaunches: string };

  async open(includeOversizedPeer = false) {
    const daemon = await configuredPath("IDE_REAL_REFACTORKIT_DAEMON");
    const provider = await configuredPath("IDE_REFACTORKIT_LSP");
    this.#jdk = await configuredPath("IDE_JAVA_CONTEXT_TEST_JDK");
    const repository = await configuredPath("IDE_JAVA_CONTEXT_MAVEN_REPOSITORY");
    const lease = await NativeScenarioEnvironmentLease.acquire(requirement);
    this.#lease = lease;
    await mkdir(this.file(sourceRoot), { recursive: true });
    for (const [file, text] of Object.entries({ ...sources, [`${project}/pom.xml`]: pom }))
      await writeFile(this.file(file), text);
    const lsp = includeOversizedPeer ? await this.prepareWireBudgetFixture(provider) : provider;
    const app = new NativeDesktopApplication();
    this.#app = app;
    this.#editor = new NativeEditorSurface(app);
    await app.launch({
      ...((includeOversizedPeer || process.env.IDE_JAVA_CONTEXT_TRACE === "1") && {
        IDE_JAVA_CONTEXT_TRACE: "1",
        IDE_JAVA_CONTEXT_TRACE_PATH: path.join(lease.runnerArtifactPath, "java-project-context-snapshot-trace.jsonl"),
      }),
      IDE_REFACTORKIT_DAEMON: daemon,
      IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE: "1",
      IDE_REFACTORKIT_ENGINE: path.join(path.dirname(daemon), "refactorkit"),
      IDE_ALLOW_REFACTORKIT_ENGINE_OVERRIDE: "1",
      IDE_REFACTORKIT_LSP: lsp,
      IDE_ALLOW_REFACTORKIT_LSP_OVERRIDE: "1",
    });
    assert.equal(await app.environmentValue("IDE_REFACTORKIT_LSP"), lsp);
    await app.waitForFileExplorer();
    await this.browser().$('[role="tab"][aria-label="Project"]').click();
    const panel = this.browser().$('section[aria-label="Java project context"]');
    await panel.waitForDisplayed({ timeout: 10_000 });
    await pasteNativeText(app, panel.$('input[placeholder="Workspace root"]'), project);
    await pasteNativeText(app, panel.$('input[placeholder="Full JDK directory"]'), this.#jdk);
    const settings = panel.$(".//details[summary='Maven settings']");
    if ((await settings.getAttribute("open")) === null) await settings.$("summary").click();
    await pasteNativeText(app, panel.$('input[placeholder="Engine default local repository"]'), repository);
    await panel.$("button=Synchronize project").click();
    await this.waitForProjectContext(panel);
    await this.browser().$('[role="tab"][aria-label="Files"]').click();
    const collapse = this.browser().$('button[aria-label="Collapse bottom panel"]');
    if (await collapse.isDisplayed()) await collapse.click();
    for (const directory of [project, `${project}/src`, `${project}/src/main`, `${project}/src/main/java`, sourceRoot])
      await this.editor().activateTreeItem(directory, "aria-expanded");
    for (const [file, source] of Object.entries(sources)) {
      await this.editor().open(file, source);
      const draft = source.replace("package com.acme;\n", "package com.acme;\n// unsaved draft 😀\n");
      this.#drafts.set(file, draft);
      await this.editor().replace(file, draft, true, { revealStart: true });
    }
    if (process.env.IDE_JDTLS_HOME) await this.synchronizeAfterLanguageImport();
  }

  private async prepareWireBudgetFixture(provider: string) {
    const text = `package com.acme;\nclass WireBudgetPeer {}\n/*\n${(`"`.repeat(750) + "\n").repeat(720)}*/\n`;
    assert.ok(Buffer.byteLength(text) < 1024 * 1024);
    assert.ok(Buffer.byteLength(JSON.stringify(text)) > 1024 * 1024);
    await writeFile(this.file(oversizedPeer), text);
    const lease = this.#lease!;
    const log = path.join(lease.paths.root, "project-lsp-launches");
    const wrapper = path.join(lease.paths.root, "refactorkit-lsp");
    const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
    await writeFile(log, "");
    await writeFile(wrapper, [
      "#!/bin/sh",
      `if [ "$PWD" = ${quote(this.file(project))} ]; then printf '%s\\n' "$$" >> ${quote(log)}; fi`,
      `exec ${quote(provider)} "$@"`,
      "",
    ].join("\n"), { mode: 0o700 });
    this.#wireBudget = { source: text, projectLaunches: log };
    return wrapper;
  }

  async refuseOversizedPeerAndRetry() {
    const fixture = this.#wireBudget;
    assert.ok(fixture);
    const trace = path.join(this.#lease!.runnerArtifactPath, "java-project-context-snapshot-trace.jsonl");
    const originalTraceLength = (await readFile(trace)).lastIndexOf(10) + 1;
    const navigationTrace = async () => (await readFile(trace)).subarray(originalTraceLength)
      .toString("utf8").split("\n").slice(0, -1).filter(Boolean).map(line => JSON.parse(line));
    await this.editor().open(oversizedPeer, undefined);
    await this.editor().assertDirty(oversizedPeer, false);
    await this.editor().tab(reader).click();
    await this.editor().selectText(reader, "count");
    await this.browser().keys("ArrowLeft");
    await this.browser().keys("F12");
    await this.browser().waitUntil(async () => (await navigationTrace()).some(row =>
      row.event === "navigation.provider.rpcFailure" && row.details?.errorKind === "request-too-large"),
    { timeout: 20_000, timeoutMsg: "Java navigation did not report the local wire size refusal." });
    assert.ok(!(await navigationTrace()).some(row => row.event === "project.context.reset"));
    const dialog = await this.review(counter, "count", encapsulate);
    const before = await readFile(fixture.projectLaunches, "utf8");
    await dialog.$("button=Preview changes").click();
    const refusal = dialog.$('[role="alert"]');
    await refusal.waitForDisplayed({ timeout: 55_000 });
    const message = await refusal.getText();
    const after = await readFile(fixture.projectLaunches, "utf8");
    assert.equal(after, before, `The oversized draft started a project LSP process. Refusal: ${message}`);
    assert.match(message, /WireBudgetPeer\.java exceeds the 1 MiB RefactorKit LSP limit after JSON encoding/u);
    assert.equal(await dialog.$("button=Apply to editor buffers").isExisting(), false);
    await dialog.$("button=Cancel").click();
    await dialog.waitForExist({ reverse: true, timeout: 10_000 });
    for (const [file, draft] of this.#drafts) {
      await this.editor().tab(file).click();
      await this.editor().assertBuffer(file, draft);
      await this.editor().assertDirty(file, true);
    }
    await this.assertSaved();
    const tab = this.editor().tab(oversizedPeer);
    await tab.$(`button[aria-label="Close ${oversizedPeer}"]`).click();
    await tab.waitForExist({ reverse: true, timeout: 10_000 });
    await this.encapsulateField();
    const retry = await readFile(fixture.projectLaunches, "utf8");
    assert.match(retry.slice(after.length), /^\d+\n$/u);
    await writeFile(path.join(this.#lease!.runnerArtifactPath, "java-lsp-wire-budget.json"),
      JSON.stringify({
        message, daemonContextPreserved: true, startedLspForRefusal: false,
        retriedWithProvider: true, savedInputsPreserved: true,
      }, null, 2));
  }

  private async synchronizeAfterLanguageImport() {
    assert.equal(await this.#app!.environmentValue("IDE_JDTLS_HOME"), process.env.IDE_JDTLS_HOME);
    await this.waitForJdtLs();
    await this.assertJdtLsOutputDirectories();
    this.#usesJdtLs = true;
    await this.browser().$('[role="tab"][aria-label="Project"]').click();
    const panel = this.browser().$('section[aria-label="Java project context"]');
    if (!(await panel.getText()).includes("maven-effective-v1 · available")) {
      await this.synchronizeFromFieldReviewSearch();
    } else {
      // The import's output directories can appear before the old context is retired.
      // Refresh after observing those directories so the review uses the new snapshot.
      const synchronize = panel.$("button=Synchronize project");
      await synchronize.click();
      await this.waitForProjectContext(panel);
      await synchronize.waitForEnabled({ timeout: 90_000 });
    }
    this.#recoveredLanguageImportContext = true;
    await this.browser().$('[role="tab"][aria-label="Files"]').click();
  }

  private async waitForJdtLs() {
    await this.browser().$('[role="tab"][aria-label="Navigation"]').click();
    const lifecycle = this.browser().$('[role="status"][aria-label="Eclipse JDT LS lifecycle status"]');
    await this.browser().waitUntil(async () => (await lifecycle.getText()).trim().toLowerCase() === "ready",
      { timeout: 60_000, timeoutMsg: "JDT LS did not finish importing the Maven fixture." });
  }

  private async assertJdtLsOutputDirectories() {
    const target = this.file(`${project}/target`);
    const entries = await readdir(target, { recursive: true });
    assert.deepEqual(entries.sort(), ["classes", "test-classes"]);
    for (const entry of entries) assert.ok((await lstat(path.join(target, entry))).isDirectory());
  }

  private async waitForProjectContext(panel: ReturnType<ReturnType<NativeDesktopApplication["browser"]>["$"]>) {
    await this.browser().waitUntil(async () => (await panel.getText()).includes("maven-effective-v1 · available"),
      { timeout: 90_000, timeoutMsg: "The Maven fixture did not synchronize." });
  }

  async recoverFieldReviewAfterProjectChange() {
    const panel = this.browser().$('section[aria-label="Java project context"]');
    await this.browser().$('[role="tab"][aria-label="Project"]').click();
    this.#savedPom = pom + "<!-- External Maven project edit -->\n";
    await writeFile(this.file(`${project}/pom.xml`), this.#savedPom);
    await this.browser().waitUntil(async () =>
      (await panel.getText()).includes("Java project files changed on disk."),
    { timeout: 20_000, timeoutMsg: "A saved POM edit did not retire the synchronized context." });

    await this.synchronizeFromFieldReviewSearch();
    await this.browser().$('[role="tab"][aria-label="Files"]').click();
    for (const [file, draft] of this.#drafts) {
      await this.editor().tab(file).click();
      await this.editor().assertBuffer(file, draft);
      await this.editor().assertDirty(file, true);
    }
    await this.assertSaved();
  }

  private async synchronizeFromFieldReviewSearch() {
    await this.editor().tab(counter).click();
    await this.editor().selectText(counter, "count");
    await this.browser().keys("ArrowLeft");
    await this.browser().keys("ArrowRight");
    await this.browser().$("button=Commands").click();
    const palette = this.browser().$('[role="dialog"][aria-label="Command palette"]');
    await pasteNativeText(this.#app!, palette.$('input[aria-label="Search commands"]'), encapsulate);
    assert.equal(await palette.$(`[role="option"][aria-label^="${encapsulate}"]`).isExisting(), false);
    await palette.$('[role="option"][aria-label^="Synchronize Java Project for Field Encapsulation"]').click();
    await palette.waitForExist({ reverse: true, timeout: 5_000 });
    await this.waitForProjectContext(this.browser().$('section[aria-label="Java project context"]'));
  }

  async refusePublicFieldWidening() {
    const dialog = await this.review(counter, "count", widen);
    await dialog.$("button=Preview changes").click();
    const refusal = dialog.$('[role="alert"]');
    await refusal.waitForDisplayed({ timeout: 55_000 });
    assert.match(await refusal.getText(), /Only a private field is supported/u);
    assert.equal(await dialog.$("button=Apply to editor buffers").isExisting(), false);
    await dialog.$("button=Cancel").click();
    await this.editor().assertBuffer(counter, this.draft(counter));
    await this.assertSaved();
  }

  async checkKeyboardAndAppearance() {
    const observations = [];
    for (const scheme of ["light", "dark"] as const) {
      await this.browser().$("button=Settings").click();
      const settings = this.browser().$('[aria-labelledby="settings-panel-title"]');
      await settings.$('.//button[@role="tab" and span[normalize-space(.)="Appearance"]]').click();
      const theme = settings.$('select[aria-label="Color theme"]');
      await theme.selectByAttribute("value", scheme);
      assert.equal(await theme.getValue(), scheme);
      await settings.$('button[aria-label="Close settings"]').click();
      await settings.waitForExist({ reverse: true, timeout: 10_000 });

      const dialog = await this.review(counter, "count", encapsulate, true);
      await this.browser().waitUntil(() => this.browser().execute(() =>
        Boolean(document.querySelector('[aria-labelledby="java-lsp-refactoring-title"]')?.contains(document.activeElement))),
      { timeout: 5_000, timeoutMsg: "Opening Java draft review did not focus a dialog control." });
      await this.browser().keys(["Control", "t"]);
      assert.equal(await this.browser().$('[role="tab"][aria-label="Files"]').getAttribute("aria-selected"), "true",
        "A Java navigation shortcut changed the background activity during the modal review.");
      await this.browser().keys("Tab");
      await this.browser().keys("Enter");
      await dialog.$("button=Apply to editor buffers").waitForDisplayed({ timeout: 55_000 });
      const observation = await this.browser().execute(() => {
        const dialog = document.querySelector<HTMLElement>('[aria-labelledby="java-lsp-refactoring-title"]')!;
        const styles = getComputedStyle(dialog);
        const canvas = document.createElement("canvas").getContext("2d")!;
        const color = (value: string) => {
          canvas.fillStyle = value.trim();
          return canvas.fillStyle;
        };
        return {
          modal: dialog.matches(":modal"),
          focusInside: dialog.contains(document.activeElement),
          surface: color(styles.backgroundColor),
          overlay: color(styles.getPropertyValue("--surface-overlay")),
          foreground: color(styles.color),
          primaryText: color(styles.getPropertyValue("--text-primary")),
          codeSurface: color(getComputedStyle(dialog.querySelector("pre")!).backgroundColor),
          editorSurface: color(styles.getPropertyValue("--surface-editor")),
        };
      });
      observations.push({ scheme, ...observation });
      assert.ok(observation.modal && observation.focusInside, JSON.stringify(observation));
      assert.equal(observation.surface, observation.overlay);
      assert.equal(observation.foreground, observation.primaryText);
      assert.equal(observation.codeSurface, observation.editorSurface);
      if (process.env.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND !== "wayland")
        await this.browser().saveScreenshot(path.join(this.#lease!.runnerArtifactPath, `java-lsp-review-${scheme}.png`));
      await this.browser().keys("Escape");
      await dialog.waitForExist({ reverse: true, timeout: 10_000 });
      await this.editor().assertBuffer(counter, this.draft(counter));
    }
    assert.notEqual(observations[0].surface, observations[1].surface);
    await this.browser().keys(["Control", "t"]);
    const intelligence = this.browser().$('[role="tab"][aria-label="Navigation"]');
    await this.browser().waitUntil(async () => await intelligence.getAttribute("aria-selected") === "true",
      { timeout: 5_000, timeoutMsg: "Java navigation did not resume after dismissing the review." });
    await this.browser().$('[role="tab"][aria-label="Files"]').click();
    await writeFile(path.join(this.#lease!.runnerArtifactPath, "java-lsp-review-appearance.json"),
      JSON.stringify({ observations, backgroundShortcutBlocked: true, shortcutRestoredOnClose: true }, null, 2));
    await this.assertSaved();
  }

  async encapsulateField() {
    await this.apply(counter, "count", encapsulate, {
      [counter]: this.draft(counter).replace("public final int count", "private final int count")
        .replace("\n}\n", "\n\n    public int getCount() { return this.count; }\n}\n"),
      [reader]: this.draft(reader).replace("source.count", "source.getCount()"),
    });
  }

  async widenField() {
    await this.apply(mutable, "count", widen,
      { [mutable]: this.draft(mutable).replace("private int count", "private long count") });
  }

  async makePublic() {
    await this.apply(worker, "helper(String", visibility,
      { [worker]: this.draft(worker).replace("private final String helper", "public final String helper") });
  }

  async refuseAndRestoreUnresolvedReader() {
    const correct = this.#postimages.get(reader);
    assert.ok(correct);
    const unresolved = correct.replace("source.getCount()", "source.missingGetter()");
    assert.notEqual(unresolved, correct);
    await this.editor().tab(reader).click();
    await this.editor().replace(reader, unresolved, true, { revealStart: true });

    const dialog = await this.review(worker, "helper(String", visibility);
    await dialog.$("button=Preview changes").click();
    const refusal = dialog.$('[role="alert"]');
    await refusal.waitForDisplayed({ timeout: 55_000 });
    assert.match(await refusal.getText(), /JDT reported unresolved or recovered Java bindings/u);
    assert.equal(await dialog.$("button=Apply to editor buffers").isExisting(), false);
    await this.browser().keys("Escape");
    await dialog.waitForExist({ reverse: true, timeout: 10_000 });
    await this.editor().assertBuffer(worker, this.draft(worker));
    await this.editor().tab(reader).click();
    await this.editor().assertBuffer(reader, unresolved);
    await this.assertSaved();
    await this.editor().replace(reader, correct, true, { revealStart: true });
    this.#unresolvedReaderRefused = true;
  }

  async compileAndClose() {
    assert.equal(this.#postimages.size, Object.keys(sources).length);
    const lease = this.#lease!;
    const copy = path.join(lease.paths.root, "postimages");
    await mkdir(copy);
    const copiedFiles = [];
    for (const [file, text] of this.#postimages) {
      const destination = path.join(copy, path.basename(file));
      await writeFile(destination, text);
      copiedFiles.push(destination);
    }
    await promisify(execFile)(path.join(this.#jdk, "bin", "javac"),
      ["--release", "8", "-d", copy, ...copiedFiles], { timeout: 30_000 });
    await access(path.join(copy, "com/acme/Reader.class"));
    const originals = new Map(Object.entries(sources));
    for (const [file, text] of this.#postimages) {
      const original = originals.get(file);
      assert.ok(original !== undefined, `Missing saved fixture for ${file}`);
      await this.editor().tab(file).click();
      await this.editor().discardUsingDisk(file, original, { expectedBuffer: text });
      await this.editor().assertDirty(file, false);
    }
    await this.assertSaved();
    if (this.#usesJdtLs) await this.waitForJdtLs();
    await this.#app!.closeNativeWindow();
    const close = this.#app!.evidence();
    assert.ok(close.windowClosed && !close.forcedTermination);
    const report = this.#wireBudget
      ? "java-lsp-wire-budget-close.json"
      : this.#unresolvedReaderRefused
        ? "java-lsp-field-composition.json"
        : "java-lsp-field-review.json";
    await writeFile(path.join(lease.runnerArtifactPath, report), JSON.stringify({
      affectedFiles: [...this.#postimages.keys()],
      unresolvedReaderRefused: this.#unresolvedReaderRefused,
      java8PostimagesCompiled: true,
      savedInputsPreserved: true,
      jdtLsReady: this.#usesJdtLs,
      recoveredLanguageImportContext: this.#recoveredLanguageImportContext,
      close,
    }, null, 2));
  }

  async dispose() {
    try {
      await this.#app?.dispose();
    } finally {
      await this.#lease?.dispose();
    }
  }

  private async review(file: string, token: string, label: string, useKeyboard = false) {
    await this.editor().tab(file).click();
    await this.editor().selectText(file, token);
    await this.browser().keys("ArrowLeft");
    await this.browser().keys("ArrowRight");
    await this.browser().$("button=Commands").click();
    const palette = this.browser().$('[role="dialog"][aria-label="Command palette"]');
    await pasteNativeText(this.#app!, palette.$('input[aria-label="Search commands"]'), label);
    const command = palette.$(`[role="option"][aria-label^="${label}"]`);
    try {
      await command.waitForDisplayed({ timeout: 15_000 });
    } catch (error) {
      await this.recordProjectState({ missingPaletteCommand: label }).catch(() => undefined);
      throw error;
    }
    if (useKeyboard) await this.browser().keys("Enter");
    else await command.click();
    const dialog = this.browser().$('[role="dialog"][aria-labelledby="java-lsp-refactoring-title"]');
    await dialog.waitForDisplayed({ timeout: 10_000 });
    return dialog;
  }

  private async apply(file: string, token: string, label: string, expected: Record<string, string>) {
    const dialog = await this.review(file, token, label);
    await dialog.$("button=Preview changes").click();
    const apply = dialog.$("button=Apply to editor buffers");
    await this.browser().waitUntil(async () => {
      const error = dialog.$('[role="alert"]');
      if (await error.isExisting()) throw new Error(await error.getText());
      return await apply.isExisting() && await apply.isEnabled();
    }, { timeout: 55_000, timeoutMsg: `The ${label} proposal was unavailable.` });
    const reviewed = await this.browser().execute(() =>
      Array.from(document.querySelectorAll('[aria-labelledby="java-lsp-refactoring-title"] details'))
        .map(row => ({
          file: row.querySelector("summary")?.textContent,
          before: row.querySelectorAll("pre")[0]?.textContent,
          after: row.querySelectorAll("pre")[1]?.textContent,
        })),
    );
    assert.equal(reviewed.length, Object.keys(expected).length);
    for (const row of reviewed) {
      assert.ok(row.file && Object.hasOwn(expected, row.file));
      assert.equal(row.before, this.draft(row.file));
      assert.equal(row.after, expected[row.file]);
    }
    await this.assertSaved();
    await apply.click();
    await dialog.waitForExist({ reverse: true, timeout: 10_000 });
    for (const [file, postimage] of Object.entries(expected)) {
      await this.editor().tab(file).click();
      await this.editor().assertBuffer(file, postimage);
      await this.editor().assertDirty(file, true);
      this.#postimages.set(file, postimage);
    }
    await this.assertSaved();
  }

  private async assertSaved() {
    for (const [file, text] of Object.entries({ ...sources, [`${project}/pom.xml`]: this.#savedPom }))
      assert.equal(await readFile(this.file(file), "utf8"), text, file);
    if (this.#wireBudget)
      assert.equal(await readFile(this.file(oversizedPeer), "utf8"), this.#wireBudget.source);
    await assert.rejects(access(this.file(`${project}/.refactorkit/transactions`)), { code: "ENOENT" });
    if (this.#usesJdtLs) {
      await this.assertJdtLsOutputDirectories();
      return;
    }
    try {
      await assert.rejects(access(this.file(`${project}/target`)), { code: "ENOENT" });
    } catch (error) {
      await this.recordProjectState({ unexpectedOutput: true });
      throw error;
    }
  }

  private async recordProjectState(details: Record<string, unknown>) {
    const files = await readdir(this.file(project), { recursive: true });
    await writeFile(path.join(this.#lease!.runnerArtifactPath, "java-lsp-field-project-state.jsonl"),
      JSON.stringify({ ...details, files: files.sort() }) + "\n", { flag: "a" });
  }

  private draft(file: string) { return this.#drafts.get(file)!; }
  private editor() { return this.#editor!; }
  private browser() { return this.#app!.browser(); }
  private file(relative: string) { return path.join(this.#lease!.paths.workspace, relative); }
}
