import type {
  JavaDatabaseConnectionResult,
  JavaDatabaseConstraintsResult,
  JavaDatabaseForeignKey,
  JavaDatabasePrimaryKey,
  JavaDatabaseTable,
} from "@ide/contracts";
import {
  generateAlterTableMigrationDdl,
  generateCreateTableDdl,
  formatQualifiedTableName,
  reverseEngineerTableDesign,
  type SqlDialectId,
} from "./sqlDialectDdl";

export interface SchemaSnapshot {
  readonly kind: "ide-schema-snapshot";
  readonly version: 1;
  readonly label: string;
  readonly capturedAt: string;
  readonly productName: string;
  readonly tables: readonly JavaDatabaseTable[];
  readonly primaryKeys: readonly JavaDatabasePrimaryKey[];
  readonly foreignKeys: readonly JavaDatabaseForeignKey[];
}

export interface SchemaDiffEntry {
  readonly severity: "create" | "alter" | "drop";
  readonly tableName: string;
  readonly summary: string;
}

export interface SchemaComparisonReport {
  readonly entries: readonly SchemaDiffEntry[];
  readonly migrationStatements: readonly string[];
  readonly hasDestructiveDrops: boolean;
}

export function createSchemaSnapshot(
  label: string,
  connection: JavaDatabaseConnectionResult,
  constraints?: Pick<JavaDatabaseConstraintsResult, "primaryKeys" | "foreignKeys"> | null,
  nowIso: string = new Date().toISOString(),
): SchemaSnapshot {
  return {
    kind: "ide-schema-snapshot",
    version: 1,
    label: label.trim() || `${connection.productName} snapshot`,
    capturedAt: nowIso,
    productName: connection.productName,
    tables: connection.tables.map((t) => ({
      ...t,
      columns: t.columns.map((c) => ({ ...c })),
    })),
    primaryKeys: (constraints?.primaryKeys ?? []).map((pk) => ({
      table: { ...pk.table },
      constraintName: pk.constraintName,
      columns: [...pk.columns],
    })),
    foreignKeys: (constraints?.foreignKeys ?? []).map((fk) => ({
      ...fk,
      fkTable: { ...fk.fkTable },
      pkTable: { ...fk.pkTable },
      fkColumns: [...fk.fkColumns],
      pkColumns: [...fk.pkColumns],
    })),
  };
}

export function parseSchemaSnapshotJson(rawJson: string): SchemaSnapshot {
  if (rawJson.length > 2 * 1024 * 1024) {
    throw new Error("Schema snapshot JSON exceeds the 2 MiB limit.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("Schema snapshot is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Schema snapshot must be a JSON object.");
  }
  const obj = parsed as Record<string, unknown>;
  if (
    obj.kind !== "ide-schema-snapshot" ||
    obj.version !== 1 ||
    typeof obj.label !== "string" ||
    typeof obj.productName !== "string" ||
    !Array.isArray(obj.tables) ||
    obj.tables.length > 256
  ) {
    throw new Error("Unrecognized schema snapshot envelope (expected ide-schema-snapshot v1).");
  }
  return {
    kind: "ide-schema-snapshot",
    version: 1,
    label: obj.label.slice(0, 256),
    capturedAt: typeof obj.capturedAt === "string" ? obj.capturedAt.slice(0, 64) : "",
    productName: obj.productName.slice(0, 256),
    tables: obj.tables as JavaDatabaseTable[],
    primaryKeys: Array.isArray(obj.primaryKeys) ? (obj.primaryKeys as JavaDatabasePrimaryKey[]) : [],
    foreignKeys: Array.isArray(obj.foreignKeys) ? (obj.foreignKeys as JavaDatabaseForeignKey[]) : [],
  };
}

function normalizedTableKey(table: Pick<JavaDatabaseTable, "schema" | "name">): string {
  return `${(table.schema ?? "").toLowerCase()}.${table.name.toLowerCase()}`;
}

/**
 * Compares a target `desired` schema snapshot against the `live` connected schema
 * and produces a dialect-aware migration script bringing `live` into alignment with `desired`.
 */
export function compareSchemas(
  desired: SchemaSnapshot,
  live: SchemaSnapshot,
  dialect: SqlDialectId,
  options: { readonly includeDrops?: boolean } = {},
): SchemaComparisonReport {
  const desiredTables = desired.tables.filter((t) => t.tableType.toUpperCase() === "TABLE");
  const liveTables = live.tables.filter((t) => t.tableType.toUpperCase() === "TABLE");

  const liveByKey = new Map(liveTables.map((t) => [normalizedTableKey(t), t]));
  const desiredKeys = new Set(desiredTables.map(normalizedTableKey));

  const entries: SchemaDiffEntry[] = [];
  const createStatements: string[] = [];
  const alterStatements: string[] = [];
  const dropStatements: string[] = [];
  let hasDestructiveDrops = false;

  for (const targetTable of desiredTables) {
    const key = normalizedTableKey(targetTable);
    const display = targetTable.schema ? `${targetTable.schema}.${targetTable.name}` : targetTable.name;
    const liveTable = liveByKey.get(key);

    if (!liveTable) {
      entries.push({
        severity: "create",
        tableName: display,
        summary: `Missing in live database — create table (${targetTable.columns.length} column(s)).`,
      });
      const spec = reverseEngineerTableDesign(
        targetTable,
        { primaryKeys: [...desired.primaryKeys], foreignKeys: [...desired.foreignKeys] },
        null,
      );
      createStatements.push(generateCreateTableDdl(spec, dialect));
      continue;
    }

    const liveSpec = reverseEngineerTableDesign(
      liveTable,
      { primaryKeys: [...live.primaryKeys], foreignKeys: [...live.foreignKeys] },
      null,
    );
    const targetSpec = reverseEngineerTableDesign(
      targetTable,
      { primaryKeys: [...desired.primaryKeys], foreignKeys: [...desired.foreignKeys] },
      null,
    );

    // Match existing columns case-insensitively to avoid spurious DROP + ADD when only casing matches
    const liveColByLower = new Map(liveSpec.columns.map((c) => [c.name.toLowerCase(), c.name]));
    const alignedTargetSpec = {
      ...targetSpec,
      columns: targetSpec.columns.map((col) => ({
        ...col,
        originalName: liveColByLower.get(col.name.toLowerCase()) ?? null,
      })),
    };

    const stmts = generateAlterTableMigrationDdl(liveSpec, alignedTargetSpec, dialect, {
      allowDropColumns: Boolean(options.includeDrops),
    });

    const realChanges = stmts.filter((s) => !s.startsWith("-- Destructive DROP skipped"));
    const skippedDrops = stmts.filter((s) => s.startsWith("-- Destructive DROP skipped"));
    if (skippedDrops.length > 0 || realChanges.some((s) => /\bDROP COLUMN\b/i.test(s))) {
      hasDestructiveDrops = true;
    }

    if (stmts.length > 0) {
      entries.push({
        severity: skippedDrops.length > 0 ? "drop" : "alter",
        tableName: display,
        summary: `Column or constraint differences (${stmts.length} migration step(s)).`,
      });
      alterStatements.push(...stmts);
    }
  }

  for (const liveTable of liveTables) {
    const key = normalizedTableKey(liveTable);
    if (desiredKeys.has(key)) continue;
    hasDestructiveDrops = true;
    const display = liveTable.schema ? `${liveTable.schema}.${liveTable.name}` : liveTable.name;
    const qualified = formatQualifiedTableName(liveTable, dialect);
    entries.push({
      severity: "drop",
      tableName: display,
      summary: "Table exists only in live database (absent from target snapshot).",
    });
    if (options.includeDrops) {
      dropStatements.push(`DROP TABLE ${qualified};`);
    } else {
      dropStatements.push(
        `-- Destructive DROP skipped (enable 'Include destructive DROP statements' to emit): DROP TABLE ${qualified};`,
      );
    }
  }

  return {
    entries,
    migrationStatements: [...createStatements, ...alterStatements, ...dropStatements],
    hasDestructiveDrops,
  };
}
