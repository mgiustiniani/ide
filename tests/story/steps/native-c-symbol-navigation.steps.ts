import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { matchesNativeArtifactEvidence } from "../support/native-artifact-evidence.js";
import { NativeCSymbolNavigation } from "../support/native-c-symbol-navigation.js";
import { mixedTypeScriptSources, openSavedTypeScriptStructure, reopenTypeScriptDraftStructure } from "../support/native-mixed-c-typescript.js";
import type { StoryWorld } from "../support/world.js";

const sessions = new WeakMap<StoryWorld, NativeCSymbolNavigation>();

function session(world: StoryWorld) {
  const current = sessions.get(world);
  assert.ok(current, "The native C fixture has not been prepared.");
  return current;
}

async function prepare(world: StoryWorld, options?: Parameters<NativeCSymbolNavigation["prepare"]>[0]) {
  assert.equal(world.targetProfile.driver, "tauri-webdriver");
  assert.equal(world.targetEvidence?.nativeGui, true);
  assert.ok(matchesNativeArtifactEvidence(world.targetEvidence));
  const current = new NativeCSymbolNavigation();
  sessions.set(world, current);
  await current.prepare(options);
}

Given<StoryWorld>("the C symbols workbench has a saved C11 and C17 workspace and an explicitly approved compiler toolchain",
  { timeout: 90_000 }, async function () { await prepare(this); });
Given<StoryWorld>("the saved C workspace is open with an approved cursor-navigation provider",
  { timeout: 90_000 }, async function () { await prepare(this, { withCursor: true }); });
Given<StoryWorld>("the mixed C11, C17 and TypeScript workspace is open with approved Clang and TypeScript tools",
  { timeout: 150_000 }, async function () {
    await prepare(this, { withCursor: true, extraSources: mixedTypeScriptSources });
    await openSavedTypeScriptStructure(session(this));
    await session(this).approveAfterSwitchingSearchLanguage();
  });
Then<StoryWorld>("TypeScript Structure still resolves the edited draft and the saved mixed workspace is unchanged",
  { timeout: 100_000 }, async function () { await reopenTypeScriptDraftStructure(session(this)); });
Given<StoryWorld>("the approved C symbols workbench uses a method catalog without TypeScript diagnostics",
  { timeout: 90_000 }, async function () { await prepare(this, { withoutTypeScriptDiagnostics: true }); });
When<StoryWorld>("the developer presses F12 on an empty line with Files open",
  { timeout: 35_000 }, async function () { await session(this).emptyLineDefinitionAtCursor(); });
Then<StoryWorld>("Search shows the compiler refusal and the empty-line cursor stays in the same file",
  { timeout: 60_000 }, async function () { await session(this).assertCursorRefused(); });
When<StoryWorld>("the developer closes the workbench after the cursor refusal",
  { timeout: 35_000 }, async function () { await session(this).closeAfterRefusal(); });
When<StoryWorld>("the developer presses F12 on the first translation unit's local call",
  { timeout: 30_000 }, async function () { await session(this).localDefinitionAtCursor(); });
Then<StoryWorld>("the editor reveals the first local definition at its compiler position",
  { timeout: 60_000 }, async function () { await session(this).assertLocalDefinition(); });
When<StoryWorld>("the developer presses F12 on a call defined in the other translation unit",
  { timeout: 30_000 }, async function () { await session(this).externalDefinitionAtCursor(); });
Then<StoryWorld>("the editor reveals the definition in the second saved file",
  { timeout: 60_000 }, async function () { await session(this).assertExternalDefinition(); });
When<StoryWorld>("the developer presses Shift+F12 on the second file's local declaration",
  { timeout: 30_000 }, async function () { await session(this).localReferencesAtCursor(); });
Then<StoryWorld>("the reference list stays in the second translation unit and opens its exact call site",
  { timeout: 75_000 }, async function () { await session(this).openCursorReference(); });
When<StoryWorld>("the compilation database changes before opening that retained cursor reference",
  { timeout: 25_000 }, async function () { await session(this).changeCursorCompilationDatabase(); });
When<StoryWorld>("the developer finds references from the second translation unit's call",
  { timeout: 35_000 }, async function () { await session(this).referencesFromLocalCall(); });
Then<StoryWorld>("one captured compiler family supplies the local definition alongside its references",
  { timeout: 60_000 }, async function () { await session(this).assertConcurrentFamily(); });
When<StoryWorld>("the developer opens the verified definition from the C reference list",
  { timeout: 60_000 }, async function () { await session(this).openFamilyDefinition(); });
Then<StoryWorld>("a changed compilation database prevents opening the retained C definition",
  { timeout: 75_000 }, async function () { await session(this).changeFamilyCompilationDatabase(); });

When<StoryWorld>("the developer searches for both file-local square declarations",
  { timeout: 55_000 }, async function () { await session(this).search("square"); });
Then<StoryWorld>("both C declarations are shown with their own translation unit",
  { timeout: 15_000 }, async function () { await session(this).assertDisambiguated(); });
Then<StoryWorld>("both C declarations appear with their translation units independently of TypeScript diagnostics",
  { timeout: 15_000 }, async function () { await session(this).assertDisambiguatedWithoutTypeScriptDiagnostics(); });
When<StoryWorld>("the developer closes the C workbench without editing source files",
  { timeout: 35_000 }, async function () { await session(this).app().closeNativeWindow(); });
When<StoryWorld>("the developer opens the first definition and the second translation unit's reference",
  { timeout: 145_000 }, async function () { await session(this).openLocations(); });
Then<StoryWorld>("each location opens at the exact compiler-bound position without saving a source file",
  async function () { await session(this).assertDisk(); });
When<StoryWorld>("the developer looks for references to the unused local function",
  { timeout: 55_000 }, async function () { await session(this).findUnused(); });
Then<StoryWorld>("the workbench presents the empty reference result with unverified completeness",
  { timeout: 55_000 }, async function () { await session(this).assertUnverifiedEmpty(); });
When<StoryWorld>("an external writer changes the saved compilation database before opening a selected C declaration",
  { timeout: 55_000 }, async function () { await session(this).changeDatabase(); });
Then<StoryWorld>("the old result cannot navigate and the new compilation database is preserved",
  { timeout: 55_000 }, async function () { await session(this).assertStale(); });
When<StoryWorld>("the developer searches again against the changed compilation database",
  { timeout: 55_000 }, async function () { await session(this).search("square"); });
Then<StoryWorld>("withdrawing the toolchain approval retires its daemon and disables saved C search",
  { timeout: 15_000 }, async function () { await session(this).withdrawAndAssert(); });
When<StoryWorld>("the developer approves the same toolchain again and searches",
  { timeout: 60_000 }, async function () { await session(this).reapprove(); });
When<StoryWorld>("the developer leaves an unsaved C edit in the editor",
  { timeout: 25_000 }, async function () { await session(this).editDraft(); });
Then<StoryWorld>("saved C search is unavailable until the edit is discarded",
  { timeout: 15_000 }, async function () { await session(this).assertUnsavedRefusal(); });
When<StoryWorld>("the developer discards the C draft and closes the workbench",
  { timeout: 35_000 }, async function () { await session(this).close(); });
Then<StoryWorld>("the C symbol workflow exits cleanly and preserves the workspace inputs",
  async function () { await session(this).assertClosed(); });

After<StoryWorld>({ tags: "@native-c-symbols", timeout: 30_000 }, async function () {
  const current = sessions.get(this);
  if (!current) return;
  sessions.delete(this);
  try { await current.dispose(); } finally {
    const diagnostics = current.diagnostics();
    if (diagnostics) await this.attach(diagnostics, "text/plain");
  }
});
