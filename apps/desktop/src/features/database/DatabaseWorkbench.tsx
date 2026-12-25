import type { ReactNode } from "react";
import { useState } from "react";
import type { DatabaseProviderCatalog } from "@ide/web-core/database/DatabaseProviderCatalog";

interface DatabaseWorkbenchProps {
  catalog: DatabaseProviderCatalog;
  views: Readonly<Record<string, ReactNode | ((active: boolean) => ReactNode)>>;
}

/** Keeps each provider's own view mounted while the person switches workbenches. */
export function DatabaseWorkbench({ catalog, views }: DatabaseWorkbenchProps): JSX.Element {
  const [selected, setSelected] = useState(catalog.providers[0]?.id ?? "");
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set(selected ? [selected] : []));
  const active = catalog.providers.some((provider) => provider.id === selected)
    ? selected : catalog.providers[0]?.id;
  const select = (id: string) => {
    setVisited((previous) => new Set([...previous, id]));
    setSelected(id);
  };
  return (
    <section aria-label="Database workbench" className="flex h-full min-h-0 flex-col">
      {catalog.providers.length > 1 ? <label className="shrink-0 p-2 text-xs text-[var(--text-secondary)]">Database provider
        <select aria-label="Database provider" className="ide-field ml-2 px-2 py-1"
          value={active ?? ""} onChange={(event) => select(event.target.value)}>
          {catalog.providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.label}</option>)}
        </select>
      </label> : null}
      {catalog.providers.length === 0 ? <p role="status">No database providers are available.</p> : null}
      {catalog.providers.filter((provider) => provider.id === active || visited.has(provider.id))
        .map((provider) => {
          const shown = provider.id === active;
          const view = views[provider.id];
          return <div key={provider.id} className="min-h-0 flex-1" hidden={!shown}>
            {(typeof view === "function" ? view(shown) : view) ?? <p role="alert">{provider.label} is unavailable.</p>}
          </div>;
        })}
    </section>
  );
}
