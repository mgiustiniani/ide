import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { matchesNativeArtifactEvidence } from "../support/native-artifact-evidence.js";
import { NativeJavaLspFieldReview } from "../support/native-java-lsp-field-review.js";
import type { StoryWorld } from "../support/world.js";

const cases = new WeakMap<StoryWorld, NativeJavaLspFieldReview>();
function scenario(world: StoryWorld) {
  const value = cases.get(world);
  assert.ok(value, "The native Java field-review fixture is unavailable.");
  return value;
}

async function open(world: StoryWorld, includeOversizedPeer: boolean) {
  assert.equal(world.targetProfile.driver, "tauri-webdriver");
  assert.ok(world.targetEvidence?.nativeGui && world.targetEvidence.e2e &&
    matchesNativeArtifactEvidence(world.targetEvidence));
  const start = new NativeJavaLspFieldReview();
  cases.set(world, start);
  await start.open(includeOversizedPeer);
}

Given<StoryWorld>("the field-review AppImage synchronizes a Maven project and opens four Java drafts",
  { timeout: 170_000 }, function () { return open(this, false); });
Given<StoryWorld>("the field-review AppImage synchronizes a Maven project containing an oversized Java peer",
  { timeout: 170_000 }, function () { return open(this, true); });
When<StoryWorld>("the oversized peer blocks field review until the person closes it and retries",
  { timeout: 130_000 }, function () { return scenario(this).refuseOversizedPeerAndRetry(); });
Then<StoryWorld>("RefactorKit refuses to widen the public final field and leaves its draft unchanged",
  { timeout: 75_000 }, function () { return scenario(this).refusePublicFieldWidening(); });
When<StoryWorld>("the person opens and dismisses the field review by keyboard in both color themes",
  { timeout: 90_000 }, function () { return scenario(this).checkKeyboardAndAppearance(); });
When<StoryWorld>("the person reviews and encapsulates the field in both open Java drafts",
  { timeout: 90_000 }, function () { return scenario(this).encapsulateField(); });
When<StoryWorld>("a saved POM edit retires the context and the person synchronizes from the field review search",
  { timeout: 120_000 }, function () { return scenario(this).recoverFieldReviewAfterProjectChange(); });
When<StoryWorld>("the person reviews and widens the mutable field in its Java draft",
  { timeout: 90_000 }, function () { return scenario(this).widenField(); });
When<StoryWorld>("the person reviews and promotes the private method in its Java draft",
  { timeout: 90_000 }, function () { return scenario(this).makePublic(); });
Then<StoryWorld>("visibility review refuses a genuinely unresolved reader draft and the person restores the valid draft",
  { timeout: 90_000 }, function () { return scenario(this).refuseAndRestoreUnresolvedReader(); });
Then<StoryWorld>("the reviewed Java buffers compile on a copy and the person discards them and closes the IDE",
  { timeout: 150_000 }, function () { return scenario(this).compileAndClose(); });
After<StoryWorld>({ tags: "@native-java-lsp-field-review" }, async function () {
  await cases.get(this)?.dispose();
});
