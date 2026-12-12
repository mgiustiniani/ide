import assert from "node:assert/strict";
import test from "node:test";
import { discoverNativeDesktopSelection } from "../../scripts/run-native-desktop-story.mjs";

test("the packaged database workbench profile selects H2 connection and protected transaction scenarios", () => {
  const scenarios = discoverNativeDesktopSelection("javaDatabaseWorkbenchAppImageNativeGui").scenarios;
  assert.equal(scenarios.length, 2);
  assert.equal(scenarios.reduce((count, scenario) => count + scenario.authoredStepCount, 0), 14);
  for (const scenario of scenarios) {
    assert.ok(scenario.tags.includes("@database-workbench-catalog"));
    assert.deepEqual(scenario.unmatchedSteps, []);
  }
});

test("the Wayland profile selects only the protected transaction scenario", () => {
  const scenarios = discoverNativeDesktopSelection("javaDatabaseTransactionAppImageNativeGui").scenarios;
  assert.equal(scenarios.length, 1);
  assert.ok(scenarios[0].tags.includes("@database-workbench-transaction"));
  assert.deepEqual(scenarios[0].unmatchedSteps, []);
});
