import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { NativeJavaStaticCompletion } from "../support/native-java-static-completion.js";
import type { StoryWorld } from "../support/world.js";

const sessions = new WeakMap<StoryWorld, NativeJavaStaticCompletion>();
function session(world: StoryWorld) {
  const instance = sessions.get(world);
  assert.ok(instance);
  return instance;
}

Given<StoryWorld>("the native desktop synchronizes a {word} main source set for static method completion",
  { timeout: 125_000 }, async function (buildTool: string) {
    assert.equal(this.targetEvidence?.artifactKind, "appimage");
    assert.ok(buildTool === "Maven" || buildTool === "Gradle");
    const instance = new NativeJavaStaticCompletion();
    sessions.set(this, instance);
    await instance.open(buildTool);
  });
Given<StoryWorld>("the native desktop synchronizes a Maven project before its class output directories exist",
  { timeout: 125_000 }, async function () {
    assert.equal(this.targetEvidence?.artifactKind, "appimage");
    const instance = new NativeJavaStaticCompletion();
    sessions.set(this, instance);
    await instance.open("Maven", true);
  });
When<StoryWorld>("the person enters a static method prefix matching a method in another unsaved Java buffer",
  { timeout: 45_000 }, async function () { await session(this).prepareDrafts(); });
When<StoryWorld>("empty Maven class output directories appear",
  { timeout: 30_000 }, async function () { await session(this).awaitMavenClassOutputs(); });
Then<StoryWorld>("static completion offers project recovery without querying the stale snapshot",
  { timeout: 35_000 }, async function () { await session(this).refuseStaleCompletion(); });
When<StoryWorld>("the person opens Java Project from the completion notice and synchronizes again",
  { timeout: 70_000 }, async function () { await session(this).synchronizeFromCompletion(); });
Then<StoryWorld>("RefactorKit offers the static method from the unsaved buffer",
  { timeout: 40_000 }, async function () { await session(this).query(); });
When<StoryWorld>("the person moves the caret away and repeats static method completion at the prefix",
  { timeout: 45_000 }, async function () { await session(this).moveCaretAndQueryAgain(); });
Then<StoryWorld>("choosing the method replaces only the prefix without saving either buffer",
  { timeout: 20_000 }, async function () { await session(this).insert(); });
When<StoryWorld>("the person requests Java Signature Help at the same caret",
  { timeout: 25_000 }, async function () { await session(this).showSignature(); });
Then<StoryWorld>("the earlier static method proposal is withdrawn",
  { timeout: 15_000 }, async function () { await session(this).assertProposalWithdrawn(); });
When<StoryWorld>("the person requests static method completion again",
  { timeout: 40_000 }, async function () { await session(this).queryAfterSwitch(); });
Then<StoryWorld>("Escape dismisses the proposal and restores editor focus",
  { timeout: 20_000 }, async function () { await session(this).dismissWithEscape(); });
Then<StoryWorld>("Enter on the focused proposal replaces only the prefix",
  { timeout: 20_000 }, async function () { await session(this).insertWithEnter(); });
Then<StoryWorld>("editor Undo restores the original unsaved prefix and the desktop closes without saved source changes",
  { timeout: 60_000 }, async function () { await session(this).undoAndClose(); });

After<StoryWorld>({ tags: "@REQ-IDE-JAVA-STATIC-COMPLETION-001", timeout: 30_000 }, async function () {
  await sessions.get(this)?.dispose();
});
