import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { matchesNativeArtifactEvidence } from "../support/native-artifact-evidence.js";
import { NativeJavaDependencyCyclesSession } from "../support/native-java-dependency-cycles.js";
import type { StoryWorld } from "../support/world.js";

const sessions = new WeakMap<StoryWorld, NativeJavaDependencyCyclesSession>();
function scenario(world: StoryWorld) {
  const value = sessions.get(world);
  assert.ok(value, "The native dependency-cycle scenario is unavailable.");
  return value;
}

Given<StoryWorld>(/^the isolated dependency-cycle AppImage opens the (Maven|Gradle) project( with the first inspection held)?$/,
  { timeout: 90_000 }, async function (tool: "Maven" | "Gradle", holdFirstInspection?: string) {
    assert.equal(this.targetProfile.driver, "tauri-webdriver");
    assert.ok(this.targetEvidence?.nativeGui && this.targetEvidence.e2e &&
      matchesNativeArtifactEvidence(this.targetEvidence));
    const value = new NativeJavaDependencyCyclesSession(tool === "Maven" ? "maven" : "gradle");
    sessions.set(this, value);
    await value.open(Boolean(holdFirstInspection));
  });
When<StoryWorld>("the person synchronizes the dependency-cycle build model",
  { timeout: 145_000 }, function () { return scenario(this).synchronize(); });
When<StoryWorld>("the person cancels the held dependency-cycle inspection",
  { timeout: 25_000 }, function () { return scenario(this).cancelInspection(); });
Then<StoryWorld>("dependency-cycle inspection requires an evaluated Gradle model",
  { timeout: 115_000 }, function () { return scenario(this).inspectDeclaredGradle(); });
Then<StoryWorld>("Java Project reports no recorded compile cycles",
  { timeout: 55_000 }, function () { return scenario(this).inspect([]); });
When<StoryWorld>("the saved Gradle build adds a compile-only return edge and retires the old inspection",
  { timeout: 40_000 }, function () { return scenario(this).addMainReturnEdge(); });
Then<StoryWorld>("Java Project shows a single cycle group containing :api and :service",
  { timeout: 55_000 }, function () { return scenario(this).inspect([":api, :service"]); });
Then<StoryWorld>("the read-only cycle queries preserve the project files and the IDE exits cleanly",
  { timeout: 45_000 }, function () { return scenario(this).verifyAndClose(); });
After<StoryWorld>({ tags: "@native-java-dependency-cycles or @native-java-dependency-cycle-cancel" },
  async function () { await sessions.get(this)?.dispose(); });
