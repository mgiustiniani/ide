// Run with: node --import tsx scripts/benchmark-terminal-buffer.mjs
// Compare the previous workspace-terminal retention algorithm with the shared buffer.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { BoundedByteBuffer } from "../packages/web-core/src/terminal/BoundedByteBuffer.ts";

const capacity = 1_048_576;
const frames = 4_000;
const chunk = new Uint8Array(4_096).fill(0xa5);

function previous() {
  let bytes = new Uint8Array();
  return {
    append(data) {
      const merged = new Uint8Array(Math.min(capacity, bytes.length + data.length));
      const old = Math.max(0, merged.length - data.length);
      merged.set(bytes.subarray(bytes.length - old));
      merged.set(data.subarray(Math.max(0, data.length - merged.length)), old);
      bytes = merged;
    },
    snapshot: () => bytes.slice(),
  };
}

function measure(create) {
  const buffer = create();
  const started = performance.now();
  for (let index = 0; index < frames; index += 1) buffer.append(chunk);
  const duration = performance.now() - started;
  return { duration, bytes: buffer.snapshot() };
}

const results = { previous: [], shared: [] };
for (let round = 0; round < 6; round += 1) {
  const entries = round % 2 ? [["shared", () => new BoundedByteBuffer(capacity)], ["previous", previous]] :
    [["previous", previous], ["shared", () => new BoundedByteBuffer(capacity)]];
  const outputs = new Map();
  for (const [name, create] of entries) {
    const result = measure(create);
    outputs.set(name, result.bytes);
    if (round) results[name].push(result.duration);
  }
  assert.deepEqual(outputs.get("shared"), outputs.get("previous"));
}
for (const [name, durations] of Object.entries(results)) {
  durations.sort((a, b) => a - b);
  console.log(`${name}: median ${durations[2].toFixed(2)} ms (${durations[0].toFixed(2)}–${durations[4].toFixed(2)} ms)`);
}
