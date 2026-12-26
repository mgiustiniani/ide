// ---------------------------------------------------------------------------
// @ide/contracts – Multi-IDE peer pairing, remote view, and deploy protocol
// See ADR 0046 and ADR 0047 (Proposed — no network transport implemented yet).
// ---------------------------------------------------------------------------

import { LOCAL_DISCOVERY_SERVICE_TYPES } from "./local-discovery";
import type { ConnectionTransportKind } from "./connection-profile";

export const PEER_IDE_PROTOCOL_VERSION = 1 as const;
export const PEER_IDE_MDNS_SERVICE_TYPE = LOCAL_DISCOVERY_SERVICE_TYPES.paranoidIde;

export type PeerIdeRole = "linux-dev" | "windows-deploy" | "hybrid";
export type PeerIdePlatform = "linux" | "windows" | "macos";
export type PeerAuthMode = "mtls-pki" | "paired-token";
export type PeerConnectionState = "connected" | "stale" | "disconnected";
export type PeerCapability = "view:read" | "terminal:observe" | "deploy:plan" | "deploy:apply";
export type PeerSharedViewKind =
  | "logs"
  | "deploy-status"
  | "agent-status"
  | "file-diff"
  | "terminal-mirror";

export interface PeerIdentity {
  peerId: string;
  displayName: string;
  role: PeerIdeRole;
  platform: PeerIdePlatform;
  protocolVersion: typeof PEER_IDE_PROTOCOL_VERSION;
  /** Pinned SHA-256 hex digest of the peer's TLS certificate or SPKI. */
  fingerprintSha256: string;
  authMode: PeerAuthMode;
  capabilities: readonly PeerCapability[];
  pairedAt: string;
  lastEndpoint: string | null;
  transport?: ConnectionTransportKind;
  connectionState: PeerConnectionState;
}

export interface PeerPairingChallenge {
  challengeId: string;
  /** Short-lived one-time pairing code displayed on the receiving IDE. */
  code: string;
  expiresAt: string;
  fingerprintSha256: string;
  role: PeerIdeRole;
  platform: PeerIdePlatform;
}

export interface PeerPairingRequest {
  /** Candidate host:port or HTTPS endpoint (e.g. from libsynapse-mdns discovery). */
  endpoint: string;
  transport?: ConnectionTransportKind;
  code: string;
  authMode: PeerAuthMode;
  requestedCapabilities: readonly PeerCapability[];
}

export interface PeerPairingResult {
  peer: PeerIdentity;
  verifiedFingerprintSha256: string;
}

export interface PeerSharedViewDescriptor {
  viewId: string;
  peerId: string;
  kind: PeerSharedViewKind;
  title: string;
  readOnly: boolean;
  connectionState: PeerConnectionState;
}

export interface PeerSharedViewSnapshot<TPayload = unknown> {
  peerId: string;
  viewId: string;
  kind: PeerSharedViewKind;
  revision: number;
  observedAt: string;
  connectionState: PeerConnectionState;
  payload: TPayload;
}

export interface PeerDeployBundleFile {
  /** Normalized relative POSIX path within the bundle/target root. */
  relativePath: string;
  sizeBytes: number;
  sha256: string;
}

export interface PeerDeployManifest {
  schemaVersion: typeof PEER_IDE_PROTOCOL_VERSION;
  /** Target game modding profile identifier (e.g. "xcom2"). */
  gameProfile: string;
  bundleId: string;
  bundleSha256: string;
  bundleSizeBytes: number;
  files: readonly PeerDeployBundleFile[];
  createdAt: string;
}

export type PeerDeployFileAction = "add" | "replace" | "skip" | "conflict";

export interface PeerDeployPlanItem {
  relativePath: string;
  action: PeerDeployFileAction;
  reason: string | null;
}

export interface PeerDeployPlan {
  planId: string;
  peerId: string;
  bundleSha256: string;
  gameProfile: string;
  targetRootLabel: string;
  items: readonly PeerDeployPlanItem[];
  hasConflicts: boolean;
  expiresAt: string;
}

export interface PeerDeployApproval {
  planId: string;
  approvedBundleSha256: string;
  allowReplaceExisting: boolean;
}

export type PeerDeployOutcome = "applied" | "refused" | "failed" | "disconnected";

export interface PeerDeployResult {
  planId: string;
  peerId: string;
  outcome: PeerDeployOutcome;
  appliedFiles: number;
  skippedFiles: number;
  logLines: readonly string[];
  error: string | null;
}

const SHA256_HEX = /^[0-9a-f]{64}$/;
const PAIRING_CODE = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const GAME_PROFILE = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function isValidSha256Hex(value: string): boolean {
  return SHA256_HEX.test(value);
}

/** Validates a short-lived bootstrap pairing code of the form `XXXX-XXXX`. */
export function validatePeerPairingCode(raw: string): string {
  const normalized = raw.trim().toUpperCase();
  if (!PAIRING_CODE.test(normalized)) {
    throw new Error("Pairing code must have the form XXXX-XXXX (uppercase letters or digits).");
  }
  return normalized;
}

/**
 * Normalizes and validates a bundle-relative POSIX file path.
 * Rejects absolute paths, Windows drive prefixes, empty segments, control chars, and `..`.
 */
export function normalizeBundleRelativePath(raw: string): string {
  if (!raw || raw.length > 1024) {
    throw new Error("Bundle file path must be between 1 and 1024 characters.");
  }
  if (/[\u0000-\u001f\u007f]/.test(raw)) {
    throw new Error("Bundle file path must not contain control characters.");
  }
  const slashes = raw.replace(/\\/g, "/");
  if (slashes.startsWith("/") || /^[A-Za-z]:/.test(slashes)) {
    throw new Error("Bundle file path must be relative, not absolute.");
  }
  const segments = slashes.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new Error("Bundle file path must not contain empty segments, '.', or '..'.");
  }
  return segments.join("/");
}

/**
 * Validates a PeerDeployManifest strictly before sending or planning on a target peer.
 * Returns normalized file entries without mutating the input object.
 */
export function validatePeerDeployManifest(manifest: PeerDeployManifest): PeerDeployManifest {
  if (manifest.schemaVersion !== PEER_IDE_PROTOCOL_VERSION) {
    throw new Error(`Unsupported deploy manifest schema version: ${manifest.schemaVersion}.`);
  }
  if (!GAME_PROFILE.test(manifest.gameProfile)) {
    throw new Error("Game profile must contain lowercase letters, digits, or hyphens.");
  }
  if (!manifest.bundleId.trim()) {
    throw new Error("Bundle ID is required.");
  }
  if (!isValidSha256Hex(manifest.bundleSha256)) {
    throw new Error("Bundle SHA-256 must be 64 lowercase hexadecimal characters.");
  }
  if (!Number.isSafeInteger(manifest.bundleSizeBytes) || manifest.bundleSizeBytes <= 0) {
    throw new Error("Bundle size must be a positive safe integer.");
  }
  if (manifest.files.length === 0) {
    throw new Error("Deploy manifest must contain at least one file.");
  }

  const seen = new Set<string>();
  const normalizedFiles: PeerDeployBundleFile[] = [];
  for (const file of manifest.files) {
    const relativePath = normalizeBundleRelativePath(file.relativePath);
    if (seen.has(relativePath)) {
      throw new Error(`Duplicate bundle file path: ${relativePath}.`);
    }
    if (!Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 0) {
      throw new Error(`Invalid file size for ${relativePath}.`);
    }
    if (!isValidSha256Hex(file.sha256)) {
      throw new Error(`Invalid SHA-256 digest for ${relativePath}.`);
    }
    seen.add(relativePath);
    normalizedFiles.push({
      relativePath,
      sizeBytes: file.sizeBytes,
      sha256: file.sha256,
    });
  }

  return {
    ...manifest,
    files: normalizedFiles,
  };
}
