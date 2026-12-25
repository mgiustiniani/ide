import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import type { NativeDesktopApplication } from "./native-desktop-application.js";
import { NativeEditorSurface } from "./native-editor-surface.js";
import { pasteNativeText } from "./native-text-input.js";

type WebLanguage = "TypeScript" | "JavaScript";

export async function startWebStructure(application: NativeDesktopApplication, language: WebLanguage,
  toolchain?: readonly [string, string, string]) {
  const browser = application.browser();
  const showStructure = () => browser.$('nav[aria-label="Primary activity"] [role="tab"][aria-label="Structure"]').click();
  const outline = browser.$('section[aria-label="' + language + ' Structure"]');
  const search = browser.$('section[aria-label="Semantic symbol search"]');
  await showStructure();
  await outline.$("button=Configure " + language + " tools in Search").click();
  assert.equal(await search.$("select").getValue(), language.toLowerCase());
  if (toolchain) {
    const fields = await search.$$("fieldset input");
    assert.equal(fields.length, toolchain.length);
    for (const [index, value] of toolchain.entries()) await pasteNativeText(application, fields[index]!, value);
  }
  await search.$('input[type="checkbox"]').click();
  await showStructure();
  const start = outline.$("button=Start " + language + " semantic session");
  await start.waitForEnabled({ timeout: 15_000 });
  await start.click();
  const read = outline.$("button=Read " + language + " declarations");
  await read.waitForEnabled({ timeout: 45_000 });
  return { outline, read };
}

export async function assertWebStructure(
  application: NativeDesktopApplication,
  fixture: { language: WebLanguage; file: string; saved: string; name: string; diskPath: string },
) {
  const { language, file, saved, name, diskPath } = fixture;
  const browser = application.browser();
  const surface = new NativeEditorSurface(application);
  const tab = (name: string) => browser.$('nav[aria-label="Primary activity"] [role="tab"][aria-label="' + name + '"]');
  await tab("Files").click();
  const src = browser.$('[role="treeitem"][data-path="src"]');
  if (await src.getAttribute("aria-expanded") !== "true") await surface.activateTreeItem("src", "aria-expanded");
  await surface.open(file, saved);
  const { outline, read } = await startWebStructure(application, language);
  await read.click();
  const declaration = (target: string) => outline.$('button[aria-label="Open class ' + target + '"]');
  await declaration(name).click();
  const cursor = browser.$('[data-testid="editor-cursor-position"]');
  const atDeclaration = () => cursor.getAttribute("aria-label").then(value => value === "Line 1, column 23");
  await browser.waitUntil(atDeclaration, { timeout: 10_000 });

  const draftName = name + "Draft";
  const draft = saved.replace(name, draftName);
  await surface.replace(file, draft);
  await declaration(name).waitForExist({ reverse: true });
  await read.click();
  await declaration(draftName).click();
  await browser.waitUntil(atDeclaration, { timeout: 10_000 });
  await surface.assertBuffer(file, draft);
  assert.equal(await readFile(diskPath, "utf8"), saved);

  try {
    await writeFile(diskPath, saved + "// external change\n");
    await declaration(draftName).click();
    const refusal = outline.$('[role="alert"]');
    await refusal.waitForDisplayed();
    assert.match(await refusal.getText(), /saved file changed/u);
    await surface.assertBuffer(file, draft);
  } finally {
    await writeFile(diskPath, saved);
  }
  await surface.replace(file, saved, false);
  await surface.assertDirty(file, false);
}
