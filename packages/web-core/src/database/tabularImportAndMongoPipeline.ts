import type {
  JavaDatabaseParameter,
  JavaDatabaseTable,
} from "@ide/contracts";
import {
  formatQualifiedTableName,
  inferParameterTypeFromSqlType,
  quoteSqlIdentifier,
  type SqlDialectId,
} from "./sqlDialectDdl";

export interface ParsedTabularImport {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly (string | null)[])[];
  readonly truncated: boolean;
}

export interface StagedImportInsertPlan {
  readonly statements: readonly {
    readonly sql: string;
    readonly parameters: readonly JavaDatabaseParameter[];
  }[];
  readonly mappedColumns: readonly string[];
  readonly warnings: readonly string[];
}

const MAX_IMPORT_BYTES = 1024 * 1024;
const MAX_IMPORT_ROWS = 500;

export function parseCsvRecords(input: string): ParsedTabularImport {
  if (input.length > MAX_IMPORT_BYTES) {
    throw new Error("Import text exceeds the 1 MiB safety limit.");
  }
  const records: (string | null)[][] = [];
  let row: (string | null)[] = [];
  let field = "";
  let inQuotes = false;
  let wasQuoted = false;
  let truncated = false;

  const pushField = () => {
    row.push(!wasQuoted && field === "" ? null : field);
    field = "";
    wasQuoted = false;
  };

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      wasQuoted = true;
    } else if (ch === ",") {
      pushField();
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && input[i + 1] === "\n") {
        i += 1;
      }
      pushField();
      if (!(row.length === 1 && row[0] === null && records.length > 0 && i === input.length - 1)) {
        records.push(row);
      }
      row = [];
      if (records.length > MAX_IMPORT_ROWS + 1) {
        truncated = true;
        break;
      }
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new Error("Malformed CSV input: unterminated quoted field.");
  }
  if (field.length > 0 || wasQuoted || row.length > 0) {
    pushField();
    records.push(row);
  }

  if (records.length === 0) {
    return { headers: [], rows: [], truncated: false };
  }

  const headers = records[0]!.map((h, idx) => (h && h.trim() ? h.trim() : `column_${idx + 1}`));
  const body = records.slice(1, MAX_IMPORT_ROWS + 1).map((r) =>
    headers.map((_, idx) => (idx < r.length ? r[idx]! : null)),
  );
  if (records.length - 1 > MAX_IMPORT_ROWS) {
    truncated = true;
  }

  return { headers, rows: body, truncated };
}

export function parseTabularImportInput(
  format: "csv" | "json",
  input: string,
): ParsedTabularImport {
  if (format === "csv") {
    return parseCsvRecords(input);
  }
  if (input.length > MAX_IMPORT_BYTES) {
    throw new Error("Import JSON exceeds the 1 MiB safety limit.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    throw new Error("Import text is not valid JSON.");
  }

  if (
    parsed &&
    typeof parsed === "object" &&
    !Array.isArray(parsed) &&
    Array.isArray((parsed as Record<string, unknown>).columns) &&
    Array.isArray((parsed as Record<string, unknown>).rows)
  ) {
    const obj = parsed as { columns: { name?: unknown }[]; rows: unknown[][] };
    const headers = obj.columns.map((c, idx) =>
      typeof c?.name === "string" && c.name.trim() ? c.name.trim() : `column_${idx + 1}`,
    );
    const truncated = obj.rows.length > MAX_IMPORT_ROWS;
    const rows = obj.rows.slice(0, MAX_IMPORT_ROWS).map((r) =>
      headers.map((_, idx) => {
        const v = Array.isArray(r) ? r[idx] : null;
        return v === null || v === undefined ? null : String(v);
      }),
    );
    return { headers, rows, truncated };
  }

  if (!Array.isArray(parsed)) {
    throw new Error("JSON import expects an array of row objects or a { columns, rows } result envelope.");
  }
  if (parsed.length === 0) {
    return { headers: [], rows: [], truncated: false };
  }

  const headerSet = new Set<string>();
  for (const item of parsed.slice(0, MAX_IMPORT_ROWS)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("Every element in a JSON import array must be a row object.");
    }
    for (const k of Object.keys(item)) headerSet.add(k);
  }
  const headers = [...headerSet];
  const truncated = parsed.length > MAX_IMPORT_ROWS;
  const rows = parsed.slice(0, MAX_IMPORT_ROWS).map((item) => {
    const rec = item as Record<string, unknown>;
    return headers.map((h) => {
      const val = rec[h];
      if (val === null || val === undefined) return null;
      return typeof val === "object" ? JSON.stringify(val) : String(val);
    });
  });

  return { headers, rows, truncated };
}

function coerceImportParameter(raw: string | null, sqlType: string): JavaDatabaseParameter {
  if (raw === null) return { type: "null", value: "" };
  const inferred = inferParameterTypeFromSqlType(sqlType);
  const trimmed = raw.trim();
  if (inferred === "integer" && /^[-+]?\d+$/.test(trimmed)) {
    return { type: "integer", value: trimmed };
  }
  if (inferred === "decimal" && /^[-+]?\d+(?:\.\d+)?$/.test(trimmed)) {
    return { type: "decimal", value: trimmed };
  }
  if (inferred === "boolean") {
    if (trimmed.toLowerCase() === "true" || trimmed === "1") {
      return { type: "boolean", value: "true" };
    }
    if (trimmed.toLowerCase() === "false" || trimmed === "0") {
      return { type: "boolean", value: "false" };
    }
  }
  if (inferred === "date" && /^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return { type: "date", value: trimmed };
  }
  if (inferred === "timestamp" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(trimmed)) {
    return { type: "timestamp", value: trimmed.replace(" ", "T") };
  }
  return { type: "string", value: raw };
}

export function planTabularImportInserts(
  parsed: ParsedTabularImport,
  targetTable: JavaDatabaseTable,
  /** Map from source header index -> target column name (or "" to skip). */
  columnMapping: Readonly<Record<number, string>>,
  dialect: SqlDialectId,
): StagedImportInsertPlan {
  const targetColMap = new Map(targetTable.columns.map((c) => [c.name, c]));
  const activeMappings: { sourceIdx: number; targetName: string; typeName: string }[] = [];
  const seenTargets = new Set<string>();

  for (let idx = 0; idx < parsed.headers.length; idx += 1) {
    const targetName = columnMapping[idx]?.trim();
    if (!targetName) continue;
    const colMeta = targetColMap.get(targetName);
    if (!colMeta) {
      throw new Error(`Mapped column '${targetName}' does not exist in ${targetTable.name}.`);
    }
    if (seenTargets.has(targetName)) {
      throw new Error(`Target column '${targetName}' is mapped more than once.`);
    }
    seenTargets.add(targetName);
    activeMappings.push({ sourceIdx: idx, targetName, typeName: colMeta.typeName });
  }

  if (activeMappings.length === 0) {
    throw new Error("Map at least one imported column to a target table column.");
  }

  const warnings: string[] = [];
  for (const col of targetTable.columns) {
    if (!col.nullable && !seenTargets.has(col.name)) {
      warnings.push(
        `NOT NULL column '${col.name}' is unmapped (insert will rely on a database DEFAULT or identity generator).`,
      );
    }
  }
  if (parsed.truncated) {
    warnings.push(`Input exceeded ${MAX_IMPORT_ROWS} rows; staging the first ${MAX_IMPORT_ROWS} rows.`);
  }

  const qualifiedTable = formatQualifiedTableName(targetTable, dialect);
  const colList = activeMappings
    .map((m) => quoteSqlIdentifier(m.targetName, dialect))
    .join(", ");
  const placeholders = activeMappings.map(() => "?").join(", ");
  const sql = `INSERT INTO ${qualifiedTable} (${colList}) VALUES (${placeholders})`;

  const statements = parsed.rows.map((row) => ({
    sql,
    parameters: activeMappings.map((m) =>
      coerceImportParameter(row[m.sourceIdx] ?? null, m.typeName),
    ),
  }));

  return {
    statements,
    mappedColumns: activeMappings.map((m) => m.targetName),
    warnings,
  };
}

// ── Visual MongoDB Aggregation Pipeline Builder ────────────────────────────

export type MongoAggregationStageOperator =
  | "$match"
  | "$project"
  | "$lookup"
  | "$unwind"
  | "$group"
  | "$sort"
  | "$limit"
  | "$skip";

export interface MongoAggregationStage {
  readonly id: string;
  readonly operator: MongoAggregationStageOperator;
  readonly enabled: boolean;
  readonly expressionText: string;
}

export interface BuiltMongoAggregationPipeline {
  readonly stages: readonly Record<string, unknown>[];
  readonly pipelineJson: string;
  readonly mongoshQuery: string;
}

export function defaultExpressionForMongoStage(operator: MongoAggregationStageOperator): string {
  switch (operator) {
    case "$match":
      return '{ "status": "active" }';
    case "$project":
      return '{ "_id": 1, "name": 1, "createdAt": 1 }';
    case "$lookup":
      return '{\n  "from": "orders",\n  "localField": "_id",\n  "foreignField": "userId",\n  "as": "orders"\n}';
    case "$unwind":
      return '"$orders"';
    case "$group":
      return '{\n  "_id": "$category",\n  "total": { "$sum": 1 }\n}';
    case "$sort":
      return '{ "createdAt": -1 }';
    case "$limit":
      return "50";
    case "$skip":
      return "0";
  }
}

export function buildMongoAggregationPipeline(
  collectionName: string,
  stages: readonly MongoAggregationStage[],
): BuiltMongoAggregationPipeline {
  const compiled: Record<string, unknown>[] = [];

  stages.forEach((stage, idx) => {
    if (!stage.enabled) return;
    const raw = stage.expressionText.trim();
    if (!raw) {
      throw new Error(`Stage #${idx + 1} (${stage.operator}) cannot be empty.`);
    }

    if (stage.operator === "$limit" || stage.operator === "$skip") {
      const num = Number(raw);
      if (
        !Number.isInteger(num) ||
        (stage.operator === "$limit" ? num <= 0 : num < 0)
      ) {
        throw new Error(
          `Stage #${idx + 1} (${stage.operator}) requires a ${
            stage.operator === "$limit" ? "positive" : "non-negative"
          } integer.`,
        );
      }
      compiled.push({ [stage.operator]: num });
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(`Stage #${idx + 1} (${stage.operator}) is not valid JSON.`);
    }

    if (stage.operator === "$unwind") {
      if (
        typeof parsed !== "string" &&
        (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      ) {
        throw new Error(
          `Stage #${idx + 1} ($unwind) expects a field path string (e.g. "$items") or an options object.`,
        );
      }
      compiled.push({ $unwind: parsed });
      return;
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`Stage #${idx + 1} (${stage.operator}) expects a JSON document object.`);
    }
    compiled.push({ [stage.operator]: parsed });
  });

  const pipelineJson = JSON.stringify(compiled, null, 2);
  const safeCollection = JSON.stringify(collectionName.trim() || "collection");
  const mongoshQuery = `db.getCollection(${safeCollection}).aggregate(${pipelineJson});`;

  return {
    stages: compiled,
    pipelineJson,
    mongoshQuery,
  };
}
