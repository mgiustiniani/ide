import assert from "node:assert/strict";
import test from "node:test";
import { discoverNativeDesktopSelection, waylandAppImageProfiles } from "../../scripts/run-native-desktop-story.mjs";

test("the packaged database workbench profile selects H2 connection, transaction, and stop scenarios", () => {
  const scenarios = discoverNativeDesktopSelection("javaDatabaseWorkbenchAppImageNativeGui").scenarios;
  assert.equal(scenarios.length, 3);
  assert.equal(scenarios.filter((scenario) => scenario.tags.includes("@database-workbench-transaction")).length, 1);
  assert.equal(scenarios.filter((scenario) => scenario.tags.includes("@database-workbench-stop")).length, 1);
  for (const scenario of scenarios) {
    assert.ok(scenario.tags.includes("@database-workbench-catalog"));
    assert.deepEqual(scenario.unmatchedSteps, []);
  }
});

test("the packaged plan profiles select their own JDBC dialect on X11 and Wayland", () => {
  for (const [profile, tag] of [
    ["javaDatabasePlansAppImageNativeGui", "@native-java-database-plans"],
    ["javaSqliteDatabasePlansAppImageNativeGui", "@native-java-sqlite-plans"],
    ["javaPostgresqlDatabasePlansAppImageNativeGui", "@native-java-postgresql-plans"],
  ]) {
    const scenarios = discoverNativeDesktopSelection(profile).scenarios;
    assert.equal(waylandAppImageProfiles.get(profile), false);
    assert.equal(scenarios.length, 1);
    assert.ok(scenarios[0].tags.includes(tag));
    assert.deepEqual(scenarios[0].unmatchedSteps, []);
  }
});

test("the Wayland profile selects only the protected transaction scenario", () => {
  const scenarios = discoverNativeDesktopSelection("javaDatabaseTransactionAppImageNativeGui").scenarios;
  assert.equal(scenarios.length, 1);
  assert.ok(scenarios[0].tags.includes("@database-workbench-transaction"));
  assert.deepEqual(scenarios[0].unmatchedSteps, []);
});

test("the local key browser scenario is available on Wayland without clipboard tools", () => {
  const profile = "localKeyBrowserAppImageNativeGui";
  const scenarios = discoverNativeDesktopSelection(profile).scenarios;
  assert.equal(waylandAppImageProfiles.get(profile), false);
  assert.equal(scenarios.length, 1);
  assert.ok(scenarios[0].tags.includes("@local-valkey-key-browser"));
  assert.deepEqual(scenarios[0].unmatchedSteps, []);
});

test("the Redis browser profile selects only its isolated provider scenario", () => {
  const profile = "localRedisBrowserAppImageNativeGui";
  const scenarios = discoverNativeDesktopSelection(profile).scenarios;
  assert.equal(waylandAppImageProfiles.get(profile), false);
  assert.equal(scenarios.length, 1);
  assert.ok(scenarios[0].tags.includes("@local-redis-key-browser"));
  assert.deepEqual(scenarios[0].unmatchedSteps, []);
});
