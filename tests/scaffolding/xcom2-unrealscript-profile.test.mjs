import assert from "node:assert/strict";
import test from "node:test";
import * as profiles from "../../cucumber.js";
import { discoverNativeDesktopSelection } from "../../scripts/run-native-desktop-story.mjs";

test("UnrealScript editor profile selects only its native scenario", () => {
  const profile = "xcom2UnrealScriptEditorNativeGui";
  const { scenarios } = discoverNativeDesktopSelection(profile);
  assert.equal(scenarios.length, 1);
  assert.equal(scenarios[0].authoredStepCount, 14);
  assert.deepEqual(scenarios[0].unmatchedSteps, []);
  assert.ok(scenarios[0].tags.includes("@REQ-XCOM2-UNREALSCRIPT-EDITOR-001"));
  assert.equal(profiles[profile].worldParameters.evidence.artifactKind, "release-no-bundle");
});

test("the AppImage profile selects the same scenario with packaged evidence", () => {
  const profile = "xcom2UnrealScriptEditorAppImageNativeGui";
  const { scenarios } = discoverNativeDesktopSelection(profile);
  assert.equal(scenarios.length, 1);
  assert.equal(scenarios[0].authoredStepCount, 14);
  assert.equal(profiles[profile].worldParameters.evidence.artifactKind, "appimage");
});
