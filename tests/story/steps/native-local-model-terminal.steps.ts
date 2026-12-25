import assert from "node:assert/strict";
import { After, Given, Status, Then, When } from "@cucumber/cucumber";
import type { StoryWorld } from "../support/world.js";
import { NativeLocalModelTerminal } from "../support/native-local-model-terminal.js";

const terminals = new WeakMap<StoryWorld, NativeLocalModelTerminal>();
function terminal(world: StoryWorld): NativeLocalModelTerminal {
  const instance = terminals.get(world);
  assert.ok(instance);
  return instance;
}

Given<StoryWorld>("the native Workbench has an isolated workspace with installed Pi and local Synapse-LIE inference",
  { timeout: 195_000 }, async function () {
    assert.equal(this.targetProfile.driver, "tauri-webdriver");
    assert.equal(this.targetEvidence?.artifactKind, "appimage");
    const instance = new NativeLocalModelTerminal();
    terminals.set(this, instance);
    await instance.prepare();
  });

When<StoryWorld>("the person discovers the model and starts its terminal from the Workbench after granting workspace trust",
  { timeout: 60_000 }, async function () { await terminal(this).configureAndLaunch(); });

When<StoryWorld>("the person saves a named local model profile without starting Pi and restarts the IDE",
  { timeout: 90_000 }, async function () { await terminal(this).savePresetAndRestart(); });

When<StoryWorld>("the person grants trust again and recalls the profile, verifies the catalog and starts its terminal",
  { timeout: 60_000 }, async function () { await terminal(this).recallPresetAndLaunch(); });

Then<StoryWorld>("the configured Pi terminal reads the fixture and shows the model response",
  { timeout: 220_000 }, async function () { await terminal(this).readWithModel(); });

Then<StoryWorld>("stopping and closing the configured terminal in the Workbench removes its private profile and preserves the original Pi session and workspace",
  { timeout: 45_000 }, async function () { await terminal(this).close(); });

Then<StoryWorld>("closing the terminal and removing the saved profile preserves the original Pi session and workspace",
  { timeout: 60_000 }, async function () { await terminal(this).close(); });

After<StoryWorld>({ tags: "@native-local-model-terminal or @native-local-model-presets", timeout: 30_000 }, async function ({ result }) {
  const instance = terminals.get(this);
  terminals.delete(this);
  try {
    if (result?.status === Status.FAILED) await instance?.captureFailure();
  } finally { await instance?.dispose(); }
});
