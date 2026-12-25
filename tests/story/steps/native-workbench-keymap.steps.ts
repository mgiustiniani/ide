import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { NativeWorkbenchKeymap } from "../support/native-workbench-keymap.js";
import type { StoryWorld } from "../support/world.js";

const sessions = new WeakMap<StoryWorld, NativeWorkbenchKeymap>();
function session(world: StoryWorld) {
  const instance = sessions.get(world);
  assert.ok(instance);
  return instance;
}

Given<StoryWorld>("the native desktop opens a workspace with the default workbench keymap",
  { timeout: 55_000 }, async function () {
    assert.equal(this.targetEvidence?.artifactKind, "appimage");
    const instance = new NativeWorkbenchKeymap();
    sessions.set(this, instance);
    await instance.prepare();
  });

When<StoryWorld>("the person selects the IntelliJ keymap in Settings",
  { timeout: 25_000 }, async function () { await session(this).selectIntelliJ(); });

Then<StoryWorld>("the IntelliJ shortcuts open Commands, Go to File and Search Everywhere",
  { timeout: 40_000 }, async function () { await session(this).verifyPreset(); });

When<StoryWorld>("the person replaces the Commands shortcut and tries to assign one already in use",
  { timeout: 30_000 }, async function () { await session(this).customize(); });

Then<StoryWorld>("the customized shortcut survives a desktop restart and leaves terminal input local",
  { timeout: 100_000 }, async function () { await session(this).restartAndVerifyTerminal(); });

After<StoryWorld>({ tags: "@REQ-IDE-WORKBENCH-KEYMAP-001", timeout: 30_000 }, async function () {
  await sessions.get(this)?.dispose();
});
