// ---------------------------------------------------------------------------
// @ide/web-core – In-process Peer IDE protocol service (ADR 0047)
// Reference provider-neutral implementation for tests and loopback simulation.
// Opens NO network listener and does NOT replace TLS/mTLS transport adapters.
// ---------------------------------------------------------------------------

import {
  PEER_IDE_PROTOCOL_VERSION,
  isValidSha256Hex,
  validatePeerDeployManifest,
  validatePeerPairingCode,
  type PeerCapability,
  type PeerDeployApproval,
  type PeerDeployManifest,
  type PeerDeployPlan,
  type PeerDeployPlanItem,
  type PeerDeployResult,
  type PeerIdentity,
  type PeerIdePlatform,
  type PeerIdeRole,
  type PeerPairingChallenge,
  type PeerPairingRequest,
  type PeerPairingResult,
  type PeerSharedViewDescriptor,
  type PeerSharedViewSnapshot,
} from "@ide/contracts";
import type { PeerDeployPort, PeerPairingPort, PeerRemoteViewPort } from "../ports/peer-ide-port";

export interface InMemoryPeerIdeServiceOptions {
  displayName?: string;
  role?: PeerIdeRole;
  platform?: PeerIdePlatform;
  fingerprintSha256: string;
  targetRootLabel?: string;
  existingFiles?: ReadonlyMap<string, string>;
  challengeTtlMs?: number;
  planTtlMs?: number;
  now?: () => number;
}

interface StoredChallenge {
  challenge: PeerPairingChallenge;
  expiresAtMs: number;
  consumed: boolean;
}

interface StoredPlan {
  plan: PeerDeployPlan;
  manifest: PeerDeployManifest;
  expiresAtMs: number;
}

interface ActiveSubscription {
  peerId: string;
  viewId: string;
  descriptor: PeerSharedViewDescriptor;
  revision: number;
  onSnapshot: (snapshot: PeerSharedViewSnapshot<unknown>) => void;
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generatePairingCode(seed: number): string {
  let state = (seed ^ 0x9e3779b9) >>> 0;
  const pick = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return CODE_ALPHABET[state % CODE_ALPHABET.length]!;
  };
  return `${pick()}${pick()}${pick()}${pick()}-${pick()}${pick()}${pick()}${pick()}`;
}

export class InMemoryPeerIdeService
  implements PeerPairingPort, PeerRemoteViewPort, PeerDeployPort
{
  private readonly displayName: string;
  private readonly role: PeerIdeRole;
  private readonly platform: PeerIdePlatform;
  private readonly fingerprintSha256: string;
  private readonly targetRootLabel: string;
  private readonly challengeTtlMs: number;
  private readonly planTtlMs: number;
  private readonly now: () => number;

  private readonly peers = new Map<string, PeerIdentity>();
  private readonly challenges = new Map<string, StoredChallenge>();
  private readonly plans = new Map<string, StoredPlan>();
  private readonly targetFiles = new Map<string, string>();
  private readonly views = new Map<string, PeerSharedViewDescriptor[]>();
  private readonly subscriptions = new Set<ActiveSubscription>();
  private sequence = 0;

  constructor(options: InMemoryPeerIdeServiceOptions) {
    if (!isValidSha256Hex(options.fingerprintSha256)) {
      throw new Error("Peer fingerprintSha256 must be 64 lowercase hexadecimal characters.");
    }
    this.displayName = options.displayName ?? "Local Peer IDE";
    this.role = options.role ?? "windows-deploy";
    this.platform = options.platform ?? "windows";
    this.fingerprintSha256 = options.fingerprintSha256;
    this.targetRootLabel = options.targetRootLabel ?? "Mods";
    this.challengeTtlMs = options.challengeTtlMs ?? 60_000;
    this.planTtlMs = options.planTtlMs ?? 300_000;
    this.now = options.now ?? (() => Date.now());
    if (options.existingFiles) {
      for (const [path, sha256] of options.existingFiles) {
        this.targetFiles.set(path, sha256);
      }
    }
  }

  async listPeers(): Promise<readonly PeerIdentity[]> {
    return Array.from(this.peers.values());
  }

  async createPairingChallenge(): Promise<PeerPairingChallenge> {
    this.sequence += 1;
    const nowMs = this.now();
    const challenge: PeerPairingChallenge = {
      challengeId: `challenge-${this.sequence}`,
      code: generatePairingCode(nowMs + this.sequence),
      expiresAt: new Date(nowMs + this.challengeTtlMs).toISOString(),
      fingerprintSha256: this.fingerprintSha256,
      role: this.role,
      platform: this.platform,
    };
    this.challenges.set(challenge.code, {
      challenge,
      expiresAtMs: nowMs + this.challengeTtlMs,
      consumed: false,
    });
    return challenge;
  }

  async requestPairing(request: PeerPairingRequest): Promise<PeerPairingResult> {
    const code = validatePeerPairingCode(request.code);
    const stored = this.challenges.get(code);
    if (!stored || stored.consumed) {
      throw new Error("Invalid or already consumed pairing code.");
    }
    if (this.now() > stored.expiresAtMs) {
      this.challenges.delete(code);
      throw new Error("Pairing code has expired.");
    }
    if (!request.endpoint.trim()) {
      throw new Error("Pairing endpoint is required.");
    }
    stored.consumed = true;
    this.sequence += 1;
    const peerId = `peer-${this.sequence}`;
    const capabilities: readonly PeerCapability[] =
      request.requestedCapabilities.length > 0
        ? Array.from(new Set(request.requestedCapabilities))
        : ["view:read"];
    const peer: PeerIdentity = {
      peerId,
      displayName: this.displayName,
      role: this.role,
      platform: this.platform,
      protocolVersion: PEER_IDE_PROTOCOL_VERSION,
      fingerprintSha256: this.fingerprintSha256,
      authMode: request.authMode,
      capabilities,
      pairedAt: new Date(this.now()).toISOString(),
      lastEndpoint: request.endpoint.trim(),
      transport: request.transport,
      connectionState: "connected",
    };
    this.peers.set(peerId, peer);
    this.views.set(peerId, [
      {
        viewId: `${peerId}:deploy-status`,
        peerId,
        kind: "deploy-status",
        title: "Deploy Status",
        readOnly: true,
        connectionState: "connected",
      },
      {
        viewId: `${peerId}:logs`,
        peerId,
        kind: "logs",
        title: "Target Logs",
        readOnly: true,
        connectionState: "connected",
      },
    ]);
    return {
      peer,
      verifiedFingerprintSha256: this.fingerprintSha256,
    };
  }

  async revokePeer(peerId: string): Promise<void> {
    this.peers.delete(peerId);
    this.views.delete(peerId);
    for (const [planId, stored] of this.plans) {
      if (stored.plan.peerId === peerId) {
        this.plans.delete(planId);
      }
    }
    for (const sub of this.subscriptions) {
      if (sub.peerId === peerId) {
        sub.revision += 1;
        sub.onSnapshot({
          peerId,
          viewId: sub.viewId,
          kind: sub.descriptor.kind,
          revision: sub.revision,
          observedAt: new Date(this.now()).toISOString(),
          connectionState: "disconnected",
          payload: null,
        });
        this.subscriptions.delete(sub);
      }
    }
  }

  private requirePairedPeer(peerId: string, capability: PeerCapability): PeerIdentity {
    const peer = this.peers.get(peerId);
    if (!peer) {
      throw new Error(`Peer "${peerId}" is not paired.`);
    }
    if (!peer.capabilities.includes(capability)) {
      throw new Error(`Peer "${peerId}" lacks required capability "${capability}".`);
    }
    return peer;
  }

  async listSharedViews(peerId: string): Promise<readonly PeerSharedViewDescriptor[]> {
    this.requirePairedPeer(peerId, "view:read");
    return this.views.get(peerId) ?? [];
  }

  subscribeView<TPayload = unknown>(
    peerId: string,
    viewId: string,
    onSnapshot: (snapshot: PeerSharedViewSnapshot<TPayload>) => void,
  ): () => void {
    this.requirePairedPeer(peerId, "view:read");
    const descriptor = (this.views.get(peerId) ?? []).find((v) => v.viewId === viewId);
    if (!descriptor) {
      throw new Error(`Shared view "${viewId}" not found for peer "${peerId}".`);
    }
    const sub: ActiveSubscription = {
      peerId,
      viewId,
      descriptor,
      revision: 1,
      onSnapshot: onSnapshot as (snapshot: PeerSharedViewSnapshot<unknown>) => void,
    };
    this.subscriptions.add(sub);
    sub.onSnapshot({
      peerId,
      viewId,
      kind: descriptor.kind,
      revision: sub.revision,
      observedAt: new Date(this.now()).toISOString(),
      connectionState: "connected",
      payload: null,
    });
    return () => {
      this.subscriptions.delete(sub);
    };
  }

  async planDeploy(peerId: string, manifest: PeerDeployManifest): Promise<PeerDeployPlan> {
    this.requirePairedPeer(peerId, "deploy:plan");
    const normalized = validatePeerDeployManifest(manifest);
    const items: PeerDeployPlanItem[] = [];
    let hasConflicts = false;
    for (const file of normalized.files) {
      const existingDigest = this.targetFiles.get(file.relativePath);
      if (existingDigest === undefined) {
        items.push({ relativePath: file.relativePath, action: "add", reason: null });
      } else if (existingDigest === file.sha256) {
        items.push({ relativePath: file.relativePath, action: "skip", reason: "Matching digest already present." });
      } else {
        hasConflicts = true;
        items.push({
          relativePath: file.relativePath,
          action: "replace",
          reason: "Existing file has a different SHA-256 digest.",
        });
      }
    }
    this.sequence += 1;
    const plan: PeerDeployPlan = {
      planId: `deploy-plan-${this.sequence}`,
      peerId,
      bundleSha256: normalized.bundleSha256,
      gameProfile: normalized.gameProfile,
      targetRootLabel: this.targetRootLabel,
      items,
      hasConflicts,
      expiresAt: new Date(this.now() + this.planTtlMs).toISOString(),
    };
    this.plans.set(plan.planId, {
      plan,
      manifest: normalized,
      expiresAtMs: this.now() + this.planTtlMs,
    });
    return plan;
  }

  async applyDeploy(peerId: string, approval: PeerDeployApproval): Promise<PeerDeployResult> {
    if (!this.peers.has(peerId)) {
      return {
        planId: approval.planId,
        peerId,
        outcome: "disconnected",
        appliedFiles: 0,
        skippedFiles: 0,
        logLines: [],
        error: `Peer "${peerId}" is no longer paired.`,
      };
    }
    this.requirePairedPeer(peerId, "deploy:apply");
    const stored = this.plans.get(approval.planId);
    if (!stored || stored.plan.peerId !== peerId) {
      return {
        planId: approval.planId,
        peerId,
        outcome: "refused",
        appliedFiles: 0,
        skippedFiles: 0,
        logLines: [],
        error: "Deploy plan not found for this peer.",
      };
    }
    if (this.now() > stored.expiresAtMs) {
      this.plans.delete(approval.planId);
      return {
        planId: approval.planId,
        peerId,
        outcome: "refused",
        appliedFiles: 0,
        skippedFiles: 0,
        logLines: [],
        error: "Deploy plan has expired.",
      };
    }
    if (approval.approvedBundleSha256 !== stored.plan.bundleSha256) {
      return {
        planId: approval.planId,
        peerId,
        outcome: "refused",
        appliedFiles: 0,
        skippedFiles: 0,
        logLines: [],
        error: "Approved bundle SHA-256 does not match the reviewed plan.",
      };
    }
    if (stored.plan.hasConflicts && !approval.allowReplaceExisting) {
      return {
        planId: approval.planId,
        peerId,
        outcome: "refused",
        appliedFiles: 0,
        skippedFiles: 0,
        logLines: [],
        error: "Plan replaces existing files; explicit replacement consent is required.",
      };
    }

    let appliedFiles = 0;
    let skippedFiles = 0;
    const logLines: string[] = [];
    for (const item of stored.plan.items) {
      const file = stored.manifest.files.find((entry) => entry.relativePath === item.relativePath)!;
      if (item.action === "skip") {
        skippedFiles += 1;
        logLines.push(`skip ${item.relativePath}`);
        continue;
      }
      this.targetFiles.set(file.relativePath, file.sha256);
      appliedFiles += 1;
      logLines.push(`${item.action} ${item.relativePath}`);
    }
    this.plans.delete(approval.planId);
    return {
      planId: approval.planId,
      peerId,
      outcome: "applied",
      appliedFiles,
      skippedFiles,
      logLines,
      error: null,
    };
  }

  async cancelDeploy(peerId: string, planId: string): Promise<void> {
    const stored = this.plans.get(planId);
    if (stored && stored.plan.peerId === peerId) {
      this.plans.delete(planId);
    }
  }
}
