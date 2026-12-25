import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import path from "node:path";

// Isolate adapter projection from the filesystem, renderer and Tauri transport.
const count = 10_000;
const root = "/benchmark/workspace";
const children = Array.from({ length: count }, (_, index) => {
  const name = index % 20 === 0 ? `file\\${index}.uc` : `file-${index}.java`;
  return { name, path: `${root}/${name}`, type: "file" };
});
globalThis.window = { __TAURI_INTERNALS__: { invoke: async () => ({
  name: "workspace", path: root, type: "directory", workspaceGeneration: 1, children,
}) } };
const adapterFile = process.argv[2] ?? "packages/tauri-adapters/src/file-tree-tauri.ts";
const { TauriFileTreeAdapter } = await import(pathToFileURL(path.resolve(adapterFile)).href);
const adapter = new TauriFileTreeAdapter();
const samples = [];
for (let run = 0; run < 15; run += 1) {
  const start = performance.now();
  const nodes = await adapter.getRoot();
  const elapsed = performance.now() - start;
  if (nodes.length !== count) throw new Error("fixture projection lost entries");
  if (run >= 5) samples.push(elapsed);
}
samples.sort((left, right) => left - right);
const median = (samples[4] + samples[5]) / 2;
console.log(JSON.stringify({ entries: count, warmups: 5, samples: 10, medianMs: median, maxMs: samples.at(-1) }));
