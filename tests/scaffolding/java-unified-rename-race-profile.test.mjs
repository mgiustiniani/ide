import assert from "node:assert/strict";
import test from "node:test";
import { discoverNativeDesktopSelection } from "../../scripts/run-native-desktop-story.mjs";

test("the packaged Java rename race profile selects its single native scenario", () => {
  const scenarios = discoverNativeDesktopSelection("javaUnifiedRenameRaceAppImageNativeGui").scenarios;
  assert.equal(scenarios.length, 1);
  assert.ok(scenarios[0].tags.includes("@native-java-unified-rename-race"));
  assert.deepEqual(scenarios[0].unmatchedSteps, []);
});
