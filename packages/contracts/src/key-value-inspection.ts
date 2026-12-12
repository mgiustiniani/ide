import type { KeyValueInspection, KeyValueSessionScope } from "./key-value-database";

function validBytes(value: unknown, maximum: number): value is string {
  if (typeof value !== "string" || value.length > Math.ceil(maximum / 3) * 4 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)) return false;
  try { const bytes = atob(value); return bytes.length <= maximum && btoa(bytes) === value; }
  catch { return false; }
}

export function isKeyValueInspection(value: unknown, scope: KeyValueSessionScope, key: string): value is KeyValueInspection {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  if (result.workspaceId !== scope.workspaceId || result.generation !== scope.generation ||
      result.sessionId !== scope.sessionId || result.requestId !== scope.requestId || result.keyBase64 !== key ||
      !validBytes(key, 8192) || typeof result.keyType !== "string" || !/^[A-Za-z0-9._-]{1,64}$/u.test(result.keyType) ||
      !validExpiry(result.expiry)) return false;
  if (result.valueStatus === "available") return result.keyType === "string" && validBytes(result.valueBase64, 65536);
  if (result.valueStatus === "missing") return (result.keyType === "none" || result.keyType === "string") && result.valueBase64 === null;
  return result.valueStatus === "unsupported" && result.keyType !== "none" && result.keyType !== "string" && result.valueBase64 === null;
}

function validExpiry(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const expiry = value as Record<string, unknown>;
  if (expiry.state === "missing" || expiry.state === "persistent") return Object.keys(expiry).length === 1;
  return expiry.state === "expires" && Object.keys(expiry).length === 2 && typeof expiry.milliseconds === "string" &&
    /^(?:0|[1-9]\d{0,18})$/u.test(expiry.milliseconds) && BigInt(expiry.milliseconds) <= 9223372036854775807n;
}
