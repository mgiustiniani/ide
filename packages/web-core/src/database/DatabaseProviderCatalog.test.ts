import { describe, expect, it } from "vitest";
import type { DatabaseProviderDescriptor } from "@ide/contracts";
import { DATABASE_CAPABILITIES, DATABASE_PARADIGMS } from "@ide/contracts";
import { DatabaseProviderCatalog } from "./DatabaseProviderCatalog";

describe("database provider discovery", () => {
  it("keeps independent paradigms and capabilities without treating discovery as authorization", () => {
    const relational: DatabaseProviderDescriptor = { id: "jdbc", label: "JDBC", paradigms: ["relational"],
      capabilities: ["connection", "metadata", "query"] };
    const keyValue: DatabaseProviderDescriptor = { id: "fixture-kv", label: "Key-value fixture",
      paradigms: ["key-value"], capabilities: ["connection", "key-expiry"] };
    const catalog = new DatabaseProviderCatalog([relational, keyValue]);
    expect(catalog.supporting("relational", "query").map(({ id }) => id)).toEqual(["jdbc"]);
    expect(catalog.supporting("key-value", "key-expiry").map(({ id }) => id)).toEqual(["fixture-kv"]);
    expect(catalog.supporting("key-value", "query")).toEqual([]);
    (relational.capabilities as string[]).push("transactions");
    expect(catalog.supporting("relational", "transactions")).toEqual([]);
    expect(Object.isFrozen(catalog)).toBe(true);
    expect(Object.isFrozen(catalog.providers[0].capabilities)).toBe(true);
  });

  it("refuses duplicate identities and invalid capability declarations", () => {
    const descriptor: DatabaseProviderDescriptor = { id: "jdbc", label: "JDBC", paradigms: ["relational"],
      capabilities: ["connection"] };
    expect(() => new DatabaseProviderCatalog([descriptor, descriptor])).toThrow("duplicate");
    expect(() => new DatabaseProviderCatalog([{ ...descriptor, capabilities: ["unsupported" as never] }])).toThrow("Invalid");
    expect(() => new DatabaseProviderCatalog([{ ...descriptor, paradigms: ["relational", "relational"] }])).toThrow("Invalid");
  });

  it("accepts every declared paradigm and capability without allowing the definitions to change", () => {
    const catalog = new DatabaseProviderCatalog([{
      id: "all",
      label: "All capabilities",
      paradigms: DATABASE_PARADIGMS,
      capabilities: DATABASE_CAPABILITIES,
    }]);
    for (const paradigm of DATABASE_PARADIGMS)
      for (const capability of DATABASE_CAPABILITIES)
        expect(catalog.supporting(paradigm, capability)).toHaveLength(1);
    expect(Object.isFrozen(DATABASE_PARADIGMS)).toBe(true);
    expect(Object.isFrozen(DATABASE_CAPABILITIES)).toBe(true);
  });
});
