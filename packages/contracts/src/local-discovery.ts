// ---------------------------------------------------------------------------
// @ide/contracts – Local LAN service discovery via libsynapse-mdns (API/ABI 1)
// ---------------------------------------------------------------------------

/** Well-known DNS-SD service types used by Synapse-LIE and Paranoid IDE peers. */
export const LOCAL_DISCOVERY_SERVICE_TYPES = {
  synapseLie: "_synapse-lie._tcp",
  paranoidIde: "_paranoid-ide._tcp",
} as const;

export const LOCAL_DISCOVERY_MAX_WINDOW_MS = 60_000;
export const LOCAL_DISCOVERY_DEFAULT_WINDOW_MS = 2_000;

export type LocalDiscoveryAddressFamily = "unspec" | "ipv4" | "ipv6";

export interface LocalDiscoveryTxtEntry {
  /** Raw key (for key=value or key-only flag) or empty string when entry is non-KV opaque data. */
  key: string;
  /** UTF-8 display value when present and valid; null for key-only flags or binary values. */
  value: string | null;
  /** True when the entry has no '=' separator (DNS-SD boolean/key-only flag). */
  isFlag: boolean;
  /** True when the value contains non-UTF-8 or NUL bytes; raw bytes are provided as hex in valueHex. */
  isBinary: boolean;
  /** Lowercase hex encoding of raw value bytes when isBinary is true. */
  valueHex: string | null;
}

/**
 * Untrusted mDNS/DNS-SD observation returned by libsynapse-mdns.
 * Discovery never asserts identity, trust, reachability, or application readiness.
 */
export interface DiscoveredServiceRecord {
  instance: string;
  serviceType: string;
  domain: string;
  host: string;
  address: string;
  port: number;
  interfaceIndex: number;
  family: LocalDiscoveryAddressFamily;
  txt: LocalDiscoveryTxtEntry[];
  txtTruncated: boolean;
}

export interface LocalDiscoveryBrowseRequest {
  /** DNS-SD service type such as "_synapse-lie._tcp" or "_paranoid-ide._tcp". */
  serviceType: string;
  /** Optional DNS-SD domain; omit or null for Avahi's default domain. */
  domain?: string | null;
  /** Bounded browse window in milliseconds (1..60000). */
  windowMs?: number;
}

export interface LocalDiscoveryBrowseReport {
  /** Backend provider identifier ("synapse-mdns"). */
  provider: "synapse-mdns";
  /** Platform executing the browse request (e.g. "linux", "windows", "macos"). */
  platform: string;
  /** Observed libsynapse-mdns runtime API major when loaded; null if unavailable. */
  apiMajor: number | null;
  /** True only when libsynapse-mdns API 1 loaded and Avahi created a browser. */
  available: boolean;
  /** True when resolver/TXT limits were reached during browsing. */
  limited: boolean;
  /** Total delivered observer callbacks during the pass. */
  observations: number;
  /** Number of individual service-resolution failures observed. */
  resolverFailures: number;
  /** Bounded machine-readable en_US stage label (never trusted as authority). */
  reason: string;
  /** Raw untrusted observations collected during the bounded window. */
  records: DiscoveredServiceRecord[];
}
