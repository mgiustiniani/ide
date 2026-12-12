import { describe, expect, it } from "vitest";
import { DatabaseProviderCatalog } from "./DatabaseProviderCatalog";
import { DatabaseTransitionGuard } from "./DatabaseTransitionGuard";

describe("database transition guard", () => {
  it("retains each provider's pending work until that provider clears it", () => {
    const catalog = new DatabaseProviderCatalog([
      { id: "jdbc", label: "JDBC", paradigms: ["relational"], capabilities: ["transactions"] },
      { id: "keys", label: "Keys", paradigms: ["key-value"], capabilities: ["connection"] },
    ]);
    const guard = new DatabaseTransitionGuard(catalog);
    const jdbc = guard.reporter("jdbc");
    const keys = guard.reporter("keys");
    jdbc("Finish the SQL transaction.");
    keys("Wait for the key operation.");
    expect(guard.reason()).toBe("Finish the SQL transaction.");
    jdbc(null);
    expect(guard.reason()).toBe("Wait for the key operation.");
    keys(null);
    expect(guard.reason()).toBeNull();
  });

  it("rejects an unknown provider without changing an existing guard", () => {
    const guard = new DatabaseTransitionGuard(new DatabaseProviderCatalog([
      { id: "jdbc", label: "JDBC", paradigms: ["relational"], capabilities: ["transactions"] },
    ]));
    guard.reporter("jdbc")("Finish the transaction.");
    expect(() => guard.reporter("unknown")).toThrow("Unknown database provider");
    expect(guard.reason()).toBe("Finish the transaction.");
  });
});
