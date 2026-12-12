import type { DatabaseProviderDescriptor } from "@ide/contracts";

/** Local standalone Valkey key browsing; no mutation or credential capability. */
export const localKeyValueProvider: DatabaseProviderDescriptor = {
  id: "local-key-value", label: "Valkey (local)", paradigms: ["key-value"],
  capabilities: ["connection", "key-exploration", "key-pattern-filter", "key-inspection"],
};
