import assert from "node:assert/strict";
import { access, chmod, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NativeDesktopApplication } from "./native-desktop-application.js";

export async function createDelayedJavaDefinitionLauncher(daemon: string, directory: string) {
  const launcher = path.join(directory, "refactorkit-daemon");
  const proxy = fileURLToPath(new URL("../fixtures/delay-java-definition-cancellation.py", import.meta.url));
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  const redirect = quote(path.join(directory, "definition-proxy.stderr"));
  await writeFile(launcher, `#!/bin/sh\nexec /usr/bin/python3 ${quote(proxy)} ${quote(daemon)} ${quote(directory)} 2>${redirect}\n`, { flag: "wx" });
  await chmod(launcher, 0o700);
  return launcher;
}

type Browser = ReturnType<NativeDesktopApplication["browser"]>;

async function visibleMethod(browser: Browser, method: string) {
  return browser.execute((token) => {
    const line = [...document.querySelectorAll(".monaco-editor .view-line")].find(
      (candidate) => candidate.textContent?.includes(`.${token}(`),
    );
    if (!line) throw new Error("The method call is not in the visible Java editor.");
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.textContent?.indexOf(token) ?? -1;
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + token.length);
      const bounds = range.getBoundingClientRect();
      const x = Math.round(bounds.left + bounds.width / 2);
      const y = Math.round(bounds.top + bounds.height / 2);
      if (line.contains(document.elementFromPoint(x, y))) return { x, y };
    }
    throw new Error("The method call has no interactive text bounds.");
  }, method);
}

async function waitForMarker(browser: Browser, directory: string, marker: string) {
  const file = path.join(directory, marker);
  await browser.waitUntil(() => access(file).then(() => true, () => false), {
    timeout: 15_000, timeoutMsg: `RefactorKit cancellation proxy did not record ${marker}.`,
  });
  return file;
}

export async function cancelJavaDefinitionPreview(
  browser: Browser, directory: string, method: string, leaveEditor: () => Promise<void>,
) {
  const point = await visibleMethod(browser, method);
  await writeFile(path.join(directory, "armed"), "", { flag: "wx" });
  const modifier = "java-definition-preview-modifier";
  try {
    await browser.action("pointer").move({ ...point, origin: "viewport" }).perform();
    await browser.performActions([{ type: "key", id: modifier, actions: [{ type: "keyDown", value: "\uE009" }] }]);
    await waitForMarker(browser, directory, "started.json");
    await browser.performActions([{ type: "key", id: modifier, actions: [{ type: "keyUp", value: "\uE009" }] }]);
  } finally {
    await browser.releaseActions();
  }
  await leaveEditor();
  await waitForMarker(browser, directory, "cancelled");
}

export async function verifyDelayedJavaDefinition(browser: Browser, directory: string) {
  const readMarker = async (name: string) => JSON.parse(await readFile(await waitForMarker(browser, directory, name), "utf8"));
  const original = await readMarker("started.json");
  const release = await readMarker("released.json");
  const followup = await readMarker("followup.json");
  assert.equal(original.rpcId, release.rpcId);
  assert.ok(release.afterCancelMs >= 1_300 && release.afterCancelMs < 3_000);
  assert.ok(release.providerCode === -32800 || release.providerStatus === "ready" || release.providerStatus === "refused");
  assert.equal(followup.pid, original.pid, "The following definition used a rerun daemon.");
  assert.equal(followup.status, "ready");
  return { release, followup };
}
