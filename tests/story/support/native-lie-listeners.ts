import { readdir, readFile, readlink } from "node:fs/promises";

/** Prove both loopback listeners belong to the child before sending it test input. */
export async function ownsLieListeners(pid: number, ports: readonly number[]): Promise<boolean> {
  try {
    const fdRoot = `/proc/${pid}/fd`;
    const descriptors = await readdir(fdRoot);
    const targets = await Promise.all(descriptors.map((fd) => readlink(`${fdRoot}/${fd}`).catch(() => "")));
    const sockets = new Set(targets.map((target) => /^socket:\[(\d+)\]$/u.exec(target)?.[1]).filter(Boolean));
    const tcp = await readFile(`/proc/${pid}/net/tcp`, "utf8");
    const listeners = tcp.split("\n").slice(1).map((line) => line.trim().split(/\s+/u));
    return ports.every((port) => {
      const local = `0100007F:${port.toString(16).toUpperCase().padStart(4, "0")}`;
      return listeners.some((fields) => fields[1] === local && fields[3] === "0A" && sockets.has(fields[9]));
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
