import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import type { NativeCSymbolNavigation } from "./native-c-symbol-navigation.js";
import { startWebStructure } from "./native-web-structure.js";

const FILE = "example.ts";
const SAVED = "/* 😀 */ export class TypeSample {}\n";

export const mixedTypeScriptSources = {
  [FILE]: SAVED,
  "tsconfig.json": '{"include":["example.ts"]}\n',
};

export async function openSavedTypeScriptStructure(session: NativeCSymbolNavigation) {
  const browser = session.browser();
  await browser.$("button=TypeScript and JavaScript").click();
  await browser.$('nav[aria-label="Primary activity"] [role="tab"][aria-label="Files"]').click();
  await session.editor().open(FILE, SAVED);
  const toolchain = await Promise.all([
    realpath(process.env.IDE_REAL_REFACTORKIT_NODE ?? ""),
    realpath(process.env.IDE_REAL_REFACTORKIT_TSLSP ?? ""),
    realpath(process.env.IDE_REAL_REFACTORKIT_TYPESCRIPT ?? ""),
  ] as const);
  const { outline, read } = await startWebStructure(session.app(), "TypeScript", toolchain);
  await read.click();
  await outline.$('button[aria-label="Open class TypeSample"]').waitForDisplayed({ timeout: 45_000 });
}

export async function reopenTypeScriptDraftStructure(session: NativeCSymbolNavigation) {
  const browser = session.browser();
  const draft = SAVED.replace("TypeSample", "TypeDraft");
  await session.editor().tab(FILE).click();
  await session.editor().replace(FILE, draft, true, { revealStart: true });
  await browser.$('nav[aria-label="Primary activity"] [role="tab"][aria-label="Structure"]').click();
  const outline = browser.$('section[aria-label="TypeScript Structure"]');
  const read = outline.$("button=Read TypeScript declarations");
  await read.waitForEnabled({ timeout: 15_000 });
  await read.click();
  const result = outline.$('button[aria-label="Open class TypeDraft"]');
  await result.waitForDisplayed({ timeout: 45_000 });
  await result.click();
  await browser.waitUntil(() =>
    browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label")
      .then(position => position === "Line 1, column 23"), { timeout: 10_000 });
  await session.editor().assertBuffer(FILE, draft);
  await session.assertDisk();
  await assertRetainedTypeScriptSession(session, draft);
  await session.editor().replace(FILE, SAVED, false, { revealStart: true });
  await session.editor().assertDirty(FILE, false);
}

async function assertRetainedTypeScriptSession(session: NativeCSymbolNavigation, draft: string) {
  const traces = await session.daemonRequestTraces();
  const starts = traces.flatMap(({ pid, requests }) =>
    requests.filter(({ method }) => method === "typescript.semantic.start").map(() => pid));
  assert.equal(starts.length, 1, "The TypeScript session is started once");
  const daemon = traces.find(({ pid }) => pid === starts[0]);
  assert.ok(daemon);
  const queries = daemon.requests
    .filter(({ method, params }) => method === "intelligence.query" && params?.kind === "documentSymbols");
  assert.equal(queries.length, 2, "Both reads use the original TypeScript daemon");
  const [saved, overlay] = queries.map(({ params }) => params!);
  assert.ok(saved && overlay);
  assert.equal(saved.path, FILE);
  assert.equal(overlay.path, FILE);
  assert.equal(saved.semanticLease, overlay.semanticLease);
  assert.deepEqual(saved.sourceAuthority, { kind: "saved-snapshot" });
  const capture = overlay.sourceAuthority as {
    kind: string; documents: { path: string; content: string; version: number }[];
  };
  assert.equal(capture.kind, "immutable-editor-overlay");
  assert.deepEqual(capture.documents.map(({ path, content }) => ({ path, content })),
    [{ path: FILE, content: draft }]);
}
