import assert from "node:assert/strict";
import test from "node:test";
import { discoverNativeDesktopSelection, waylandAppImageProfiles } from "../../scripts/run-native-desktop-story.mjs";

test("the real Pi and deterministic PTY profiles select only their own authored scenarios", () => {
  const real = discoverNativeDesktopSelection("piRealAgentAppImageNativeGui").scenarios;
  const lie = discoverNativeDesktopSelection("piSyntheticLieAppImageNativeGui").scenarios;
  const fixture = discoverNativeDesktopSelection("piWorkspaceAgentAppImageNativeGui").scenarios;
  assert.deepEqual(real.map(({ name, authoredStepCount }) => ({ name, authoredStepCount })), [
    { name: "Keep an unsent input in the installed Pi terminal when the Agent activity is reopened", authoredStepCount: 7 },
    { name: "Close the IDE while the installed Pi process is running", authoredStepCount: 5 },
  ]);
  for (const scenario of real) {
    assert.deepEqual(scenario.unmatchedSteps, []);
    assert.ok(scenario.tags.includes("@native-real-pi"));
    assert.ok(!scenario.tags.includes("@native-synthetic-lie"));
  }
  assert.equal(lie.length, 1);
  assert.equal(lie[0].authoredStepCount, 5);
  assert.deepEqual(lie[0].unmatchedSteps, []);
  assert.ok(lie[0].tags.includes("@native-synthetic-lie"));
  assert.equal(fixture.length, 1);
  assert.equal(fixture[0].authoredStepCount, 36);
  assert.deepEqual(fixture[0].unmatchedSteps, []);
  assert.ok(!fixture[0].tags.includes("@native-real-pi"));
});

test("the real Pi Wayland profile does not require clipboard tools", () => {
  assert.equal(waylandAppImageProfiles.get("piRealAgentAppImageNativeGui"), false);
  assert.equal(waylandAppImageProfiles.get("piSyntheticLieAppImageNativeGui"), false);
});
