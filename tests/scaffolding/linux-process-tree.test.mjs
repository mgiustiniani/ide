import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { linuxChildProcessIds } from "../story/support/linux-process-tree.mjs";

test("collects and deduplicates children from all surviving threads", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "ide-process-tree-"));
  try {
    for (const tid of ["101", "102", "103"]) await mkdir(path.join(root, "101", "task", tid), { recursive: true });
    await writeFile(path.join(root, "101", "task", "101", "children"), "201 202\n");
    await writeFile(path.join(root, "101", "task", "102", "children"), "202 203\n");
    assert.deepEqual((await linuxChildProcessIds(101, root)).sort(), [201, 202, 203]);
    assert.deepEqual(await linuxChildProcessIds(0, root), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("finds a real child spawned by a non-leader thread", { skip: process.platform !== "linux" }, async () => {
  const code = [
    "import subprocess, sys, threading",
    "def run():",
    "    child = subprocess.Popen(['/usr/bin/sleep', '30'])",
    "    print(child.pid, flush=True)",
    "    try: sys.stdin.readline()",
    "    finally: child.terminate(); child.wait()",
    "thread = threading.Thread(target=run)",
    "thread.start()",
    "thread.join()",
  ].join("\n");
  const parent = spawn("/usr/bin/python3", ["-u", "-c", code], { detached: true, stdio: ["pipe", "pipe", "pipe"] });
  const exit = once(parent, "exit");
  const output = createInterface({ input: parent.stdout });
  let deadline;
  try {
    const [chunk] = await Promise.race([
      once(output, "line"),
      exit.then(() => { throw new Error("fixture exited before reporting its child"); }),
      new Promise((_resolve, reject) => { deadline = setTimeout(() => reject(new Error("fixture did not start")), 5_000); }),
    ]);
    const childPid = Number(String(chunk).trim());
    assert.ok(Number.isSafeInteger(childPid) && childPid > 0);
    assert.ok((await linuxChildProcessIds(parent.pid)).includes(childPid));
  } finally {
    clearTimeout(deadline);
    output.close();
    parent.stdin.end("\n");
    const completed = await Promise.race([exit.then(() => true), new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 3_000);
      timer.unref();
    })]);
    if (!completed && parent.pid && parent.exitCode === null) {
      process.kill(-parent.pid, "SIGKILL");
      await exit;
    }
  }
});
