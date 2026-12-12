import type { DatabaseProviderDescriptor } from "@ide/contracts";

/** Local standalone Redis and Valkey key browsing without mutation or credentials. */
export const localKeyValueProvider: DatabaseProviderDescriptor = {
  id: "local-key-value", label: "Redis / Valkey (local)", paradigms: ["key-value"],
  capabilities: ["connection", "key-exploration", "key-pattern-filter", "key-inspection"],
};
