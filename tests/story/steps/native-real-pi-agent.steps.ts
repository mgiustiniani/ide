import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { NativeRealPiAgent } from "../support/native-real-pi-agent.js";
import type { StoryWorld } from "../support/world.js";

const sessions = new WeakMap<StoryWorld, NativeRealPiAgent>();
function session(world: StoryWorld): NativeRealPiAgent {
  const value = sessions.get(world);
  assert.ok(value, "The real Pi scenario was not prepared.");
  return value;
}

Given<StoryWorld>("an isolated workspace and an explicitly selected installed Pi executable",
  { timeout: 60_000 }, async function () {
    assert.equal(this.targetProfile.driver, "tauri-webdriver");
    assert.equal(this.targetEvidence?.artifactKind, "appimage");
    const value = new NativeRealPiAgent();
    sessions.set(this, value);
    await value.prepare();
  });

Given<StoryWorld>("an isolated workspace with installed Pi and an explicitly selected synthetic LIE server",
  { timeout: 60_000 }, async function () {
    assert.equal(this.targetProfile.driver, "tauri-webdriver");
    assert.equal(this.targetEvidence?.artifactKind, "appimage");
    const value = new NativeRealPiAgent();
    sessions.set(this, value);
    await value.prepare("synthetic-lie");
  });

Given<StoryWorld>("an isolated workspace with installed Pi and an explicitly selected Synapse-LIE runtime and weights",
  { timeout: 195_000 }, async function () {
    assert.equal(this.targetProfile.driver, "tauri-webdriver");
    assert.equal(this.targetEvidence?.artifactKind, "appimage");
    const value = new NativeRealPiAgent();
    sessions.set(this, value);
    await value.prepare("inference-lie");
  });

When<StoryWorld>("the person opens Pi in the native Agent activity and types without submitting",
  { timeout: 90_000 }, async function () { await session(this).openAndType(); });

When<StoryWorld>("the person completes a synthetic LIE read round trip in the native Pi terminal",
  { timeout: 90_000 }, async function () { await session(this).openAndType(); });

When<StoryWorld>("the person asks the local model to read the test file from the native Pi terminal",
  { timeout: 300_000 }, async function () { await session(this).openAndType(); });

Then<StoryWorld>("the same Pi process and unsent input remain when the Agent activity is reopened",
  { timeout: 45_000 }, async function () { await session(this).reopen(); });

When<StoryWorld>("the person restarts Pi and start, write, and stop from the previous process arrive late",
  { timeout: 60_000 }, async function () { await session(this).restartAndTestStaleInput(); });

Then<StoryWorld>("the old operations are refused and the current Pi terminal accepts input", function () {
  assert.equal(session(this).evidence().staleStartRefused, true);
  assert.equal(session(this).evidence().staleInputRefused, true);
  assert.equal(session(this).evidence().staleStopRefused, true);
  assert.equal(session(this).evidence().staleDialogRefused, true);
  assert.equal(session(this).evidence().currentInputAccepted, true);
});

When<StoryWorld>("the person confirms stopping the real Pi process and closes the IDE",
  { timeout: 45_000 }, async function () { await session(this).stopAndClose(); });

When<StoryWorld>("the person closes the IDE while Pi is still running",
  { timeout: 45_000 }, async function () { await session(this).closeWhileRunning(); });

Then<StoryWorld>("the workspace remains unchanged and both processes have exited", function () {
  const evidence = session(this).evidence();
  assert.equal(evidence.actualPi, true);
  assert.equal(evidence.inputRetained, true);
  assert.equal(evidence.processStopped, true);
  assert.equal(evidence.workspacePreserved, true);
  assert.equal(evidence.cleanExit, true);
});

Then<StoryWorld>("the workspace and synthetic LIE server are left intact and stopped", function () {
  const evidence = session(this).evidence();
  assert.equal(evidence.lieSyntheticRoundTrip, true);
  assert.equal(evidence.lieSyntheticStopped, true);
  assert.equal(evidence.inputRetained, true);
  assert.equal(evidence.processStopped, true);
  assert.equal(evidence.workspacePreserved, true);
  assert.equal(evidence.cleanExit, true);
});

Then<StoryWorld>("Pi has received the file contents and the workspace and inference server are left intact and stopped", function () {
  const evidence = session(this).evidence();
  assert.equal(evidence.actualPi, true);
  assert.equal(evidence.lieInferenceReply, true);
  assert.equal(evidence.lieInferenceRoundTrip, true);
  assert.equal(evidence.lieInferenceStopped, true);
  assert.equal(evidence.inputRetained, true);
  assert.equal(evidence.processStopped, true);
  assert.equal(evidence.workspacePreserved, true);
  assert.equal(evidence.cleanExit, true);
});

After<StoryWorld>({ tags: "@native-real-pi", timeout: 30_000 }, async function () {
  const value = sessions.get(this);
  if (!value) return;
  sessions.delete(this);
  try { await value.dispose(); } finally { await this.attach(JSON.stringify(value.evidence()), "application/json"); }
});
