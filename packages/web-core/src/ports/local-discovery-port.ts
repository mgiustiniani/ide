import type {
  LocalDiscoveryBrowseReport,
  LocalDiscoveryBrowseRequest,
} from "@ide/contracts";

/**
 * Bounded local mDNS/DNS-SD discovery backed by libsynapse-mdns (API/ABI 1).
 * Observations are untrusted reachability metadata — never identity or readiness.
 */
export interface LocalDiscoveryPort {
  browseLocalServices(request: LocalDiscoveryBrowseRequest): Promise<LocalDiscoveryBrowseReport>;
}
