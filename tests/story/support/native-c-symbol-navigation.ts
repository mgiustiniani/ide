import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { NativeEditorSurface, textKeySequence } from "./native-editor-surface.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";
import { pasteNativeText } from "./native-text-input.js";

export const C_SYMBOL_REQUIREMENT = "REQ-IDE-C-SYMBOL-NAVIGATION-001";
const FIRST = "static int square(int x) { return x * x; }\nint first(void) { return square(3); }\n";
const SECOND = "static int square(int x) { return x + x; }\nstatic int unused_local(void) { return 7; }\nint second(void) { return square(4); }\n";
const SHARED_HEADER = "int exported(int value);\n";

interface CSymbolFixtureOptions {
  withCursor?: boolean;
  openFirst?: boolean;
  withoutTypeScriptDiagnostics?: boolean;
  extraSources?: Readonly<Record<string, string>>;
}

async function executable(name: string) {
  const raw = process.env[name];
  assert.ok(raw && path.isAbsolute(raw), `The real C fixture needs ${name}.`);
  return realpath(raw);
}

export class NativeCSymbolNavigation {
  #lease?: NativeScenarioEnvironmentLease;
  #app?: NativeDesktopApplication;
  #database = "";
  #workingDirectory = "";
  #clang = "";
  #observer = "";
  #traceDirectory = "";
  #searchDaemon?: number;
  #first = FIRST;
  #second = SECOND;
  #sharedHeader = false;
  #extraSources: Readonly<Record<string, string>> = {};

  app() { assert.ok(this.#app); return this.#app; }
  browser() { return this.app().browser(); }
  private panel() { return this.browser().$('section[aria-label="Saved C symbols"]'); }
  editor() { return new NativeEditorSurface(this.app()); }
  source(file: string) { return path.join(this.#workingDirectory, file); }
  original(file: "first.c" | "second.c") { return file === "first.c" ? this.#first : this.#second; }
  private searchInput() { return this.input("C symbol name"); }
  private searchButton() { return this.panel().$("button=Search C symbols"); }
  private toolchainApproval() { return this.panel().$('input[type="checkbox"]'); }

  async prepare({
    withCursor = false,
    openFirst = withCursor,
    withoutTypeScriptDiagnostics = false,
    extraSources = {},
  }: CSymbolFixtureOptions = {}) {
    if (withCursor) {
      this.#sharedHeader = true;
      this.#first += '#include "shared.h"\nint bridge(void) { return exported(5); }\n';
      this.#second += '#include "shared.h"\nint exported(int value) { return value + 1; }\n';
    }
    this.#lease = await NativeScenarioEnvironmentLease.acquire(C_SYMBOL_REQUIREMENT);
    this.#workingDirectory = this.#lease.paths.workspace;
    this.#extraSources = extraSources;
    const daemon = await executable("IDE_REAL_REFACTORKIT_DAEMON");
    this.#clang = await executable("IDE_REAL_C_CLANG");
    const clangd = await executable("IDE_REAL_C_CLANGD");
    const formatter = await executable("IDE_REAL_C_CLANG_FORMAT");
    const runtime = path.join(this.#lease.paths.home, ".local", "share", "refactorkit");
    await cp(path.dirname(path.dirname(daemon)), runtime, { recursive: true });
    await this.observeDaemon(runtime, withoutTypeScriptDiagnostics);
    await writeFile(this.source("first.c"), this.#first, { flag: "wx" });
    await writeFile(this.source("second.c"), this.#second, { flag: "wx" });
    if (this.#sharedHeader) await writeFile(this.source("shared.h"), SHARED_HEADER, { flag: "wx" });
    for (const [file, content] of Object.entries(extraSources)) {
      await writeFile(this.source(file), content, { flag: "wx" });
    }
    await this.writeDatabase(false);
    await this.#lease.assertConfiguredPathsConfined();
    this.#app = new NativeDesktopApplication();
    await this.app().launch({
      IDE_REFACTORKIT_DAEMON: this.#observer,
      IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE: "1",
      IDE_REFACTORKIT_ENGINE: path.join(runtime, "bin", "refactorkit"),
      IDE_ALLOW_REFACTORKIT_ENGINE_OVERRIDE: "1",
    });
    await this.app().waitForFileExplorer();
    if (openFirst) await this.editor().open("first.c", this.#first);
    await this.browser().$('nav[aria-label="Primary activity"] [role="tab"][aria-label="Search"]').click();
    await this.browser().$("button=C symbols").waitForDisplayed({ timeout: 30_000 });
    await this.browser().$("button=C symbols").click();
    await this.panel().waitForDisplayed({ timeout: 10_000 });
    for (const [label, value] of [["Clang executable path", this.#clang], ["clangd executable path", clangd], ["clang-format executable path", formatter]] as const) {
      await pasteNativeText(this.app(), this.input(label), value);
    }
    await pasteNativeText(this.app(), this.searchInput(), "square");
    assert.equal(await this.searchButton().isEnabled(), false);
    await this.toolchainApproval().click();
    await this.searchButton().waitForEnabled({ timeout: 5_000 });
  }

  private async observeDaemon(runtime: string, withoutTypeScriptDiagnostics: boolean) {
    const bin = path.join(runtime, "bin");
    this.#observer = path.join(bin, "observe-c-query-daemon");
    this.#traceDirectory = path.join(bin, "c-query-trace");
    if (Object.keys(this.#extraSources).length > 0) {
      assert.ok(this.#lease);
      const evidence = await mkdtemp(path.join(this.#lease.runnerArtifactPath, "mixed-language-wire-"));
      await symlink(evidence, this.#traceDirectory, "dir");
    } else {
      await mkdir(this.#traceDirectory);
    }
    if (withoutTypeScriptDiagnostics) {
      assert.ok(this.#lease);
      await symlink(await realpath(process.execPath), path.join(bin, "catalog-fixture-node"));
      await symlink(this.#lease.runnerArtifactPath, path.join(bin, "catalog-evidence"), "dir");
      await writeFile(path.join(bin, "omit-typescript-diagnostics.mjs"), `import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const response = JSON.parse(line);
  const capabilityResult = response.result;
  if (capabilityResult?.apiVersion === "0.2" && Array.isArray(capabilityResult.methods)) {
    const methods = capabilityResult.methods.filter(({ name }) => name !== "diagnostics.v2");
    if (methods.length === capabilityResult.methods.length) throw new Error("Missing diagnostics control");
    capabilityResult.methods = methods;
    appendFileSync(join(process.argv[2], "advertised-catalog.jsonl"), JSON.stringify(methods) + "\\n");
    process.stdout.write(JSON.stringify(response) + "\\n");
  } else {
    process.stdout.write(line + "\\n");
  }
}
`, { flag: "wx" });
    }
    await writeFile(this.#observer, `#!/bin/sh
set -eu
bin=$(dirname "$0")
tee "$bin/c-query-trace/$$.ndjson" | "$bin/refactorkit-daemon" "$@"${withoutTypeScriptDiagnostics
    ? ' | "$bin/catalog-fixture-node" "$bin/omit-typescript-diagnostics.mjs" "$bin/catalog-evidence"'
    : ""}${Object.keys(this.#extraSources).length ? ' | tee "$bin/c-query-trace/$$.responses.ndjson"' : ""}
`, { mode: 0o700, flag: "wx" });
  }

  async placeCursor(file: string, offset: number) {
    await this.editor().focus(file);
    await this.browser().keys(["Control", "Home"]);
    try {
      await this.browser().performActions([{
        type: "key", id: "c-source-caret", actions: textKeySequence("\uE014".repeat(offset)),
      }]);
    } finally { await this.browser().releaseActions(); }
  }

  async localDefinitionAtCursor() {
    await this.browser().$('nav[aria-label="Primary activity"] [role="tab"][aria-label="Files"]').click();
    if (await this.editor().tab("first.c").getAttribute("aria-selected") !== "true") {
      await this.editor().open("first.c", this.#first);
    }
    await this.placeCursor("first.c", this.#first.indexOf("square(3)"));
    await this.browser().keys("F12");
  }

  async emptyLineDefinitionAtCursor() {
    await this.browser().$('nav[aria-label="Primary activity"] [role="tab"][aria-label="Files"]').click();
    await this.placeCursor("first.c", this.#first.length);
    await this.browser().keys("F12");
  }

  async assertCursorRefused() {
    await this.panel().waitForDisplayed({ timeout: 45_000 });
    const alert = this.panel().$('[role="alert"]');
    await alert.waitForDisplayed({ timeout: 10_000 });
    assert.match(await alert.getText(), /no unique captured C declaration at the cursor/i);
    assert.equal(await this.editor().tab("first.c").getAttribute("aria-selected"), "true");
    await this.assertLocation("first.c", this.#first, "Ln 5, Col 1");
    await this.assertDisk();
  }

  closeAfterRefusal() { return this.app().closeNativeWindow(); }

  assertLocalDefinition() { return this.assertLocation("first.c", this.#first, "Ln 1, Col 12"); }

  async externalDefinitionAtCursor() {
    await this.placeCursor("first.c", this.#first.indexOf("exported(5)"));
    await this.browser().keys("F12");
  }

  assertExternalDefinition() { return this.assertLocation("second.c", this.#second, "Ln 5, Col 5"); }

  async localReferencesAtCursor() {
    await this.placeCursor("second.c", this.#second.indexOf("square"));
    await this.browser().keys(["Shift", "F12"]);
  }

  async referencesFromLocalCall() {
    await this.browser().$('nav[aria-label="Primary activity"] [role="tab"][aria-label="Files"]').click();
    await this.editor().open("second.c", this.#second);
    await this.placeCursor("second.c", this.#second.indexOf("square(4)"));
    await this.browser().keys(["Shift", "F12"]);
  }

  private familyDefinition() {
    return this.panel().$('button[aria-label="Open C definition second.c:1:12"]');
  }

  async assertConcurrentFamily() {
    await this.panel().waitForDisplayed({ timeout: 45_000 });
    await this.familyDefinition().waitForDisplayed({ timeout: 45_000 });
    const references = await this.panel().$$('button[aria-label^="Open C reference"]').getElements();
    assert.deepEqual(await references.map(button => button.getAttribute("aria-label")),
      ["Open C reference second.c:3:27"]);
    const traces = await this.daemonRequestTraces();
    const pairs = traces.flatMap(({ requests }) => requests.slice(1).flatMap((second, index) => {
      const first = requests[index];
      return first.params?.parallelCSavedPosition === true && second.params?.parallelCSavedPosition === true
        ? [[first, second]] : [];
    }));
    assert.ok(pairs.length > 0, "One daemon must receive adjacent opted-in cursor requests");
    const [referencesQuery, definitionQuery] = pairs.at(-1)!;
    assert.equal(referencesQuery.method, "intelligence.query");
    assert.equal(definitionQuery.method, "intelligence.query");
    assert.equal(referencesQuery.params?.kind, "references");
    assert.equal(definitionQuery.params?.kind, "definition");
    assert.notEqual(referencesQuery.id, definitionQuery.id);
    assert.notEqual(referencesQuery.params?.requestId, definitionQuery.params?.requestId);
    const { expectedSnapshotHash, expectedIndexGeneration, cSavedPosition, path, position } = referencesQuery.params!;
    assert.equal(path, "second.c");
    assert.match(String(expectedSnapshotHash), /^[a-f0-9]{64}$/u);
    assert.ok(typeof expectedIndexGeneration === "number" && expectedIndexGeneration > 0);
    assert.deepEqual(cSavedPosition, { expectedSourceSha256: createHash("sha256").update(this.#second).digest("hex") });
    assert.deepEqual(
      { expectedSnapshotHash, expectedIndexGeneration, cSavedPosition, path, position },
      Object.fromEntries(["expectedSnapshotHash", "expectedIndexGeneration", "cSavedPosition", "path", "position"]
        .map(key => [key, definitionQuery.params?.[key]])),
    );
    await this.assertLocation("second.c", this.#second, "Ln 3, Col 27");
  }

  async openFamilyDefinition() {
    await this.familyDefinition().click();
    await this.assertLocation("second.c", this.#second, "Ln 1, Col 12");
    await this.assertDisk();
  }

  async changeFamilyCompilationDatabase() {
    await this.panel().waitForDisplayed({ timeout: 45_000 });
    await this.familyDefinition().waitForDisplayed({ timeout: 45_000 });
    await this.writeDatabase(true);
    await this.familyDefinition().click();
    await this.assertStale();
    await this.assertLocation("second.c", this.#second, "Ln 3, Col 27");
  }

  async openCursorReference() {
    await this.panel().waitForDisplayed({ timeout: 45_000 });
    const reference = this.panel().$('button[aria-label="Open C reference second.c:3:27"]');
    await reference.waitForDisplayed({ timeout: 45_000 });
    const referenceButtons = await this.panel().$$('button[aria-label^="Open C reference"]').getElements();
    assert.equal(referenceButtons.length, 1, "The same-named static function in first.c does not contribute references");
    await reference.click();
    await this.assertLocation("second.c", this.#second, "Ln 3, Col 27");
  }

  async changeCursorCompilationDatabase() {
    await this.writeDatabase(true);
    await this.panel().$('button[aria-label="Open C reference second.c:3:27"]').click();
  }

  private input(label: string) { return this.panel().$(`.//label[normalize-space(.)="${label}"]/input`); }

  writeDatabase(changed: boolean) {
    const entries = [["first.c", "c11"], ["second.c", "c17"]].map(([file, standard]) => ({
      directory: this.#workingDirectory, file,
      arguments: [this.#clang, `-std=${standard}`, ...(changed ? ["-DVERIFY_NEW_CAPTURE=1"] : []), "-c", file],
    }));
    this.#database = JSON.stringify(entries);
    return writeFile(this.source("compile_commands.json"), this.#database);
  }

  async search(name: string) {
    await pasteNativeText(this.app(), this.searchInput(), name);
    await this.searchButton().waitForEnabled({ timeout: 5_000 });
    await this.searchButton().click();
    await this.definition(name, name === "square" ? "first.c" : "second.c").waitForDisplayed({ timeout: 45_000 });
  }

  private definition(name: string, tu: string) {
    return this.panel().$(`button[aria-label="Open definition of ${name} in ${tu}"]`);
  }

  private references(name: string, tu: string) {
    return this.panel().$(`button[aria-label="Find references to ${name} in ${tu}"]`);
  }

  private async daemonProcesses() {
    const traces = await this.daemonRequestTraces();
    const matches = await Promise.all(traces.map(async ({ pid, requests }) => {
      const command = await readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "");
      if (!command.split("\0").includes(this.#observer)) return undefined;
      return requests.some(({ method, params }) => method === "c.preview" || method === "patch.rollback" ||
        ((method.startsWith("symbol.") || method === "intelligence.query") && params?.languageId === "c"))
        ? pid : undefined;
    }));
    return matches.filter((pid): pid is number => pid !== undefined);
  }

  async daemonRequestTraces() {
    const files = (await readdir(this.#traceDirectory)).filter(file => /^\d+\.ndjson$/.test(file));
    return Promise.all(files.map(async (file) => {
      const trace = await readFile(path.join(this.#traceDirectory, file), "utf8");
      const requests = trace.split("\n").slice(0, -1).map(line => JSON.parse(line) as {
        id?: number;
        method: string;
        params?: Record<string, unknown>;
      });
      return { pid: Number.parseInt(file, 10), requests };
    }));
  }

  private async assertDaemonRetired() {
    await this.browser().waitUntil(async () => (await this.daemonProcesses()).length === 0, {
      timeout: 10_000, timeoutMsg: "The C query daemon remained alive after authority was retired",
    });
  }

  async assertDisambiguated() {
    await this.definition("square", "second.c").waitForDisplayed({ timeout: 10_000 });
    const daemons = await this.daemonProcesses();
    assert.equal(daemons.length, 1, "The approved C search retains one real RefactorKit daemon");
    [this.#searchDaemon] = daemons;
    assert.equal((await this.panel().$$('button[aria-label^="Open definition of square in "]').getElements()).length, 2);
  }

  async assertDisambiguatedWithoutTypeScriptDiagnostics() {
    await this.assertDisambiguated();
    assert.ok(this.#lease);
    const catalogLog = await readFile(path.join(this.#lease.runnerArtifactPath, "advertised-catalog.jsonl"), "utf8");
    const catalogs = catalogLog.trim().split("\n").map(line => JSON.parse(line) as Array<{
      name: string;
      features?: Record<string, boolean>;
    }>);
    for (const methods of catalogs) {
      assert.equal(methods.some(({ name }) => name === "diagnostics.v2"), false);
      assert.ok(methods.some(method =>
        method.name === "symbol.search" && method.features?.cCapturedDeclarations === true));
    }
    await this.assertDisk();
  }

  async openLocations() {
    await this.definition("square", "first.c").click();
    await this.assertLocation("first.c", FIRST, "Ln 1, Col 12");
    await this.references("square", "second.c").click();
    const item = this.panel().$('button[aria-label="Open C reference second.c:3:27"]');
    await item.waitForDisplayed({ timeout: 45_000 });
    assert.equal((await this.panel().$$('button[aria-label^="Open C reference"]').getElements()).length, 1);
    await item.click();
    await this.assertLocation("second.c", SECOND, "Ln 3, Col 27");
  }

  private async assertLocation(file: string, content: string, cursor: string) {
    await this.editor().tab(file).waitForDisplayed({ timeout: 45_000 });
    await this.browser().waitUntil(async () =>
      (await this.browser().$('[data-testid="editor-cursor-position"]').getText()).trim() === cursor,
      { timeout: 40_000, timeoutMsg: `The compiler location in ${file} did not reach the editor` });
    await this.editor().assertBuffer(file, content);
  }

  async findUnused() {
    await this.search("unused_local");
    await this.references("unused_local", "second.c").click();
  }

  async assertUnverifiedEmpty() {
    await this.panel().$("p=No references returned. Completeness is unverified.").waitForDisplayed({ timeout: 45_000 });
    assert.equal((await this.panel().$$('button[aria-label^="Open C reference"]').getElements()).length, 0);
    assert.deepEqual(await this.daemonProcesses(), [this.#searchDaemon], "Definition and references reuse the approved daemon");
  }

  async changeDatabase() {
    await this.search("square");
    await this.writeDatabase(true);
    await this.definition("square", "first.c").click();
  }

  async assertStale() {
    const message = this.panel().$('[role="alert"]');
    await message.waitForDisplayed({ timeout: 45_000 });
    assert.match(await message.getText(), /saved C project changed/i);
    assert.equal(await this.editor().tab("second.c").getAttribute("aria-selected"), "true");
    await this.assertDisk();
    await this.assertDaemonRetired();
  }

  async withdrawAndAssert() {
    const daemons = await this.daemonProcesses();
    assert.equal(daemons.length, 1);
    assert.notEqual(daemons[0], this.#searchDaemon, "The stale query retired the earlier daemon");
    this.#searchDaemon = daemons[0];
    await this.toolchainApproval().click();
    await this.assertDaemonRetired();
    assert.equal(await this.searchButton().isEnabled(), false);
  }

  async reapprove() {
    await this.toolchainApproval().click();
    await this.search("square");
    const daemons = await this.daemonProcesses();
    assert.equal(daemons.length, 1);
    assert.notEqual(daemons[0], this.#searchDaemon, "Renewed approval starts a new daemon");
  }

  async approveAfterSwitchingSearchLanguage() {
    await this.browser().$('nav[aria-label="Primary activity"] [role="tab"][aria-label="Search"]').click();
    await this.browser().$("button=C symbols").click();
    const approval = this.toolchainApproval();
    await approval.waitForDisplayed({ timeout: 10_000 });
    if (!(await approval.isSelected())) await approval.click();
    await this.searchButton().waitForEnabled({ timeout: 5_000 });
  }

  async editDraft() {
    const digit = this.#second.indexOf("square(4)") + "square(".length;
    const draft = this.#second.slice(0, digit) + "9" + this.#second.slice(digit + 1);
    await this.editor().replaceCharacter("second.c", digit, "9", draft);
  }

  async assertUnsavedRefusal() {
    await this.panel().$("p=Save open C sources, headers and the compilation database before searching.").waitForDisplayed({ timeout: 10_000 });
    assert.equal(await this.searchButton().isEnabled(), false);
    await this.assertDisk();
  }

  async close() {
    await this.editor().focus("second.c");
    await this.browser().keys(["Control", "z"]);
    await this.editor().assertBuffer("second.c", this.#second);
    await this.searchButton().waitForEnabled({ timeout: 10_000 });
    await this.app().closeNativeWindow();
  }

  async assertClosed(journalExpected = false) {
    await this.app().assertExited();
    assert.deepEqual(await this.daemonProcesses(), []);
    await this.#lease?.assertConfiguredPathsConfined();
    await this.assertDisk();
    assert.deepEqual((await readdir(this.#workingDirectory)).sort(),
      [".ide", ...(journalExpected ? [".refactorkit"] : []),
        "compile_commands.json", "first.c", "second.c", ...(this.#sharedHeader ? ["shared.h"] : []),
        ...Object.keys(this.#extraSources)].sort());
  }

  async assertDisk() {
    const sources = { "first.c": this.#first, "second.c": this.#second,
      "compile_commands.json": this.#database, ...this.#extraSources };
    for (const [file, content] of Object.entries(sources)) {
      assert.equal(await readFile(this.source(file), "utf8"), content);
    }
    if (this.#sharedHeader) assert.equal(await readFile(this.source("shared.h"), "utf8"), SHARED_HEADER);
  }

  diagnostics() { return this.#app?.redactedDiagnostics([this.#first, this.#second]); }

  async dispose() {
    try { await this.#app?.dispose(); } finally { await this.#lease?.dispose(); }
  }
}
