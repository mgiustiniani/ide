import type { KeyValueInspection, KeyValueSessionScope } from "./key-value-database";

function byteLength(value: unknown, maximum: number): number | undefined {
  if (typeof value !== "string" || value.length > Math.ceil(maximum / 3) * 4 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)) return;
  try {
    const bytes = atob(value);
    if (bytes.length <= maximum && btoa(bytes) === value) return bytes.length;
  } catch { return undefined; }
}

export function isKeyValueInspection(value: unknown, scope: KeyValueSessionScope, key: string): value is KeyValueInspection {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  if (result.workspaceId !== scope.workspaceId || result.generation !== scope.generation ||
      result.sessionId !== scope.sessionId || result.requestId !== scope.requestId || result.keyBase64 !== key ||
      byteLength(key, 8192) === undefined || typeof result.keyType !== "string" || !/^[A-Za-z0-9._-]{1,64}$/u.test(result.keyType) ||
      !validExpiry(result.expiry)) return false;
  if (result.valueStatus === "sampled")
    return result.valueBase64 === null && validSample(result.collectionSample, result.keyType);
  if (result.collectionSample !== undefined) return false;
  if (result.valueStatus === "available") return result.keyType === "string" && byteLength(result.valueBase64, 65536) !== undefined;
  if (result.valueStatus === "missing") return (result.keyType === "none" || result.keyType === "string") && result.valueBase64 === null;
  return result.valueStatus === "unsupported" && result.keyType !== "none" && result.keyType !== "string" && result.valueBase64 === null;
}

function validSample(value: unknown, keyType: string): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { kind, entries, limited } = value as Record<string, unknown>;
  if (Object.keys(value).length !== 3 || typeof limited !== "boolean" || !Array.isArray(entries) ||
      entries.length > 16 || (limited && entries.length !== 16) ||
      !["list", "set", "hash", "sortedSet"].some(candidate => candidate === kind) ||
      (kind === "sortedSet" ? "zset" : kind) !== keyType) return false;
  let bytes = 0;
  for (const entry of entries) {
    const length = sampleEntryLength(entry, kind === "hash" || kind === "sortedSet", kind === "sortedSet");
    if (length === undefined) return false;
    bytes += length;
    if (bytes > 65536) return false;
  }
  return true;
}

function sampleEntryLength(entry: unknown, paired: boolean, scored: boolean): number | undefined {
  if (!paired) return byteLength(entry, 8192);
  if (!Array.isArray(entry) || entry.length !== 2) return;
  const first = byteLength(entry[0], 8192);
  const second = scored ? scoreLength(entry[1]) : byteLength(entry[1], 8192);
  if (first !== undefined && second !== undefined) return first + second;
}

function scoreLength(value: unknown): number | undefined {
  if (typeof value !== "string" || value.length > 64) return;
  if (/^[+-]?inf$/u.test(value) ||
      (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u.test(value) && Number.isFinite(Number(value))))
    return value.length;
}

function validExpiry(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const expiry = value as Record<string, unknown>;
  if (expiry.state === "missing" || expiry.state === "persistent") return Object.keys(expiry).length === 1;
  return expiry.state === "expires" && Object.keys(expiry).length === 2 && typeof expiry.milliseconds === "string" &&
    /^(?:0|[1-9]\d{0,18})$/u.test(expiry.milliseconds) && BigInt(expiry.milliseconds) <= 9223372036854775807n;
}
