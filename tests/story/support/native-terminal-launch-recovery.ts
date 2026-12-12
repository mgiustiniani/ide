import assert from "node:assert/strict";
import type { NativeDesktopApplication } from "./native-desktop-application.js";

/** Exercises the production IPC boundary in an isolated native workspace. */
export async function verifyNativeLaunchRecovery(browser: ReturnType<NativeDesktopApplication["browser"]>) {
  const result = await browser.execute(async () => {
    const bridge = (window as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string, args?: object): Promise<unknown> };
    }).__TAURI_INTERNALS__;
    const invoke = (command: string, args?: object) => bridge.invoke(command, args);
    const registry = await invoke("list_workspaces") as { currentWorkspaceId: string };
    const context = { workspaceId: registry.currentWorkspaceId, generation: 1, clientId: crypto.randomUUID() };
    await invoke("get_workspace_terminal_capabilities", { request: context });
    const first = { launchId: crypto.randomUUID(), recoveryId: crypto.randomUUID() };
    const second = { launchId: crypto.randomUUID(), recoveryId: crypto.randomUUID() };
    const delayed = { launchId: crypto.randomUUID(), recoveryId: crypto.randomUUID() };
    const cancel = (identity: typeof first) => invoke("cancel_workspace_terminal_launch", { request: { context, ...identity } });
    const start = (identity: typeof first) => invoke("start_workspace_terminal", {
      request: { context, trusted: true, cwd: ".", shell: null, harness: null, cols: 80, rows: 24, ...identity },
    }) as Promise<{ sessionId: string; pid: number }>;
    const read = (sessionId: string) => invoke("read_workspace_terminal", {
      request: { context, sessionId, cursor: 0 },
    }) as Promise<{ state: string }>;
    const refuses = async (operation: () => Promise<unknown>) => {
      try { await operation(); return false; } catch { return true; }
    };
    const pids: number[] = [];
    try {
      await cancel(delayed);
      if (!await refuses(() => start(delayed))) throw new Error("Delayed launch was accepted.");
      const one = await start(first);
      pids.push(one.pid);
      const two = await start(second);
      pids.push(two.pid);
      if (!await refuses(() => cancel({ ...first, recoveryId: second.recoveryId })))
        throw new Error("Wrong recovery identity was accepted.");
      if ((await read(one.sessionId)).state !== "running") throw new Error("First terminal stopped early.");
      await cancel(first);
      await cancel(first);
      if (!await refuses(() => read(one.sessionId))) throw new Error("Canceled terminal is still registered.");
      if ((await read(two.sessionId)).state !== "running") throw new Error("Independent terminal stopped.");
      await cancel(second);
      return pids;
    } finally {
      await Promise.allSettled([cancel(first), cancel(second)]);
    }
  });
  assert.equal(result.length, 2);
  assert.ok(result.every((pid) => Number.isSafeInteger(pid) && pid > 1));
  return result;
}
