import assert from "node:assert/strict";

import { Given, Then, When } from "@cucumber/cucumber";
import { expect } from "@playwright/test";

import type { StoryWorld } from "../support/world.js";

Given<StoryWorld>(
  "a person starts a generic standalone web workspace",
  { timeout: 30_000 },
  async function () {
    await this.startStandaloneWebApp();
  },
);

When<StoryWorld>("the workspace is ready", { timeout: 15_000 }, async function () {
  const app = this.standaloneWebApp();
  await app.waitUntilReady();
  await this.attach(JSON.stringify(app.evidence()), "application/json");
});

Then<StoryWorld>("only core web tooling is offered", async function () {
  assert.deepEqual(await this.standaloneWebApp().offeredToolNames(), ["Terminal"]);
});

Then<StoryWorld>(
  "the terminal reports that process execution is unavailable in the browser",
  async function () {
    assert.equal(await this.standaloneWebApp().terminalReportsBrowserUnavailable(), true);
  },
);

Then<StoryWorld>("desktop-only Java tooling is not offered", async function () {
  const offeredTools = await this.standaloneWebApp().offeredToolNames();
  assert.equal(
    offeredTools.some((name) => /^Java(?:\s|$)/i.test(name)),
    false,
  );
});

Then<StoryWorld>("desktop-only XCOM tooling is not offered", async function () {
  const offeredTools = await this.standaloneWebApp().offeredToolNames();
  assert.equal(
    offeredTools.some((name) => /^XCOM(?:\s|$)/i.test(name)),
    false,
  );
});

When<StoryWorld>("the person creates and edits a Java file with the terminal open", async function () {
  const page = this.standaloneWebApp().page();
  await page.emulateMedia({ colorScheme: "light" });
  await page.getByPlaceholder("File name").fill("Theme.java");
  await page.getByRole("button", { name: "Create File" }).click();
  await page.locator(".monaco-editor .view-lines").click();
  await page.keyboard.insertText("class Theme {}");
  await page.getByRole("tab", { name: "Terminal" }).click();
});

Then<StoryWorld>(
  "the editor and terminal follow light and dark appearance changes without losing the draft",
  async function () {
    const page = this.standaloneWebApp().page();
    const palette = [
      { scheme: "light", foreground: "rgb(30, 30, 30)", monaco: "vs" },
      { scheme: "dark", foreground: "rgb(212, 212, 212)", monaco: "vs-dark" },
    ] as const;
    const terminal = page.locator(".xterm-rows");
    const mountedRows = await terminal.elementHandle();
    assert.ok(mountedRows);
    for (const { scheme, foreground, monaco } of palette) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(page.locator("body")).toHaveCSS("color", foreground);
      await expect(page.locator(`.monaco-editor.${monaco} .view-lines`)).toHaveText("class Theme {}");
      await expect(terminal).toHaveCSS("color", foreground);
      assert.equal(await mountedRows.evaluate((element) => element.isConnected), true);
    }
    await mountedRows.dispose();
  },
);
