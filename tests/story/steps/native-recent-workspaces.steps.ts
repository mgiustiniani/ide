import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { NativeRecentWorkspaces } from "../support/native-recent-workspaces.js";
import type { StoryWorld } from "../support/world.js";

const scenarios = new WeakMap<StoryWorld, NativeRecentWorkspaces>();

function recentWorkspaceScenario(world: StoryWorld) {
  const scenario = scenarios.get(world);
  assert.ok(scenario);
  return scenario;
}

Given<StoryWorld>("the native IDE has opened a workspace with other registered workspaces in its history",
  { timeout: 45_000 }, async function () {
    scenarios.set(this, await NativeRecentWorkspaces.prepare());
  });

When<StoryWorld>("the person inspects recent workspaces from the empty editor and cancels",
  { timeout: 25_000 }, async function () {
    await recentWorkspaceScenario(this).inspectAndCancel();
  });

Then<StoryWorld>("the person can reopen the most recent other workspace and read its source",
  { timeout: 35_000 }, async function () {
    await recentWorkspaceScenario(this).reopenRecent();
  });

Then<StoryWorld>("an unsaved edit prevents switching workspaces from the same chooser in the command palette",
  { timeout: 35_000 }, async function () {
    await recentWorkspaceScenario(this).refuseDirtySwitch();
  });

Then<StoryWorld>("the person discards the fixture edit and closes the IDE with both saved sources intact",
  { timeout: 45_000 }, async function () {
    await recentWorkspaceScenario(this).close();
  });

When<StoryWorld>("the person opens and cancels the Gradle and XCOM 2 starters from Welcome",
  { timeout: 35_000 }, async function () {
    await recentWorkspaceScenario(this).visitStarters();
  });

Then<StoryWorld>("the person can create a Maven starter from Welcome and inspect it in Java Project",
  { timeout: 45_000 }, async function () {
    await recentWorkspaceScenario(this).createMavenStarter();
  });

When<StoryWorld>("the person opens workspace actions from the toolbar with a source file open",
  { timeout: 35_000 }, function () { return recentWorkspaceScenario(this).openToolbarWithSource(); });

Then<StoryWorld>("Open Folder, New and Clone enter their existing workflows and Cancel restores toolbar focus",
  { timeout: 45_000 }, function () { return recentWorkspaceScenario(this).visitToolbarActions(); });

When<StoryWorld>("the person opens the most recent other workspace from the toolbar",
  { timeout: 35_000 }, function () { return recentWorkspaceScenario(this).openRecentFromToolbar(); });

Then<StoryWorld>("a dirty edit prevents a toolbar workspace switch and remains in the editor",
  { timeout: 35_000 }, function () { return recentWorkspaceScenario(this).refuseDirtyToolbarSwitch(); });

After<StoryWorld>({ tags: "@native-recent-workspaces", timeout: 25_000 }, async function () {
  await scenarios.get(this)?.dispose();
});
