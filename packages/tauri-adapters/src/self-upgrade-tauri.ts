import type { ReleaseChannel, UpdateCheckRequest, UpdateCheckResult } from "@ide/contracts";
import type { SelfUpgradePort } from "@ide/web-core/ports";
import { invokeTauri } from "./errors";

const SHA256_HEX = /^[0-9a-f]{64}$/;
const CHANNELS = new Set<ReleaseChannel>(["preview", "stable"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function validateUpdateCheckResult(
  value: unknown,
  expectedChannel: ReleaseChannel,
): UpdateCheckResult {
  if (
    !isRecord(value) ||
    typeof value.currentVersion !== "string" ||
    !value.currentVersion.trim() ||
    !CHANNELS.has(value.channel as ReleaseChannel) ||
    value.channel !== expectedChannel ||
    typeof value.manifestSource !== "string" ||
    typeof value.updateAvailable !== "boolean" ||
    typeof value.signaturePresent !== "boolean" ||
    !isRecord(value.manifest)
  ) {
    throw new Error("Update check returned an invalid response payload.");
  }

  const manifest = value.manifest;
  if (
    manifest.schemaVersion !== 1 ||
    manifest.product !== "paranoid-ide" ||
    manifest.channel !== expectedChannel ||
    typeof manifest.version !== "string" ||
    !manifest.version.trim() ||
    typeof manifest.filename !== "string" ||
    !manifest.filename.trim() ||
    typeof manifest.platform !== "string" ||
    typeof manifest.format !== "string" ||
    !Number.isSafeInteger(manifest.sizeBytes) ||
    Number(manifest.sizeBytes) <= 0 ||
    typeof manifest.sha256 !== "string" ||
    !SHA256_HEX.test(manifest.sha256) ||
    typeof manifest.artifactUrl !== "string" ||
    !manifest.artifactUrl.trim() ||
    !(manifest.glibcMax === null || typeof manifest.glibcMax === "string") ||
    !(manifest.signature === null || typeof manifest.signature === "string") ||
    !(manifest.publishedAt === null || typeof manifest.publishedAt === "string")
  ) {
    throw new Error("Release manifest failed schema validation.");
  }

  return value as unknown as UpdateCheckResult;
}

export class TauriSelfUpgradeAdapter implements SelfUpgradePort {
  async checkForUpdate(request: UpdateCheckRequest): Promise<UpdateCheckResult> {
    const raw = await invokeTauri<unknown>("check_for_ide_update", { request });
    return validateUpdateCheckResult(raw, request.channel);
  }
}
