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
  test(`${profile} selects semantic navigation, diagnostics and Structure on real tools`, () => {
    const selection = discoverNativeDesktopSelection(profile);
    const cases = [
      ["Check an unsaved TypeScript buffer with the approved compiler", "@REQ-REFACTORKIT-TS-001", 7],
      ["Follow the authorized file outline through saved content and an unsaved change", "@REQ-REFACTORKIT-TS-003", 5],
      ["Follow the authorized file outline through saved content and an unsaved change", "@REQ-REFACTORKIT-TS-003", 5],
      ["Navigate saved TypeScript and JavaScript symbols with an explicitly approved runtime", "@REQ-REFACTORKIT-TS-002", 18],
    ];
    const selected = selection.scenarios.map(({ name, tags, authoredStepCount }) =>
      [name, tags.find((tag) => tag.startsWith("@REQ-")), authoredStepCount]);
    assert.deepEqual(selected.sort(), cases);
    assert.equal(new Set(selection.scenarios.map(({ id }) => id)).size, cases.length);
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
