import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import {
  javaEffectiveProjectReference,
  javaGradleCompositeProjectReference,
  NESTED_COMPOSITE_BUILD,
} from "../fixtures/java-effective-project-reference.js";
import { configuredPath, NativeJavaProjectFixture, type BuildTool } from "./native-java-project-fixture.js";

const nestedBuildScript = `${NESTED_COMPOSITE_BUILD}/app/build.gradle`;
const libraryDependency = "  implementation 'ide.composite:library:1.0'\n";

function compositeFixture(): Record<string, string> {
  const inputs = javaGradleCompositeProjectReference(true);
  inputs["included-build/settings.gradle"] += "include 'helper'\nproject(':helper').projectDir = file('../helper')\n";
  inputs["library/build.gradle"] = "dependencies { api project(':helper') }\n";
  inputs["helper/build.gradle"] = "";
  inputs["helper/src/main/java/pkg/Helper.java"] = "package pkg; public final class Helper {}\n";
  return inputs;
}

export class NativeJavaModuleRelationshipsSession {
  private readonly fixture: NativeJavaProjectFixture;
  private readonly followed: { label: string; selected: string[] }[] = [];

  constructor(private readonly tool: BuildTool) {
    this.fixture = new NativeJavaProjectFixture(tool,
      tool === "maven" ? javaEffectiveProjectReference("maven") : compositeFixture());
  }

  async open() { await this.fixture.open(); }
  async synchronize() { await this.fixture.synchronize(); }
  async dispose() { await this.fixture.dispose(); }

  async inspectDeclaredGradle() {
    await this.fixture.panel().$("button=Synchronize project").click();
    await this.fixture.waitForText("gradle-declarative-v1 · partial");
    const summary = this.fixture.panel().$("summary=Module relationships");
    if (await summary.isExisting()) {
      await this.openRelationships();
      assert.equal(await this.dependents().isExisting(), false);
      assert.equal(await this.dependencies().$$("button").length, 0);
    }
  }

  async browseMaven() {
    const appMain = this.key("maven-effective-v1", "app", "main");
    const appTest = this.key("maven-effective-v1", "app", "test");
    await this.select(appMain);
    await this.openRelationships();
    assert.deepEqual(await this.outgoing(), [
      "library [library] · compile", "processor [processor] · provided", "runtime [runtime] · runtime",
    ]);
    await this.follow("Inspect library [library] · main", this.key("maven-effective-v1", "library", "main"));
    await this.follow("Inspect app [app] · test", appTest);
    assert.ok((await this.outgoing()).includes("testsupport [testsupport] · test"));
    await this.follow("Inspect testsupport [testsupport] · main",
      this.key("maven-effective-v1", "testsupport", "main"));
    await this.follow("Inspect app [app] · test", appTest);
    assert.equal(await this.dependents().$$("button").length, 0);
  }

  async browseGradle() {
    const outerApp = await this.gradleKey("app", "main", "included-build", ":app");
    const nestedApp = await this.gradleKey("app", "main", NESTED_COMPOSITE_BUILD, ":app");
    const nestedTest = await this.gradleKey("app", "test", NESTED_COMPOSITE_BUILD, ":app");
    const library = await this.gradleKey("library", "main", "included-build", ":library");
    const helper = await this.gradleKey("helper", "main", "included-build", ":helper");
    assert.notEqual(outerApp, nestedApp);
    await this.select(outerApp);
    await this.openRelationships();
    assert.ok((await this.outgoing()).includes("helper [gradle/included-build :helper] · compile"),
      "The resolved source set includes the transitive helper.");
    await this.follow("Inspect helper [gradle/included-build :helper] · main", helper);
    await this.follow("Inspect library [gradle/included-build :library] · main", library);
    await this.follow(`Inspect app [gradle/${NESTED_COMPOSITE_BUILD} :app] · test`, nestedTest);
    const runtime = await this.gradleKey("nested-runtime", "main", "shared-runtime", ":");
    await this.follow("Inspect nested-runtime [gradle/shared-runtime :] · main", runtime);
    await this.follow(`Inspect app [gradle/${NESTED_COMPOSITE_BUILD} :app] · main`, nestedApp);
    assert.ok((await this.outgoing()).includes("library [gradle/included-build :library] · compile"));
  }

  async removeCompositeDependency() {
    const original = this.fixture.inputs[nestedBuildScript];
    assert.ok(original.includes(libraryDependency));
    const edited = original.replace(libraryDependency, "");
    await writeFile(this.fixture.file(nestedBuildScript), edited);
    this.fixture.inputs[nestedBuildScript] = edited;
    await this.fixture.panel().$("summary=Module relationships").waitForExist({ reverse: true, timeout: 30_000 });
  }

  async browseUpdatedComposite() {
    await this.select(await this.gradleKey("app", "main", NESTED_COMPOSITE_BUILD, ":app"));
    await this.openRelationships();
    assert.deepEqual(await this.outgoing(), ["nested-runtime [gradle/shared-runtime :] · compile"]);
  }

  async verifyAndClose() {
    const outputs = this.tool === "maven"
      ? ["target", "app/target", "library/target", "testsupport/target"]
      : ["app/build", "library/build", "helper/build", "shared-runtime/build", `${NESTED_COMPOSITE_BUILD}/app/build`];
    await this.fixture.assertSavedInputs([...outputs, ".refactorkit/transactions"]);
    const lines = await this.fixture.capturedTrace();
    const trace = lines.map(line => JSON.parse(line));
    const rpc = (event: "request" | "response", method: string) => trace.filter(row =>
      row.event === `refactorkit.daemon.rpc.${event}` && row.details?.method === method);
    const method = this.tool === "maven" ? "project.context" : "project.context.aggregate";
    const expected = this.tool === "maven" ? 1 : 2;
    const requests = rpc("request", method).filter(row => row.details.params.sdkHome);
    const results = rpc("response", method).filter(row => row.details.response.result?.status === "available");
    assert.equal(results.length, expected);
    assert.equal(requests.filter(row => row.details.params.moduleId).length, 0);
    assert.equal(rpc("request", "project.sync").length, this.tool === "maven" ? 0 : expected);
    assert.equal(rpc("request", "project.dependencyCycles").length, 0);
    for (const mutation of ["refactor.preview", "refactor.apply", "patch.rollback"])
      assert.equal(rpc("request", mutation).length, 0);
    for (const row of results)
      assert.equal(row.details.daemonPath, await configuredPath("IDE_REAL_REFACTORKIT_DAEMON"));
    if (this.tool === "gradle") {
      assert.notEqual(results[0].details.response.result.snapshotHash, results[1].details.response.result.snapshotHash);
    }
    const close = await this.fixture.close();
    await this.fixture.writeEvidence(`module-relationships-${this.tool}.json`,
      JSON.stringify({ followed: this.followed, close, results: results.map(row => {
        const { schemaVersion, snapshotHash, contextHash } = row.details.response.result;
        return { schemaVersion, snapshotHash, contextHash };
      }) }, null, 2));
    await this.fixture.writeEvidence(`module-relationships-${this.tool}-trace.jsonl`, lines.join("\n") + "\n");
  }

  private picker() { return this.fixture.panel().$('select[aria-label="Module and source set"]'); }
  private dependencies() { return this.fixture.panel().$('section[aria-label="Dependencies of this source set"]'); }
  private dependents() { return this.fixture.panel().$('section[aria-label="Source sets that depend on this module"]'); }

  private async openRelationships() {
    const summary = this.fixture.panel().$("summary=Module relationships");
    await summary.waitForDisplayed({ timeout: 15_000 });
    if ((await summary.$("./..").getAttribute("open")) === null) await summary.click();
    await this.dependencies().waitForDisplayed({ timeout: 15_000 });
  }

  private key(provider: string, moduleId: string, sourceSetId: string) {
    return JSON.stringify([provider, moduleId, sourceSetId]);
  }

  private async gradleKey(name: string, kind: string, buildRoot: string, projectPath: string) {
    const suffix = ` · ${name} · ${kind} (${kind}) [gradle/${buildRoot} ${projectPath}]`;
    const options = await this.options();
    const matches = options.filter(option => option.label.includes(suffix));
    assert.equal(matches.length, 1, JSON.stringify({ suffix, labels: options.map(option => option.label) }));
    return matches[0].value;
  }

  private options() {
    return this.fixture.browser().execute(() => {
      const picker = document.querySelector<HTMLSelectElement>('select[aria-label="Module and source set"]');
      return Array.from(picker?.options ?? [], option => ({
        value: option.value,
        label: (option.textContent ?? "").replace(/\s+/gu, " ").trim(),
      }));
    });
  }

  private async select(key: string) {
    const options = await this.options();
    const index = options.findIndex(option => option.value === key);
    assert.ok(index >= 0, JSON.stringify({ key, options }));
    await this.picker().selectByIndex(index);
    assert.equal(await this.picker().getValue(), key);
  }

  private async follow(label: string, key: string) {
    const button = this.fixture.panel().$(`button=${label}`);
    await button.waitForDisplayed({ timeout: 15_000 });
    await button.click();
    assert.equal(await this.picker().getValue(), key);
    assert.equal(await this.picker().isFocused(), true);
    this.followed.push({ label, selected: JSON.parse(key) });
  }

  private async outgoing() {
    return this.dependencies().$$("li > span").map(entry => entry.getText());
  }
}
