import { useEffect, useMemo, useState } from "react";
import type {
  JavaDatabaseConnectionResult,
  JavaDatabaseConstraintsResult,
  JavaDatabaseParameter,
  JavaDatabaseQueryResult,
} from "@ide/contracts";
import {
  detectSqlDialect,
  sameTableIdentity,
  tableIdentityKey,
} from "@ide/web-core/database/sqlDialectDdl";
import {
  planStagedDataGridDml,
  type DataGridDraftRow,
  type StagedDmlStatement,
} from "@ide/web-core/database/stagedDataGridDml";
import { buildVisualSqlQuery } from "@ide/web-core/database/visualQueryBuilder";

export interface NavicatDataGridEditorPanelProps {
  readonly connection: JavaDatabaseConnectionResult;
  readonly constraintsCatalog: JavaDatabaseConstraintsResult | null;
  readonly queryResult: JavaDatabaseQueryResult | null;
  readonly disabled: boolean;
  readonly inspectingConstraints: boolean;
  onInspectConstraints?(): Promise<void>;
  onExecuteSql(sql: string, parameters?: JavaDatabaseParameter[]): Promise<void>;
}

export function NavicatDataGridEditorPanel({
  connection,
  constraintsCatalog,
  queryResult,
  disabled,
  inspectingConstraints,
  onInspectConstraints,
  onExecuteSql,
}: NavicatDataGridEditorPanelProps): JSX.Element {
  const dialect = useMemo(
    () => detectSqlDialect(connection.productName, connection.identifierQuoteString),
    [connection.productName, connection.identifierQuoteString],
  );

  const editableTables = useMemo(
    () => connection.tables.filter((t) => t.tableType.toUpperCase() === "TABLE"),
    [connection.tables],
  );

  const [selectedKey, setSelectedKey] = useState<string>(
    editableTables[0] ? tableIdentityKey(editableTables[0]) : "",
  );
  useEffect(() => {
    if (!editableTables.some((t) => tableIdentityKey(t) === selectedKey)) {
      setSelectedKey(editableTables[0] ? tableIdentityKey(editableTables[0]) : "");
    }
  }, [editableTables, selectedKey]);

  const activeTable = useMemo(
    () => editableTables.find((t) => tableIdentityKey(t) === selectedKey) ?? null,
    [editableTables, selectedKey],
  );

  const [loadedTableKey, setLoadedTableKey] = useState<string | null>(null);
  const [capturedRows, setCapturedRows] = useState<readonly (readonly (string | null)[])[]>([]);
  const [editedCells, setEditedCells] = useState<
    Record<number, Record<number, string | null>>
  >({});
  const [deletedRows, setDeletedRows] = useState<Set<number>>(() => new Set());
  const [insertedRows, setInsertedRows] = useState<DataGridDraftRow[]>([]);
  const [awaitingLoadForKey, setAwaitingLoadForKey] = useState<string | null>(null);
  const [approved, setApproved] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [draftSeq, setDraftSeq] = useState(1);

  const pkColumns = useMemo(() => {
    if (!activeTable || !constraintsCatalog) return [];
    return (
      constraintsCatalog.primaryKeys.find((pk) => sameTableIdentity(pk.table, activeTable))
        ?.columns ?? []
    );
  }, [activeTable, constraintsCatalog]);

  const resetDrafts = () => {
    setEditedCells({});
    setDeletedRows(new Set());
    setInsertedRows([]);
    setApproved(false);
  };

  useEffect(() => {
    if (!awaitingLoadForKey || !queryResult || !activeTable) return;
    if (tableIdentityKey(activeTable) !== awaitingLoadForKey) return;
    if (queryResult.columns.length === activeTable.columns.length) {
      setLoadedTableKey(awaitingLoadForKey);
      setCapturedRows(queryResult.rows.map((r) => [...r]));
      resetDrafts();
      setAwaitingLoadForKey(null);
      setStatusMessage(`Loaded ${queryResult.rows.length} row(s) from ${activeTable.name}.`);
    }
  }, [awaitingLoadForKey, queryResult, activeTable]);

  const loadTableData = async () => {
    if (!activeTable) return;
    setErrorMessage(null);
    setStatusMessage(null);
    const key = tableIdentityKey(activeTable);
    const selectQuery = buildVisualSqlQuery(
      {
        baseTable: {
          catalog: activeTable.catalog,
          schema: activeTable.schema,
          name: activeTable.name,
        },
        distinct: false,
        joins: [],
        projections: activeTable.columns.map((c, idx) => ({
          id: `c-${idx}`,
          tableRef: activeTable.name,
          column: c.name,
        })),
        filters: [],
        groupBy: [],
        orderBy: [],
        limit: 100,
      },
      dialect,
    );
    setAwaitingLoadForKey(key);
    try {
      await onExecuteSql(selectQuery.sql);
    } catch (err) {
      setAwaitingLoadForKey(null);
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const stagedPlan = useMemo(() => {
    if (!activeTable || loadedTableKey !== tableIdentityKey(activeTable)) {
      return { statements: [] as readonly StagedDmlStatement[], requiresFullRowMatchWarning: false };
    }
    return planStagedDataGridDml(
      {
        table: activeTable,
        primaryKeyColumns: pkColumns,
        originalRows: capturedRows,
        editedCells,
        deletedRowIndices: deletedRows,
        insertedRows,
      },
      dialect,
    );
  }, [activeTable, loadedTableKey, pkColumns, capturedRows, editedCells, deletedRows, insertedRows, dialect]);

  const applyStagedDml = async () => {
    if (!activeTable || !approved || stagedPlan.statements.length === 0) return;
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const count = stagedPlan.statements.length;
      for (const stmt of stagedPlan.statements) {
        await onExecuteSql(stmt.sql, [...stmt.parameters]);
      }
      resetDrafts();
      await loadTableData();
      setStatusMessage(`Applied ${count} staged DML statement(s) to ${activeTable.name}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const btn =
    "rounded border border-[var(--border-default)] px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50";
  const field = "ide-field px-2 py-1 text-xs";

  if (!activeTable) {
    return (
      <section aria-label="Transactional data grid editor" className="rounded border border-[var(--border-default)] p-3 text-xs">
        <p className="text-[var(--text-secondary)]">
          No editable user tables were found in this schema.
        </p>
      </section>
    );
  }

  const pkSet = new Set(pkColumns);
  const isCurrentTableLoaded = loadedTableKey === tableIdentityKey(activeTable);

  return (
    <section aria-label="Transactional data grid editor" className="flex flex-col gap-3 rounded border border-[var(--border-default)] p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Interactive Data Grid Editor
          </h3>
          <p className="text-[var(--text-secondary)]">
            Edit cells, insert rows, or mark rows for deletion. All mutations are staged as parameterized JDBC statements for explicit approval.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Data grid target table"
            className={field}
            value={tableIdentityKey(activeTable)}
            onChange={(e) => {
              setSelectedKey(e.currentTarget.value);
              resetDrafts();
            }}
          >
            {editableTables.map((t) => (
              <option key={tableIdentityKey(t)} value={tableIdentityKey(t)}>
                {[t.schema, t.name].filter(Boolean).join(".")}
              </option>
            ))}
          </select>
          {onInspectConstraints && !constraintsCatalog ? (
            <button
              type="button"
              className={btn}
              disabled={disabled || inspectingConstraints}
              onClick={() => void onInspectConstraints()}
            >
              {inspectingConstraints ? "Inspecting PK…" : "Inspect PK"}
            </button>
          ) : null}
          <button
            type="button"
            className={btn}
            disabled={disabled}
            onClick={() => void loadTableData()}
          >
            Load Table Rows
          </button>
          <button
            type="button"
            className={btn}
            disabled={disabled || !isCurrentTableLoaded}
            onClick={() => {
              const id = `new-row-${draftSeq}`;
              setDraftSeq(draftSeq + 1);
              setInsertedRows((cur) => [
                ...cur,
                { draftId: id, values: activeTable.columns.map(() => "") },
              ]);
              setApproved(false);
            }}
          >
            + Insert Row
          </button>
          {stagedPlan.statements.length > 0 ? (
            <button type="button" className={btn} disabled={disabled} onClick={resetDrafts}>
              Discard Drafts ({stagedPlan.statements.length})
            </button>
          ) : null}
        </div>
      </div>

      {!isCurrentTableLoaded ? (
        <p className="rounded border border-[var(--border-default)] p-3 text-[var(--text-secondary)]">
          Click <strong>Load Table Rows</strong> to fetch up to 100 rows from{" "}
          <code>{[activeTable.schema, activeTable.name].filter(Boolean).join(".")}</code> into the editable grid.
        </p>
      ) : (
        <div className="max-h-80 overflow-auto rounded border border-[var(--border-default)]">
          <table aria-label="Editable data grid" className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 bg-[var(--surface-header)]">
              <tr>
                <th className="border-b border-[var(--border-default)] p-2">Row</th>
                {activeTable.columns.map((col) => (
                  <th key={col.name} className="border-b border-[var(--border-default)] p-2">
                    <span className="font-semibold">{col.name}</span>
                    {pkSet.has(col.name) ? (
                      <span className="ml-1 rounded bg-[var(--button-bg)] px-1 py-0.5 text-[10px] text-[var(--button-text)]">
                        PK
                      </span>
                    ) : null}
                    <span className="ml-1 font-normal text-[var(--text-secondary)]">
                      {col.typeName}
                    </span>
                  </th>
                ))}
                <th className="border-b border-[var(--border-default)] p-2">Action</th>
              </tr>
            </thead>
            <tbody>
              {capturedRows.map((origRow, rIdx) => {
                const isDeleted = deletedRows.has(rIdx);
                const rowEdits = editedCells[rIdx] ?? {};
                return (
                  <tr
                    key={`orig-${rIdx}`}
                    className={isDeleted ? "opacity-45 line-through" : ""}
                  >
                    <td className="border-b border-[var(--border-default)] p-1.5 font-mono text-[var(--text-secondary)]">
                      #{rIdx + 1}
                    </td>
                    {activeTable.columns.map((col, cIdx) => {
                      const hasEdit = Object.prototype.hasOwnProperty.call(rowEdits, cIdx);
                      const val = hasEdit ? rowEdits[cIdx]! : (origRow[cIdx] ?? null);
                      return (
                        <td
                          key={col.name}
                          className="border-b border-[var(--border-default)] p-1.5"
                        >
                          <div className="flex items-center gap-1">
                            <input
                              aria-label={`Row ${rIdx + 1} ${col.name}`}
                              className={`${field} min-w-24 flex-1 font-mono`}
                              disabled={disabled || isDeleted}
                              value={val ?? ""}
                              placeholder={val === null ? "NULL" : ""}
                              onChange={(e) => {
                                const next = e.currentTarget.value;
                                setEditedCells((cur) => ({
                                  ...cur,
                                  [rIdx]: { ...(cur[rIdx] ?? {}), [cIdx]: next },
                                }));
                                setApproved(false);
                              }}
                            />
                            {col.nullable ? (
                              <button
                                type="button"
                                aria-label={`Toggle NULL for row ${rIdx + 1} ${col.name}`}
                                className="rounded border border-[var(--border-default)] px-1 py-0.5 text-[10px]"
                                disabled={disabled || isDeleted}
                                onClick={() => {
                                  setEditedCells((cur) => ({
                                    ...cur,
                                    [rIdx]: {
                                      ...(cur[rIdx] ?? {}),
                                      [cIdx]: val === null ? "" : null,
                                    },
                                  }));
                                  setApproved(false);
                                }}
                              >
                                NULL
                              </button>
                            ) : null}
                          </div>
                        </td>
                      );
                    })}
                    <td className="border-b border-[var(--border-default)] p-1.5">
                      <button
                        type="button"
                        aria-label={isDeleted ? `Restore row ${rIdx + 1}` : `Delete row ${rIdx + 1}`}
                        className={btn}
                        disabled={disabled}
                        onClick={() => {
                          setDeletedRows((cur) => {
                            const copy = new Set(cur);
                            if (copy.has(rIdx)) copy.delete(rIdx);
                            else copy.add(rIdx);
                            return copy;
                          });
                          setApproved(false);
                        }}
                      >
                        {isDeleted ? "Restore" : "Delete"}
                      </button>
                    </td>
                  </tr>
                );
              })}

              {insertedRows.map((draft, dIdx) => (
                <tr key={draft.draftId} className="bg-[var(--surface-header)]">
                  <td className="border-b border-[var(--border-default)] p-1.5 font-mono text-[var(--text-primary)]">
                    +NEW {dIdx + 1}
                  </td>
                  {activeTable.columns.map((col, cIdx) => {
                    const val = draft.values[cIdx] ?? null;
                    return (
                      <td
                        key={col.name}
                        className="border-b border-[var(--border-default)] p-1.5"
                      >
                        <div className="flex items-center gap-1">
                          <input
                            aria-label={`New row ${dIdx + 1} ${col.name}`}
                            className={`${field} min-w-24 flex-1 font-mono`}
                            disabled={disabled}
                            value={val ?? ""}
                            placeholder={val === null ? "NULL" : ""}
                            onChange={(e) => {
                              const next = e.currentTarget.value;
                              setInsertedRows((cur) =>
                                cur.map((it) =>
                                  it.draftId === draft.draftId
                                    ? {
                                        ...it,
                                        values: it.values.map((v, i) => (i === cIdx ? next : v)),
                                      }
                                    : it,
                                ),
                              );
                              setApproved(false);
                            }}
                          />
                          {col.nullable ? (
                            <button
                              type="button"
                              aria-label={`Toggle NULL for new row ${dIdx + 1} ${col.name}`}
                              className="rounded border border-[var(--border-default)] px-1 py-0.5 text-[10px]"
                              disabled={disabled}
                              onClick={() => {
                                setInsertedRows((cur) =>
                                  cur.map((it) =>
                                    it.draftId === draft.draftId
                                      ? {
                                          ...it,
                                          values: it.values.map((v, i) =>
                                            i === cIdx ? (v === null ? "" : null) : v,
                                          ),
                                        }
                                      : it,
                                  ),
                                );
                                setApproved(false);
                              }}
                            >
                              NULL
                            </button>
                          ) : null}
                        </div>
                      </td>
                    );
                  })}
                  <td className="border-b border-[var(--border-default)] p-1.5">
                    <button
                      type="button"
                      aria-label={`Remove new row ${dIdx + 1}`}
                      className={btn}
                      disabled={disabled}
                      onClick={() => {
                        setInsertedRows((cur) => cur.filter((it) => it.draftId !== draft.draftId));
                        setApproved(false);
                      }}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {stagedPlan.statements.length > 0 ? (
        <div className="flex flex-col gap-2 rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              Staged Parameterized DML Preview ({stagedPlan.statements.length} statement(s))
            </span>
          </div>
          {stagedPlan.requiresFullRowMatchWarning ? (
            <p role="alert" className="text-amber-300">
              No primary key was inspected for {activeTable.name}; UPDATE/DELETE statements match all original column values. Inspect PK/FK first if the table has a primary key.
            </p>
          ) : null}
          <pre
            aria-label="Staged DML statements preview"
            className="max-h-40 overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-panel)] p-2 font-mono text-[11px]"
          >
            {stagedPlan.statements.map((s) => s.humanPreview).join("\n")}
          </pre>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2">
              <input
                aria-label="Approve applying staged DML changes"
                type="checkbox"
                checked={approved}
                disabled={disabled}
                onChange={(e) => setApproved(e.currentTarget.checked)}
              />
              <span>
                I approve executing {stagedPlan.statements.length} staged DML statement(s)
              </span>
            </label>
            <button
              type="button"
              className={btn}
              disabled={disabled || !approved}
              onClick={() => void applyStagedDml()}
            >
              Approve & Apply Staged Changes
            </button>
          </div>
        </div>
      ) : null}

      {errorMessage ? (
        <p role="alert" className="text-[var(--danger-text)]">
          {errorMessage}
        </p>
      ) : null}
      {statusMessage ? <p role="status">{statusMessage}</p> : null}
    </section>
  );
}
