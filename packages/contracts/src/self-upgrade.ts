// ---------------------------------------------------------------------------
// @ide/contracts – Self-upgrade release manifest contract (ADR 0045)
// ---------------------------------------------------------------------------

export type ReleaseChannel = "preview" | "stable";

export interface ReleaseManifest {
  schemaVersion: 1;
  product: "paranoid-ide";
  platform: string;
  format: string;
  channel: ReleaseChannel;
  version: string;
  filename: string;
  sizeBytes: number;
  sha256: string;
  glibcMax: string | null;
  artifactUrl: string;
  signature: string | null;
  publishedAt: string | null;
}

export interface UpdateCheckRequest {
  /** Absolute local path or HTTPS (or loopback HTTP) URL to a channel manifest JSON. */
  manifestSource: string;
  channel: ReleaseChannel;
}

export interface UpdateCheckResult {
  currentVersion: string;
  channel: ReleaseChannel;
  manifestSource: string;
  manifest: ReleaseManifest;
  updateAvailable: boolean;
  /** True only when a non-empty signature field is present; does not assert cryptographic verification. */
  signaturePresent: boolean;
}
