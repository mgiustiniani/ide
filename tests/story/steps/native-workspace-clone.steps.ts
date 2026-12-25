import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { NativeWorkspaceClone } from "../support/native-workspace-clone.js";
import type { StoryWorld } from "../support/world.js";

const scenarios = new WeakMap<StoryWorld, NativeWorkspaceClone>();
function scenario(world: StoryWorld) {
  const current = scenarios.get(world);
  assert.ok(current);
  return current;
}

Given<StoryWorld>("the native IDE has a real Git repository nearby and an empty editor",
  { timeout: 45_000 }, async function () {
    scenarios.set(this, await NativeWorkspaceClone.prepare());
  });
When<StoryWorld>("the person cancels the destination chooser and then clones the local repository",
  { timeout: 50_000 }, function () { return scenario(this).localClone(); });
Then<StoryWorld>("the checkout keeps the original commit and opens only when the person asks",
  { timeout: 55_000 }, function () { return scenario(this).openLocalClone(); });
When<StoryWorld>("the person cancels a held Git transfer and retries from the command palette with a draft open",
  { timeout: 65_000 }, function () { return scenario(this).cancelTransferAndRetry(); });
Then<StoryWorld>("the retry clones from the server and opening it preserves the draft",
  { timeout: 50_000 }, function () { return scenario(this).assertDirtyRefusal(); });
After<StoryWorld>({ tags: "@REQ-IDE-WORKSPACE-CLONE-001", timeout: 25_000 }, async function () {
  await scenarios.get(this)?.dispose();
});
