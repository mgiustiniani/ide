import assert from "node:assert/strict";
import test from "node:test";
import {
  discoverNativeDesktopSelection,
  waylandAppImageProfiles,
} from "../../scripts/run-native-desktop-story.mjs";

for (const profile of [
  "typeScriptSymbolNavigationNativeGui",
  "typeScriptSymbolNavigationAppImageNativeGui",
]) {
  test(`${profile} selects the real semantic navigation and diagnostics scenarios`, () => {
    const selection = discoverNativeDesktopSelection(profile);
    assert.equal(selection.scenarios.length, 2);
    const navigation = selection.scenarios.find(({ name }) => name.startsWith("Navigate saved"));
    const diagnostics = selection.scenarios.find(({ name }) => name.startsWith("Check an unsaved"));
    assert.equal(navigation?.authoredStepCount, 18);
    assert.equal(diagnostics?.authoredStepCount, 7);
    for (const scenario of selection.scenarios) {
      assert.deepEqual(scenario.unmatchedSteps, []);
      assert.ok(scenario.tags.includes("@native-ts-symbols"));
      assert.ok(scenario.tags.includes("@partial"));
    }
  });
}

test("the Wayland AppImage profile requests native clipboard support", () => {
  assert.equal(waylandAppImageProfiles.get("typeScriptSymbolNavigationAppImageNativeGui"), true);
});
