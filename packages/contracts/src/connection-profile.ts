// ---------------------------------------------------------------------------
// @ide/contracts – Per-window dedicated connection profiles
// Supports direct, mDNS LAN, VPN, Thunderbolt, and Tor transports (ADR 0049).
// No OS routing, VPN dialing, Thunderbolt bridging, or Tor daemon adapter is
// implied by these contracts alone.
// ---------------------------------------------------------------------------

export const CONNECTION_PROFILE_SCHEMA_VERSION = 1 as const;

export type ConnectionTransportKind =
  | "direct"
  | "lan-mdns"
  | "vpn"
  | "thunderbolt"
  | "tor";

export type ConnectionTransportAvailability =
  | "available"
  | "unavailable"
  | "unverified";

export type VpnBackendHint =
  | "wireguard"
  | "openvpn"
  | "tailscale"
  | "macos-ne"
  | "system-nm"
  | "unspecified";

export interface WindowConnectionPolicy {
  /** Refuse traffic rather than falling back to a direct route if transport fails. */
  failClosed: boolean;
  /** Allow bounded mDNS/DNS-SD discovery on this window's transport. */
  allowMdnsDiscovery: boolean;
  /** Require remote DNS resolution (e.g. socks5h) to avoid local DNS leaks. */
  remoteDnsOnly: boolean;
}

export interface VpnConnectionOptions {
  profileName: string;
  interfaceName?: string;
  backendHint: VpnBackendHint;
  requireConnected: boolean;
}

export interface ThunderboltConnectionOptions {
  interfaceName: string;
  peerAddress?: string;
  ipv6ZoneId?: string;
  mtuHint?: number;
}

export interface TorConnectionOptions {
  socksHost: string;
  socksPort: number;
  /** Request distinct SOCKS5 credentials per window for Tor circuit isolation. */
  isolateStream: boolean;
  onionEndpoint?: string;
  allowLanDestinations: boolean;
}

export interface WindowConnectionProfile {
  schemaVersion: typeof CONNECTION_PROFILE_SCHEMA_VERSION;
  id: string;
  label: string;
  transport: ConnectionTransportKind;
  policy: WindowConnectionPolicy;
  vpn?: VpnConnectionOptions;
  thunderbolt?: ThunderboltConnectionOptions;
  tor?: TorConnectionOptions;
}

export interface WindowConnectionAssignment {
  windowId: string;
  profileId: string;
  effectiveTransport: ConnectionTransportKind;
  failClosed: boolean;
  availability: ConnectionTransportAvailability;
  reason: string | null;
}

export interface TransportAvailabilityReport {
  transport: ConnectionTransportKind;
  availability: ConnectionTransportAvailability;
  platform: "linux" | "windows" | "macos" | "unknown";
  detectedInterfaces: readonly string[];
  detectedProfiles: readonly string[];
  reason: string | null;
}

const PROFILE_ID = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const INTERFACE_NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const ONION_HOST = /^(?:[a-z2-7]{16}|[a-z2-7]{56})\.onion(?::([1-9][0-9]{0,4}))?$/i;

export function defaultPolicyForTransport(
  transport: ConnectionTransportKind,
): WindowConnectionPolicy {
  switch (transport) {
    case "tor":
      return {
        failClosed: true,
        allowMdnsDiscovery: false,
        remoteDnsOnly: true,
      };
    case "vpn":
    case "thunderbolt":
      return {
        failClosed: true,
        allowMdnsDiscovery: transport === "thunderbolt",
        remoteDnsOnly: transport === "vpn",
      };
    case "lan-mdns":
      return {
        failClosed: false,
        allowMdnsDiscovery: true,
        remoteDnsOnly: false,
      };
    case "direct":
      return {
        failClosed: false,
        allowMdnsDiscovery: false,
        remoteDnsOnly: false,
      };
  }
}

export function isValidOnionHost(raw: string): boolean {
  const trimmed = raw.trim();
  const match = ONION_HOST.exec(trimmed);
  if (!match) return false;
  if (!match[1]) return true;
  const port = Number(match[1]);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function hasControlChars(value: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(value);
}

function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

/**
 * Validates a dedicated per-window connection profile against transport
 * invariants (fail-closed Tor DNS/mDNS isolation, explicit VPN identity,
 * and valid Thunderbolt interface/zone metadata).
 */
export function validateWindowConnectionProfile(
  profile: WindowConnectionProfile,
): WindowConnectionProfile {
  if (profile.schemaVersion !== CONNECTION_PROFILE_SCHEMA_VERSION) {
    throw new Error(`Unsupported connection profile schema version: ${profile.schemaVersion}.`);
  }
  const id = profile.id.trim();
  if (!PROFILE_ID.test(id)) {
    throw new Error("Connection profile id must use lowercase letters, digits, '.', '_', or '-'.");
  }
  const label = profile.label.trim();
  if (!label || label.length > 120 || hasControlChars(label)) {
    throw new Error("Connection profile label must be 1 to 120 printable characters.");
  }

  if (profile.transport === "vpn") {
    if (!profile.vpn) {
      throw new Error("VPN connection profile requires vpn options.");
    }
    const profileName = profile.vpn.profileName.trim();
    if (!profileName || profileName.length > 128 || hasControlChars(profileName)) {
      throw new Error("VPN profile name must be 1 to 128 printable characters.");
    }
    if (profile.vpn.interfaceName !== undefined) {
      const iface = profile.vpn.interfaceName.trim();
      if (!INTERFACE_NAME.test(iface)) {
        throw new Error("VPN interface name contains unsupported characters.");
      }
    }
  }

  if (profile.transport === "thunderbolt") {
    if (!profile.thunderbolt) {
      throw new Error("Thunderbolt connection profile requires thunderbolt options.");
    }
    const iface = profile.thunderbolt.interfaceName.trim();
    if (!INTERFACE_NAME.test(iface)) {
      throw new Error("Thunderbolt interface name contains unsupported characters.");
    }
    if (profile.thunderbolt.peerAddress !== undefined) {
      const addr = profile.thunderbolt.peerAddress.trim();
      if (!addr || hasControlChars(addr)) {
        throw new Error("Thunderbolt peer address must be non-empty without control characters.");
      }
      if (isValidOnionHost(addr)) {
        throw new Error(".onion endpoints are only valid on Tor connection profiles.");
      }
      if (addr.toLowerCase().startsWith("fe80:") && !profile.thunderbolt.ipv6ZoneId?.trim()) {
        throw new Error("Link-local IPv6 Thunderbolt addresses require an explicit ipv6ZoneId.");
      }
    }
    if (
      profile.thunderbolt.mtuHint !== undefined &&
      (!Number.isInteger(profile.thunderbolt.mtuHint) ||
        profile.thunderbolt.mtuHint < 1280 ||
        profile.thunderbolt.mtuHint > 65535)
    ) {
      throw new Error("Thunderbolt MTU hint must be an integer between 1280 and 65535.");
    }
  }

  if (profile.transport === "tor") {
    if (!profile.tor) {
      throw new Error("Tor connection profile requires tor options.");
    }
    if (!profile.policy.remoteDnsOnly) {
      throw new Error("Tor connection profiles must enforce remoteDnsOnly to prevent DNS leaks.");
    }
    if (profile.policy.allowMdnsDiscovery) {
      throw new Error("Tor connection profiles must disable allowMdnsDiscovery.");
    }
    const socksHost = profile.tor.socksHost.trim();
    if (!socksHost || hasControlChars(socksHost)) {
      throw new Error("Tor SOCKS host must be non-empty without control characters.");
    }
    if (!isValidPort(profile.tor.socksPort)) {
      throw new Error("Tor SOCKS port must be an integer between 1 and 65535.");
    }
    if (profile.tor.onionEndpoint !== undefined && !isValidOnionHost(profile.tor.onionEndpoint)) {
      throw new Error("Tor onionEndpoint must be a valid v2/v3 .onion host (optional :port).");
    }
  }

  if (profile.transport !== "tor" && profile.tor?.onionEndpoint) {
    throw new Error(".onion endpoints are only valid on Tor connection profiles.");
  }

  return {
    ...profile,
    id,
    label,
  };
}
