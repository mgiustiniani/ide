import { useEffect, useMemo, useState } from "react";
import type {
  JavaDatabaseConnectionResult,
  JavaDatabaseConstraintsResult,
  JavaDatabaseParameter,
  JavaDatabaseParameterType,
  JavaDatabaseQueryResult,
} from "@ide/contracts";
import type { JavaDatabasePort } from "@ide/web-core/ports";
import {
  detectSqlDialect,
  tableIdentityKey,
} from "@ide/web-core/database/sqlDialectDdl";
import {
  buildVisualSqlQuery,
  suggestJoinForTables,
  type VisualAggregateFn,
  type VisualFilterClause,
  type VisualFilterOperator,
  type VisualJoinClause,
  type VisualJoinType,
  type VisualOrderByItem,
  type VisualProjectionItem,
} from "@ide/web-core/database/visualQueryBuilder";
import { SqlResultExportPanel } from "./SqlResultExportPanel";
import { SqlResultTable } from "./SqlResultTable";

export interface NavicatVisualQueryBuilderPanelProps {
  readonly connection: JavaDatabaseConnectionResult;
  readonly constraintsCatalog: JavaDatabaseConstraintsResult | null;
  readonly queryResult: JavaDatabaseQueryResult | null;
  readonly resultExportPort?: JavaDatabasePort;
  readonly workspaceId: string | null;
  readonly generation: number;
  readonly disabled: boolean;
  onLoadSqlIntoConsole(sql: string, parameters?: readonly JavaDatabaseParameter[]): void;
  onExecuteQuery(sql: string, parameters: JavaDatabaseParameter[]): Promise<void>;
}

const OPERATORS: readonly VisualFilterOperator[] = [
  "=",
  "!=",
  "<",
  "<=",
  ">",
  ">=",
  "LIKE",
  "NOT LIKE",
  "IS NULL",
  "IS NOT NULL",
];

const AGGREGATES: readonly ("" | VisualAggregateFn)[] = [
  "",
  "COUNT",
  "COUNT_DISTINCT",
  "SUM",
  "AVG",
  "MIN",
  "MAX",
];

export function NavicatVisualQueryBuilderPanel({
  connection,
  constraintsCatalog,
  queryResult,
  resultExportPort,
  workspaceId,
  generation,
  disabled,
  onLoadSqlIntoConsole,
  onExecuteQuery,
}: NavicatVisualQueryBuilderPanelProps): JSX.Element {
  const dialect = useMemo(
    () => detectSqlDialect(connection.productName, connection.identifierQuoteString),
    [connection.productName, connection.identifierQuoteString],
  );

  const [baseKey, setBaseKey] = useState<string>(
    connection.tables[0] ? tableIdentityKey(connection.tables[0]) : "",
  );
  useEffect(() => {
    if (!connection.tables.some((t) => tableIdentityKey(t) === baseKey)) {
      setBaseKey(connection.tables[0] ? tableIdentityKey(connection.tables[0]) : "");
    }
  }, [connection.tables, baseKey]);

  const [distinct, setDistinct] = useState(false);
  const [limitText, setLimitText] = useState("100");
  const [joins, setJoins] = useState<VisualJoinClause[]>([]);
  const [projections, setProjections] = useState<VisualProjectionItem[]>([]);
  const [filters, setFilters] = useState<VisualFilterClause[]>([]);
  const [groupByCols, setGroupByCols] = useState<{ tableRef: string; column: string }[]>([]);
  const [orderBy, setOrderBy] = useState<VisualOrderByItem[]>([]);
  const [seq, setSeq] = useState(1);

  const baseTable = useMemo(
    () => connection.tables.find((t) => tableIdentityKey(t) === baseKey) ?? connection.tables[0] ?? null,
    [connection.tables, baseKey],
  );

  const availableTablesInQuery = useMemo(() => {
    if (!baseTable) return [];
    const list = [{ ref: baseTable.name, table: baseTable }];
    for (const j of joins) {
      const found = connection.tables.find(
        (t) =>
          (t.catalog ?? null) === (j.targetTable.catalog ?? null) &&
          (t.schema ?? null) === (j.targetTable.schema ?? null) &&
          t.name === j.targetTable.name,
      );
      if (found) {
        list.push({ ref: j.alias?.trim() || found.name, table: found });
      }
    }
    return list;
  }, [baseTable, joins, connection.tables]);

  const allQualifiedColumns = useMemo(() => {
    const items: { tableRef: string; column: string }[] = [];
    for (const entry of availableTablesInQuery) {
      for (const col of entry.table.columns) {
        items.push({ tableRef: entry.ref, column: col.name });
      }
    }
    return items;
  }, [availableTablesInQuery]);

  const built = useMemo(() => {
    if (!baseTable) return null;
    const parsedLimit = /^\d+$/.test(limitText.trim()) ? Number(limitText.trim()) : null;
    return buildVisualSqlQuery(
      {
        baseTable: { catalog: baseTable.catalog, schema: baseTable.schema, name: baseTable.name },
        distinct,
        joins,
        projections,
        filters,
        groupBy: groupByCols,
        orderBy,
        limit: parsedLimit && parsedLimit > 0 ? parsedLimit : null,
      },
      dialect,
    );
  }, [baseTable, distinct, joins, projections, filters, groupByCols, orderBy, limitText, dialect]);

  const btn =
    "rounded border border-[var(--border-default)] px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50";
  const field = "ide-field px-2 py-1 text-xs";

  if (!baseTable) {
    return (
      <section aria-label="Visual query builder" className="rounded border border-[var(--border-default)] p-3 text-xs">
        <p className="text-[var(--text-secondary)]">
          No tables or views are available in the inspected schema. Refresh the schema first.
        </p>
      </section>
    );
  }

  return (
    <section aria-label="Visual query builder" className="flex flex-col gap-3 rounded border border-[var(--border-default)] p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Visual SQL Query Builder
          </h3>
          <p className="text-[var(--text-secondary)]">
            Compose joins, projections, aggregations, and parameterized WHERE filters without hand-writing SQL.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5">
            <span>From table:</span>
            <select
              aria-label="Visual query base table"
              className={field}
              value={tableIdentityKey(baseTable)}
              onChange={(e) => {
                setBaseKey(e.currentTarget.value);
                setJoins([]);
                setProjections([]);
                setFilters([]);
                setGroupByCols([]);
                setOrderBy([]);
              }}
            >
              {connection.tables.map((t) => (
                <option key={tableIdentityKey(t)} value={tableIdentityKey(t)}>
                  {[t.schema, t.name].filter(Boolean).join(".")} ({t.tableType})
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={distinct}
              onChange={(e) => setDistinct(e.currentTarget.checked)}
            />
            <span>DISTINCT</span>
          </label>
          <label className="flex items-center gap-1">
            <span>Limit:</span>
            <input
              aria-label="Visual query row limit"
              className={`${field} w-20 font-mono`}
              value={limitText}
              onChange={(e) => setLimitText(e.currentTarget.value)}
            />
          </label>
        </div>
      </div>

      {/* JOINS */}
      <div className="flex flex-col gap-1.5 border-t border-[var(--border-default)] pt-2">
        <div className="flex items-center justify-between">
          <span className="font-semibold">Joins ({joins.length})</span>
          <button
            type="button"
            className={btn}
            disabled={connection.tables.length < 2}
            onClick={() => {
              const id = `join-${seq}`;
              setSeq(seq + 1);
              const candidate =
                connection.tables.find((t) => tableIdentityKey(t) !== tableIdentityKey(baseTable)) ??
                baseTable;
              const suggestion = suggestJoinForTables(
                baseTable,
                candidate,
                constraintsCatalog?.foreignKeys ?? [],
              );
              setJoins((cur) => [
                ...cur,
                {
                  id,
                  joinType: "INNER",
                  targetTable: {
                    catalog: candidate.catalog,
                    schema: candidate.schema,
                    name: candidate.name,
                  },
                  leftTableRef: baseTable.name,
                  leftColumn: suggestion?.leftColumn ?? baseTable.columns[0]?.name ?? "id",
                  rightColumn: suggestion?.rightColumn ?? candidate.columns[0]?.name ?? "id",
                },
              ]);
            }}
          >
            + Add Join
          </button>
        </div>
        {joins.map((j, idx) => (
          <div key={j.id} className="flex flex-wrap items-center gap-1.5">
            <select
              aria-label={`Join ${idx + 1} type`}
              className={field}
              value={j.joinType}
              onChange={(e) => {
                const jt = e.currentTarget.value as VisualJoinType;
                setJoins((cur) => cur.map((it) => (it.id === j.id ? { ...it, joinType: jt } : it)));
              }}
            >
              <option value="INNER">INNER JOIN</option>
              <option value="LEFT">LEFT JOIN</option>
              <option value="RIGHT">RIGHT JOIN</option>
            </select>
            <select
              aria-label={`Join ${idx + 1} target table`}
              className={field}
              value={tableIdentityKey(j.targetTable)}
              onChange={(e) => {
                const nextT = connection.tables.find(
                  (t) => tableIdentityKey(t) === e.currentTarget.value,
                );
                if (!nextT) return;
                const suggestion = suggestJoinForTables(
                  baseTable,
                  nextT,
                  constraintsCatalog?.foreignKeys ?? [],
                );
                setJoins((cur) =>
                  cur.map((it) =>
                    it.id === j.id
                      ? {
                          ...it,
                          targetTable: {
                            catalog: nextT.catalog,
                            schema: nextT.schema,
                            name: nextT.name,
                          },
                          leftColumn: suggestion?.leftColumn ?? it.leftColumn,
                          rightColumn: suggestion?.rightColumn ?? nextT.columns[0]?.name ?? "id",
                        }
                      : it,
                  ),
                );
              }}
            >
              {connection.tables.map((t) => (
                <option key={tableIdentityKey(t)} value={tableIdentityKey(t)}>
                  {[t.schema, t.name].filter(Boolean).join(".")}
                </option>
              ))}
            </select>
            <span>ON {j.leftTableRef}.</span>
            <input
              aria-label={`Join ${idx + 1} left column`}
              className={`${field} w-28 font-mono`}
              value={j.leftColumn}
              onChange={(e) => {
                const v = e.currentTarget.value;
                setJoins((cur) =>
                  cur.map((it) => (it.id === j.id ? { ...it, leftColumn: v } : it)),
                );
              }}
            />
            <span>= {j.targetTable.name}.</span>
            <input
              aria-label={`Join ${idx + 1} right column`}
              className={`${field} w-28 font-mono`}
              value={j.rightColumn}
              onChange={(e) => {
                const v = e.currentTarget.value;
                setJoins((cur) =>
                  cur.map((it) => (it.id === j.id ? { ...it, rightColumn: v } : it)),
                );
              }}
            />
            <button
              type="button"
              aria-label={`Remove join ${idx + 1}`}
              className={btn}
              onClick={() => setJoins((cur) => cur.filter((it) => it.id !== j.id))}
            >
              ✕
            </button>
          </div>
        ))}
      </div>

      {/* PROJECTIONS & AGGREGATIONS */}
      <div className="flex flex-col gap-1.5 border-t border-[var(--border-default)] pt-2">
        <div className="flex items-center justify-between">
          <span className="font-semibold">
            Selected Columns & Aggregations ({projections.length === 0 ? "All (*)" : projections.length})
          </span>
          <button
            type="button"
            className={btn}
            onClick={() => {
              const id = `proj-${seq}`;
              setSeq(seq + 1);
              const first = allQualifiedColumns[0] ?? {
                tableRef: baseTable.name,
                column: "*",
              };
              setProjections((cur) => [
                ...cur,
                { id, tableRef: first.tableRef, column: first.column, aggregate: null, alias: "" },
              ]);
            }}
          >
            + Add Column / Aggregate
          </button>
        </div>
        {projections.map((p, idx) => (
          <div key={p.id} className="flex flex-wrap items-center gap-1.5">
            <select
              aria-label={`Projection ${idx + 1} aggregate`}
              className={field}
              value={p.aggregate ?? ""}
              onChange={(e) => {
                const agg = (e.currentTarget.value || null) as VisualAggregateFn | null;
                setProjections((cur) =>
                  cur.map((it) => (it.id === p.id ? { ...it, aggregate: agg } : it)),
                );
              }}
            >
              {AGGREGATES.map((a) => (
                <option key={a || "none"} value={a}>
                  {a || "Column (no aggregate)"}
                </option>
              ))}
            </select>
            <select
              aria-label={`Projection ${idx + 1} column`}
              className={`${field} font-mono`}
              value={`${p.tableRef}.${p.column}`}
              onChange={(e) => {
                const [tRef, ...rest] = e.currentTarget.value.split(".");
                setProjections((cur) =>
                  cur.map((it) =>
                    it.id === p.id
                      ? { ...it, tableRef: tRef ?? baseTable.name, column: rest.join(".") }
                      : it,
                  ),
                );
              }}
            >
              {allQualifiedColumns.map((c) => (
                <option key={`${c.tableRef}.${c.column}`} value={`${c.tableRef}.${c.column}`}>
                  {c.tableRef}.{c.column}
                </option>
              ))}
            </select>
            <input
              aria-label={`Projection ${idx + 1} alias`}
              className={`${field} w-28 font-mono`}
              placeholder="AS alias"
              value={p.alias ?? ""}
              onChange={(e) => {
                const v = e.currentTarget.value;
                setProjections((cur) =>
                  cur.map((it) => (it.id === p.id ? { ...it, alias: v } : it)),
                );
              }}
            />
            <button
              type="button"
              aria-label={`Remove projection ${idx + 1}`}
              className={btn}
              onClick={() => setProjections((cur) => cur.filter((it) => it.id !== p.id))}
            >
              ✕
            </button>
          </div>
        ))}
      </div>

      {/* FILTERS */}
      <div className="flex flex-col gap-1.5 border-t border-[var(--border-default)] pt-2">
        <div className="flex items-center justify-between">
          <span className="font-semibold">WHERE Filters ({filters.length})</span>
          <button
            type="button"
            className={btn}
            onClick={() => {
              const id = `flt-${seq}`;
              setSeq(seq + 1);
              const first = allQualifiedColumns[0] ?? {
                tableRef: baseTable.name,
                column: "id",
              };
              setFilters((cur) => [
                ...cur,
                {
                  id,
                  conjunction: "AND",
                  tableRef: first.tableRef,
                  column: first.column,
                  operator: "=",
                  parameterType: "string",
                  value: "",
                },
              ]);
            }}
          >
            + Add Filter
          </button>
        </div>
        {filters.map((f, idx) => (
          <div key={f.id} className="flex flex-wrap items-center gap-1.5">
            {idx > 0 ? (
              <select
                aria-label={`Filter ${idx + 1} conjunction`}
                className={field}
                value={f.conjunction}
                onChange={(e) => {
                  const conj = e.currentTarget.value === "OR" ? "OR" : "AND";
                  setFilters((cur) =>
                    cur.map((it) => (it.id === f.id ? { ...it, conjunction: conj } : it)),
                  );
                }}
              >
                <option value="AND">AND</option>
                <option value="OR">OR</option>
              </select>
            ) : (
              <span className="w-10 font-mono text-[var(--text-secondary)]">WHERE</span>
            )}
            <select
              aria-label={`Filter ${idx + 1} column`}
              className={`${field} font-mono`}
              value={`${f.tableRef}.${f.column}`}
              onChange={(e) => {
                const [tRef, ...rest] = e.currentTarget.value.split(".");
                setFilters((cur) =>
                  cur.map((it) =>
                    it.id === f.id
                      ? { ...it, tableRef: tRef ?? baseTable.name, column: rest.join(".") }
                      : it,
                  ),
                );
              }}
            >
              {allQualifiedColumns.map((c) => (
                <option key={`${c.tableRef}.${c.column}`} value={`${c.tableRef}.${c.column}`}>
                  {c.tableRef}.{c.column}
                </option>
              ))}
            </select>
            <select
              aria-label={`Filter ${idx + 1} operator`}
              className={field}
              value={f.operator}
              onChange={(e) => {
                const op = e.currentTarget.value as VisualFilterOperator;
                setFilters((cur) =>
                  cur.map((it) => (it.id === f.id ? { ...it, operator: op } : it)),
                );
              }}
            >
              {OPERATORS.map((op) => (
                <option key={op} value={op}>
                  {op}
                </option>
              ))}
            </select>
            {f.operator !== "IS NULL" && f.operator !== "IS NOT NULL" ? (
              <>
                <select
                  aria-label={`Filter ${idx + 1} parameter type`}
                  className={field}
                  value={f.parameterType}
                  onChange={(e) => {
                    const pt = e.currentTarget.value as JavaDatabaseParameterType;
                    setFilters((cur) =>
                      cur.map((it) => (it.id === f.id ? { ...it, parameterType: pt } : it)),
                    );
                  }}
                >
                  {(["string", "integer", "decimal", "boolean", "date", "timestamp"] as const).map(
                    (pt) => (
                      <option key={pt} value={pt}>
                        {pt}
                      </option>
                    ),
                  )}
                </select>
                <input
                  aria-label={`Filter ${idx + 1} value`}
                  className={`${field} min-w-28 flex-1 font-mono`}
                  placeholder="Bound value"
                  value={f.value}
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    setFilters((cur) =>
                      cur.map((it) => (it.id === f.id ? { ...it, value: v } : it)),
                    );
                  }}
                />
              </>
            ) : null}
            <button
              type="button"
              aria-label={`Remove filter ${idx + 1}`}
              className={btn}
              onClick={() => setFilters((cur) => cur.filter((it) => it.id !== f.id))}
            >
              ✕
            </button>
          </div>
        ))}
      </div>

      {/* GROUP BY & ORDER BY */}
      <div className="grid grid-cols-1 gap-3 border-t border-[var(--border-default)] pt-2 lg:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold">GROUP BY ({groupByCols.length})</span>
            <button
              type="button"
              className={btn}
              onClick={() => {
                const first = allQualifiedColumns[0];
                if (!first) return;
                setGroupByCols((cur) => [...cur, first]);
              }}
            >
              + Add GROUP BY
            </button>
          </div>
          {groupByCols.map((g, idx) => (
            <div key={idx} className="flex items-center gap-1.5">
              <select
                aria-label={`Group by ${idx + 1} column`}
                className={`${field} flex-1 font-mono`}
                value={`${g.tableRef}.${g.column}`}
                onChange={(e) => {
                  const [tRef, ...rest] = e.currentTarget.value.split(".");
                  setGroupByCols((cur) =>
                    cur.map((it, i) =>
                      i === idx
                        ? { tableRef: tRef ?? baseTable.name, column: rest.join(".") }
                        : it,
                    ),
                  );
                }}
              >
                {allQualifiedColumns.map((c) => (
                  <option key={`${c.tableRef}.${c.column}`} value={`${c.tableRef}.${c.column}`}>
                    {c.tableRef}.{c.column}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={btn}
                onClick={() => setGroupByCols((cur) => cur.filter((_, i) => i !== idx))}
              >
                ✕
              </button>
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold">ORDER BY ({orderBy.length})</span>
            <button
              type="button"
              className={btn}
              onClick={() => {
                const first = allQualifiedColumns[0];
                if (!first) return;
                const id = `ord-${seq}`;
                setSeq(seq + 1);
                setOrderBy((cur) => [
                  ...cur,
                  { id, tableRef: first.tableRef, column: first.column, direction: "ASC" },
                ]);
              }}
            >
              + Add ORDER BY
            </button>
          </div>
          {orderBy.map((o, idx) => (
            <div key={o.id} className="flex items-center gap-1.5">
              <select
                aria-label={`Order by ${idx + 1} column`}
                className={`${field} flex-1 font-mono`}
                value={`${o.tableRef}.${o.column}`}
                onChange={(e) => {
                  const [tRef, ...rest] = e.currentTarget.value.split(".");
                  setOrderBy((cur) =>
                    cur.map((it) =>
                      it.id === o.id
                        ? { ...it, tableRef: tRef ?? baseTable.name, column: rest.join(".") }
                        : it,
                    ),
                  );
                }}
              >
                {allQualifiedColumns.map((c) => (
                  <option key={`${c.tableRef}.${c.column}`} value={`${c.tableRef}.${c.column}`}>
                    {c.tableRef}.{c.column}
                  </option>
                ))}
              </select>
              <select
                aria-label={`Order by ${idx + 1} direction`}
                className={field}
                value={o.direction}
                onChange={(e) => {
                  const dir = e.currentTarget.value === "DESC" ? "DESC" : "ASC";
                  setOrderBy((cur) =>
                    cur.map((it) => (it.id === o.id ? { ...it, direction: dir } : it)),
                  );
                }}
              >
                <option value="ASC">ASC</option>
                <option value="DESC">DESC</option>
              </select>
              <button
                type="button"
                className={btn}
                onClick={() => setOrderBy((cur) => cur.filter((it) => it.id !== o.id))}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* GENERATED SQL & EXECUTION */}
      {built ? (
        <div className="flex flex-col gap-2 border-t border-[var(--border-default)] pt-2">
          <pre
            aria-label="Visual query SQL preview"
            className="max-h-40 overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2 font-mono text-[11px]"
          >
            {built.sql}
          </pre>
          {built.parameters.length > 0 ? (
            <p className="font-mono text-[11px] text-[var(--text-secondary)]">
              Bound JDBC parameters ({built.parameters.length}):{" "}
              {built.parameters.map((p, idx) => `$${idx + 1}=${p.type}(${JSON.stringify(p.value)})`).join(", ")}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={btn}
              onClick={() => onLoadSqlIntoConsole(built.sql, built.parameters)}
            >
              Load into SQL Console
            </button>
            <button
              type="button"
              className={btn}
              disabled={disabled}
              onClick={() => void onExecuteQuery(built.sql, [...built.parameters])}
            >
              Run Visual Query
            </button>
          </div>
        </div>
      ) : null}

      {queryResult && queryResult.columns.length > 0 ? (
        <div className="overflow-auto rounded border border-[var(--border-default)]">
          <SqlResultTable result={queryResult} label="Visual query results" />
          <SqlResultExportPanel
            key={JSON.stringify([workspaceId, generation, queryResult.requestId, "vqb"])}
            port={resultExportPort}
            result={queryResult}
            workspaceId={workspaceId}
            generation={generation}
            enabled={!disabled}
          />
        </div>
      ) : null}
    </section>
  );
}
