import assert from "node:assert/strict";
import { Then, When } from "@cucumber/cucumber";
import type { StoryWorld } from "../support/world.js";

When<StoryWorld>("the person creates and edits a Kotlin file named {string} in the browser", async function (file: string) {
  const app = this.standaloneWebApp();
  await app.waitUntilReady();
  const page = app.page();
  await page.getByRole("textbox", { name: "Create a new file" }).fill(file);
  await page.getByRole("button", { name: "Create File", exact: true }).click();
  await page.getByRole("textbox", { name: `Code editor for ${file}`, exact: true }).focus();
  await page.keyboard.insertText([
    'val greeting = "hello $name \\$escaped $éclair $`display name`"',
    'val raw = """raw $field $π٢ \\$rawName"""',
  ].join("\n"));
});

Then<StoryWorld>("the browser highlights Kotlin keywords, string literals, and interpolation names", { timeout: 15_000 }, async function () {
  await this.standaloneWebApp().page().waitForFunction(() => {
    const tokens = Array.from(document.querySelectorAll(".monaco-editor .view-line span"))
      .filter(token => /\bmtk\d+\b/u.test(token.className));
    const colors = new Map(tokens.map(token => [
      (token.textContent ?? "").replaceAll("\u00a0", " ").trim(), getComputedStyle(token).color,
    ]));
    const keyword = colors.get("val");
    const literal = [...colors].find(([text]) => text.includes("hello"))?.[1];
    const interpolationColors = ["name", "éclair", "`display name`", "field", "π٢", "rawName"]
      .map(name => colors.get(name));
    const escaped = [...colors].find(([text]) => text.includes("escaped"))?.[1];
    return Boolean(keyword && literal && keyword !== literal && escaped === literal &&
      interpolationColors.every(name => name && name !== literal));
  });
});

Then<StoryWorld>("the browser offers no local Kotlin semantic provider", async function () {
  assert.deepEqual(await this.standaloneWebApp().offeredToolNames(), ["Terminal"]);
});
