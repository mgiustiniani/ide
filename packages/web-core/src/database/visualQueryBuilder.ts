import type {
  JavaDatabaseForeignKey,
  JavaDatabaseParameter,
  JavaDatabaseParameterType,
  JavaDatabaseTableIdentity,
} from "@ide/contracts";
import {
  formatQualifiedTableName,
  quoteSqlIdentifier,
  sameTableIdentity,
  type SqlDialectId,
} from "./sqlDialectDdl";

export type VisualJoinType = "INNER" | "LEFT" | "RIGHT";
export type VisualAggregateFn = "COUNT" | "COUNT_DISTINCT" | "SUM" | "AVG" | "MIN" | "MAX";
export type VisualFilterOperator =
  | "="
  | "!="
  | "<"
  | "<="
  | ">"
  | ">="
  | "LIKE"
  | "NOT LIKE"
  | "IS NULL"
  | "IS NOT NULL";

export interface VisualJoinClause {
  readonly id: string;
  readonly joinType: VisualJoinType;
  readonly targetTable: JavaDatabaseTableIdentity;
  readonly alias?: string;
  readonly leftTableRef: string;
  readonly leftColumn: string;
  readonly rightColumn: string;
}

export interface VisualProjectionItem {
  readonly id: string;
  readonly tableRef: string;
  readonly column: string;
  readonly aggregate?: VisualAggregateFn | null;
  readonly alias?: string;
}

export interface VisualFilterClause {
  readonly id: string;
  readonly conjunction: "AND" | "OR";
  readonly tableRef: string;
  readonly column: string;
  readonly operator: VisualFilterOperator;
  readonly parameterType: JavaDatabaseParameterType;
  readonly value: string;
}

export interface VisualOrderByItem {
  readonly id: string;
  readonly tableRef: string;
  readonly column: string;
  readonly direction: "ASC" | "DESC";
}

export interface VisualQuerySpec {
  readonly baseTable: JavaDatabaseTableIdentity;
  readonly baseAlias?: string;
  readonly distinct: boolean;
  readonly joins: readonly VisualJoinClause[];
  readonly projections: readonly VisualProjectionItem[];
  readonly filters: readonly VisualFilterClause[];
  readonly groupBy: readonly { readonly tableRef: string; readonly column: string }[];
  readonly orderBy: readonly VisualOrderByItem[];
  readonly limit: number | null;
}

export interface BuiltVisualSqlQuery {
  readonly sql: string;
  readonly parameters: readonly JavaDatabaseParameter[];
  readonly inlinePreviewSql: string;
}

export function suggestJoinForTables(
  leftTable: JavaDatabaseTableIdentity,
  rightTable: JavaDatabaseTableIdentity,
  foreignKeys: readonly JavaDatabaseForeignKey[],
): { readonly leftColumn: string; readonly rightColumn: string } | null {
  for (const fk of foreignKeys) {
    if (
      sameTableIdentity(fk.fkTable, leftTable) &&
      sameTableIdentity(fk.pkTable, rightTable) &&
      fk.fkColumns.length > 0 &&
      fk.pkColumns.length > 0
    ) {
      return { leftColumn: fk.fkColumns[0]!, rightColumn: fk.pkColumns[0]! };
    }
    if (
      sameTableIdentity(fk.pkTable, leftTable) &&
      sameTableIdentity(fk.fkTable, rightTable) &&
      fk.pkColumns.length > 0 &&
      fk.fkColumns.length > 0
    ) {
      return { leftColumn: fk.pkColumns[0]!, rightColumn: fk.fkColumns[0]! };
    }
  }
  return null;
}

function formatInlineLiteral(param: JavaDatabaseParameter): string {
  if (param.type === "null") return "NULL";
  if (param.type === "integer" || param.type === "decimal") {
    return /^[-+]?\d+(?:\.\d+)?$/.test(param.value.trim())
      ? param.value.trim()
      : `'${param.value.replace(/'/g, "''")}'`;
  }
  if (param.type === "boolean") {
    return param.value.trim().toLowerCase() === "true" ? "TRUE" : "FALSE";
  }
  return `'${param.value.replace(/'/g, "''")}'`;
}

export function buildVisualSqlQuery(
  spec: VisualQuerySpec,
  dialect: SqlDialectId,
): BuiltVisualSqlQuery {
  const baseQualified = formatQualifiedTableName(spec.baseTable, dialect);
  const baseRef = spec.baseAlias?.trim() || spec.baseTable.name;
  const fromBase =
    spec.baseAlias?.trim() && spec.baseAlias.trim() !== spec.baseTable.name
      ? `${baseQualified} AS ${quoteSqlIdentifier(spec.baseAlias.trim(), dialect)}`
      : baseQualified;

  const qRef = (tableRef: string, column: string): string => {
    const colPart = column === "*" ? "*" : quoteSqlIdentifier(column, dialect);
    if (!tableRef.trim()) return colPart;
    return `${quoteSqlIdentifier(tableRef.trim(), dialect)}.${colPart}`;
  };

  const selectItems: string[] = [];
  if (spec.projections.length === 0) {
    selectItems.push("*");
  } else {
    for (const proj of spec.projections) {
      if (!proj.column.trim()) continue;
      const exprRef = qRef(proj.tableRef || baseRef, proj.column.trim());
      let expr = exprRef;
      if (proj.aggregate === "COUNT_DISTINCT") {
        expr = `COUNT(DISTINCT ${exprRef})`;
      } else if (proj.aggregate) {
        expr = `${proj.aggregate}(${exprRef})`;
      }
      if (proj.alias?.trim()) {
        expr = `${expr} AS ${quoteSqlIdentifier(proj.alias.trim(), dialect)}`;
      }
      selectItems.push(expr);
    }
    if (selectItems.length === 0) selectItems.push("*");
  }

  const validLimit =
    spec.limit !== null && Number.isInteger(spec.limit) && spec.limit > 0
      ? Math.min(spec.limit, 10_000)
      : null;

  const topPrefix = dialect === "sqlserver" && validLimit !== null ? `TOP (${validLimit}) ` : "";
  const distinctPrefix = spec.distinct ? "DISTINCT " : "";
  const lines: string[] = [
    `SELECT ${distinctPrefix}${topPrefix}${selectItems.join(", ")}`,
    `FROM ${fromBase}`,
  ];

  for (const j of spec.joins) {
    if (!j.targetTable.name.trim() || !j.leftColumn.trim() || !j.rightColumn.trim()) continue;
    const targetQual = formatQualifiedTableName(j.targetTable, dialect);
    const targetRef = j.alias?.trim() || j.targetTable.name;
    const targetExpr =
      j.alias?.trim() && j.alias.trim() !== j.targetTable.name
        ? `${targetQual} AS ${quoteSqlIdentifier(j.alias.trim(), dialect)}`
        : targetQual;
    const leftSide = qRef(j.leftTableRef || baseRef, j.leftColumn.trim());
    const rightSide = qRef(targetRef, j.rightColumn.trim());
    lines.push(`${j.joinType} JOIN ${targetExpr} ON ${leftSide} = ${rightSide}`);
  }

  const parameters: JavaDatabaseParameter[] = [];
  const whereParts: string[] = [];
  const inlineWhereParts: string[] = [];

  for (const f of spec.filters) {
    if (!f.column.trim()) continue;
    const colExpr = qRef(f.tableRef || baseRef, f.column.trim());
    const prefix = whereParts.length === 0 ? "" : `${f.conjunction} `;
    if (f.operator === "IS NULL" || f.operator === "IS NOT NULL") {
      whereParts.push(`${prefix}${colExpr} ${f.operator}`);
      inlineWhereParts.push(`${prefix}${colExpr} ${f.operator}`);
    } else {
      const param: JavaDatabaseParameter = {
        type: f.parameterType,
        value: f.parameterType === "null" ? "" : f.value,
      };
      parameters.push(param);
      whereParts.push(`${prefix}${colExpr} ${f.operator} ?`);
      inlineWhereParts.push(`${prefix}${colExpr} ${f.operator} ${formatInlineLiteral(param)}`);
    }
  }

  const groupParts = spec.groupBy
    .filter((g) => g.column.trim().length > 0)
    .map((g) => qRef(g.tableRef || baseRef, g.column.trim()));

  const orderParts = spec.orderBy
    .filter((o) => o.column.trim().length > 0)
    .map((o) => `${qRef(o.tableRef || baseRef, o.column.trim())} ${o.direction}`);

  const tailLines: string[] = [];
  if (groupParts.length > 0) {
    tailLines.push(`GROUP BY ${groupParts.join(", ")}`);
  }
  if (orderParts.length > 0) {
    tailLines.push(`ORDER BY ${orderParts.join(", ")}`);
  }
  if (validLimit !== null && dialect !== "sqlserver") {
    if (dialect === "oracle") {
      tailLines.push(`FETCH FIRST ${validLimit} ROWS ONLY`);
    } else {
      tailLines.push(`LIMIT ${validLimit}`);
    }
  }

  const parameterizedLines = [
    ...lines,
    ...(whereParts.length > 0 ? [`WHERE ${whereParts.join(" ")}`] : []),
    ...tailLines,
  ];
  const previewLines = [
    ...lines,
    ...(inlineWhereParts.length > 0 ? [`WHERE ${inlineWhereParts.join(" ")}`] : []),
    ...tailLines,
  ];

  return {
    sql: parameterizedLines.join("\n"),
    parameters,
    inlinePreviewSql: `${previewLines.join("\n")};`,
  };
}
