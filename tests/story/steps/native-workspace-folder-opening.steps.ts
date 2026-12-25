import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { NativeWorkspaceFolderOpening } from "../support/native-workspace-folder-opening.js";
import type { StoryWorld } from "../support/world.js";

const scenarios = new WeakMap<StoryWorld, NativeWorkspaceFolderOpening>();

function folderOpening(world: StoryWorld) {
  const scenario = scenarios.get(world);
  assert.ok(scenario);
  return scenario;
}

Given<StoryWorld>("the native IDE has an open source and an unregistered project folder nearby",
  { timeout: 45_000 }, async function () {
    scenarios.set(this, await NativeWorkspaceFolderOpening.prepare());
  });
When<StoryWorld>("the person opens and cancels the native workspace folder chooser",
  { timeout: 25_000 }, async function () { await folderOpening(this).cancel(); });
Then<StoryWorld>("the original source stays active and the new folder stays unregistered",
  { timeout: 12_000 }, async function () { await folderOpening(this).assertUnchanged(); });
When<StoryWorld>("the person modifies the original source and requests Open Folder from Commands",
  { timeout: 25_000 }, async function () { await folderOpening(this).requestWhileDirty(); });
Then<StoryWorld>("opening is refused and the unsaved original source is preserved",
  { timeout: 15_000 }, async function () { await folderOpening(this).assertDirtyPreserved(); });
When<StoryWorld>("the person discards the fixture edit and selects the new folder from the empty editor",
  { timeout: 45_000 }, async function () { await folderOpening(this).choose(); });
Then<StoryWorld>("the IDE opens the selected folder and reads its distinct source",
  { timeout: 35_000 }, async function () { await folderOpening(this).assertOpened(); });
Then<StoryWorld>("the two saved sources survive a clean native close",
  { timeout: 30_000 }, async function () { await folderOpening(this).close(); });

After<StoryWorld>({ tags: "@REQ-IDE-WORKSPACE-FOLDER-OPEN-001", timeout: 25_000 }, async function () {
  await scenarios.get(this)?.dispose();
});
