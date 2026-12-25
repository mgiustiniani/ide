#!/usr/bin/env node
/**
 * Check, verify digest (and optional signature), and optionally apply a
 * Paranoid IDE Linux AppImage update using `--replace-appimage`.
 * Default mode is check-only; pass `--apply` to execute replacement.
 */
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { validateReleaseManifest, verifyArtifactDigest } from "./manifest.mjs";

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

async function loadManifest(source) {
  if (/^https?:\/\//i.test(source)) {
    const res = await fetch(source);
    if (!res.ok) throw new Error(`Failed to fetch manifest (${res.status}): ${source}`);
    return res.json();
  }
  return JSON.parse(readFileSync(resolve(source), "utf8"));
}

async function resolveArtifact(manifestSource, manifest, workDir) {
  const url = manifest.artifactUrl;
  if (/^https?:\/\//i.test(url)) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to download artifact (${res.status}): ${url}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    const dest = join(resolve(workDir), manifest.filename);
    writeFileSync(dest, bytes);
    return dest;
  }
  const baseDir = dirname(resolve(manifestSource));
  const localPath = resolve(baseDir, url);
  if (!existsSync(localPath)) {
    throw new Error(`Referenced local artifact not found: ${localPath}`);
  }
  return localPath;
}

export async function checkAndApplyUpdate(options) {
  const raw = await loadManifest(options.manifest);
  const manifest = validateReleaseManifest(raw, options.channel);

  if (options["require-signature"]) {
    if (!manifest.signature || typeof options["verify-command"] !== "string") {
      throw new Error("Signature verification is required, but manifest signature or --verify-command is missing.");
    }
    const manifestDir = dirname(resolve(options.manifest));
    const sigPath = resolve(manifestDir, manifest.signature);
    const res = spawnSync(options["verify-command"], [resolve(options.manifest), sigPath], { stdio: "inherit" });
    if (res.status !== 0) {
      throw new Error(`Signature verification failed (exit ${res.status}).`);
    }
  }

  const artifactPath = await resolveArtifact(options.manifest, manifest, options["work-dir"] ?? process.cwd());
  const verifiedDigest = await verifyArtifactDigest(artifactPath, manifest.sha256);

  if (!options.apply) {
    return { applied: false, artifactPath, verifiedDigest, manifest };
  }

  chmodSync(artifactPath, 0o755);
  const run = spawnSync(artifactPath, ["--replace-appimage"], { stdio: "inherit" });
  if (run.status !== 0) {
    throw new Error(`AppImage replacement failed (exit ${run.status}).`);
  }
  return { applied: true, artifactPath, verifiedDigest, manifest };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.manifest) {
    console.error(
      "Usage: apply-update.mjs --manifest <path-or-url> [--channel preview|stable] [--work-dir <dir>] [--require-signature --verify-command <cmd>] [--apply]",
    );
    process.exit(2);
  }
  checkAndApplyUpdate(args)
    .then(({ applied, manifest, verifiedDigest }) => {
      console.log(
        `${applied ? "Applied" : "Verified"} ${manifest.product} ${manifest.version} (${manifest.channel}) sha256=${verifiedDigest}`,
      );
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
