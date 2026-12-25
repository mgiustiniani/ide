import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import type { NativeDesktopApplication } from "./native-desktop-application.js";

/** Copy through the isolated compositor and compare its clipboard offer. */
export async function assertWaylandCompositorCopy(
  application: Pick<NativeDesktopApplication, "browser">,
  expected: string,
): Promise<void> {
  const keyboard = process.env.IDE_STORY_NATIVE_WAYLAND_KEYBOARD_PATH;
  const reader = process.env.IDE_STORY_NATIVE_GUI_WL_PASTE_PATH;
  const writer = process.env.IDE_STORY_NATIVE_GUI_WL_COPY_PATH;
  assert.ok(process.env.IDE_STORY_NATIVE_GUI_SANDBOX_PATH);
  assert.equal(process.env.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND, "wayland");
  assert.ok(!process.env.DISPLAY);
  assert.match(process.env.WAYLAND_DISPLAY ?? "", /^\/tmp\/ide-story-wayland\.[^/]+\/ide-story$/);
  assert.ok(keyboard && path.isAbsolute(keyboard));
  assert.ok(reader && path.isAbsolute(reader));
  assert.ok(writer && path.isAbsolute(writer));
  const execute = promisify(execFile);
  const read = () => execute(reader, ["--no-newline", "--type", "text"], {
    timeout: 500,
    maxBuffer: 8192,
  });
  // The same buffer can be checked twice. Remove the earlier offer before sending copy.
  await execute(writer, ["--clear"], { timeout: 5000 });
  await application.browser().waitUntil(async () => {
    const previous = await read().catch(() => undefined);
    return previous?.stdout !== expected;
  }, { timeout: 5000, interval: 50, timeoutMsg: "The previous Wayland clipboard offer was not cleared." });
  await execute(keyboard, [], { timeout: 5000 });
  await application.browser().waitUntil(async () => {
    try {
      const { stdout } = await read();
      return stdout === expected;
    } catch {
      return false;
    }
  }, { timeout: 5000, interval: 50, timeoutMsg: "The Wayland clipboard did not contain the copied buffer." });
}
