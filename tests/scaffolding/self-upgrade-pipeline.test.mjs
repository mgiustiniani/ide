import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { publishRelease } from "../../scripts/self-upgrade/publish-release.mjs";
import { checkAndApplyUpdate } from "../../scripts/self-upgrade/apply-update.mjs";
import { validateReleaseManifest } from "../../scripts/self-upgrade/manifest.mjs";

function makeTempAppImage(dir, content = "fake-appimage-payload") {
  const file = join(dir, "IDE_0.1.0-alpha_amd64.AppImage");
  writeFileSync(file, content);
  return file;
}

test("publishes manifest atomically and verifies check-only update", async () => {
  const root = mkdtempSync(join(tmpdir(), "ide-self-upgrade-"));
  try {
    const appimage = makeTempAppImage(root, "verified-bytes-v1");
    const outDir = join(root, "repo");
    const published = await publishRelease({
      appimage,
      version: "0.1.0-alpha.1",
      channel: "preview",
      "out-dir": outDir,
      "glibc-max": "2.39",
    });
    const manifest = JSON.parse(readFileSync(published.channelPointer, "utf8"));
    assert.equal(validateReleaseManifest(manifest, "preview").version, "0.1.0-alpha.1");
    assert.equal(manifest.glibcMax, "2.39");

    const checked = await checkAndApplyUpdate({
      manifest: published.channelPointer,
      channel: "preview",
      apply: false,
    });
    assert.equal(checked.applied, false);
    assert.equal(checked.verifiedDigest, manifest.sha256);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fails closed when the staged artifact digest does not match the manifest", async () => {
  const root = mkdtempSync(join(tmpdir(), "ide-self-upgrade-tamper-"));
  try {
    const appimage = makeTempAppImage(root, "clean-bytes");
    const outDir = join(root, "repo");
    const published = await publishRelease({
      appimage,
      version: "0.1.0-alpha.2",
      channel: "stable",
      "out-dir": outDir,
    });
    // Tamper with staged artifact after publication.
    writeFileSync(published.stagedArtifact, "tampered-bytes");
    await assert.rejects(
      () =>
        checkAndApplyUpdate({
          manifest: published.channelPointer,
          channel: "stable",
          apply: false,
        }),
      /SHA-256 mismatch/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rejects channel mismatch and missing required signature", async () => {
  const root = mkdtempSync(join(tmpdir(), "ide-self-upgrade-guard-"));
  try {
    const appimage = makeTempAppImage(root);
    const outDir = join(root, "repo");
    const published = await publishRelease({
      appimage,
      version: "0.1.0-alpha.3",
      channel: "preview",
      "out-dir": outDir,
    });
    await assert.rejects(
      () =>
        checkAndApplyUpdate({
          manifest: published.channelPointer,
          channel: "stable",
          apply: false,
        }),
      /channel mismatch/,
    );
    await assert.rejects(
      () =>
        checkAndApplyUpdate({
          manifest: published.channelPointer,
          channel: "preview",
          "require-signature": true,
          apply: false,
        }),
      /Signature verification is required/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
