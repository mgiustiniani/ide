import type { DatabaseProviderCatalog } from "./DatabaseProviderCatalog";

/** Keeps one provider from clearing another provider's pending-work guard. */
export class DatabaseTransitionGuard {
  private readonly reasons: Map<string, string | null>;

  constructor(catalog: DatabaseProviderCatalog) {
    this.reasons = new Map(catalog.providers.map(({ id }) => [id, null]));
  }

  reporter(providerId: string): (reason: string | null) => void {
    if (!this.reasons.has(providerId)) throw new Error("Unknown database provider.");
    return (reason) => { this.reasons.set(providerId, reason); };
  }

  reason(): string | null {
    for (const reason of this.reasons.values()) if (reason !== null) return reason;
    return null;
  }
}
