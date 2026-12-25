#!/usr/bin/env node
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdtemp, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const RUNTIME = {
  url: "https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64",
  sha256: "2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d",
  size: 944632,
};
const SQUASHFS_MAGIC = Buffer.from("hsqs");
const run = promisify(execFile);

async function readVerifiedRuntime(file) {
  if ((await stat(file)).size !== RUNTIME.size) throw new Error("Unexpected AppImage runtime size.");
  const runtime = await readFile(file);
  if (createHash("sha256").update(runtime).digest("hex") !== RUNTIME.sha256) {
    throw new Error("AppImage runtime SHA-256 does not match the pinned release.");
  }
  return runtime;
}

async function prepareRuntime(destination, retainedFile) {
  const staging = await mkdtemp(path.join(path.dirname(destination), ".appimage-runtime-"));
  const stagedFile = path.join(staging, "runtime-x86_64");
  try {
    if (retainedFile) await copyFile(retainedFile, stagedFile);
    else await run("curl", [
      "--disable", "--fail", "--location", "--silent", "--show-error",
      "--proto", "=https", "--proto-redir", "=https",
      "--connect-timeout", "10", "--max-time", "60", "--max-filesize", String(RUNTIME.size),
      "--output", stagedFile, RUNTIME.url,
    ]);
    await readVerifiedRuntime(stagedFile);
    await rename(stagedFile, destination);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export function verifyEmbeddedRuntime(runtime, prefix, sectionHeaders) {
  // appimagetool stamps the archive digest into this reserved field of an unsigned runtime.
  const digest = /^\s*\[\s*\d+\]\s+\.digest_md5\s+PROGBITS\s+[\da-f]+\s+([\da-f]+)\s+([\da-f]+)\s/mu
    .exec(sectionHeaders);
  const offset = Number.parseInt(digest?.[1], 16);
  const size = Number.parseInt(digest?.[2], 16);
  if (size !== 16 || !Number.isSafeInteger(offset) || offset === 0 || offset + size > runtime.length) {
    throw new Error("Invalid AppImage runtime digest section.");
  }
  if (!prefix.subarray(runtime.length).equals(SQUASHFS_MAGIC)) {
    throw new Error("AppImage SquashFS payload does not start after the pinned runtime.");
  }
  if (!prefix.subarray(0, offset).equals(runtime.subarray(0, offset)) ||
      !prefix.subarray(offset + size, runtime.length).equals(runtime.subarray(offset + size))) {
    throw new Error("AppImage embeds a different runtime from the pinned release.");
  }
}

async function verifyPackage(runtimeFile, appImage) {
  const runtime = await readVerifiedRuntime(runtimeFile);
  const { stdout } = await run("readelf", ["--wide", "--section-headers", "--", runtimeFile], {
    encoding: "utf8", env: { ...process.env, LC_ALL: "C" },
  });
  const chunks = [];
  for await (const chunk of createReadStream(appImage, { end: runtime.length + SQUASHFS_MAGIC.length - 1 })) {
    chunks.push(chunk);
  }
  verifyEmbeddedRuntime(runtime, Buffer.concat(chunks), stdout);
}

async function main([command, location, input, ...extra]) {
  if (command === "prepare" && location && extra.length === 0) {
    await prepareRuntime(path.resolve(location), input);
    console.log("Prepared verified AppImage runtime 20251108 for Linux x86-64.");
  } else if (command === "verify" && location && input && extra.length === 0) {
    await verifyPackage(location, input);
    console.log("The AppImage embeds the pinned Linux x86-64 runtime.");
  } else {
    throw new Error(
      "Usage: linux-appimage-runtime.mjs prepare DESTINATION [CACHED_RUNTIME] or verify RUNTIME APPIMAGE",
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
