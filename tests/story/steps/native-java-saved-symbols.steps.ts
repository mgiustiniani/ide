import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { NativeJavaSavedSymbols } from "../support/native-java-saved-symbols.js";
import type { StoryWorld } from "../support/world.js";

const sessions = new WeakMap<StoryWorld, NativeJavaSavedSymbols>();
function session(world: StoryWorld) {
  const value = sessions.get(world);
  assert.ok(value);
  return value;
}

Given<StoryWorld>("the native IDE has synchronized a Maven project with the same type name in main and test sources",
  { timeout: 95_000 }, async function () {
    assert.equal(this.targetEvidence?.artifactKind, "appimage");
    const value = new NativeJavaSavedSymbols();
    sessions.set(this, value);
    await value.open();
  });
When<StoryWorld>("the person opens scoped Java symbol search with Ctrl+T", { timeout: 30_000 },
  function () { return session(this).searchMain(); });
Then<StoryWorld>("the main search distinguishes overloaded declarations and opens the selected range", { timeout: 30_000 },
  function () { return session(this).assertMain(); });
When<StoryWorld>("the person searches the test source set from Search Everywhere", { timeout: 30_000 },
  function () { return session(this).searchTest(); });
Then<StoryWorld>("the test search identifies its own declaration and retires the result after a disk edit", { timeout: 35_000 },
  function () { return session(this).assertTestStale(); });
Then<StoryWorld>("the search preserves the saved inputs and exits cleanly", { timeout: 35_000 },
  function () { return session(this).close(); });
Given<StoryWorld>("the native IDE has evaluated a nested Gradle composite with two projects named :app",
  { timeout: 150_000 }, async function () {
    assert.equal(this.targetEvidence?.artifactKind, "appimage");
    const value = new NativeJavaSavedSymbols();
    sessions.set(this, value);
    await value.openGradle();
  });
When<StoryWorld>("the person searches the main and test source sets of both Gradle projects", { timeout: 105_000 },
  function () { return session(this).searchGradle(); });
Then<StoryWorld>("each result belongs to its selected project and source set", { timeout: 35_000 },
  function () { return session(this).assertGradleAuthority(); });
Then<StoryWorld>("a build input edit retires the Gradle result and preserves the workspace", { timeout: 35_000 },
  function () { return session(this).closeGradle(); });
After<StoryWorld>({ tags: "@REQ-IDE-JAVA-SAVED-SYMBOLS-001", timeout: 30_000 },
  async function () { await sessions.get(this)?.dispose(); });
