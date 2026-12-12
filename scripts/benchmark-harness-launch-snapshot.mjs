// Run with: node --import tsx scripts/benchmark-harness-launch-snapshot.mjs
// Compare the previous view-identity cache with the current launch-authority cache.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { WorkspaceTerminalController } from "../packages/web-core/src/terminal/WorkspaceTerminalController.ts";
import { WorkspaceTerminalHarnessLauncher } from "../packages/web-core/src/terminal/WorkspaceTerminalHarnessLauncher.ts";

const updates = 20_000;
const port = {
  capabilities: async (context) => ({ ...context, available: true, defaultShell: "/bin/bash",
    harnesses: [{ id: "fixture", label: "Fixture" }], reason: null }),
  start: async (request) => ({ ...request, sessionId: "one", cursor: 0, state: "running", pid: 1,
    shell: "/bin/bash", cwd: "/workspace", dataBase64: "", firstCursor: 0, nextCursor: 0,
    endCursor: 0, reset: false, exitCode: null, error: null }),
  close: async () => {},
};

function previous(terminal) {
  let view, cached;
  return () => {
    const current = terminal.getState();
    if (current === view && cached) return cached;
    view = current;
    const capabilities = current.capabilities;
    cached = Object.freeze({ workspaceId: capabilities?.workspaceId ?? null,
      generation: capabilities?.generation ?? null,
      availability: !capabilities ? "checking" : capabilities.available ? "available" : "unavailable",
      authorized: current.trusted, busy: current.pending, atCapacity: current.sessions.length >= 8,
      error: current.error,
      harnesses: Object.freeze((capabilities?.available ? capabilities.harnesses ?? [] : [])
        .map(({ id, label }) => Object.freeze({ id, label }))) });
    return cached;
  };
}

async function measure(usePrevious) {
  const terminal = new WorkspaceTerminalController(port);
  try {
    terminal.setContext({ workspaceId: "fixture", generation: 1 });
    await Promise.resolve();
    terminal.trust(true);
    await terminal.startHarness(".", "fixture");
    const launcher = new WorkspaceTerminalHarnessLauncher(terminal);
    const read = usePrevious ? previous(terminal) : launcher.getSnapshot;
    let last = read(), changes = 0;
    const started = performance.now();
    for (let index = 0; index < updates; index++) {
      terminal.select("one");
      const current = read();
      if (current !== last) changes++;
      last = current;
    }
    return { duration: performance.now() - started, changes, snapshot: last };
  } finally { terminal.dispose(); }
}

const results = { previous: [], current: [] };
for (let round = 0; round < 6; round++) {
  const first = await measure(round % 2 === 0);
  const second = await measure(round % 2 !== 0);
  const old = round % 2 === 0 ? first : second;
  const current = round % 2 === 0 ? second : first;
  assert.deepEqual(old.snapshot, current.snapshot);
  assert.equal(old.changes, updates);
  assert.equal(current.changes, 0);
  if (round) { results.previous.push(old.duration); results.current.push(current.duration); }
}
for (const [name, durations] of Object.entries(results)) {
  durations.sort((a, b) => a - b);
  console.log(`${name}: ${name === "previous" ? updates : 0} snapshot changes; median ${durations[2].toFixed(2)} ms (${durations[0].toFixed(2)}–${durations[4].toFixed(2)} ms)`);
}
