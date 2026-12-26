import type {
  DiscoveredServiceRecord,
  LocalDiscoveryAddressFamily,
  LocalDiscoveryBrowseReport,
  LocalDiscoveryBrowseRequest,
  LocalDiscoveryTxtEntry,
} from "@ide/contracts";
import type { LocalDiscoveryPort } from "@ide/web-core/ports";
import { invokeTauri } from "./errors";

const FAMILIES = new Set<LocalDiscoveryAddressFamily>(["unspec", "ipv4", "ipv6"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function validateTxtEntry(value: unknown): LocalDiscoveryTxtEntry {
  if (
    !isRecord(value) ||
    typeof value.key !== "string" ||
    !(value.value === null || typeof value.value === "string") ||
    typeof value.isFlag !== "boolean" ||
    typeof value.isBinary !== "boolean" ||
    !(value.valueHex === null || typeof value.valueHex === "string")
  ) {
    throw new Error("Local discovery returned an invalid TXT entry.");
  }
  return value as unknown as LocalDiscoveryTxtEntry;
}

function validateServiceRecord(value: unknown): DiscoveredServiceRecord {
  if (
    !isRecord(value) ||
    typeof value.instance !== "string" ||
    typeof value.serviceType !== "string" ||
    typeof value.domain !== "string" ||
    typeof value.host !== "string" ||
    typeof value.address !== "string" ||
    !Number.isInteger(value.port) ||
    Number(value.port) < 0 ||
    Number(value.port) > 65535 ||
    !Number.isInteger(value.interfaceIndex) ||
    !FAMILIES.has(value.family as LocalDiscoveryAddressFamily) ||
    !Array.isArray(value.txt) ||
    typeof value.txtTruncated !== "boolean"
  ) {
    throw new Error("Local discovery returned an invalid service record.");
  }
  return {
    instance: value.instance,
    serviceType: value.serviceType,
    domain: value.domain,
    host: value.host,
    address: value.address,
    port: Number(value.port),
    interfaceIndex: Number(value.interfaceIndex),
    family: value.family as LocalDiscoveryAddressFamily,
    txt: value.txt.map(validateTxtEntry),
    txtTruncated: value.txtTruncated,
  };
}

function validateReport(value: unknown): LocalDiscoveryBrowseReport {
  if (
    !isRecord(value) ||
    value.provider !== "synapse-mdns" ||
    typeof value.platform !== "string" ||
    !(value.apiMajor === null || (Number.isInteger(value.apiMajor) && Number(value.apiMajor) >= 0)) ||
    typeof value.available !== "boolean" ||
    typeof value.limited !== "boolean" ||
    !Number.isSafeInteger(value.observations) ||
    Number(value.observations) < 0 ||
    !Number.isSafeInteger(value.resolverFailures) ||
    Number(value.resolverFailures) < 0 ||
    typeof value.reason !== "string" ||
    !Array.isArray(value.records)
  ) {
    throw new Error("Local discovery returned an invalid response payload.");
  }
  return {
    provider: "synapse-mdns",
    platform: value.platform,
    apiMajor: value.apiMajor === null ? null : Number(value.apiMajor),
    available: value.available,
    limited: value.limited,
    observations: Number(value.observations),
    resolverFailures: Number(value.resolverFailures),
    reason: value.reason,
    records: value.records.map(validateServiceRecord),
  };
}

export class TauriLocalDiscoveryAdapter implements LocalDiscoveryPort {
  async browseLocalServices(
    request: LocalDiscoveryBrowseRequest,
  ): Promise<LocalDiscoveryBrowseReport> {
    const raw = await invokeTauri<unknown>("browse_local_services", { request });
    return validateReport(raw);
  }
}
