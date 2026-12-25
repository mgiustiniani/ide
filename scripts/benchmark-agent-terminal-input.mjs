import { performance } from "node:perf_hooks";
import { AgentTerminalInputQueue } from "../apps/desktop/src/features/agent-terminal/AgentTerminalInputQueue.ts";

const count = 20_000;

async function measure(bounded) {
  const queue = new AgentTerminalInputQueue();
  const authority = {};
  let written = 0;
  let finish;
  const complete = new Promise((resolve) => { finish = resolve; });
  const send = async (data) => {
    if (data.length !== 1 || data[0] !== 120) throw new Error("Terminal input changed");
    if (++written === count) finish();
  };
  const fail = (error) => { throw error; };
  let tail = Promise.resolve();
  const start = performance.now();
  for (let index = 0; index < count; index += 1) {
    if (bounded) {
      if (!queue.submit(authority, "x", send, fail)) throw new Error("Terminal input was refused");
    } else {
      const bytes = new TextEncoder().encode("x");
      tail = tail.then(() => send(bytes)).catch(fail);
    }
  }
  await complete;
  return performance.now() - start;
}

await measure(false);
await measure(true);
const original = [];
const bounded = [];
for (let run = 0; run < 5; run += 1) {
  original.push(await measure(false));
  bounded.push(await measure(true));
}
const median = (times) => times.slice().sort((left, right) => left - right)[2];
console.log(JSON.stringify({ count, originalMs: median(original), boundedMs: median(bounded) }));
