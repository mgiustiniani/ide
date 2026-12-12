import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { matchesJvmDraftBases, matchesKotlinSavedSource } from "../apps/desktop/src/features/kotlin-structure/kotlinSavedSource";

const root = await mkdtemp(join(tmpdir(), "ide-base-benchmark-"));
try {
  const documents = await Promise.all(Array.from({ length: 20 }, async (_, index) => {
    const path = join(root, `File${index}.java`);
    const savedBase = `class File${index} {}`.repeat(80);
    await writeFile(path, savedBase);
    return { path, savedBase };
  }));
  const load = async (path: string) => ({ filePath: path, content: await readFile(path, "utf8") });
  const legacy = async () => (await Promise.all(documents.map(({ path, savedBase }) =>
    matchesKotlinSavedSource(load, path, savedBase)))).every(Boolean);
  const bounded = () => matchesJvmDraftBases(load, documents);
  for (let iteration = 0; iteration < 20; iteration++) { await legacy(); await bounded(); }
  const times: Record<string, number[]> = { legacy: [], bounded: [] };
  for (let iteration = 0; iteration < 200; iteration++) {
    const runs = iteration % 2 ? [["bounded", bounded], ["legacy", legacy]] as const
      : [["legacy", legacy], ["bounded", bounded]] as const;
    for (const [name, run] of runs) {
      const start = performance.now();
      if (!await run()) throw new Error("A benchmark input changed during inspection");
      times[name].push(performance.now() - start);
    }
  }
  for (const [name, values] of Object.entries(times)) {
    values.sort((left, right) => left - right);
    console.log(`${name}: p50=${values[99].toFixed(3)} ms p95=${values[189].toFixed(3)} ms`);
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
