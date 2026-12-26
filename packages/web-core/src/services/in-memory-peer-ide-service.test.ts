import { describe, expect, it, vi } from "vitest";
import {
  KNOWN_AGENT_HARNESS_IDS,
  PEER_IDE_PROTOCOL_VERSION,
  describeAgentHarness,
  type PeerDeployManifest,
} from "@ide/contracts";
import { InMemoryPeerIdeService } from "./in-memory-peer-ide-service";

const FINGERPRINT = "a".repeat(64);
const BUNDLE_SHA = "b".repeat(64);
const FILE_SHA_1 = "c".repeat(64);
const FILE_SHA_2 = "d".repeat(64);

function makeManifest(sha = FILE_SHA_1): PeerDeployManifest {
  return {
    schemaVersion: PEER_IDE_PROTOCOL_VERSION,
    gameProfile: "xcom2",
    bundleId: "bundle-1",
    bundleSha256: BUNDLE_SHA,
    bundleSizeBytes: 128,
    files: [{ relativePath: "Config/XComMod.ini", sizeBytes: 128, sha256: sha }],
    createdAt: "2026-12-26T20:00:00.000Z",
  };
}

describe("InMemoryPeerIdeService", () => {
  it("pairs with a one-time code, pins fingerprint, and disconnects views on revoke", async () => {
    const service = new InMemoryPeerIdeService({ fingerprintSha256: FINGERPRINT });
    const challenge = await service.createPairingChallenge();
    const { peer, verifiedFingerprintSha256 } = await service.requestPairing({
      endpoint: "https://win-rig.local:8443",
      code: challenge.code,
      authMode: "paired-token",
      requestedCapabilities: ["view:read", "deploy:plan", "deploy:apply"],
    });
    expect(verifiedFingerprintSha256).toBe(FINGERPRINT);

    // One-time code cannot be reused.
    await expect(
      service.requestPairing({
        endpoint: "https://win-rig.local:8443",
        code: challenge.code,
        authMode: "paired-token",
        requestedCapabilities: ["view:read"],
      }),
    ).rejects.toThrow(/consumed/i);

    const views = await service.listSharedViews(peer.peerId);
    const onSnapshot = vi.fn();
    service.subscribeView(peer.peerId, views[0]!.viewId, onSnapshot);
    expect(onSnapshot).toHaveBeenLastCalledWith(
      expect.objectContaining({ connectionState: "connected" }),
    );

    await service.revokePeer(peer.peerId);
    expect(onSnapshot).toHaveBeenLastCalledWith(
      expect.objectContaining({ connectionState: "disconnected" }),
    );
    expect(await service.listPeers()).toHaveLength(0);
  });

  it("enforces two-phase digest-verified deploy and explicit conflict consent", async () => {
    const service = new InMemoryPeerIdeService({
      fingerprintSha256: FINGERPRINT,
      existingFiles: new Map([["Config/XComMod.ini", FILE_SHA_2]]),
    });
    const challenge = await service.createPairingChallenge();
    const { peer } = await service.requestPairing({
      endpoint: "https://win-rig.local:8443",
      code: challenge.code,
      authMode: "mtls-pki",
      requestedCapabilities: ["deploy:plan", "deploy:apply"],
    });

    const plan = await service.planDeploy(peer.peerId, makeManifest(FILE_SHA_1));
    expect(plan.hasConflicts).toBe(true);

    // Wrong digest refused.
    const wrongDigest = await service.applyDeploy(peer.peerId, {
      planId: plan.planId,
      approvedBundleSha256: "0".repeat(64),
      allowReplaceExisting: true,
    });
    expect(wrongDigest.outcome).toBe("refused");

    // Missing replacement consent refused.
    const noConsent = await service.applyDeploy(peer.peerId, {
      planId: plan.planId,
      approvedBundleSha256: BUNDLE_SHA,
      allowReplaceExisting: false,
    });
    expect(noConsent.outcome).toBe("refused");

    // Exact approved apply succeeds.
    const applied = await service.applyDeploy(peer.peerId, {
      planId: plan.planId,
      approvedBundleSha256: BUNDLE_SHA,
      allowReplaceExisting: true,
    });
    expect(applied.outcome).toBe("applied");
    expect(applied.appliedFiles).toBe(1);
  });

  it("rejects expired pairing codes, traversal paths, and revoked peer deploys", async () => {
    let clock = 1_000;
    const service = new InMemoryPeerIdeService({
      fingerprintSha256: FINGERPRINT,
      challengeTtlMs: 5_000,
      now: () => clock,
    });
    const expired = await service.createPairingChallenge();
    clock += 10_000;
    await expect(
      service.requestPairing({
        endpoint: "https://win-rig.local:8443",
        code: expired.code,
        authMode: "paired-token",
        requestedCapabilities: ["deploy:plan"],
      }),
    ).rejects.toThrow(/expired/i);

    const active = await service.createPairingChallenge();
    const { peer } = await service.requestPairing({
      endpoint: "https://win-rig.local:8443",
      code: active.code,
      authMode: "paired-token",
      requestedCapabilities: ["deploy:plan", "deploy:apply"],
    });
    await expect(
      service.planDeploy(peer.peerId, {
        ...makeManifest(),
        files: [{ relativePath: "../evil.ini", sizeBytes: 128, sha256: FILE_SHA_1 }],
      }),
    ).rejects.toThrow();

    await service.revokePeer(peer.peerId);
    await expect(service.planDeploy(peer.peerId, makeManifest())).rejects.toThrow();
  });

  it("describes implemented CLI harnesses separately from planned Synapse-LIE service", () => {
    expect(KNOWN_AGENT_HARNESS_IDS).toEqual([
      "pi",
      "pi-local-model",
      "codex",
      "antigravity",
      "synapse-lie",
    ]);
    expect(describeAgentHarness("pi")?.status).toBe("implemented");
    expect(describeAgentHarness("codex")?.status).toBe("implemented");
    expect(describeAgentHarness("antigravity")?.status).toBe("implemented");
    expect(describeAgentHarness("synapse-lie")).toEqual({
      id: "synapse-lie",
      label: "Synapse-LIE",
      kind: "inference-service",
      status: "planned",
      serviceType: "_synapse-lie._tcp",
    });
    expect(describeAgentHarness("unknown-harness")).toBeUndefined();
  });
});
