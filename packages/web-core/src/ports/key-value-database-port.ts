import type { KeyValueScanPage, KeyValueSessionScope, OpenKeyValueDatabase } from "@ide/contracts";

/** Local read-only key browsing; providers own connections and cursor state. */
export interface KeyValueDatabasePort {
  open(request: OpenKeyValueDatabase): Promise<KeyValueSessionScope>;
  scan(session: KeyValueSessionScope, restart: boolean): Promise<KeyValueScanPage>;
  /** Idempotently retire the identity, including an open request that arrives later. */
  close(session: KeyValueSessionScope): Promise<void>;
}
