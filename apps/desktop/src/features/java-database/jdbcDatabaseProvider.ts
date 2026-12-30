import type { DatabaseProviderDescriptor } from "@ide/contracts";

/** Existing JDBC workbench support; driver-specific features are checked after connection. */
export const jdbcDatabaseProvider: DatabaseProviderDescriptor = {
  id: "jdbc",
  label: "JDBC",
  paradigms: ["relational"],
  capabilities: [
    "connection",
    "metadata",
    "index-inspection",
    "query",
    "data-editing",
    "cancellation",
    "transactions",
    "schema-management",
    "import-export",
  ],
};
