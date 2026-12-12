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
}

/** Observations are sequential and do not constitute a database snapshot. */
export interface KeyValueInspection extends KeyValueSessionScope {
  keyBase64: string;
  keyType: string;
  expiry: { state: "missing" } | { state: "persistent" } | { state: "expires"; milliseconds: string };
  valueBase64: string | null;
  valueStatus: "available" | "missing" | "unsupported";
}
