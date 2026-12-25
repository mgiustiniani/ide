import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { verifyEmbeddedRuntime } from "../../scripts/linux-appimage-runtime.mjs";

const digestSection = "  [22] .digest_md5 PROGBITS 0000000000000010 000010 000010 00 WA 0 0 1\n";

test("the AppImage must retain the pinned runtime and start its payload at the expected offset", () => {
  const runtime = Buffer.alloc(64, 0x7f);
  const prefix = Buffer.concat([runtime, Buffer.from("hsqs")]);
  prefix.fill(0x33, 16, 32);
  verifyEmbeddedRuntime(runtime, prefix, digestSection);

  for (const index of [0, 15, 32, 63]) {
    const changed = Buffer.from(prefix);
    changed[index] ^= 0xff;
    assert.throws(() => verifyEmbeddedRuntime(runtime, changed, digestSection), /different runtime/);
  }
  assert.throws(() => verifyEmbeddedRuntime(runtime, prefix.subarray(0, -1), digestSection), /payload/);
  assert.throws(() => verifyEmbeddedRuntime(runtime, prefix, ""), /digest section/);
  const outOfBounds = digestSection.replace(" 000010 000010 00", " 000040 000010 00");
  assert.throws(() => verifyEmbeddedRuntime(runtime, prefix, outOfBounds), /digest section/);
});

test("a cached runtime with the wrong digest cannot replace the verified destination", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "appimage-runtime-test-"));
  const candidate = path.join(directory, "candidate");
  const destination = path.join(directory, "runtime-x86_64");
  try {
    await writeFile(candidate, Buffer.alloc(944632));
    await writeFile(destination, "previous destination");
    const run = promisify(execFile);
    await assert.rejects(run(process.execPath, [
      "scripts/linux-appimage-runtime.mjs", "prepare", destination, candidate,
    ]), { code: 1, stderr: "AppImage runtime SHA-256 does not match the pinned release.\n" });
    assert.equal(await readFile(destination, "utf8"), "previous destination");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
