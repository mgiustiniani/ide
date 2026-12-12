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
  assert.ok(process.env.IDE_STORY_NATIVE_GUI_SANDBOX_PATH);
  assert.equal(process.env.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND, "wayland");
  assert.match(process.env.WAYLAND_DISPLAY ?? "", /^\/tmp\/ide-story-wayland\.[^/]+\/ide-story$/);
  assert.ok(keyboard && path.isAbsolute(keyboard));
  assert.ok(reader && path.isAbsolute(reader));
  await promisify(execFile)(keyboard, [], { timeout: 5000 });
  await application.browser().waitUntil(async () => {
    try {
      const { stdout } = await promisify(execFile)(reader, ["--no-newline", "--type", "text"], {
        timeout: 500,
        maxBuffer: 8192,
      });
      return stdout === expected;
    } catch {
      return false;
    }
  }, { timeout: 5000, interval: 50, timeoutMsg: "The Wayland clipboard did not contain the copied buffer." });
}
