import { constants } from "node:fs";
import { access, mkdir, readdir, realpath, symlink } from "node:fs/promises";
import path from "node:path";

/** Constructs a fixture PATH with one discovered executable withheld. */
export async function pathsWithoutAgent(root: string, searchPath: string, agent: string): Promise<string[]> {
  const paths = searchPath.split(path.delimiter).filter(path.isAbsolute);
  const directories = new Set(await Promise.all(paths.map(directory => realpath(directory).catch(() => directory))));
  const result: string[] = [];
  for (const directory of directories) {
    const providesAgent = await access(path.join(directory, agent), constants.X_OK).then(() => true, () => false);
    if (!providesAgent) {
      result.push(directory);
      continue;
    }
    const mirror = path.join(root, `agent-path-${agent}-${result.length}`);
    await mkdir(mirror);
    const entries = (await readdir(directory)).filter(name => name !== agent);
    await Promise.all(entries.map(name => symlink(path.join(directory, name), path.join(mirror, name))));
    result.push(mirror);
  }
  return result;
}
