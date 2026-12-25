import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { NativeAppearance } from "../support/native-appearance.js";
import type { StoryWorld } from "../support/world.js";

const appearances = new WeakMap<StoryWorld, NativeAppearance>();
function appearance(world: StoryWorld) {
  const instance = appearances.get(world);
  assert.ok(instance);
  return instance;
}

Given<StoryWorld>("the native desktop opens a workspace with a source and an available shell",
  { timeout: 55_000 }, async function () {
    assert.equal(this.targetEvidence?.artifactKind, "appimage");
    const instance = new NativeAppearance();
    appearances.set(this, instance);
    await instance.prepare();
  });

Then<StoryWorld>("the Agent settings notice is readable in the desktop appearance",
  { timeout: 25_000 }, async function () { await appearance(this).checkInitialSettings(); });

When<StoryWorld>("the person edits the source and starts a workspace terminal",
  { timeout: 40_000 }, async function () { await appearance(this).openEditorAndTerminal(); });

Then<StoryWorld>("Light and Dark update the editor, terminal and disk comparison while preserving their contents",
  { timeout: 90_000 }, async function () { await appearance(this).checkBothSchemes(); });

Then<StoryWorld>("the workbench form controls remain readable in both appearances",
  { timeout: 45_000 }, async function () { await appearance(this).checkFormSchemes(); });

Then<StoryWorld>("the selected appearance is restored when restarting the desktop",
  { timeout: 100_000 }, async function () { await appearance(this).checkRestart(); });

Then<StoryWorld>("the saved Git patch remains readable in both appearances",
  { timeout: 60_000 }, async function () { await appearance(this).checkGitPatch(); });

After<StoryWorld>({ tags: "@REQ-IDE-APPEARANCE-001", timeout: 30_000 }, async function () {
  await appearances.get(this)?.dispose();
});
