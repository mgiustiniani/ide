import type {
  ConnectionTransportKind,
  TransportAvailabilityReport,
  WindowConnectionAssignment,
  WindowConnectionProfile,
} from "@ide/contracts";

/**
 * Window-scoped dedicated connection profile boundary (ADR 0049).
 * Adapters own OS-specific probing (VPN profiles, Thunderbolt interfaces,
 * local Tor SOCKS5 proxy) and must report explicit unavailability rather than
 * falling back silently to a direct clearnet route.
 */
export interface ConnectionProfilePort {
  listProfiles(): Promise<readonly WindowConnectionProfile[]>;
  saveProfile(profile: WindowConnectionProfile): Promise<WindowConnectionProfile>;
  removeProfile(profileId: string): Promise<void>;
  getWindowAssignment(windowId: string): Promise<WindowConnectionAssignment | null>;
  assignWindowProfile(windowId: string, profileId: string): Promise<WindowConnectionAssignment>;
  probeTransportAvailability(
    transport: ConnectionTransportKind,
  ): Promise<TransportAvailabilityReport>;
}
