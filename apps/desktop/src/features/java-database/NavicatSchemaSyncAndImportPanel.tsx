import { useEffect, useMemo, useState } from "react";
import type {
  JavaDatabaseConnectionResult,
  JavaDatabaseConstraintsResult,
  JavaDatabaseParameter,
} from "@ide/contracts";
import {
  detectSqlDialect,
  tableIdentityKey,
} from "@ide/web-core/database/sqlDialectDdl";
import {
  compareSchemas,
  createSchemaSnapshot,
  parseSchemaSnapshotJson,
  type SchemaSnapshot,
} from "@ide/web-core/database/schemaDiffSync";
import {
  parseTabularImportInput,
  planTabularImportInserts,
  type ParsedTabularImport,
} from "@ide/web-core/database/tabularImportAndMongoPipeline";

export interface NavicatSchemaSyncAndImportPanelProps {
  readonly connection: JavaDatabaseConnectionResult;
  readonly constraintsCatalog: JavaDatabaseConstraintsResult | null;
  readonly disabled: boolean;
  /** Retained across reconnects within the same workspace so users can compare DB A vs DB B. */
  readonly baselineSnapshot: SchemaSnapshot | null;
  onCaptureBaselineSnapshot(snapshot: SchemaSnapshot): void;
  onLoadSqlIntoConsole(sql: string): void;
  onExecuteSql(sql: string, parameters?: JavaDatabaseParameter[]): Promise<void>;
}

export function NavicatSchemaSyncAndImportPanel({
  connection,
  constraintsCatalog,
  disabled,
  baselineSnapshot,
  onCaptureBaselineSnapshot,
  onLoadSqlIntoConsole,
  onExecuteSql,
}: NavicatSchemaSyncAndImportPanelProps): JSX.Element {
  const dialect = useMemo(
    () => detectSqlDialect(connection.productName, connection.identifierQuoteString),
    [connection.productName, connection.identifierQuoteString],
  );

  // ── Schema Sync State ────────────────────────────────────────────────────
  const [snapshotLabel, setSnapshotLabel] = useState(`${connection.productName} Target`);
  const [snapshotJsonInput, setSnapshotJsonInput] = useState("");
  const [showJsonLoader, setShowJsonLoader] = useState(false);
  const [includeDrops, setIncludeDrops] = useState(false);
  const [syncApproved, setSyncApproved] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const liveSnapshot = useMemo(
    () => createSchemaSnapshot("Live Connection", connection, constraintsCatalog),
    [connection, constraintsCatalog],
  );

  const diffReport = useMemo(() => {
    if (!baselineSnapshot) return null;
    return compareSchemas(baselineSnapshot, liveSnapshot, dialect, { includeDrops });
  }, [baselineSnapshot, liveSnapshot, dialect, includeDrops]);

  const executableSyncStatements = useMemo(
    () => (diffReport?.migrationStatements ?? []).filter((s) => !s.startsWith("--")),
    [diffReport],
  );

  // ── Tabular Import State ─────────────────────────────────────────────────
  const editableTables = useMemo(
    () => connection.tables.filter((t) => t.tableType.toUpperCase() === "TABLE"),
    [connection.tables],
  );
  const [importTableKey, setImportTableKey] = useState<string>(
    editableTables[0] ? tableIdentityKey(editableTables[0]) : "",
  );
  useEffect(() => {
    if (!editableTables.some((t) => tableIdentityKey(t) === importTableKey)) {
      setImportTableKey(editableTables[0] ? tableIdentityKey(editableTables[0]) : "");
    }
  }, [editableTables, importTableKey]);

  const importTargetTable = useMemo(
    () => editableTables.find((t) => tableIdentityKey(t) === importTableKey) ?? null,
    [editableTables, importTableKey],
  );

  const [importFormat, setImportFormat] = useState<"csv" | "json">("csv");
  const [importText, setImportText] = useState("");
  const [parsedImport, setParsedImport] = useState<ParsedTabularImport | null>(null);
  const [columnMapping, setColumnMapping] = useState<Record<number, string>>({});
  const [importApproved, setImportApproved] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const handleParseImport = () => {
    if (!importTargetTable) return;
    setImportError(null);
    setImportNotice(null);
    setImportApproved(false);
    try {
      const parsed = parseTabularImportInput(importFormat, importText);
      setParsedImport(parsed);
      const colByLower = new Map(
        importTargetTable.columns.map((c) => [c.name.toLowerCase(), c.name]),
      );
      const autoMap: Record<number, string> = {};
      parsed.headers.forEach((h, idx) => {
        autoMap[idx] = colByLower.get(h.toLowerCase()) ?? "";
      });
      setColumnMapping(autoMap);
    } catch (err) {
      setParsedImport(null);
      setImportError(err instanceof Error ? err.message : String(err));
    }
  };

  const stagedImportPlan = useMemo(() => {
    if (!parsedImport || !importTargetTable || parsedImport.rows.length === 0) return null;
    try {
      return {
        plan: planTabularImportInserts(parsedImport, importTargetTable, columnMapping, dialect),
        error: null as string | null,
      };
    } catch (err) {
      return {
        plan: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [parsedImport, importTargetTable, columnMapping, dialect]);

  const handleExecuteImport = async () => {
    const plan = stagedImportPlan?.plan;
    if (!plan || !importApproved || !importTargetTable) return;
    setImportError(null);
    setImportNotice(null);
    try {
      for (const stmt of plan.statements) {
        await onExecuteSql(stmt.sql, [...stmt.parameters]);
      }
      setImportApproved(false);
      setImportNotice(
        `Imported ${plan.statements.length} row(s) into ${importTargetTable.name} via parameterized INSERT.`,
      );
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExecuteSync = async () => {
    if (!syncApproved || executableSyncStatements.length === 0) return;
    setSyncError(null);
    setSyncNotice(null);
    try {
      for (const stmt of executableSyncStatements) {
        await onExecuteSql(stmt);
      }
      setSyncApproved(false);
      setSyncNotice(
        `Executed ${executableSyncStatements.length} synchronization DDL statement(s). Click 'Refresh schema' to verify alignment.`,
      );
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : String(err));
    }
  };

  const btn =
    "rounded border border-[var(--border-default)] px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50";
  const field = "ide-field px-2 py-1 text-xs";

  return (
    <section aria-label="Schema synchronization and data import" className="flex flex-col gap-4 text-xs">
      {/* 1. Schema Snapshot & Structural Comparison / Sync */}
      <div className="flex flex-col gap-2.5 rounded border border-[var(--border-default)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Schema Comparison & Structure Synchronization
            </h3>
            <p className="text-[var(--text-secondary)]">
              Capture a target schema snapshot (from another connection or JSON export) and synchronize the live database with reviewed DDL.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              aria-label="Schema snapshot label"
              className={`${field} w-44`}
              value={snapshotLabel}
              onChange={(e) => setSnapshotLabel(e.currentTarget.value)}
            />
            <button
              type="button"
              className={btn}
              disabled={disabled}
              onClick={() => {
                const snap = createSchemaSnapshot(snapshotLabel, connection, constraintsCatalog);
                onCaptureBaselineSnapshot(snap);
                setSyncApproved(false);
                setSyncError(null);
                setSyncNotice(
                  `Captured target snapshot '${snap.label}' (${snap.tables.length} table(s)/view(s)).`,
                );
              }}
            >
              Capture Live Schema as Target
            </button>
            <button
              type="button"
              className={btn}
              onClick={() => setShowJsonLoader((v) => !v)}
            >
              {showJsonLoader ? "Hide Snapshot JSON" : "Import / Export Snapshot JSON"}
            </button>
          </div>
        </div>

        {showJsonLoader ? (
          <div className="flex flex-col gap-2 rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2">
            <textarea
              aria-label="Schema snapshot JSON"
              className={`${field} min-h-24 w-full font-mono`}
              placeholder='Paste an "ide-schema-snapshot" JSON document or click "Serialize Live Schema"...'
              value={snapshotJsonInput}
              onChange={(e) => setSnapshotJsonInput(e.currentTarget.value)}
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={btn}
                onClick={() =>
                  setSnapshotJsonInput(JSON.stringify(liveSnapshot, null, 2))
                }
              >
                Serialize Live Schema to JSON
              </button>
              <button
                type="button"
                className={btn}
                disabled={!snapshotJsonInput.trim()}
                onClick={() => {
                  try {
                    const parsed = parseSchemaSnapshotJson(snapshotJsonInput);
                    onCaptureBaselineSnapshot(parsed);
                    setSyncApproved(false);
                    setSyncError(null);
                    setSyncNotice(`Loaded target snapshot '${parsed.label}' from JSON.`);
                  } catch (err) {
                    setSyncError(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                Load as Target Snapshot
              </button>
            </div>
          </div>
        ) : null}

        {baselineSnapshot && diffReport ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                Comparing target <strong>{baselineSnapshot.label}</strong> → live{" "}
                <strong>{connection.productName}</strong>:{" "}
                {diffReport.entries.length === 0
                  ? "Schemas match (0 differences)"
                  : `${diffReport.entries.length} table difference(s)`}
              </span>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={includeDrops}
                  onChange={(e) => {
                    setIncludeDrops(e.currentTarget.checked);
                    setSyncApproved(false);
                  }}
                />
                <span>Include destructive DROP statements</span>
              </label>
            </div>

            {diffReport.entries.length > 0 ? (
              <>
                <ul className="space-y-1 rounded border border-[var(--border-default)] p-2">
                  {diffReport.entries.map((entry, idx) => (
                    <li key={idx} className="flex items-center gap-2 font-mono text-[11px]">
                      <span className="rounded border border-[var(--border-default)] px-1.5 py-0.5 uppercase">
                        {entry.severity}
                      </span>
                      <strong>{entry.tableName}</strong>
                      <span className="font-sans text-[var(--text-secondary)]">
                        — {entry.summary}
                      </span>
                    </li>
                  ))}
                </ul>

                <pre
                  aria-label="Schema synchronization DDL preview"
                  className="max-h-44 overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2 font-mono text-[11px]"
                >
                  {diffReport.migrationStatements.join("\n\n")}
                </pre>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2">
                    <input
                      aria-label="Approve schema synchronization migration"
                      type="checkbox"
                      checked={syncApproved}
                      disabled={disabled || executableSyncStatements.length === 0}
                      onChange={(e) => setSyncApproved(e.currentTarget.checked)}
                    />
                    <span>
                      I approve executing {executableSyncStatements.length} synchronization DDL statement(s)
                    </span>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className={btn}
                      onClick={() =>
                        onLoadSqlIntoConsole(diffReport.migrationStatements.join("\n\n"))
                      }
                    >
                      Load Sync Script into SQL Console
                    </button>
                    <button
                      type="button"
                      className={btn}
                      disabled={disabled || !syncApproved || executableSyncStatements.length === 0}
                      onClick={() => void handleExecuteSync()}
                    >
                      Approve & Run Sync Migration
                    </button>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        ) : (
          <p className="text-[var(--text-secondary)]">
            No target snapshot captured yet. Capture a baseline schema or paste a snapshot JSON document to compute structural diffs.
          </p>
        )}

        {syncError ? (
          <p role="alert" className="text-[var(--danger-text)]">
            {syncError}
          </p>
        ) : null}
        {syncNotice ? <p role="status">{syncNotice}</p> : null}
      </div>

      {/* 2. Multi-Format Tabular Data Import Wizard (CSV / JSON -> Parameterized INSERT) */}
      <div className="flex flex-col gap-2.5 rounded border border-[var(--border-default)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Data Import Wizard (CSV / JSON → Table)
            </h3>
            <p className="text-[var(--text-secondary)]">
              Parse CSV or JSON records, map columns to target SQL types, and execute staged parameterized INSERT statements after approval.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5">
              <span>Format:</span>
              <select
                aria-label="Import data format"
                className={field}
                value={importFormat}
                onChange={(e) => {
                  setImportFormat(e.currentTarget.value === "json" ? "json" : "csv");
                  setParsedImport(null);
                  setImportApproved(false);
                }}
              >
                <option value="csv">CSV</option>
                <option value="json">JSON</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <span>Target table:</span>
              <select
                aria-label="Import target table"
                className={field}
                value={importTableKey}
                onChange={(e) => {
                  setImportTableKey(e.currentTarget.value);
                  setParsedImport(null);
                  setImportApproved(false);
                }}
              >
                {editableTables.map((t) => (
                  <option key={tableIdentityKey(t)} value={tableIdentityKey(t)}>
                    {[t.schema, t.name].filter(Boolean).join(".")}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <textarea
          aria-label="Import source records"
          className={`${field} min-h-24 w-full font-mono`}
          placeholder={
            importFormat === "csv"
              ? 'id,name\n1,"Ada Lovelace"\n2,"Grace Hopper"'
              : '[{"id": 1, "name": "Ada Lovelace"}]'
          }
          value={importText}
          onChange={(e) => {
            setImportText(e.currentTarget.value);
            setParsedImport(null);
            setImportApproved(false);
          }}
        />

        <div className="flex items-center gap-2">
          <button
            type="button"
            className={btn}
            disabled={!importTargetTable || !importText.trim()}
            onClick={handleParseImport}
          >
            Parse & Map Columns
          </button>
        </div>

        {parsedImport && importTargetTable ? (
          <div className="flex flex-col gap-2 rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2.5">
            <p className="font-medium">
              Parsed {parsedImport.rows.length} row(s) across {parsedImport.headers.length} source field(s)
            </p>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {parsedImport.headers.map((header, idx) => (
                <label key={`${idx}-${header}`} className="flex items-center justify-between gap-2">
                  <span className="font-mono">{header} →</span>
                  <select
                    aria-label={`Map import column ${header}`}
                    className={`${field} font-mono`}
                    value={columnMapping[idx] ?? ""}
                    onChange={(e) => {
                      const val = e.currentTarget.value;
                      setColumnMapping((cur) => ({ ...cur, [idx]: val }));
                      setImportApproved(false);
                    }}
                  >
                    <option value="">(Skip field)</option>
                    {importTargetTable.columns.map((col) => (
                      <option key={col.name} value={col.name}>
                        {col.name} ({col.typeName})
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>

            {stagedImportPlan?.error ? (
              <p role="alert" className="text-[var(--danger-text)]">
                {stagedImportPlan.error}
              </p>
            ) : stagedImportPlan?.plan ? (
              <>
                {stagedImportPlan.plan.warnings.map((w, idx) => (
                  <p key={idx} className="text-amber-300">
                    {w}
                  </p>
                ))}
                <pre className="overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-panel)] p-2 font-mono text-[11px]">
                  {stagedImportPlan.plan.statements[0]?.sql}
                  {"\n"}
                  -- Bound rows staged: {stagedImportPlan.plan.statements.length}
                </pre>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2">
                    <input
                      aria-label="Approve importing staged rows"
                      type="checkbox"
                      checked={importApproved}
                      disabled={disabled}
                      onChange={(e) => setImportApproved(e.currentTarget.checked)}
                    />
                    <span>
                      I approve importing {stagedImportPlan.plan.statements.length} row(s) into{" "}
                      {importTargetTable.name}
                    </span>
                  </label>
                  <button
                    type="button"
                    className={btn}
                    disabled={disabled || !importApproved}
                    onClick={() => void handleExecuteImport()}
                  >
                    Approve & Import Rows
                  </button>
                </div>
              </>
            ) : null}
          </div>
        ) : null}

        {importError ? (
          <p role="alert" className="text-[var(--danger-text)]">
            {importError}
          </p>
        ) : null}
        {importNotice ? <p role="status">{importNotice}</p> : null}
      </div>
    </section>
  );
}
