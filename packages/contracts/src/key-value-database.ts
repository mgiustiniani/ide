/** A read-only local key browser; keys remain binary and scans are not snapshots. */
export interface KeyValueSessionScope {
  workspaceId: string;
  generation: number;
  sessionId: string;
  requestId: string;
}

export interface OpenKeyValueDatabase extends KeyValueSessionScope {
  port: number;
  trusted: boolean;
}

export interface KeyValueScanPage extends KeyValueSessionScope {
  keysBase64: string[];
  done: boolean;
  /** The provider-attested pattern; older unfiltered providers may omit it. */
  pattern?: string;
}

/** A bounded UTF-8 glob passed to the provider as one protocol argument. */
export function isKeyValueScanPattern(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const bytes = new TextEncoder().encode(value);
  return bytes.length <= 256 && new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) === value;
}

/** Observations are sequential and do not constitute a database snapshot. */
export interface KeyValueInspection extends KeyValueSessionScope {
  keyBase64: string;
  keyType: string;
  expiry: { state: "missing" } | { state: "persistent" } | { state: "expires"; milliseconds: string };
  valueBase64: string | null;
  valueStatus: "available" | "missing" | "unsupported" | "sampled";
  collectionSample?: KeyValueCollectionSample;
}

/** Hash entries are field/value pairs. Sorted-set entries are member/score pairs. */
export type KeyValueCollectionSample = { readonly limited: boolean } & (
  | { readonly kind: "list" | "set"; readonly entries: readonly string[] }
  | { readonly kind: "hash" | "sortedSet"; readonly entries: readonly (readonly [string, string])[] }
);
