#!/usr/bin/env node
/**
 * Stage, optionally sign (Magrathea PKI hook), publish atomically to a local
 * channel pointer (or S3-compatible Magrathea ObjectStore when configured).
 */
import { copyFileSync, existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildReleaseManifest, sha256File } from "./manifest.mjs";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!key.startsWith("--")) continue;
    const name = key.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith("--")) {
      args[name] = next;
      i++;
    } else {
      args[name] = true;
    }
  }
  return args;
}

function atomicWriteJson(target, data) {
  const tmp = `${target}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  renameSync(tmp, target);
}

export async function publishRelease(options) {
  const appimagePath = resolve(options.appimage);
  if (!existsSync(appimagePath)) {
    throw new Error(`AppImage artifact not found: ${appimagePath}`);
  }
  const outDir = resolve(options["out-dir"]);
  const version = options.version;
  const channel = options.channel ?? "preview";
  const glibcMax = options["glibc-max"] ?? null;
  const filename = basename(appimagePath);

  const releaseDir = join(outDir, "releases", version);
  const channelsDir = join(outDir, "channels");
  mkdirSync(releaseDir, { recursive: true });
  mkdirSync(channelsDir, { recursive: true });

  const stagedArtifact = join(releaseDir, filename);
  copyFileSync(appimagePath, stagedArtifact);
  const sha256 = await sha256File(stagedArtifact);

  const manifest = buildReleaseManifest({
    channel,
    version,
    filePath: stagedArtifact,
    sha256,
    glibcMax,
    artifactUrl: options["artifact-url"] ?? null,
    signature: null,
  });

  const manifestPath = join(releaseDir, `${channel}.json`);
  atomicWriteJson(manifestPath, manifest);

  // Optional external signer hook (e.g. Magrathea PKI / KMS signing CLI).
  if (typeof options["sign-command"] === "string") {
    const sigPath = `${manifestPath}.sig`;
    const res = spawnSync(options["sign-command"], [manifestPath, sigPath], { stdio: "inherit" });
    if (res.status !== 0) {
      throw new Error(`Signing command exited with status ${res.status}.`);
    }
    manifest.signature = basename(sigPath);
    atomicWriteJson(manifestPath, manifest);
  }

  // Atomic local channel pointer switch (mirrors Magrathea Registry semantics).
  const channelPointer = join(channelsDir, `${channel}.json`);
  atomicWriteJson(channelPointer, manifest);

  // Optional S3-compatible upload to Magrathea ObjectStore (explicit opt-in).
  if (options["s3-endpoint"] || options["s3-bucket"]) {
    if (!options["s3-endpoint"] || !options["s3-bucket"]) {
      throw new Error("Both --s3-endpoint and --s3-bucket are required for S3 publication.");
    }
    const base = `s3://${options["s3-bucket"]}/paranoid-ide`;
    for (const [src, dst] of [
      [stagedArtifact, `${base}/releases/${version}/${filename}`],
      [manifestPath, `${base}/channels/${channel}.json`],
    ]) {
      const upload = spawnSync(
        "aws",
        ["--endpoint-url", options["s3-endpoint"], "s3", "cp", src, dst],
        { stdio: "inherit" },
      );
      if (upload.status !== 0) {
        throw new Error(`S3 upload failed for ${dst} (exit ${upload.status}).`);
      }
    }
  }

  return { stagedArtifact, manifestPath, channelPointer, manifest };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.appimage || !args.version || !args["out-dir"]) {
    console.error(
      "Usage: publish-release.mjs --appimage <path> --version <ver> --out-dir <dir> [--channel preview|stable] [--glibc-max 2.39] [--artifact-url <url>] [--sign-command <cmd>] [--s3-endpoint <url> --s3-bucket <bucket>]",
    );
    process.exit(2);
  }
  publishRelease(args)
    .then(({ channelPointer, manifest }) => {
      console.log(`Published ${manifest.product} ${manifest.version} (${manifest.channel}) -> ${channelPointer}`);
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
