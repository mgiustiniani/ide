import { useEffect, useMemo, useState } from "react";
import type {
  JavaDatabaseConnectionResult,
  JavaDatabaseConstraintsResult,
  JavaDatabaseIndexesResult,
  JavaDatabaseReferentialRule,
  JavaDatabaseTableIdentity,
} from "@ide/contracts";
import {
  buildErDiagramModel,
  exportErDiagramSvg,
  exportErModelDdl,
} from "@ide/web-core/database/erModelEngine";
import {
  detectSqlDialect,
  generateAlterTableMigrationDdl,
  generateCreateTableDdl,
  getSqlDialectProfile,
  reverseEngineerTableDesign,
  sameTableIdentity,
  tableIdentityKey,
  type SqlDialectId,
  type TableColumnDesign,
  type TableDesignSpec,
  type TableForeignKeyDesign,
  type TableIndexDesign,
} from "@ide/web-core/database/sqlDialectDdl";

export interface NavicatErAndDesignerPanelProps {
  readonly connection: JavaDatabaseConnectionResult;
  readonly constraintsCatalog: JavaDatabaseConstraintsResult | null;
  readonly indexCatalog: JavaDatabaseIndexesResult | null;
  readonly disabled: boolean;
  readonly inspectingConstraints: boolean;
  onInspectConstraints?(): Promise<void>;
  onLoadSqlIntoConsole(sql: string): void;
  onExecuteApprovedDdl(statements: readonly string[]): Promise<void>;
}

const ALL_DIALECTS: readonly SqlDialectId[] = [
  "postgresql",
  "mysql",
  "sqlite",
  "h2",
  "oracle",
  "sqlserver",
  "ansi",
];

function makeBlankDesign(): TableDesignSpec {
  return {
    schema: null,
    name: "new_table",
    columns: [
      {
        id: "col-1",
        originalName: null,
        name: "id",
        typeName: "BIGINT",
        nullable: false,
        primaryKey: true,
        unique: false,
        defaultExpression: "",
      },
      {
        id: "col-2",
        originalName: null,
        name: "name",
        typeName: "VARCHAR(255)",
        nullable: false,
        primaryKey: false,
        unique: false,
        defaultExpression: "",
      },
    ],
    foreignKeys: [],
    indexes: [],
  };
}

export function NavicatErAndDesignerPanel({
  connection,
  constraintsCatalog,
  indexCatalog,
  disabled,
  inspectingConstraints,
  onInspectConstraints,
  onLoadSqlIntoConsole,
  onExecuteApprovedDdl,
}: NavicatErAndDesignerPanelProps): JSX.Element {
  const detectedDialect = useMemo(
    () => detectSqlDialect(connection.productName, connection.identifierQuoteString),
    [connection.productName, connection.identifierQuoteString],
  );
  const [dialect, setDialect] = useState<SqlDialectId>(detectedDialect);
  useEffect(() => {
    setDialect(detectedDialect);
  }, [detectedDialect]);

  const [schemaFilter, setSchemaFilter] = useState<string>("");
  const [showHints, setShowHints] = useState(false);
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [selectedExistingTableKey, setSelectedExistingTableKey] = useState<string | null>(null);
  const [design, setDesign] = useState<TableDesignSpec>(makeBlankDesign);
  const [baselineDesign, setBaselineDesign] = useState<TableDesignSpec | null>(null);
  const [allowDrops, setAllowDrops] = useState(false);
  const [approved, setApproved] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [nextSeq, setNextSeq] = useState(10);

  const schemas = useMemo(() => {
    const s = new Set<string>();
    for (const t of connection.tables) {
      if (t.schema) s.add(t.schema);
    }
    return [...s].sort();
  }, [connection.tables]);

  const erModel = useMemo(
    () =>
      buildErDiagramModel(connection.tables, constraintsCatalog, {
        includeNamingConventionHints: showHints,
        schemaFilter: schemaFilter || null,
      }),
    [connection.tables, constraintsCatalog, showHints, schemaFilter],
  );

  const nodeById = useMemo(
    () => new Map(erModel.nodes.map((n) => [n.id, n])),
    [erModel.nodes],
  );

  const loadExistingTableIntoDesigner = (target: JavaDatabaseTableIdentity) => {
    const table = connection.tables.find((t) => sameTableIdentity(t, target));
    if (!table) return;
    const matchingIndexes =
      indexCatalog && sameTableIdentity(indexCatalog.table, table)
        ? indexCatalog.indexes
        : null;
    const spec = reverseEngineerTableDesign(table, constraintsCatalog, matchingIndexes);
    setSelectedExistingTableKey(tableIdentityKey(table));
    setBaselineDesign(spec);
    setDesign(spec);
    setApproved(false);
    setActionError(null);
    setStatusNote(`Loaded '${table.name}' into Visual Table Designer (ALTER TABLE mode).`);
  };

  const resetNewTableDesigner = () => {
    setSelectedExistingTableKey(null);
    setBaselineDesign(null);
    setDesign(makeBlankDesign());
    setApproved(false);
    setActionError(null);
    setStatusNote("Switched Visual Table Designer to CREATE TABLE mode.");
  };

  const ddlPreview = useMemo(() => {
    try {
      if (baselineDesign) {
        const stmts = generateAlterTableMigrationDdl(baselineDesign, design, dialect, {
          allowDropColumns: allowDrops,
        });
        return {
          statements: stmts,
          script:
            stmts.length > 0
              ? stmts.join("\n")
              : "-- No structural changes relative to the inspected table.",
          error: null as string | null,
        };
      }
      const createScript = generateCreateTableDdl(design, dialect);
      const statements = createScript
        .split(/;\s*\n+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => (s.endsWith(";") ? s : `${s};`));
      return { statements, script: createScript, error: null as string | null };
    } catch (err) {
      return {
        statements: [] as readonly string[],
        script: "",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [baselineDesign, design, dialect, allowDrops]);

  const executableStatements = useMemo(
    () => ddlPreview.statements.filter((s) => !s.startsWith("--")),
    [ddlPreview.statements],
  );

  const profile = getSqlDialectProfile(dialect);
  const btn =
    "rounded border border-[var(--border-default)] px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50";
  const field = "ide-field px-2 py-1 text-xs";

  const handleCopySvg = async () => {
    const svg = exportErDiagramSvg(erModel);
    try {
      await navigator.clipboard?.writeText(svg);
      setStatusNote(`Copied ER diagram SVG (${erModel.nodes.length} entities, ${erModel.edges.length} relationships) to clipboard.`);
    } catch {
      onLoadSqlIntoConsole(`/* ER Diagram SVG (${erModel.nodes.length} entities) */\n`);
      setStatusNote("Clipboard unavailable; loaded header note into SQL Console.");
    }
  };

  const handleExecuteDdl = async () => {
    if (!approved || executableStatements.length === 0) return;
    setActionError(null);
    setStatusNote(null);
    try {
      await onExecuteApprovedDdl(executableStatements);
      setApproved(false);
      setStatusNote(
        `Executed ${executableStatements.length} approved DDL statement(s). Click 'Refresh schema' to reload metadata.`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <section aria-label="ER model and visual table designer" className="flex flex-col gap-4 text-xs">
      {/* 1. ER / Physical Data Model Diagram */}
      <div className="flex flex-col gap-2 rounded border border-[var(--border-default)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              ER / Physical Data Model ({erModel.nodes.length} entities · {erModel.edges.length} relationships)
            </h3>
            <p className="text-[var(--text-secondary)]">
              Click any entity card to edit its columns, keys, and indexes in the Visual Table Designer below.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onInspectConstraints ? (
              <button
                type="button"
                className={btn}
                disabled={disabled || inspectingConstraints}
                onClick={() => void onInspectConstraints()}
              >
                {inspectingConstraints
                  ? "Inspecting PK/FK…"
                  : constraintsCatalog
                    ? "Refresh PK / FK Relationships"
                    : "Inspect PK / FK Relationships"}
              </button>
            ) : null}
            <button
              type="button"
              className={btn}
              disabled={erModel.nodes.length === 0}
              onClick={() => void handleCopySvg()}
            >
              Copy ER SVG
            </button>
            <button
              type="button"
              className={btn}
              disabled={disabled || connection.tables.length === 0}
              onClick={() =>
                onLoadSqlIntoConsole(exportErModelDdl(connection.tables, constraintsCatalog, dialect))
              }
            >
              Forward-Generate Schema DDL to Console
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {schemas.length > 1 ? (
            <label className="flex items-center gap-1.5">
              <span>Schema:</span>
              <select
                aria-label="ER schema filter"
                className={field}
                value={schemaFilter}
                onChange={(e) => setSchemaFilter(e.currentTarget.value)}
              >
                <option value="">All schemas</option>
                {schemas.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="flex items-center gap-1.5">
            <span>Zoom:</span>
            <select
              aria-label="ER diagram zoom"
              className={field}
              value={zoomPercent}
              onChange={(e) => setZoomPercent(Number(e.currentTarget.value))}
            >
              <option value={75}>75%</option>
              <option value={100}>100%</option>
              <option value={125}>125%</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={showHints}
              onChange={(e) => setShowHints(e.currentTarget.checked)}
            />
            <span>Show naming-convention FK hints (*_id dashed)</span>
          </label>
        </div>

        {erModel.nodes.length === 0 ? (
          <p className="rounded border border-[var(--border-default)] p-3 text-[var(--text-secondary)]">
            No tables or views available in the current schema filter.
          </p>
        ) : (
          <div className="max-h-96 overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2">
            <svg
              role="img"
              aria-label="Entity-relationship diagram"
              width={Math.round((erModel.width * zoomPercent) / 100)}
              height={Math.round((erModel.height * zoomPercent) / 100)}
              viewBox={`0 0 ${erModel.width} ${erModel.height}`}
            >
              {erModel.edges.map((edge) => {
                const from = nodeById.get(edge.fromNodeId);
                const to = nodeById.get(edge.toNodeId);
                if (!from || !to) return null;
                const fromLeft = from.x > to.x;
                const sx = fromLeft ? from.x : from.x + from.width;
                const sy = from.y + 17;
                const tx = fromLeft ? to.x + to.width : to.x;
                const ty = to.y + 17;
                const midX = (sx + tx) / 2;
                return (
                  <g key={edge.id}>
                    <path
                      d={`M ${sx} ${sy} C ${midX} ${sy}, ${midX} ${ty}, ${tx} ${ty}`}
                      fill="none"
                      stroke={edge.inferred ? "var(--text-secondary)" : "var(--border-focus)"}
                      strokeWidth={1.75}
                      strokeDasharray={edge.inferred ? "5,4" : undefined}
                    />
                    <text
                      x={midX}
                      y={(sy + ty) / 2 - 4}
                      textAnchor="middle"
                      fontSize="10"
                      fill="var(--text-secondary)"
                    >
                      {edge.childCardinality} → 1
                    </text>
                  </g>
                );
              })}

              {erModel.nodes.map((node) => {
                const isSelected = selectedExistingTableKey === node.id;
                return (
                  <g
                    key={node.id}
                    transform={`translate(${node.x}, ${node.y})`}
                    style={{ cursor: "pointer" }}
                    onClick={() => loadExistingTableIntoDesigner(node.table)}
                  >
                    <rect
                      width={node.width}
                      height={node.height}
                      rx={6}
                      fill="var(--surface-panel)"
                      stroke={isSelected ? "var(--border-focus)" : "var(--border-default)"}
                      strokeWidth={isSelected ? 2.25 : 1.25}
                    />
                    <rect
                      width={node.width}
                      height={34}
                      rx={6}
                      fill="var(--button-bg)"
                    />
                    <text
                      x={10}
                      y={21}
                      fontFamily="monospace"
                      fontSize="12"
                      fontWeight="bold"
                      fill="var(--button-text)"
                    >
                      {node.displayName}
                    </text>
                    {node.columns.map((col, idx) => (
                      <text
                        key={col.name}
                        x={10}
                        y={51 + idx * 22}
                        fontFamily="monospace"
                        fontSize="11"
                        fill="var(--text-primary)"
                      >
                        {col.isPrimaryKey ? "PK " : col.isForeignKey ? "FK " : "   "}
                        {col.name}: {col.typeName}
                        {col.nullable ? "" : " *"}
                      </text>
                    ))}
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </div>

      {/* 2. Visual Table & Object Designer */}
      <div className="flex flex-col gap-3 rounded border border-[var(--border-default)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Visual Table Designer ({baselineDesign ? `ALTER ${baselineDesign.name}` : "CREATE TABLE"})
            </h3>
            <p className="text-[var(--text-secondary)]">
              Design columns, primary/foreign keys, and indexes. Generated DDL requires explicit review and approval.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5">
              <span>SQL Dialect:</span>
              <select
                aria-label="Table designer SQL dialect"
                className={field}
                value={dialect}
                onChange={(e) => setDialect(e.currentTarget.value as SqlDialectId)}
              >
                {ALL_DIALECTS.map((id) => (
                  <option key={id} value={id}>
                    {getSqlDialectProfile(id).label}
                  </option>
                ))}
              </select>
            </label>
            <select
              aria-label="Load existing table into designer"
              className={field}
              value={selectedExistingTableKey ?? ""}
              onChange={(e) => {
                const val = e.currentTarget.value;
                if (!val) {
                  resetNewTableDesigner();
                } else {
                  const found = connection.tables.find((t) => tableIdentityKey(t) === val);
                  if (found) loadExistingTableIntoDesigner(found);
                }
              }}
            >
              <option value="">+ Design New Table</option>
              {connection.tables
                .filter((t) => t.tableType.toUpperCase() === "TABLE")
                .map((t) => (
                  <option key={tableIdentityKey(t)} value={tableIdentityKey(t)}>
                    Edit {[t.schema, t.name].filter(Boolean).join(".")}
                  </option>
                ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span>Schema (optional)</span>
            <input
              aria-label="Designed table schema"
              className={field}
              value={design.schema ?? ""}
              placeholder="public"
              onChange={(e) => {
                const v = e.currentTarget.value;
                setDesign((d) => ({ ...d, schema: v || null }));
                setApproved(false);
              }}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span>Table name</span>
            <input
              aria-label="Designed table name"
              className={field}
              value={design.name}
              placeholder="orders"
              onChange={(e) => {
                const v = e.currentTarget.value;
                setDesign((d) => ({ ...d, name: v }));
                setApproved(false);
              }}
            />
          </label>
        </div>

        {/* Columns Grid */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold">Columns ({design.columns.length})</span>
            <button
              type="button"
              className={btn}
              onClick={() => {
                const seq = nextSeq;
                setNextSeq(seq + 1);
                const newCol: TableColumnDesign = {
                  id: `col-${seq}`,
                  originalName: null,
                  name: `column_${design.columns.length + 1}`,
                  typeName: profile.commonTypes[3] ?? "VARCHAR(255)",
                  nullable: true,
                  primaryKey: false,
                  unique: false,
                  defaultExpression: "",
                };
                setDesign((d) => ({ ...d, columns: [...d.columns, newCol] }));
                setApproved(false);
              }}
            >
              + Add Column
            </button>
          </div>

          <datalist id="navicat-dialect-types">
            {profile.commonTypes.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>

          <div className="space-y-1.5">
            {design.columns.map((col, idx) => (
              <div key={col.id} className="flex flex-wrap items-center gap-1.5">
                <input
                  aria-label={`Designer column ${idx + 1} name`}
                  className={`${field} min-w-28 flex-1 font-mono`}
                  value={col.name}
                  placeholder="column_name"
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    setDesign((d) => ({
                      ...d,
                      columns: d.columns.map((c) => (c.id === col.id ? { ...c, name: v } : c)),
                    }));
                    setApproved(false);
                  }}
                />
                <input
                  aria-label={`Designer column ${idx + 1} type`}
                  list="navicat-dialect-types"
                  className={`${field} w-40 font-mono`}
                  value={col.typeName}
                  placeholder="VARCHAR(255)"
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    setDesign((d) => ({
                      ...d,
                      columns: d.columns.map((c) => (c.id === col.id ? { ...c, typeName: v } : c)),
                    }));
                    setApproved(false);
                  }}
                />
                <input
                  aria-label={`Designer column ${idx + 1} default`}
                  className={`${field} w-28 font-mono`}
                  value={col.defaultExpression}
                  placeholder="DEFAULT"
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    setDesign((d) => ({
                      ...d,
                      columns: d.columns.map((c) =>
                        c.id === col.id ? { ...c, defaultExpression: v } : c,
                      ),
                    }));
                    setApproved(false);
                  }}
                />
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={col.primaryKey}
                    onChange={(e) => {
                      const checked = e.currentTarget.checked;
                      setDesign((d) => ({
                        ...d,
                        columns: d.columns.map((c) =>
                          c.id === col.id
                            ? { ...c, primaryKey: checked, nullable: checked ? false : c.nullable }
                            : c,
                        ),
                      }));
                      setApproved(false);
                    }}
                  />
                  <span>PK</span>
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={!col.nullable}
                    disabled={col.primaryKey}
                    onChange={(e) => {
                      const notNull = e.currentTarget.checked;
                      setDesign((d) => ({
                        ...d,
                        columns: d.columns.map((c) =>
                          c.id === col.id ? { ...c, nullable: !notNull } : c,
                        ),
                      }));
                      setApproved(false);
                    }}
                  />
                  <span>NOT NULL</span>
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={col.unique}
                    onChange={(e) => {
                      const unique = e.currentTarget.checked;
                      setDesign((d) => ({
                        ...d,
                        columns: d.columns.map((c) => (c.id === col.id ? { ...c, unique } : c)),
                      }));
                      setApproved(false);
                    }}
                  />
                  <span>UQ</span>
                </label>
                <button
                  type="button"
                  aria-label={`Remove designer column ${idx + 1}`}
                  className={btn}
                  disabled={design.columns.length <= 1}
                  onClick={() => {
                    setDesign((d) => ({
                      ...d,
                      columns: d.columns.filter((c) => c.id !== col.id),
                    }));
                    setApproved(false);
                  }}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Foreign Keys & Indexes */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Foreign Keys ({design.foreignKeys.length})</span>
              <button
                type="button"
                className={btn}
                onClick={() => {
                  const seq = nextSeq;
                  setNextSeq(seq + 1);
                  const fk: TableForeignKeyDesign = {
                    id: `fk-${seq}`,
                    name: `fk_${design.name || "table"}_${seq}`,
                    column: design.columns[0]?.name ?? "id",
                    referencedSchema: design.schema,
                    referencedTable: connection.tables[0]?.name ?? "",
                    referencedColumn: "id",
                    onDelete: "no-action",
                    onUpdate: null,
                  };
                  setDesign((d) => ({ ...d, foreignKeys: [...d.foreignKeys, fk] }));
                  setApproved(false);
                }}
              >
                + Add Foreign Key
              </button>
            </div>
            {design.foreignKeys.map((fk, idx) => (
              <div key={fk.id} className="flex flex-wrap items-center gap-1">
                <input
                  aria-label={`Foreign key ${idx + 1} column`}
                  className={`${field} w-24 font-mono`}
                  value={fk.column}
                  placeholder="local_col"
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    setDesign((d) => ({
                      ...d,
                      foreignKeys: d.foreignKeys.map((f) =>
                        f.id === fk.id ? { ...f, column: v } : f,
                      ),
                    }));
                    setApproved(false);
                  }}
                />
                <span>→</span>
                <input
                  aria-label={`Foreign key ${idx + 1} target table`}
                  className={`${field} w-28 font-mono`}
                  value={fk.referencedTable}
                  placeholder="ref_table"
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    setDesign((d) => ({
                      ...d,
                      foreignKeys: d.foreignKeys.map((f) =>
                        f.id === fk.id ? { ...f, referencedTable: v } : f,
                      ),
                    }));
                    setApproved(false);
                  }}
                />
                <input
                  aria-label={`Foreign key ${idx + 1} target column`}
                  className={`${field} w-20 font-mono`}
                  value={fk.referencedColumn}
                  placeholder="id"
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    setDesign((d) => ({
                      ...d,
                      foreignKeys: d.foreignKeys.map((f) =>
                        f.id === fk.id ? { ...f, referencedColumn: v } : f,
                      ),
                    }));
                    setApproved(false);
                  }}
                />
                <select
                  aria-label={`Foreign key ${idx + 1} on delete`}
                  className={field}
                  value={fk.onDelete ?? "no-action"}
                  onChange={(e) => {
                    const v = e.currentTarget.value as JavaDatabaseReferentialRule;
                    setDesign((d) => ({
                      ...d,
                      foreignKeys: d.foreignKeys.map((f) =>
                        f.id === fk.id ? { ...f, onDelete: v } : f,
                      ),
                    }));
                    setApproved(false);
                  }}
                >
                  <option value="no-action">ON DELETE NO ACTION</option>
                  <option value="cascade">ON DELETE CASCADE</option>
                  <option value="set-null">ON DELETE SET NULL</option>
                  <option value="restrict">ON DELETE RESTRICT</option>
                </select>
                <button
                  type="button"
                  aria-label={`Remove foreign key ${idx + 1}`}
                  className={btn}
                  onClick={() => {
                    setDesign((d) => ({
                      ...d,
                      foreignKeys: d.foreignKeys.filter((f) => f.id !== fk.id),
                    }));
                    setApproved(false);
                  }}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Indexes ({design.indexes.length})</span>
              <button
                type="button"
                className={btn}
                onClick={() => {
                  const seq = nextSeq;
                  setNextSeq(seq + 1);
                  const newIdx: TableIndexDesign = {
                    id: `idx-${seq}`,
                    name: `idx_${design.name || "table"}_${seq}`,
                    unique: false,
                    columns: [design.columns[0]?.name ?? "id"],
                  };
                  setDesign((d) => ({ ...d, indexes: [...d.indexes, newIdx] }));
                  setApproved(false);
                }}
              >
                + Add Index
              </button>
            </div>
            {design.indexes.map((idxItem, i) => (
              <div key={idxItem.id} className="flex flex-wrap items-center gap-1">
                <input
                  aria-label={`Index ${i + 1} name`}
                  className={`${field} w-32 font-mono`}
                  value={idxItem.name}
                  placeholder="idx_name"
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    setDesign((d) => ({
                      ...d,
                      indexes: d.indexes.map((it) =>
                        it.id === idxItem.id ? { ...it, name: v } : it,
                      ),
                    }));
                    setApproved(false);
                  }}
                />
                <input
                  aria-label={`Index ${i + 1} columns`}
                  className={`${field} min-w-28 flex-1 font-mono`}
                  value={idxItem.columns.join(", ")}
                  placeholder="col1, col2"
                  onChange={(e) => {
                    const cols = e.currentTarget.value
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean);
                    setDesign((d) => ({
                      ...d,
                      indexes: d.indexes.map((it) =>
                        it.id === idxItem.id ? { ...it, columns: cols } : it,
                      ),
                    }));
                    setApproved(false);
                  }}
                />
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={idxItem.unique}
                    onChange={(e) => {
                      const u = e.currentTarget.checked;
                      setDesign((d) => ({
                        ...d,
                        indexes: d.indexes.map((it) =>
                          it.id === idxItem.id ? { ...it, unique: u } : it,
                        ),
                      }));
                      setApproved(false);
                    }}
                  />
                  <span>UNIQUE</span>
                </label>
                <button
                  type="button"
                  aria-label={`Remove index ${i + 1}`}
                  className={btn}
                  onClick={() => {
                    setDesign((d) => ({
                      ...d,
                      indexes: d.indexes.filter((it) => it.id !== idxItem.id),
                    }));
                    setApproved(false);
                  }}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        </div>

        {baselineDesign ? (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={allowDrops}
              onChange={(e) => {
                setAllowDrops(e.currentTarget.checked);
                setApproved(false);
              }}
            />
            <span>Include destructive DROP COLUMN statements when columns are removed</span>
          </label>
        ) : null}

        {ddlPreview.error ? (
          <p role="alert" className="text-[var(--danger-text)]">
            {ddlPreview.error}
          </p>
        ) : (
          <pre
            aria-label="Generated table DDL preview"
            className="max-h-48 overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2 font-mono text-[11px]"
          >
            {ddlPreview.script}
          </pre>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-default)] pt-2">
          <label className="flex items-center gap-2">
            <input
              aria-label="Approve executing table designer DDL migration"
              type="checkbox"
              checked={approved}
              disabled={disabled || executableStatements.length === 0}
              onChange={(e) => setApproved(e.currentTarget.checked)}
            />
            <span>
              I approve executing {executableStatements.length} schema DDL statement(s) on this connection
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={btn}
              disabled={!ddlPreview.script}
              onClick={() => onLoadSqlIntoConsole(ddlPreview.script)}
            >
              Load DDL into SQL Console
            </button>
            <button
              type="button"
              className={btn}
              disabled={disabled || !approved || executableStatements.length === 0}
              onClick={() => void handleExecuteDdl()}
            >
              Approve & Execute DDL
            </button>
          </div>
        </div>

        {actionError ? (
          <p role="alert" className="text-[var(--danger-text)]">
            {actionError}
          </p>
        ) : null}
        {statusNote ? <p role="status">{statusNote}</p> : null}
      </div>
    </section>
  );
}
