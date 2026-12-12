import assert from "node:assert/strict";
import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { NativeDesktopApplication } from "./native-desktop-application.js";

const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

export async function createHeldRenameSelection(daemon: string, root: string, artifacts: string) {
  const wrapper = path.join(root, "hold-java-rename-selection");
  const marker = path.join(artifacts, "java-rename-selection-held.json");
  const release = path.join(artifacts, "java-rename-selection-release");
  const proxy = path.resolve("tests/story/support/hold-java-rename-selection.py");
  await writeFile(wrapper,
    `#!/bin/sh\nexec /usr/bin/python3 ${quote(proxy)} ${quote(daemon)} ${quote(marker)} ${quote(release)} "$@"\n`,
    { flag: "wx", mode: 0o700 });
  return { wrapper, marker, release };
}

/** Deliver the provider's actual result only after the caret has moved and returned. */
export async function checkHeldRenameSelection(
  app: NativeDesktopApplication,
  capture: Awaited<ReturnType<typeof createHeldRenameSelection>>,
) {
  const browser = app.browser();
  const cursor = browser.$('[data-testid="editor-cursor-position"]');
  const initial = (await cursor.getText()).trim();
  await browser.keys(["F2"]);
  try {
    await browser.waitUntil(async () => access(capture.marker).then(() => true, () => false),
      { timeout: 10_000, interval: 50, timeoutMsg: "The daemon did not return a rename selection." });
    const held = JSON.parse(await readFile(capture.marker, "utf8"));
    assert.equal(held.status, "ready", "The real daemon must resolve the selected declaration.");
    assert.equal(held.symbolKind, "class");
    assert.match(held.selectorHash, /^[a-f0-9]{64}$/u);
    await browser.keys(["ArrowRight"]);
    await browser.waitUntil(async () => (await cursor.getText()).trim() !== initial, { timeout: 3_000 });
    await browser.keys(["ArrowLeft"]);
    await browser.waitUntil(async () => (await cursor.getText()).trim() === initial, { timeout: 3_000 });
  } finally {
    await writeFile(capture.release, "release", { flag: "wx" });
  }
  const status = browser.$('[aria-label="Java file action status"]');
  await status.waitForDisplayed({ timeout: 10_000 });
  assert.match(await status.getText(), /Java rename context changed/u);
  assert.equal(await browser.$('[role="dialog"][aria-modal="true"]').isExisting(), false);
}
