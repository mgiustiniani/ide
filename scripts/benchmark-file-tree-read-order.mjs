import { performance } from "node:perf_hooks";
import path from "node:path";
import { pathToFileURL } from "node:url";

const policyFile = process.argv[2] ?? "packages/web-core/src/view-models/file-tree-read-order.ts";
const { FileTreeReadOrder } = await import(pathToFileURL(path.resolve(policyFile)).href);

const folders = Array.from({ length: 1_000 }, (_, index) => {
  const path = `folder-${index}`;
  return { id: path, name: path, path, type: "folder", children: Array.from({ length: 10 }, (_, child) => ({
    id: `${path}/file-${child}`, name: `file-${child}`, path: `${path}/file-${child}`, type: "file",
  })) };
});
const independentFolders = folders.map(folder => {
  const path = `${folder.path}/nested`;
  return { path, children: [{ id: `${path}/file`, name: "file", path: `${path}/file`, type: "file" }] };
});

function sample(overlaps) {
  const order = new FileTreeReadOrder();
  const root = order.beginRoot();
  for (let index = 0; index < overlaps; index++) {
    const path = `folder-${index}`;
    const folder = order.beginFolder(path);
    order.publishFolder(folder, [{ id: `${path}/new`, name: "new", path: `${path}/new`, type: "file" }]);
    order.endFolder(folder);
  }
  const start = performance.now();
  const result = order.publishRoot(root, folders);
  const elapsed = performance.now() - start;
  order.endRoot(root);
  if (result.length !== folders.length || (overlaps && result[0].children[0].name !== "new"))
    throw new Error("Tree reconciliation did not preserve the fixture.");
  return elapsed;
}

function measure(overlaps) {
  const values = Array.from({ length: 40 }, () => sample(overlaps)).slice(10).sort((a, b) => a - b);
  return { overlaps, medianMs: (values[14] + values[15]) / 2, maxMs: values.at(-1) };
}

function independent() {
  const start = performance.now();
  const order = new FileTreeReadOrder();
  const reads = independentFolders.map(folder => order.beginFolder(folder.path));
  for (let index = reads.length - 1; index >= 0; index--) {
    order.publishFolder(reads[index], independentFolders[index].children);
    order.endFolder(reads[index]);
  }
  return performance.now() - start;
}

const independentSamples = Array.from({ length: 15 }, independent).slice(5).sort((a, b) => a - b);
console.log(JSON.stringify({ folders: 1_000, files: 10_000, warmups: 10, samples: 30,
  results: [measure(0), measure(100)], independent: { reads: 1_000, warmups: 5, samples: 10,
    medianMs: (independentSamples[4] + independentSamples[5]) / 2, maxMs: independentSamples.at(-1) } }));
