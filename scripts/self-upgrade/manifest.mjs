import { createHash } from "node:crypto";
import { createReadStream, statSync } from "node:fs";
import { basename } from "node:path";

export const VALID_CHANNELS = new Set(["preview", "stable"]);
export const SHA256_HEX = /^[0-9a-f]{64}$/;

export function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

export function buildReleaseManifest({
  channel,
  version,
  filePath,
  sha256,
  glibcMax = null,
  artifactUrl = null,
  signature = null,
  publishedAt = new Date().toISOString(),
}) {
  if (!VALID_CHANNELS.has(channel)) {
    throw new Error(`Invalid release channel "${channel}". Expected "preview" or "stable".`);
  }
  if (typeof version !== "string" || !version.trim() || version.length > 64) {
    throw new Error("Release version must be a non-empty string (max 64 chars).");
  }
  if (typeof sha256 !== "string" || !SHA256_HEX.test(sha256)) {
    throw new Error("Release SHA-256 must be a 64-character lowercase hex digest.");
  }
  const filename = basename(filePath);
  const sizeBytes = statSync(filePath).size;
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
    throw new Error("Release artifact must be a non-empty file.");
  }
  return {
    schemaVersion: 1,
    product: "paranoid-ide",
    platform: "linux-x86_64",
    format: "appimage",
    channel,
    version: version.trim(),
    filename,
    sizeBytes,
    sha256,
    glibcMax,
    artifactUrl: artifactUrl ?? `../releases/${version.trim()}/${filename}`,
    signature,
    publishedAt,
  };
}

export function validateReleaseManifest(manifest, expectedChannel) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("Invalid release manifest: expected JSON object.");
  }
  if (manifest.schemaVersion !== 1 || manifest.product !== "paranoid-ide") {
    throw new Error("Unsupported release manifest schema or product identity.");
  }
  if (!VALID_CHANNELS.has(manifest.channel)) {
    throw new Error(`Unsupported release channel: ${manifest.channel}`);
  }
  if (expectedChannel && manifest.channel !== expectedChannel) {
    throw new Error(
      `Release manifest channel mismatch: expected "${expectedChannel}", got "${manifest.channel}".`,
    );
  }
  if (typeof manifest.version !== "string" || !manifest.version.trim()) {
    throw new Error("Release manifest is missing version.");
  }
  if (typeof manifest.filename !== "string" || !manifest.filename.trim()) {
    throw new Error("Release manifest is missing filename.");
  }
  if (!Number.isSafeInteger(manifest.sizeBytes) || manifest.sizeBytes <= 0) {
    throw new Error("Release manifest has invalid sizeBytes.");
  }
  if (typeof manifest.sha256 !== "string" || !SHA256_HEX.test(manifest.sha256)) {
    throw new Error("Release manifest has invalid sha256 digest.");
  }
  if (typeof manifest.artifactUrl !== "string" || !manifest.artifactUrl.trim()) {
    throw new Error("Release manifest is missing artifactUrl.");
  }
  return manifest;
}

export async function verifyArtifactDigest(filePath, expectedSha256) {
  if (!SHA256_HEX.test(expectedSha256)) {
    throw new Error("Expected SHA-256 digest is malformed.");
  }
  const actual = await sha256File(filePath);
  if (actual !== expectedSha256) {
    throw new Error(`Artifact SHA-256 mismatch: expected ${expectedSha256}, got ${actual}.`);
  }
  return actual;
}
