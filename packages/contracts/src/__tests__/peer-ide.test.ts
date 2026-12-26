import { describe, expect, it } from "vitest";
import {
  PEER_IDE_MDNS_SERVICE_TYPE,
  PEER_IDE_PROTOCOL_VERSION,
  normalizeBundleRelativePath,
  validatePeerDeployManifest,
  validatePeerPairingCode,
  type PeerDeployManifest,
} from "../peer-ide";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

function baseManifest(): PeerDeployManifest {
  return {
    schemaVersion: PEER_IDE_PROTOCOL_VERSION,
    gameProfile: "xcom2",
    bundleId: "bundle-001",
    bundleSha256: HASH_A,
    bundleSizeBytes: 1024,
    createdAt: "2026-12-26T12:00:00Z",
    files: [
      {
        relativePath: "Mods\\MyMod\\Src\\Main.uc",
        sizeBytes: 512,
        sha256: HASH_B,
      },
    ],
  };
}

describe("peer-ide contracts", () => {
  it("reuses the _paranoid-ide._tcp DNS-SD service type", () => {
    expect(PEER_IDE_MDNS_SERVICE_TYPE).toBe("_paranoid-ide._tcp");
  });

  it("validates pairing codes in XXXX-XXXX format", () => {
    expect(validatePeerPairingCode(" ab12-cd34 ")).toBe("AB12-CD34");
    expect(() => validatePeerPairingCode("12345678")).toThrow();
    expect(() => validatePeerPairingCode("AB-12")).toThrow();
  });

  it("normalizes relative bundle paths and rejects unsafe paths", () => {
    expect(normalizeBundleRelativePath("Mods\\MyMod\\Config.ini")).toBe("Mods/MyMod/Config.ini");
    expect(() => normalizeBundleRelativePath("/etc/passwd")).toThrow();
    expect(() => normalizeBundleRelativePath("C:\\Games\\XCOM2\\Mod.ini")).toThrow();
    expect(() => normalizeBundleRelativePath("Mods/../Secret.ini")).toThrow();
    expect(() => normalizeBundleRelativePath("Mods//Double.ini")).toThrow();
    expect(() => normalizeBundleRelativePath("Mods/./Dot.ini")).toThrow();
    expect(() => normalizeBundleRelativePath("bad\u0000name")).toThrow();
  });

  it("validates deploy manifests and rejects duplicates or bad digests", () => {
    const normalized = validatePeerDeployManifest(baseManifest());
    expect(normalized.files[0]!.relativePath).toBe("Mods/MyMod/Src/Main.uc");

    expect(() =>
      validatePeerDeployManifest({
        ...baseManifest(),
        files: [
          { relativePath: "a\\b.ini", sizeBytes: 1, sha256: HASH_B },
          { relativePath: "a/b.ini", sizeBytes: 1, sha256: HASH_B },
        ],
      }),
    ).toThrow(/Duplicate/);

    expect(() =>
      validatePeerDeployManifest({ ...baseManifest(), bundleSha256: "NOT-HEX" }),
    ).toThrow(/SHA-256/);

    expect(() =>
      validatePeerDeployManifest({ ...baseManifest(), bundleSizeBytes: 0 }),
    ).toThrow(/positive/);

    expect(() =>
      validatePeerDeployManifest({ ...baseManifest(), gameProfile: "XCOM 2!" }),
    ).toThrow(/Game profile/);
  });
});
