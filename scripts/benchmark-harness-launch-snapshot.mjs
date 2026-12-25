// Run with: node --import tsx scripts/benchmark-harness-launch-snapshot.mjs
// Compare the launch cache and the cost of also observing retained sessions.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { WorkspaceTerminalController } from "../packages/web-core/src/terminal/WorkspaceTerminalController.ts";
import { WorkspaceTerminalHarnessLauncher } from "../packages/web-core/src/terminal/WorkspaceTerminalHarnessLauncher.ts";
import { WorkspaceTerminalHarnessSessions } from "../packages/web-core/src/terminal/WorkspaceTerminalHarnessSessions.ts";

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
      unavailableReason: capabilities?.available === false ? capabilities.reason : null,
      authorized: current.trusted, busy: current.pending, atCapacity: current.sessions.length >= 8,
      error: current.error,
      harnesses: Object.freeze((capabilities?.available ? capabilities.harnesses ?? [] : [])
        .map(({ id, label }) => Object.freeze({ id, label }))) });
    return cached;
  };
}

async function measure(mode) {
  const terminal = new WorkspaceTerminalController(port);
  try {
    terminal.setContext({ workspaceId: "fixture", generation: 1 });
    await Promise.resolve();
    terminal.trust(true);
    await terminal.startHarness(".", "fixture");
    const launcher = new WorkspaceTerminalHarnessLauncher(terminal);
    const read = mode === "previous" ? previous(terminal) : launcher.getSnapshot;
    const sessions = mode === "withSessions" ? new WorkspaceTerminalHarnessSessions(terminal) : null;
    const initialSessions = sessions?.getSnapshot();
    if (initialSessions) assert.equal(initialSessions.sessions.length, 1);
    let last = read(), changes = 0;
    let sessionChanges = 0;
    const started = performance.now();
    for (let index = 0; index < updates; index++) {
      terminal.select("one");
      const current = read();
      if (current !== last) changes++;
      last = current;
      if (sessions && sessions.getSnapshot() !== initialSessions) sessionChanges++;
    }
    return { duration: performance.now() - started, changes, sessionChanges, snapshot: last };
  } finally { terminal.dispose(); }
}

const results = { previous: [], current: [], withSessions: [] };
for (let round = 0; round < 6; round++) {
  const modes = Object.keys(results);
  const ordered = modes.slice(round % modes.length).concat(modes.slice(0, round % modes.length));
  const samples = {};
  for (const mode of ordered) samples[mode] = await measure(mode);
  assert.deepEqual(samples.previous.snapshot, samples.current.snapshot);
  assert.deepEqual(samples.withSessions.snapshot, samples.current.snapshot);
  assert.equal(samples.previous.changes, updates);
  assert.equal(samples.current.changes, 0);
  assert.equal(samples.withSessions.changes, 0);
  assert.equal(samples.withSessions.sessionChanges, 0);
  if (round) for (const mode of modes) results[mode].push(samples[mode].duration);
}
for (const [name, durations] of Object.entries(results)) {
  durations.sort((a, b) => a - b);
  console.log(`${name}: ${name === "previous" ? updates : 0} snapshot changes; median ${durations[2].toFixed(2)} ms (${durations[0].toFixed(2)}–${durations[4].toFixed(2)} ms)`);
}
