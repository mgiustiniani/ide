import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { NativePanelLayoutPreferences } from "../support/native-panel-layout-preferences.js";
import type { StoryWorld } from "../support/world.js";

const sessions = new WeakMap<StoryWorld, NativePanelLayoutPreferences>();
function session(world: StoryWorld) {
  const instance = sessions.get(world);
  assert.ok(instance);
  return instance;
}

Given<StoryWorld>("the native desktop opens a workspace with the default panel layout",
  { timeout: 55_000 }, async function () {
    assert.equal(this.targetEvidence?.artifactKind, "appimage");
    const instance = new NativePanelLayoutPreferences();
    sessions.set(this, instance);
    await instance.prepare();
  });

When<StoryWorld>("the person resizes the sidebar with the keyboard and drags the bottom panel larger",
  { timeout: 30_000 }, async function () { await session(this).resize(); });

When<StoryWorld>("the person collapses both panels and restarts the desktop",
  { timeout: 100_000 }, async function () { await session(this).restartCollapsed(); });

Then<StoryWorld>("keyboard activity navigation opens the sidebar and both panels restore their preferred sizes",
  { timeout: 20_000 }, async function () { await session(this).assertRestored(); });

Then<StoryWorld>("Reset Panel Layout restores the defaults without changing the open draft",
  { timeout: 100_000 }, async function () { await session(this).resetWithDraft(); });

When<StoryWorld>("the person resizes the Agent dock with the keyboard and by dragging",
  { timeout: 30_000 }, async function () { await session(this).resizeAgent(); });

When<StoryWorld>("the person closes Agent and restarts the desktop",
  { timeout: 100_000 }, async function () { await session(this).restartWithAgentClosed(); });

Then<StoryWorld>("Agent stays closed until opened and returns to its preferred width",
  { timeout: 20_000 }, async function () { await session(this).assertAgentRestored(); });

Then<StoryWorld>("Reset Panel Layout restores the Agent dock width without changing the open draft",
  { timeout: 100_000 }, async function () { await session(this).resetWithDraft(true); });

When<StoryWorld>("the person collapses and reopens Search from the activity rail with Agent open",
  { timeout: 40_000 }, async function () { await session(this).toggleSearchSidebar(); });

Then<StoryWorld>("the editor draft and the Files explorer sections keep their state and Show Files opens the file tree",
  { timeout: 30_000 }, async function () { await session(this).assertSidebarContextPreserved(); });

When<StoryWorld>("the person widens Files and then narrows the window with Agent and Problems open",
  { timeout: 40_000 }, async function () { await session(this).narrowEditorColumn(); });

Then<StoryWorld>("both side tools stay open and the editor still accepts pointer and keyboard input",
  { timeout: 30_000 }, async function () { await session(this).editInNarrowWorkbench(); });

Then<StoryWorld>("widening the window restores the preferred tool widths and the retained HTTP and editor drafts",
  { timeout: 35_000 }, async function () { await session(this).assertWideWorkbenchRestored(); });

After<StoryWorld>({ tags: "@REQ-IDE-LAYOUT-PREFERENCES-001", timeout: 30_000 }, async function () {
  await sessions.get(this)?.dispose();
});
