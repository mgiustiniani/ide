import assert from "node:assert/strict";
import test from "node:test";
import * as profiles from "../../cucumber.js";
import { discoverNativeDesktopSelection, waylandAppImageProfiles } from "../../scripts/run-native-desktop-story.mjs";

test("editor path identity has one partial packaged scenario on both display backends", () => {
  const profile = "editorPathIdentityAppImageNativeGui";
  const { scenarios } = discoverNativeDesktopSelection(profile);
  assert.equal(scenarios.length, 1);
  assert.equal(scenarios[0].authoredStepCount, 12);
  assert.deepEqual(scenarios[0].unmatchedSteps, []);
  assert.ok(scenarios[0].tags.includes("@REQ-IDE-EDITOR-PATH-IDENTITY-001"));
  assert.ok(scenarios[0].tags.includes("@partial"));
  assert.equal(profiles[profile].worldParameters.evidence.artifactKind, "appimage");
  assert.equal(waylandAppImageProfiles.has(profile), true);
});
