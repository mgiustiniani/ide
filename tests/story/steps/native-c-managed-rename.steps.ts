import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { matchesNativeArtifactEvidence } from "../support/native-artifact-evidence.js";
import { NativeCRename } from "../support/native-c-rename.js";
import type { StoryWorld } from "../support/world.js";

const reviews = new WeakMap<StoryWorld, NativeCRename>();
function review(world: StoryWorld) {
  const instance = reviews.get(world);
  assert.ok(instance, "The C rename fixture has not been prepared.");
  return instance;
}

Given<StoryWorld>("the saved C rename workspace uses a daemon with {word} preview",
  { timeout: 90_000 }, async function (kind: string) {
    assert.equal(kind, "legacy");
    await prepare(this, false);
  });

Given<StoryWorld>("the saved C rename workspace uses a daemon with managed static function rename",
  { timeout: 90_000 }, async function () { await prepare(this, true); });

async function prepare(world: StoryWorld, managed: boolean) {
  assert.equal(world.targetProfile.driver, "tauri-webdriver");
  assert.ok(world.targetEvidence?.nativeGui && matchesNativeArtifactEvidence(world.targetEvidence));
  const instance = new NativeCRename(managed);
  reviews.set(world, instance);
  await instance.prepare();
}

When<StoryWorld>("the developer presses F2 and previews a rename of the first file-local function",
  { timeout: 80_000 }, async function () { await review(this).preview(); });
Then<StoryWorld>("the preview changes only the first translation unit and Apply is disabled",
  async function () { await review(this).assertPreview(); });
Then<StoryWorld>("RefactorKit qualifies the exact review for Apply",
  async function () { await review(this).assertPreview(); });
When<StoryWorld>("the developer explicitly applies the C rename",
  async function () { await review(this).apply(); });
Then<StoryWorld>("only the selected definition and call change and the C sources still compile",
  { timeout: 70_000 }, async function () { await review(this).assertApplied(); });
When<StoryWorld>("an external writer changes the renamed C source and the developer invokes Undo from Commands",
  { timeout: 25_000 }, async function () { await review(this).editExternallyAndUndo(); });
Then<StoryWorld>("Undo refuses and preserves the external change",
  { timeout: 65_000 }, async function () { await review(this).assertConflict(); });
When<StoryWorld>("the developer restores the reviewed post-image and retries Undo",
  async function () { await review(this).restorePostimage(); });
Then<StoryWorld>("Undo restores the original C source and the visible editor buffer",
  { timeout: 70_000 }, async function () { await review(this).assertRolledBack(); });
When<StoryWorld>("the developer previews again and the compilation database changes before Apply",
  { timeout: 80_000 }, async function () { await review(this).previewThenDrift(); });
Then<StoryWorld>("the old C rename review cannot change the saved sources",
  { timeout: 65_000 }, async function () { await review(this).assertStale(); });
When<StoryWorld>("the developer closes the C rename review and workspace",
  { timeout: 35_000 }, async function () { await review(this).close(); });
Then<StoryWorld>("the C rename workspace exits without changing its inputs",
  async function () { await review(this).assertClosed(); });
Then<StoryWorld>("the C rename workspace exits with the restored sources and the changed compilation database",
  async function () { await review(this).assertClosed(); });

After<StoryWorld>({ tags: "@native-c-rename", timeout: 30_000 }, async function () {
  const instance = reviews.get(this);
  if (!instance) return;
  reviews.delete(this);
  try { await instance.fixture.dispose(); } finally {
    const diagnostics = instance.fixture.diagnostics();
    if (diagnostics) await this.attach(diagnostics, "text/plain");
  }
});
