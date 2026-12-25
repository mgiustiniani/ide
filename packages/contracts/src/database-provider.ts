/** Data models describe a provider's workbench; they do not grant database access. */
export const DATABASE_PARADIGMS = Object.freeze([
  "relational",
  "document",
  "key-value",
  "wide-column",
  "graph",
  "search",
  "time-series",
  "vector",
] as const);
export type DatabaseParadigm = (typeof DATABASE_PARADIGMS)[number];

/** Broad features for discovery. A connected provider may expose a narrower set. */
export const DATABASE_CAPABILITIES = Object.freeze([
  "connection",
  "metadata",
  "document-sample",
  "document-lookup",
  "index-inspection",
  "query",
  "data-editing",
  "cancellation",
  "streaming",
  "transactions",
  "schema-management",
  "import-export",
  "key-exploration",
  "key-pattern-filter",
  "key-inspection",
  "key-expiry",
] as const);
export type DatabaseCapability = (typeof DATABASE_CAPABILITIES)[number];

export interface DatabaseProviderDescriptor {
  readonly id: string;
  readonly label: string;
  readonly paradigms: readonly DatabaseParadigm[];
  readonly capabilities: readonly DatabaseCapability[];
}
