import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

/**
 * Return children spawned by any thread of a Linux process.
 * @param {number} pid
 * @param {string} [procRoot]
 * @returns {Promise<number[]>}
 */
export async function linuxChildProcessIds(pid, procRoot = "/proc") {
  if (!Number.isSafeInteger(pid) || pid <= 0) return [];
  const taskRoot = path.join(procRoot, String(pid), "task");
  let threads;
  try {
    threads = await readdir(taskRoot);
  } catch {
    return [];
  }
  const lists = await Promise.all(threads.filter((tid) => /^\d+$/u.test(tid)).map(async (tid) => {
    try {
      return (await readFile(path.join(taskRoot, tid, "children"), "utf8"))
        .trim().split(/\s+/u).filter(Boolean).map(Number)
        .filter((child) => Number.isSafeInteger(child) && child > 0);
    } catch {
      // Threads can disappear while their process is being inspected.
      return [];
    }
  }));
  return [...new Set(lists.flat())];
}
