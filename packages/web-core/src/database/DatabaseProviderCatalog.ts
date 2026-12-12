import type { DatabaseCapability, DatabaseParadigm, DatabaseProviderDescriptor } from "@ide/contracts";
import { DATABASE_CAPABILITIES, DATABASE_PARADIGMS } from "@ide/contracts";

const PARADIGMS: ReadonlySet<string> = new Set(DATABASE_PARADIGMS);
const CAPABILITIES: ReadonlySet<string> = new Set(DATABASE_CAPABILITIES);

/** Immutable workbench contributions; execution and authorization remain with each provider. */
export class DatabaseProviderCatalog {
  readonly providers: readonly DatabaseProviderDescriptor[];

  constructor(providers: readonly DatabaseProviderDescriptor[]) {
    const ids = new Set<string>();
    this.providers = Object.freeze(providers.map((provider) => {
      if (!/^[a-z][a-z0-9.-]{0,63}$/u.test(provider.id) || ids.has(provider.id) ||
        !provider.label.trim() || provider.label.length > 80 || /[\u0000-\u001f\u007f]/u.test(provider.label) ||
        !provider.paradigms.length ||
        provider.paradigms.some((paradigm) => !PARADIGMS.has(paradigm)) ||
        provider.capabilities.some((capability) => !CAPABILITIES.has(capability)) ||
        new Set(provider.paradigms).size !== provider.paradigms.length ||
        new Set(provider.capabilities).size !== provider.capabilities.length)
        throw new Error("Invalid or duplicate database provider.");
      ids.add(provider.id);
      return Object.freeze({
        id: provider.id,
        label: provider.label,
        paradigms: Object.freeze([...provider.paradigms]),
        capabilities: Object.freeze([...provider.capabilities]),
      });
    }));
    Object.freeze(this);
  }

  supporting(paradigm: DatabaseParadigm, capability: DatabaseCapability): readonly DatabaseProviderDescriptor[] {
    return this.providers.filter((provider) =>
      provider.paradigms.includes(paradigm) && provider.capabilities.includes(capability));
  }
}
