import {
  isJavaDatabaseIndexTable,
  type JavaDatabaseConnectionResult,
  type JavaDatabaseConstraintsResult,
  type JavaDatabaseIndexesResult,
  type JavaDatabaseTableIdentity,
} from "@ide/contracts";
import { Button } from "@ide/ui";

interface Props {
  connection: JavaDatabaseConnectionResult;
  indexCatalog?: JavaDatabaseIndexesResult | null;
  constraintsCatalog?: JavaDatabaseConstraintsResult | null;
  disabled: boolean;
  inspecting: boolean;
  inspectingConstraints?: boolean;
  inspectIndexes?(table: JavaDatabaseTableIdentity): Promise<void>;
  inspectConstraints?(): Promise<void>;
}

function TableIndexes({ result }: { result: JavaDatabaseIndexesResult }) {
  return <section aria-label="Table indexes" className="mt-2 space-y-1">
    {result.indexes.length === 0 ? <p className="text-[var(--text-secondary)]">The JDBC driver reported no indexes.</p> :
      <ul className="space-y-1">
        {result.indexes.map(index => (
          <li key={JSON.stringify([index.qualifier, index.name])}>
            <p className="break-all font-medium">{[index.qualifier, index.name].filter(Boolean).join(".")}
              <span className="ml-2 font-normal text-[var(--text-secondary)]">
                {index.unique === null ? "Uniqueness unavailable" : index.unique ? "Unique" : "Non-unique"}
              </span>
            </p>
            <ol aria-label="Index columns" className="ml-4 list-decimal break-all font-mono">
              {index.columns.map(({ name, direction }, ordinal) => (
                <li key={ordinal}>{name ?? "Column not reported"}{direction ? direction === "ascending" ? " ASC" : " DESC" : ""}</li>
              ))}
            </ol>
            {index.filter !== null && <p className="break-all">Condition <code>{index.filter}</code></p>}
          </li>
        ))}
      </ul>}
  </section>;
}

export function SqlSchemaBrowser({
  connection,
  indexCatalog,
  constraintsCatalog,
  disabled,
  inspecting,
  inspectingConstraints = false,
  inspectIndexes,
  inspectConstraints,
}: Props) {
  return <section aria-label="Database schema" className="flex shrink-0 flex-col gap-2">
    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border-default)] p-2">
      <div>
        <h3 className="font-medium">{connection.productName} {connection.productVersion}</h3>
        <p className="text-xs text-[var(--text-secondary)]">
          {connection.tables.length} tables or views{connection.truncated ? " · schema list truncated" : ""}
          {constraintsCatalog
            ? ` · ${constraintsCatalog.primaryKeys.length} PK(s) · ${constraintsCatalog.foreignKeys.length} FK(s)`
            : ""}
        </p>
      </div>
      {inspectConstraints ? (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={disabled || inspectingConstraints}
          onClick={() => {
            void inspectConstraints();
          }}
        >
          {inspectingConstraints ? "Inspecting PK/FK…" : "Inspect PK / FK"}
        </Button>
      ) : null}
    </div>
    {inspecting && <p role="status" className="text-xs">Inspecting table indexes…</p>}
    <div className="max-h-52 overflow-auto rounded border border-[var(--border-default)]">
      {connection.tables.length === 0 ? (
        <p className="p-2 text-xs text-[var(--text-secondary)]">No user tables or views were found.</p>
      ) : (
        <ul className="divide-y divide-[var(--border-default)] text-xs">
          {connection.tables.map(table => {
            const identity = indexCatalog?.table;
            const label = [table.schema, table.name].filter(Boolean).join(".");
            const otherCatalog = table.catalog !== connection.currentCatalog ? table.catalog : null;
            const qualifiedLabel = [otherCatalog, label].filter(Boolean).join(".");
            return <li key={JSON.stringify([table.catalog, table.schema, table.name])} className="p-2">
              <div className="font-mono">{label}
                <span className="ml-2 text-[var(--text-secondary)]">{table.tableType}</span>
                {otherCatalog && <span className="ml-2 text-[var(--text-secondary)]">{otherCatalog}</span>}
              </div>
              <p className="mt-1 text-[var(--text-secondary)]">
                {table.columns.map(column => column.name + " " + column.typeName +
                  (column.nullable ? "" : " NOT NULL")).join(" · ")}
                {table.columnsTruncated ? " · columns truncated" : ""}
              </p>
              {inspectIndexes && isJavaDatabaseIndexTable(table) && <Button type="button" size="sm"
                variant="secondary" className="mt-1" disabled={disabled}
                aria-label={`Inspect indexes for ${qualifiedLabel}`} onClick={() => { void inspectIndexes(table); }}>
                Inspect indexes
              </Button>}
              {indexCatalog && identity?.catalog === table.catalog && identity?.schema === table.schema &&
                identity?.name === table.name && <TableIndexes result={indexCatalog} />}
            </li>;
          })}
        </ul>
      )}
    </div>
  </section>;
}
