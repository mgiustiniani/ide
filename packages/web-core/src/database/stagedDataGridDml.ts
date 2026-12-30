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

export interface DataGridDraftRow {
  readonly draftId: string;
  readonly values: readonly (string | null)[];
}

export interface StagedDataGridInput {
  readonly table: JavaDatabaseTable;
  readonly primaryKeyColumns: readonly string[];
  readonly originalRows: readonly (readonly (string | null)[])[];
  /** Map from rowIndex -> columnIndex -> new cell value (or null for SQL NULL). */
  readonly editedCells: Readonly<Record<number, Readonly<Record<number, string | null>>>>;
  readonly deletedRowIndices: ReadonlySet<number>;
  readonly insertedRows: readonly DataGridDraftRow[];
}

export interface StagedDmlStatement {
  readonly kind: "insert" | "update" | "delete";
  readonly sql: string;
  readonly parameters: readonly JavaDatabaseParameter[];
  readonly humanPreview: string;
}

export interface StagedDataGridPlan {
  readonly statements: readonly StagedDmlStatement[];
  readonly requiresFullRowMatchWarning: boolean;
}

function makeTypedParam(value: string | null, sqlTypeName: string): JavaDatabaseParameter {
  if (value === null) {
    return { type: "null", value: "" };
  }
  const inferred = inferParameterTypeFromSqlType(sqlTypeName);
  if (inferred === "integer") {
    return /^[-+]?\d+$/.test(value.trim())
      ? { type: "integer", value: value.trim() }
      : { type: "string", value };
  }
  if (inferred === "decimal") {
    return /^[-+]?\d+(?:\.\d+)?$/.test(value.trim())
      ? { type: "decimal", value: value.trim() }
      : { type: "string", value };
  }
  if (inferred === "boolean") {
    const low = value.trim().toLowerCase();
    if (low === "true" || low === "1") return { type: "boolean", value: "true" };
    if (low === "false" || low === "0") return { type: "boolean", value: "false" };
    return { type: "string", value };
  }
  if (inferred === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return { type: "date", value: value.trim() };
  }
  if (inferred === "time" && /^\d{2}:\d{2}:\d{2}/.test(value.trim())) {
    return { type: "time", value: value.trim() };
  }
  if (
    inferred === "timestamp" &&
    /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(value.trim())
  ) {
    return { type: "timestamp", value: value.trim().replace(" ", "T") };
  }
  return { type: "string", value };
}

function renderLiteral(param: JavaDatabaseParameter): string {
  if (param.type === "null") return "NULL";
  if (param.type === "integer" || param.type === "decimal") return param.value;
  if (param.type === "boolean") return param.value.toUpperCase();
  return `'${param.value.replace(/'/g, "''")}'`;
}

export function planStagedDataGridDml(
  input: StagedDataGridInput,
  dialect: SqlDialectId,
): StagedDataGridPlan {
  const { table, primaryKeyColumns, originalRows, editedCells, deletedRowIndices, insertedRows } =
    input;
  if (table.columns.length === 0) {
    return { statements: [], requiresFullRowMatchWarning: false };
  }

  const qualifiedTable = formatQualifiedTableName(table, dialect);
  const colIndexByName = new Map(table.columns.map((c, idx) => [c.name, idx]));
  const pkIndices = primaryKeyColumns
    .map((name) => colIndexByName.get(name))
    .filter((idx): idx is number => idx !== undefined);
  const hasPk = pkIndices.length > 0 && pkIndices.length === primaryKeyColumns.length;
  const keyIndices = hasPk ? pkIndices : table.columns.map((_, idx) => idx);

  let requiresFullRowMatchWarning = false;
  const statements: StagedDmlStatement[] = [];

  const buildWhereClause = (origRow: readonly (string | null)[]) => {
    const clauses: string[] = [];
    const previewClauses: string[] = [];
    const params: JavaDatabaseParameter[] = [];

    for (const colIdx of keyIndices) {
      const col = table.columns[colIdx]!;
      const qCol = quoteSqlIdentifier(col.name, dialect);
      const val = origRow[colIdx] ?? null;
      if (val === null) {
        clauses.push(`${qCol} IS NULL`);
        previewClauses.push(`${qCol} IS NULL`);
      } else {
        const p = makeTypedParam(val, col.typeName);
        params.push(p);
        clauses.push(`${qCol} = ?`);
        previewClauses.push(`${qCol} = ${renderLiteral(p)}`);
      }
    }
    return {
      whereSql: clauses.join(" AND "),
      wherePreview: previewClauses.join(" AND "),
      whereParams: params,
    };
  };

  // 1. Staged DELETEs
  const sortedDeletes = [...deletedRowIndices].sort((a, b) => a - b);
  for (const rowIdx of sortedDeletes) {
    const origRow = originalRows[rowIdx];
    if (!origRow) continue;
    if (!hasPk) requiresFullRowMatchWarning = true;
    const { whereSql, wherePreview, whereParams } = buildWhereClause(origRow);
    statements.push({
      kind: "delete",
      sql: `DELETE FROM ${qualifiedTable} WHERE ${whereSql}`,
      parameters: whereParams,
      humanPreview: `DELETE FROM ${qualifiedTable} WHERE ${wherePreview};`,
    });
  }

  // 2. Staged UPDATEs (skipping rows that are marked for deletion)
  const editedIndices = Object.keys(editedCells)
    .map(Number)
    .filter((idx) => Number.isInteger(idx) && !deletedRowIndices.has(idx))
    .sort((a, b) => a - b);

  for (const rowIdx of editedIndices) {
    const origRow = originalRows[rowIdx];
    const rowEdits = editedCells[rowIdx];
    if (!origRow || !rowEdits) continue;

    const setParts: string[] = [];
    const setPreviewParts: string[] = [];
    const setParams: JavaDatabaseParameter[] = [];

    const colIndices = Object.keys(rowEdits)
      .map(Number)
      .filter((cIdx) => Number.isInteger(cIdx) && cIdx >= 0 && cIdx < table.columns.length)
      .sort((a, b) => a - b);

    for (const colIdx of colIndices) {
      const nextVal = rowEdits[colIdx] ?? null;
      const prevVal = origRow[colIdx] ?? null;
      if (nextVal === prevVal) continue;
      const col = table.columns[colIdx]!;
      const qCol = quoteSqlIdentifier(col.name, dialect);
      const p = makeTypedParam(nextVal, col.typeName);
      setParams.push(p);
      setParts.push(`${qCol} = ?`);
      setPreviewParts.push(`${qCol} = ${renderLiteral(p)}`);
    }

    if (setParts.length === 0) continue;
    if (!hasPk) requiresFullRowMatchWarning = true;
    const { whereSql, wherePreview, whereParams } = buildWhereClause(origRow);

    statements.push({
      kind: "update",
      sql: `UPDATE ${qualifiedTable} SET ${setParts.join(", ")} WHERE ${whereSql}`,
      parameters: [...setParams, ...whereParams],
      humanPreview: `UPDATE ${qualifiedTable} SET ${setPreviewParts.join(", ")} WHERE ${wherePreview};`,
    });
  }

  // 3. Staged INSERTs
  const quotedAllCols = table.columns
    .map((c) => quoteSqlIdentifier(c.name, dialect))
    .join(", ");
  const placeholders = table.columns.map(() => "?").join(", ");

  for (const draft of insertedRows) {
    const params = table.columns.map((col, idx) =>
      makeTypedParam(draft.values[idx] ?? null, col.typeName),
    );
    const previewVals = params.map(renderLiteral).join(", ");
    statements.push({
      kind: "insert",
      sql: `INSERT INTO ${qualifiedTable} (${quotedAllCols}) VALUES (${placeholders})`,
      parameters: params,
      humanPreview: `INSERT INTO ${qualifiedTable} (${quotedAllCols}) VALUES (${previewVals});`,
    });
  }

  return {
    statements,
    requiresFullRowMatchWarning,
  };
}
