import assert from "node:assert/strict";
import type { remote } from "webdriverio";

type Browser = Awaited<ReturnType<typeof remote>>;
type Authority = { processGeneration: number; attachmentGeneration: number };

export async function assertPiResizeDuringBackpressure(browser: Browser, authority: Authority) {
  const result = await browser.execute(async (current) => {
    const { invoke } = (window as unknown as { __TAURI_INTERNALS__: {
      invoke(command: string, args: Record<string, unknown>): Promise<unknown>;
    } }).__TAURI_INTERNALS__;
    const target = {
      workspaceId: "workspace-a",
      expectedProcessGeneration: current.processGeneration,
      expectedAttachmentGeneration: current.attachmentGeneration,
    };
    const started = performance.now();
    let writing = true;
    let inputMs = 0;
    const input = invoke("write_pi_workspace_agent", {
      ...target, dataBase64: btoa("x".repeat(65536)),
    }).then(() => "", (error) => String(error)).finally(() => {
      inputMs = performance.now() - started;
      writing = false;
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    await invoke("resize_pi_workspace_agent", { ...target, cols: 117, rows: 37 });
    const resizeCompletedDuringWrite = writing;
    const resizeMs = performance.now() - started;
    const inputFailure = await input;
    return { resizeCompletedDuringWrite, inputFailure, inputMs, resizeMs };
  }, authority);
  assert.equal(result.resizeCompletedDuringWrite, true, "PTY input prevented a native resize");
  assert.match(result.inputFailure, /Pi terminal input timed out/u);
  const acceptedBytes = Number(/The PTY accepted (\d+) of 65536 bytes/u.exec(result.inputFailure)?.[1]);
  assert.ok(acceptedBytes > 0 && acceptedBytes < 65536,
    "partial write did not report how many bytes the PTY accepted");
  return { acceptedBytes, inputMs: result.inputMs, resizeMs: result.resizeMs };
}
