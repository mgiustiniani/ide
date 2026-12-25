import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { matchesNativeArtifactEvidence } from "../support/native-artifact-evidence.js";
import { NativeJavaModuleRelationshipsSession } from "../support/native-java-module-relationships.js";
import type { StoryWorld } from "../support/world.js";

const sessions = new WeakMap<StoryWorld, NativeJavaModuleRelationshipsSession>();
function scenario(world: StoryWorld) {
  const value = sessions.get(world);
  assert.ok(value, "The native module relationships scenario is unavailable.");
  return value;
}

Given<StoryWorld>(/^the isolated module-relationships AppImage opens the (Maven|Gradle composite) project$/,
  { timeout: 90_000 }, async function (tool: "Maven" | "Gradle composite") {
    assert.equal(this.targetProfile.driver, "tauri-webdriver");
    assert.ok(this.targetEvidence?.nativeGui && this.targetEvidence.e2e &&
      matchesNativeArtifactEvidence(this.targetEvidence));
    const value = new NativeJavaModuleRelationshipsSession(tool === "Maven" ? "maven" : "gradle");
    sessions.set(this, value);
    await value.open();
  });
When<StoryWorld>("the person synchronizes the module-relationships project",
  { timeout: 145_000 }, function () { return scenario(this).synchronize(); });
Then<StoryWorld>("Java Project follows Maven dependencies and returns to the exact referring source set",
  { timeout: 60_000 }, function () { return scenario(this).browseMaven(); });
Then<StoryWorld>("relationship navigation requires explicit Gradle evaluation",
  { timeout: 115_000 }, function () { return scenario(this).inspectDeclaredGradle(); });
Then<StoryWorld>("Java Project follows resolved composite dependencies and distinguishes the two app modules",
  { timeout: 90_000 }, function () { return scenario(this).browseGradle(); });
When<StoryWorld>("a saved composite dependency is removed and the old relationships retire",
  { timeout: 40_000 }, function () { return scenario(this).removeCompositeDependency(); });
Then<StoryWorld>("the evaluated relationship list reflects the removed dependency",
  { timeout: 35_000 }, function () { return scenario(this).browseUpdatedComposite(); });
Then<StoryWorld>("browsing relationships preserves the saved project and the IDE exits cleanly",
  { timeout: 45_000 }, function () { return scenario(this).verifyAndClose(); });
After<StoryWorld>({ tags: "@native-java-module-relationships" },
  async function () { await sessions.get(this)?.dispose(); });
