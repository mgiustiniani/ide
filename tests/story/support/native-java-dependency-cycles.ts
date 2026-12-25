import assert from "node:assert/strict";
import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { javaEffectiveProjectReference } from "../fixtures/java-effective-project-reference.js";
import type { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";
import { configuredPath, NativeJavaProjectFixture, type BuildTool } from "./native-java-project-fixture.js";
const gradleReturnEdge = "service/build.gradle";
const gradleMainReturnEdge = "dependencies { compileOnly project(':api') }\n";
const gradleFixture = {
  "settings.gradle": "rootProject.name = 'dependency-cycle-fixture'\ninclude 'api', 'service'\n",
  "build.gradle": "subprojects { apply plugin: 'java-library'; tasks.withType(JavaCompile).configureEach { options.release = 21 } }\n",
  "api/build.gradle": "dependencies { implementation project(':service') }\n",
  [gradleReturnEdge]: "dependencies { testImplementation project(':api') }\n",
  "api/src/main/java/api/Api.java": "package api; public class Api {}\n",
  "service/src/main/java/service/Service.java": "package service; public class Service {}\n",
};

export class NativeJavaDependencyCyclesSession {
  private readonly fixture: NativeJavaProjectFixture;
  #heldInspection?: string;

  constructor(private readonly tool: BuildTool) {
    const inputs = tool === "maven" ? javaEffectiveProjectReference(tool) : { ...gradleFixture };
    this.fixture = new NativeJavaProjectFixture(tool, inputs);
  }

  async open(cancelFirstInspection = false) {
    if (cancelFirstInspection && this.tool === "gradle") {
      this.fixture.inputs[gradleReturnEdge] = gradleMainReturnEdge;
    }
    await this.fixture.open(cancelFirstInspection
      ? (daemon, lease) => this.cancellationRelay(daemon, lease)
      : undefined);
  }

  async inspectDeclaredGradle() {
    assert.equal(this.tool, "gradle");
    await this.panel().$("button=Synchronize project").click();
    await this.fixture.waitForText("gradle-declarative-v1 · partial");
    assert.equal(await this.section().isExisting(), false);
  }

  async synchronize() {
    await this.fixture.synchronize();
    await this.browser().waitUntil(async () =>
      await this.section().isExisting() && await this.inspectButton().isEnabled(), {
      timeout: 30_000,
      timeoutMsg: "The synchronized provider did not offer dependency-cycle inspection.",
    });
  }

  async inspect(expectedGroups: readonly string[]) {
    await this.inspectButton().click();
    const status = this.section().$('[role="status"]');
    const message = expectedGroups.length === 0
      ? "No cycles in the recorded main compile and provided module dependencies."
      : "Cycles in recorded main compile and provided module dependencies";
    await this.browser().waitUntil(async () => (await status.getText()).includes(message), {
      timeout: 45_000,
      timeoutMsg: "The native dependency-cycle result did not match the fixture.",
    });
    const items = status.$$("li");
    assert.deepEqual(await items.map(item => item.getText()), expectedGroups);
  }

  async cancelInspection() {
    const marker = this.#heldInspection;
    assert.ok(marker, "The cancellation relay was not installed.");
    await this.inspectButton().click();
    await this.browser().waitUntil(() => access(marker).then(() => true, () => false), {
      timeout: 12_000,
      timeoutMsg: "The daemon relay did not receive an opted-in dependency-cycle request.",
    });
    await this.section().$("button=Cancel inspection").click();
    const status = this.section().$('[role="status"]');
    await this.browser().waitUntil(async () => (await status.getText()).includes("Dependency-cycle inspection cancelled."), {
      timeout: 10_000,
      timeoutMsg: "The selected graph inspection did not confirm cancellation.",
    });
    assert.equal(await status.$$("li").length, 0);
    assert.ok(await this.inspectButton().isEnabled());
  }

  async addMainReturnEdge() {
    assert.equal(this.tool, "gradle");
    await writeFile(this.fixture.file(gradleReturnEdge), gradleMainReturnEdge);
    this.fixture.inputs[gradleReturnEdge] = gradleMainReturnEdge;
    await this.section().waitForExist({ reverse: true, timeout: 30_000 });
  }

  async verifyAndClose() {
    await this.fixture.assertSavedInputs(["target", "app/target", "api/build", "service/build", ".refactorkit/transactions"]);
    const completeLines = await this.fixture.capturedTrace();
    const trace = completeLines.map(line => JSON.parse(line));
    await this.fixture.writeEvidence(`dependency-cycles-${this.tool}-trace.jsonl`, completeLines.join("\n") + "\n");
    const provider = `${this.tool}-effective-v1`;
    const rpc = (event: "request" | "response", method: string) => trace.filter(row =>
      row.event === `refactorkit.daemon.rpc.${event}` && row.details?.method === method);
    const inspectionRequests = rpc("request", "project.dependencyCycles")
      .filter(row => row.details.params.providerId === provider);
    const requests = this.#heldInspection ? inspectionRequests.slice(1) : inspectionRequests;
    if (this.#heldInspection) {
      const held = JSON.parse(await readFile(this.#heldInspection, "utf8"));
      assert.equal(held.daemonExecutable, await configuredPath("IDE_REAL_REFACTORKIT_DAEMON"));
      assert.equal(held.request.id, inspectionRequests[0]?.details.requestId);
      this.verifyCancellation(trace, inspectionRequests);
    }
    const responses = rpc("response", "project.dependencyCycles")
      .filter(row => row.details.response.result?.providerId === provider);
    const changedGradleModel = this.tool === "gradle" && !this.#heldInspection;
    assert.equal(requests.length, changedGradleModel ? 2 : 1);
    assert.equal(responses.length, requests.length);
    for (const [index, response] of responses.entries()) {
      const request = requests[index].details;
      const { result, id } = response.details.response;
      assert.equal(response.details.daemonPath, request.daemonPath);
      assert.equal(id, request.requestId);
      assert.equal(result.status, "ready");
      assert.equal(result.schemaVersion, 1);
      assert.equal(result.snapshotHash, request.params.expectedSnapshotHash);
      const expectedCycle = this.tool === "gradle" && (index > 0 || this.#heldInspection);
      assert.deepEqual(result.cyclicModuleGroups, expectedCycle ? [[":api", ":service"]] : []);
    }
    if (this.tool === "gradle") {
      if (changedGradleModel) {
        assert.notEqual(requests[0].details.params.expectedSnapshotHash, requests[1].details.params.expectedSnapshotHash);
      }
      assert.equal(rpc("request", "project.sync").length, changedGradleModel ? 2 : 1,
        "Only the explicit Gradle evaluations request a sync.");
    }
    for (const method of ["refactor.preview", "refactor.apply", "patch.rollback"])
      assert.equal(rpc("request", method).length, 0);
    const close = await this.fixture.close();
    await this.fixture.writeEvidence(`dependency-cycles-${this.tool}.json`,
      JSON.stringify({ provider, requests, responses, close }, null, 2));
  }

  private verifyCancellation(trace: Array<{ event: string; details: Record<string, any> }>, requests: typeof trace) {
    assert.equal(requests.length, 2);
    const [cancelled, retried] = requests.map(row => row.details);
    const notification = trace.find(row => row.event === "refactorkit.daemon.rpc.cancel" &&
      row.details.method === "project.dependencyCycles");
    const reply = trace.find(row => row.event === "refactorkit.daemon.rpc.response" &&
      row.details.method === "project.dependencyCycles" && row.details.requestId === cancelled.requestId);
    assert.equal(notification?.details.semanticRequestId, cancelled.params.requestId);
    assert.equal(notification?.details.requestId, cancelled.requestId);
    assert.equal(reply?.details.response.error?.code, -32800);
    assert.equal(reply?.details.response.result, undefined);
    assert.equal(retried.params.expectedSnapshotHash, cancelled.params.expectedSnapshotHash);
    assert.notEqual(retried.params.requestId, cancelled.params.requestId);
    assert.ok(retried.requestId > cancelled.requestId, "The retry reused the daemon RPC sequence.");
    assert.equal(trace.filter(row => row.event === "project.open").length, 1, "The retry must reuse the synchronized project.");
  }

  private async cancellationRelay(daemon: string, lease: NativeScenarioEnvironmentLease) {
    const relay = path.join(lease.paths.root, "dependency-cycle-relay.py");
    this.#heldInspection = path.join(lease.runnerArtifactPath, `dependency-cycle-held-${this.tool}.json`);
    const source = new URL("../fixtures/refactorkit-cycle-cancel-relay.py", import.meta.url);
    await writeFile(relay, await readFile(source), { mode: 0o700 });
    await writeFile(path.join(lease.paths.root, "dependency-cycle-relay.json"),
      JSON.stringify({ daemon, marker: this.#heldInspection }));
    return relay;
  }

  async dispose() { await this.fixture.dispose(); }

  private browser() { return this.fixture.browser(); }
  private panel() { return this.fixture.panel(); }
  private section() { return this.panel().$('section[aria-label="Module dependency cycles"]'); }
  private inspectButton() { return this.section().$("button=Inspect dependency cycles"); }
}
