import { performance } from "node:perf_hooks";
import { LatestResizeQueue } from "../apps/desktop/src/features/agent-terminal/LatestResizeQueue.ts";

const count = 20_000;

async function measure(queued) {
  const queue = new LatestResizeQueue();
  const authority = {};
  let calls = 0;
  let last = -1;
  const start = performance.now();
  for (let size = 0; size < count; size += 1) {
    const send = async () => { calls += 1; last = size; };
    if (queued) queue.submit(authority, send);
    else void send();
  }
  await new Promise((resolve) => setImmediate(resolve));
  if (last !== count - 1) throw new Error("Last resize was not delivered");
  return { calls, milliseconds: performance.now() - start };
}

for (const queued of [false, true]) {
  await measure(queued);
  const results = [];
  for (let run = 0; run < 5; run += 1) results.push(await measure(queued));
  const times = results.map((result) => result.milliseconds).sort((a, b) => a - b);
  console.log(JSON.stringify({ queued, count, calls: results[0].calls, medianMs: times[2] }));
}
