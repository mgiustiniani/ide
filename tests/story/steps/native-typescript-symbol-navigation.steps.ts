import assert from "node:assert/strict";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { NativeTypeScriptSymbolNavigation } from "../support/native-typescript-symbol-navigation.js";
import type { StoryWorld } from "../support/world.js";

const sessions = new WeakMap<StoryWorld, NativeTypeScriptSymbolNavigation>();

function session(world: StoryWorld): NativeTypeScriptSymbolNavigation {
  const value = sessions.get(world);
  assert.ok(value, "native semantic search scenario was not prepared");
  return value;
}

Given<StoryWorld>("the native semantic search has an isolated TypeScript and JavaScript workspace",
  { timeout: 60_000 }, async function () {
    const evidence = this.targetEvidence;
    const kind = evidence?.artifactKind;
    assert.equal(this.targetProfile.driver, "tauri-webdriver");
    assert.equal(evidence?.nativeGui, true);
    assert.ok(kind === "release-no-bundle" || kind === "appimage");
    assert.equal(evidence?.packagedApplication, kind === "appimage");
    const value = new NativeTypeScriptSymbolNavigation(kind);
    sessions.set(this, value);
    await value.prepare();
  });

When<StoryWorld>("the developer searches for and opens a saved TypeScript symbol",
  { timeout: 90_000 }, async function () { await session(this).navigate("typescript"); });

When<StoryWorld>("the developer checks a TypeScript compiler error in an unsaved buffer",
  { timeout: 90_000 }, async function () { await session(this).checkDraftDiagnostics(); });

When<StoryWorld>("the developer opens saved and draft declarations from Structure for {word}",
  { timeout: 120_000 }, async function (language: string) {
    assert.ok(language === "TypeScript" || language === "JavaScript");
    await session(this).checkDocumentStructure(language);
  });

Then<StoryWorld>("Structure rejects navigation after external source changes and preserves the workspace",
  function () { assert.equal(session(this).evidence().documentStructure, true); });

Then<StoryWorld>("the compiler error was checked without changing the saved source",
  function () { assert.equal(session(this).evidence().draftDiagnostics, true); });

Then<StoryWorld>("the previous compiler diagnostic is removed when the buffer is restored",
  function () { assert.equal(session(this).evidence().staleDiagnosticRetired, true); });

When<StoryWorld>("the developer moves the editor cursor after navigation",
  async function () { await session(this).moveCursor(); });

Then<StoryWorld>("the editor preserves the developer's cursor position",
  async function () { await session(this).verifyCursor(); });

When<StoryWorld>("the developer searches for and opens a saved JavaScript symbol",
  { timeout: 90_000 }, async function () { await session(this).navigate("javascript"); });

When<StoryWorld>("the developer searches again for the saved TypeScript symbol",
  { timeout: 90_000 }, async function () { await session(this).search("typescript"); });

When<StoryWorld>("the owned semantic daemon exits unexpectedly",
  { timeout: 15_000 }, async function () { await session(this).stopOwnedDaemon(); });

When<StoryWorld>("the developer selects the retained TypeScript result",
  { timeout: 30_000 }, async function () { await session(this).selectRetiredResult(); });

Then<StoryWorld>("the ended semantic session and its result are retired without changing the open document",
  async function () { await session(this).verifyRetiredResult(); });

When<StoryWorld>("the developer repeats the search after the failure",
  { timeout: 90_000 }, async function () { await session(this).recover(); });

When<StoryWorld>("the developer searches again for the saved JavaScript symbol",
  { timeout: 90_000 }, async function () { await session(this).search("javascript"); });

When<StoryWorld>("the owned language server exits unexpectedly",
  { timeout: 15_000 }, async function () { await session(this).stopOwnedProvider("server"); });

When<StoryWorld>("the developer selects the retained JavaScript result",
  { timeout: 90_000 }, async function () { await session(this).selectAfterServerExit(); });

Then<StoryWorld>("the language-server failure retires the saved-snapshot result without changing the open document",
  function () { assert.equal(session(this).evidence().serverOnlyResultRetired, true); });

When<StoryWorld>("the developer repeats the JavaScript search after the failure",
  { timeout: 90_000 }, async function () { await session(this).recoverAfterServerExit(); });

Then<StoryWorld>("both definitions open at their verified UTF-16 positions without changing workspace files",
  async function () { await session(this).verify(); });

When<StoryWorld>("the developer closes the native semantic search IDE",
  { timeout: 30_000 }, async function () { await session(this).close(); });

Then<StoryWorld>("the semantic search window exits cleanly", function () {
  assert.equal(session(this).evidence().cleanExit, true);
});

After<StoryWorld>({ tags: "@native-ts-symbols", timeout: 30_000 }, async function () {
  const value = sessions.get(this);
  if (!value) return;
  sessions.delete(this);
  try { await value.dispose(); } finally {
    await this.attach(JSON.stringify(value.evidence()), "application/json");
    const diagnostic = value.diagnostics();
    if (diagnostic) await this.attach(diagnostic, "text/plain");
  }
});
