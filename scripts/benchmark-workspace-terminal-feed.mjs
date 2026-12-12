// Run with: node --import tsx scripts/benchmark-workspace-terminal-feed.mjs [controller.ts]
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const modulePath = resolve(process.argv[2] ?? "packages/web-core/src/terminal/WorkspaceTerminalController.ts");
const { WorkspaceTerminalController } = await import(pathToFileURL(modulePath).href);
const chunks = 5_000;
const size = 1_024;
const dataBase64 = Buffer.alloc(size, 65).toString("base64");
const snapshot = (request, overrides = {}) => ({ ...request, sessionId: "terminal", cursor: 0,
  state: "running", pid: 1, shell: "/bin/sh", cwd: "/workspace", cols: 80, rows: 24,
  dataBase64: "", firstCursor: 0, nextCursor: 0, endCursor: 0, reset: false,
  exitCode: null, error: null, ...overrides });
const port = {
  capabilities: async (context) => ({ ...context, available: true, defaultShell: "/bin/sh", reason: null }),
  start: async (request) => snapshot(request),
  read: async (request) => snapshot(request, { dataBase64, firstCursor: request.cursor,
    nextCursor: request.cursor + size, endCursor: request.cursor + size }),
  close: async () => {},
};

async function measure() {
  const controller = new WorkspaceTerminalController(port);
  try {
    controller.setContext({ workspaceId: "fixture", generation: 1 });
    await Promise.resolve();
    controller.trust(true);
    await controller.start(".");
    let received = 0;
    controller.getState().sessions[0].feed.subscribe(({ data }) => { received += data.length; });
    const started = performance.now();
    for (let index = 0; index < chunks; index++) await controller.poll();
    assert.equal(received, chunks * size);
    return performance.now() - started;
  } finally { controller.dispose(); }
}

const times = [];
await measure();
for (let run = 0; run < 5; run++) times.push(await measure());
times.sort((left, right) => left - right);
console.log(`${chunks} chunks of ${size} bytes, one listener: median ${times[2].toFixed(2)} ms (${times[0].toFixed(2)}–${times[4].toFixed(2)} ms)`);
