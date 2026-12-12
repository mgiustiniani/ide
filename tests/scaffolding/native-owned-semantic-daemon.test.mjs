import { execFile } from "node:child_process";
import test from "node:test";
import { promisify } from "node:util";

test("the native semantic fault fixture signals only an unambiguous owned process",
  { skip: process.platform !== "linux" }, async () => {
    await promisify(execFile)("/usr/bin/python3", ["tests/scaffolding/native-owned-semantic-daemon.test.py"],
      { timeout: 60_000 });
  });
