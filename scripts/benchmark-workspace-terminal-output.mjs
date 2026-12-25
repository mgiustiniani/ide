import { performance } from "node:perf_hooks";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Measure the controller's existing output-acceptance path without a UI or provider I/O.
// Pass another checkout's controller path to compare revisions with the same fixture.
const implementation = process.argv[2] ?? "packages/web-core/src/terminal/WorkspaceTerminalController.ts";
const { WorkspaceTerminalController } = await import(pathToFileURL(path.resolve(implementation)).href);
const controller = new WorkspaceTerminalController({});

for (const size of [128, 65_536]) {
  const dataBase64 = Buffer.alloc(size, 0x78).toString("base64");
  const snapshot = { firstCursor: 0, nextCursor: size, endCursor: size, reset: false, dataBase64 };
  let delivered = 0;
  const record = { cursor: 0, feed: { append: (bytes) => { delivered += bytes.length; return false; } } };
  const samples = [];
  for (let run = 0; run < 6; run++) {
    const start = performance.now();
    for (let index = 0; index < 200; index++) {
      record.cursor = 0;
      controller.accept(record, snapshot);
    }
    const elapsed = performance.now() - start;
    if (run > 0) samples.push(elapsed);
  }
  if (delivered !== size * 200 * 6) throw new Error("Output was not delivered as expected.");
  samples.sort((a, b) => a - b);
  console.log(`${size} bytes: median ${samples[2].toFixed(2)} ms / 200 chunks`);
}
