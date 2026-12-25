import type { MongoIndexCatalog, MongoIndexKey } from "@ide/contracts";
import { displayMongoName, visibleMongoJson } from "./mongoMetadataDisplay";

function keyKind(kind: MongoIndexKey["kind"]) {
  if (kind === 1) return "Ascending";
  if (kind === -1) return "Descending";
  return displayMongoName(kind).text;
}

export function MongoIndexCatalogView({ catalog }: { catalog: MongoIndexCatalog }): JSX.Element {
  const { indexes } = catalog;
  if (!indexes.length) return <p role="status">No indexes were returned for this collection.</p>;
  return <section aria-label="MongoDB indexes" className="space-y-2">
    <p role="status">{indexes.length} {indexes.length === 1 ? "index" : "indexes"} shown.</p>
    <ul className="space-y-2">{indexes.map(({ name, keys, options }) =>
      <li key={name} className="space-y-2 rounded border border-[var(--border-default)] p-2">
        <h5 className="break-all font-mono font-semibold">{displayMongoName(name).text}</h5>
        <ol aria-label="Index keys" className="ml-5 list-decimal space-y-1">
          {keys.map(({ field, kind }) => <li key={field} className="break-all">
            <code>{displayMongoName(field).text}</code>
            <span className="ml-2 text-[var(--text-secondary)]">{keyKind(kind)}</span>
          </li>)}
        </ol>
        <details>
          <summary>Index options</summary>
          <pre className="overflow-auto rounded bg-[var(--surface-editor)] p-2 text-xs">
            {visibleMongoJson(options)}
          </pre>
        </details>
      </li>)}</ul>
  </section>;
}
