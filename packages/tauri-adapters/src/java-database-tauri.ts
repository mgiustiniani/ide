import type {
  JavaDatabaseConnectionInput,
  JavaDatabaseConstraintsResult,
  JavaDatabaseEstimatedPlanResult,
  JavaDatabaseForeignKey,
  JavaDatabaseIndex,
  JavaDatabaseIndexesRequest,
  JavaDatabaseIndexesResult,
  JavaDatabasePlanDialect,
  JavaDatabasePrimaryKey,
  JavaDatabaseReferentialRule,
  JavaDatabaseResultExportRequest,
  JavaDatabaseResultExport,
  JavaDatabaseCancelRequest,
  JavaDatabaseCancelResult,
  JavaDatabaseConnectionResult,
  JavaDatabaseQueryResult,
  JavaDatabaseQuerySubmission,
  JavaDatabaseSessionScope,
  JavaDatabaseSessionState,
  JavaDatabaseSessionQueryRequest,
  JavaDatabaseSessionConnectionResult,
  JavaDatabaseSessionQueryResult,
  JavaDatabaseTransactionRequest,
  JavaDatabaseTransactionResult,
  JavaDatabaseSessionCloseRequest,
  JavaDatabaseSessionCloseResult,
} from "@ide/contracts";
import type { JavaDatabasePort } from "@ide/web-core/ports";
import { isJavaDatabaseIndexTable, JDBC_SAVEPOINT_LIMIT } from "@ide/contracts";
import { invokeTauri } from "./errors";

export const JAVA_DATABASE_INSPECT_COMMAND = "inspect_java_database";
export const JAVA_DATABASE_EXECUTE_COMMAND = "execute_java_database";

type Correlation = Pick<JavaDatabaseSessionScope, "workspaceId" | "generation" | "requestId">;

const MAX_TABLES = 256;
const MAX_COLUMNS = 128;
const MAX_ROWS = 200;
const MAX_CELL_TEXT = 16 * 1024;
const MAX_RESULT_TEXT = 2 * 1024 * 1024;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid database response from the desktop host.");
  }
  return value as Record<string, unknown>;
}

function requiredText(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maximum;
}

function identityMatches(data: Record<string, unknown>, request: Correlation) {
  return (
    data.workspaceId === request.workspaceId &&
    data.generation === request.generation &&
    data.requestId === request.requestId
  );
}

function normalizeIndexes(value: unknown): JavaDatabaseIndex[] {
  const invalid = "Invalid JDBC index metadata from the desktop host.";
  if (!Array.isArray(value) || value.length > 128) throw new Error(invalid);
  let columnCount = 0;
  const identities = new Set<string>();
  return value.map(entry => {
    const { qualifier, name, unique, filter, columns } = object(entry);
    if (!requiredText(name, 511) || (qualifier !== null && !requiredText(qualifier, 511)) ||
        (unique !== null && typeof unique !== "boolean") ||
        (filter !== null && typeof filter !== "string") ||
        (typeof filter === "string" && filter.length > 1024) ||
        !Array.isArray(columns) || columns.length === 0 || columns.length > 64) {
      throw new Error(invalid);
    }
    const key = JSON.stringify([qualifier, name]);
    columnCount += columns.length;
    if (columnCount > 512 || identities.has(key)) throw new Error(invalid);
    identities.add(key);
    return { qualifier, name, unique, filter, columns: columns.map(column => {
      const { name, direction } = object(column);
      if ((name !== null && !requiredText(name, 511)) ||
          (direction !== null && direction !== "ascending" && direction !== "descending")) {
        throw new Error(invalid);
      }
      return { name, direction };
    }) };
  });
}

function normalizeTableIdentity(value: unknown, invalidMessage: string) {
  const t = object(value);
  if (
    !requiredText(t.name, 511) ||
    (t.catalog !== null && !requiredText(t.catalog, 511)) ||
    (t.schema !== null && !requiredText(t.schema, 511))
  ) {
    throw new Error(invalidMessage);
  }
  return {
    catalog: t.catalog as string | null,
    schema: t.schema as string | null,
    name: t.name,
  };
}

function isReferentialRule(value: unknown): value is JavaDatabaseReferentialRule {
  return (
    value === "cascade" ||
    value === "restrict" ||
    value === "set-null" ||
    value === "set-default" ||
    value === "no-action"
  );
}

function normalizeConstraints(data: Record<string, unknown>): {
  primaryKeys: JavaDatabasePrimaryKey[];
  foreignKeys: JavaDatabaseForeignKey[];
  truncated: boolean;
} {
  const invalid = "Invalid JDBC constraint metadata from the desktop host.";
  if (
    !Array.isArray(data.primaryKeys) ||
    data.primaryKeys.length > 256 ||
    !Array.isArray(data.foreignKeys) ||
    data.foreignKeys.length > 512 ||
    typeof data.truncated !== "boolean"
  ) {
    throw new Error(invalid);
  }
  const primaryKeys: JavaDatabasePrimaryKey[] = data.primaryKeys.map((entry) => {
    const pk = object(entry);
    if (
      (pk.constraintName !== null && !requiredText(pk.constraintName, 511)) ||
      !Array.isArray(pk.columns) ||
      pk.columns.length === 0 ||
      pk.columns.length > 32 ||
      !pk.columns.every((c) => requiredText(c, 511))
    ) {
      throw new Error(invalid);
    }
    return {
      table: normalizeTableIdentity(pk.table, invalid),
      constraintName: pk.constraintName as string | null,
      columns: pk.columns as string[],
    };
  });
  const foreignKeys: JavaDatabaseForeignKey[] = data.foreignKeys.map((entry) => {
    const fk = object(entry);
    if (
      (fk.name !== null && !requiredText(fk.name, 511)) ||
      !Array.isArray(fk.fkColumns) ||
      !Array.isArray(fk.pkColumns) ||
      fk.fkColumns.length === 0 ||
      fk.fkColumns.length > 32 ||
      fk.fkColumns.length !== fk.pkColumns.length ||
      !fk.fkColumns.every((c) => requiredText(c, 511)) ||
      !fk.pkColumns.every((c) => requiredText(c, 511)) ||
      (fk.updateRule !== null && !isReferentialRule(fk.updateRule)) ||
      (fk.deleteRule !== null && !isReferentialRule(fk.deleteRule))
    ) {
      throw new Error(invalid);
    }
    return {
      name: fk.name as string | null,
      fkTable: normalizeTableIdentity(fk.fkTable, invalid),
      fkColumns: fk.fkColumns as string[],
      pkTable: normalizeTableIdentity(fk.pkTable, invalid),
      pkColumns: fk.pkColumns as string[],
      updateRule: fk.updateRule as JavaDatabaseReferentialRule | null,
      deleteRule: fk.deleteRule as JavaDatabaseReferentialRule | null,
    };
  });
  return { primaryKeys, foreignKeys, truncated: data.truncated };
}

function elapsed(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function estimatedPlanDialect(value: unknown): value is JavaDatabasePlanDialect {
  return value === "h2" || value === "sqlite" || value === "postgresql";
}

function isEstimatedPlan(dialect: JavaDatabasePlanDialect, result: JavaDatabaseQueryResult): boolean {
  if (result.updateCount !== null) return false;
  if (dialect === "h2") {
    return result.columns.length === 1 && result.columns[0].name === "PLAN" &&
      result.rows.length === 1 && result.rows[0][0] !== null;
  }
  if (dialect === "postgresql") {
    return result.columns.length === 1 && result.columns[0].name === "QUERY PLAN" &&
      result.rows.length > 0 && result.rows.every(row => row[0] !== null);
  }
  const labels = ["id", "parent", "notused", "detail"];
  return result.columns.length === labels.length && labels.every((name, index) => result.columns[index].name === name) &&
    result.rows.every((row) => row.every((cell) => cell !== null));
}

function normalizeConnectionResult(
  value: unknown,
  request: Correlation,
): JavaDatabaseConnectionResult {
  const data = object(value);
  if (
    !identityMatches(data, request) ||
    !requiredText(data.productName, 256) ||
    typeof data.productVersion !== "string" ||
    data.productVersion.length > 256 ||
    !(
      data.identifierQuoteString === undefined ||
      data.identifierQuoteString === null ||
      requiredText(data.identifierQuoteString, 16)
    ) ||
    !(
      data.currentCatalog === undefined ||
      data.currentCatalog === null ||
      requiredText(data.currentCatalog, 256)
    ) ||
    !(
      data.estimatedPlanDialect === undefined ||
      data.estimatedPlanDialect === null ||
      estimatedPlanDialect(data.estimatedPlanDialect)
    ) ||
    !Array.isArray(data.tables) ||
    data.tables.length > MAX_TABLES ||
    typeof data.truncated !== "boolean" ||
    !elapsed(data.elapsedMs)
  ) {
    throw new Error("Uncorrelated or malformed database metadata from the desktop host.");
  }

  let textSize = 0;
  const tables = data.tables.map((entry) => {
    const table = object(entry);
    if (
      (table.catalog !== null && !requiredText(table.catalog, 256)) ||
      (table.schema !== null && !requiredText(table.schema, 256)) ||
      !requiredText(table.name, 512) ||
      !requiredText(table.tableType, 64) ||
      !Array.isArray(table.columns) ||
      table.columns.length > MAX_COLUMNS ||
      typeof table.columnsTruncated !== "boolean"
    ) {
      throw new Error("Malformed database table metadata from the desktop host.");
    }
    const columns = table.columns.map((entry) => {
      const column = object(entry);
      if (
        !requiredText(column.name, 512) ||
        !requiredText(column.typeName, 128) ||
        typeof column.nullable !== "boolean"
      ) {
        throw new Error("Malformed database column metadata from the desktop host.");
      }
      textSize += column.name.length + column.typeName.length;
      if (textSize > MAX_RESULT_TEXT)
        throw new Error("Database metadata exceeds the display limit.");
      return { name: column.name, typeName: column.typeName, nullable: column.nullable };
    });
    textSize += table.name.length + table.tableType.length + (table.schema?.length ?? 0);
    if (textSize > MAX_RESULT_TEXT) throw new Error("Database metadata exceeds the display limit.");
    return {
      catalog: table.catalog as string | null,
      schema: table.schema as string | null,
      name: table.name,
      tableType: table.tableType,
      columns,
      columnsTruncated: table.columnsTruncated,
    };
  });

  return {
    workspaceId: request.workspaceId,
    generation: request.generation,
    requestId: request.requestId,
    productName: data.productName,
    productVersion: data.productVersion,
    ...(data.estimatedPlanDialect !== undefined
      ? { estimatedPlanDialect: data.estimatedPlanDialect as JavaDatabasePlanDialect | null }
      : {}),
    ...(data.identifierQuoteString !== undefined
      ? { identifierQuoteString: data.identifierQuoteString as string | null }
      : {}),
    ...(data.currentCatalog !== undefined
      ? { currentCatalog: data.currentCatalog as string | null }
      : {}),
    tables,
    truncated: data.truncated,
    elapsedMs: data.elapsedMs,
  };
}

function normalizeQueryResult(value: unknown, request: Correlation): JavaDatabaseQueryResult {
  const data = object(value);
  if (
    !identityMatches(data, request) ||
    !Array.isArray(data.columns) ||
    data.columns.length > MAX_COLUMNS ||
    !Array.isArray(data.rows) ||
    data.rows.length > MAX_ROWS ||
    (data.updateCount !== null &&
      (!Number.isSafeInteger(data.updateCount) || (data.updateCount as number) < 0)) ||
    typeof data.rowsTruncated !== "boolean" ||
    !elapsed(data.elapsedMs)
  ) {
    throw new Error("Uncorrelated or malformed SQL result from the desktop host.");
  }

  let textSize = 0;
  const columns = data.columns.map((entry) => {
    const column = object(entry);
    if (!requiredText(column.name, 512) || !requiredText(column.typeName, 128)) {
      throw new Error("Malformed SQL result column from the desktop host.");
    }
    textSize += column.name.length + column.typeName.length;
    return { name: column.name, typeName: column.typeName };
  });
  const rows = data.rows.map((row) => {
    if (!Array.isArray(row) || row.length !== columns.length) {
      throw new Error("Malformed SQL result row from the desktop host.");
    }
    return row.map((cell) => {
      if (cell !== null && (typeof cell !== "string" || cell.length > MAX_CELL_TEXT)) {
        throw new Error("Malformed SQL result value from the desktop host.");
      }
      if (typeof cell === "string") textSize += cell.length;
      if (textSize > MAX_RESULT_TEXT) throw new Error("SQL results exceed the display limit.");
      return cell as string | null;
    });
  });

  return {
    workspaceId: request.workspaceId,
    generation: request.generation,
    requestId: request.requestId,
    columns,
    rows,
    updateCount: data.updateCount as number | null,
    rowsTruncated: data.rowsTruncated,
    elapsedMs: data.elapsedMs,
  };
}

function normalizeSession(value: unknown, expectedId?: string): JavaDatabaseSessionState {
  const data = object(value);
  const savepoints = data.savepoints;
  if (
    typeof data.sessionId !== "string" ||
    !/^[a-f0-9]{32}$/.test(data.sessionId) ||
    (expectedId !== undefined && data.sessionId !== expectedId) ||
    typeof data.autoCommit !== "boolean" ||
    typeof data.supportsTransactions !== "boolean" ||
    typeof data.ddlCausesCommit !== "boolean" ||
    !Number.isSafeInteger(data.statementsSinceBoundary) ||
    (data.statementsSinceBoundary as number) < 0 ||
    (data.statementsSinceBoundary as number) > 1_000_000 ||
    (savepoints !== undefined && (!validSavepoints(savepoints) || !data.supportsTransactions ||
      (data.autoCommit && savepoints.length !== 0)))
  ) {
    throw new Error("Malformed or mismatched JDBC session from the desktop host.");
  }
  return {
    sessionId: data.sessionId,
    autoCommit: data.autoCommit,
    supportsTransactions: data.supportsTransactions,
    ddlCausesCommit: data.ddlCausesCommit,
    statementsSinceBoundary: data.statementsSinceBoundary as number,
    ...(savepoints !== undefined ? { savepoints: savepoints as number[] } : {}),
  };
}

function validSavepointId(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 2_147_483_647;
}

function validSavepoints(value: unknown): value is number[] {
  return Array.isArray(value) && value.length <= JDBC_SAVEPOINT_LIMIT &&
    value.every((id, index) => validSavepointId(id) && (index === 0 || value[index - 1] < id));
}

function confirmSavepoint(
  request: JavaDatabaseTransactionRequest,
  session: JavaDatabaseSessionState,
  id: unknown,
): boolean {
  const ids = session.autoCommit ? undefined : session.savepoints;
  switch (request.action) {
    case "savepoint": return validSavepointId(id) && ids?.at(-1) === id && request.savepointId === undefined;
    case "rollback-to": return validSavepointId(id) && id === request.savepointId && ids?.at(-1) === id;
    case "release": return validSavepointId(id) && id === request.savepointId &&
      ids !== undefined && ids.every(retained => retained < id);
    default: return id === undefined;
  }
}

export class TauriJavaDatabaseAdapter implements JavaDatabasePort {
  async exportResult(
    request: JavaDatabaseResultExportRequest,
  ): Promise<JavaDatabaseResultExport | null> {
    const value = await invokeTauri("export_java_database_result", { request });
    if (value === null) return null;
    const data = object(value);
    if (
      !identityMatches(data, request) ||
      data.sourceRequestId !== request.sourceRequestId ||
      data.format !== request.format ||
      !requiredText(data.filePath, 32768) ||
      new TextEncoder().encode(data.filePath).length > 32768 ||
      /[\u0000-\u001f\u007f]/u.test(data.filePath) ||
      !/^(?:\/|[A-Za-z]:[\\/]|\\\\)/u.test(data.filePath) ||
      !data.filePath.endsWith("." + request.format) ||
      !elapsed(data.byteLength) ||
      (data.byteLength as number) > MAX_RESULT_TEXT ||
      !elapsed(data.rowCount) ||
      (data.rowCount as number) > MAX_ROWS ||
      typeof data.rowsTruncated !== "boolean" ||
      (data.rowsTruncated && !request.allowPartial) ||
      data.spreadsheetText !== (request.format === "csv" && request.spreadsheetText)
    ) {
      throw new Error("Uncorrelated or malformed SQL result export from the desktop host.");
    }
    return {
      ...request,
      filePath: data.filePath,
      byteLength: data.byteLength as number,
      rowCount: data.rowCount as number,
      rowsTruncated: data.rowsTruncated,
      spreadsheetText: data.spreadsheetText as boolean,
    };
  }

  async cancelSession(request: JavaDatabaseCancelRequest): Promise<JavaDatabaseCancelResult> {
    const data = object(await invokeTauri("cancel_java_database_session", { request }));
    if (
      !identityMatches(data, request) ||
      data.sessionId !== request.sessionId ||
      data.connectionRequestId !== request.connectionRequestId ||
      data.stopped !== true ||
      data.outcome !== "unknown"
    ) {
      throw new Error("The desktop host did not confirm that the requested JDBC worker stopped.");
    }
    return { ...request, stopped: true, outcome: "unknown" };
  }

  async connectSession(
    request: JavaDatabaseConnectionInput,
  ): Promise<JavaDatabaseSessionConnectionResult> {
    const response = await invokeTauri("connect_java_database_session", { request });
    try {
      const data = object(response);
      return { ...normalizeConnectionResult(data, request), session: normalizeSession(data.session) };
    } catch (error) {
      try {
        await this.cancelSession({ workspaceId: request.workspaceId, generation: request.generation,
          requestId: request.requestId, connectionRequestId: request.requestId });
      } catch {
        throw new Error("The database connection could not be retired after an invalid response. Check the connection before retrying.");
      }
      throw error;
    }
  }

  async inspectSession(
    request: JavaDatabaseSessionScope,
  ): Promise<JavaDatabaseSessionConnectionResult> {
    const data = object(await invokeTauri("inspect_java_database_session", { request }));
    return {
      ...normalizeConnectionResult(data, request),
      session: normalizeSession(data.session, request.sessionId),
    };
  }

  async inspectIndexes(request: JavaDatabaseIndexesRequest): Promise<JavaDatabaseIndexesResult> {
    const { table } = request;
    if (!isJavaDatabaseIndexTable(table)) throw new Error("Select an exact table from the current schema.");
    const data = object(await invokeTauri("inspect_java_database_indexes", { request }));
    const selected = object(data.table);
    if (!identityMatches(data, request) || data.sessionId !== request.sessionId ||
        selected.catalog !== table.catalog || selected.schema !== table.schema || selected.name !== table.name) {
      throw new Error("The JDBC index metadata does not match the selected table.");
    }
    return { ...request, indexes: normalizeIndexes(data.indexes), session: normalizeSession(data.session, request.sessionId) };
  }

  async inspectConstraints(
    request: JavaDatabaseSessionScope,
  ): Promise<JavaDatabaseConstraintsResult> {
    const data = object(await invokeTauri("inspect_java_database_constraints", { request }));
    if (!identityMatches(data, request) || data.sessionId !== request.sessionId) {
      throw new Error("Uncorrelated JDBC constraint metadata from the desktop host.");
    }
    return {
      ...request,
      ...normalizeConstraints(data),
      session: normalizeSession(data.session, request.sessionId),
    };
  }

  async executeSession(
    request: JavaDatabaseSessionQueryRequest,
  ): Promise<JavaDatabaseSessionQueryResult> {
    const data = object(await invokeTauri("execute_java_database_session", { request }));
    return {
      ...normalizeQueryResult(data, request),
      session: normalizeSession(data.session, request.sessionId),
    };
  }

  async explainSession(
    request: JavaDatabaseSessionQueryRequest,
  ): Promise<JavaDatabaseEstimatedPlanResult> {
    const data = object(await invokeTauri("explain_java_database_session", { request }));
    const result = normalizeQueryResult(data, request);
    if (!estimatedPlanDialect(data.planDialect) || !isEstimatedPlan(data.planDialect, result)) {
      throw new Error("The desktop host did not return a supported estimated query plan.");
    }
    return {
      ...result,
      session: normalizeSession(data.session, request.sessionId),
      planDialect: data.planDialect,
    };
  }

  async controlSession(
    request: JavaDatabaseTransactionRequest,
  ): Promise<JavaDatabaseTransactionResult> {
    const data = object(await invokeTauri("control_java_database_session", { request }));
    const expected = {
      begin: "transaction-started",
      commit: "committed",
      rollback: "rolled-back",
      "auto-commit": "auto-commit-enabled",
      status: "status",
      savepoint: "savepoint-created",
      "rollback-to": "savepoint-rolled-back",
      release: "savepoint-released",
    } as const;
    if (
      !identityMatches(data, request) ||
      data.sessionId !== request.sessionId ||
      data.outcome !== expected[request.action]
    ) {
      throw new Error("Uncorrelated JDBC transaction result from the desktop host.");
    }
    const session = normalizeSession(data.session, request.sessionId);
    if (!confirmSavepoint(request, session, data.savepointId)) {
      throw new Error("Uncorrelated JDBC savepoint result from the desktop host.");
    }
    return {
      ...request,
      session,
      outcome: expected[request.action],
      ...(validSavepointId(data.savepointId) ? { savepointId: data.savepointId } : {}),
    };
  }

  async closeSession(
    request: JavaDatabaseSessionCloseRequest,
  ): Promise<JavaDatabaseSessionCloseResult> {
    const data = object(await invokeTauri("close_java_database_session", { request }));
    if (
      !identityMatches(data, request) ||
      data.sessionId !== request.sessionId ||
      data.closed !== true ||
      typeof data.rollbackConfirmed !== "boolean"
    ) {
      throw new Error("Unconfirmed JDBC disconnect from the desktop host.");
    }
    return { ...request, closed: true, rollbackConfirmed: data.rollbackConfirmed };
  }

  async inspect(request: JavaDatabaseConnectionInput): Promise<JavaDatabaseConnectionResult> {
    return normalizeConnectionResult(
      await invokeTauri(JAVA_DATABASE_INSPECT_COMMAND, { request }),
      request,
    );
  }

  async execute(request: JavaDatabaseQuerySubmission): Promise<JavaDatabaseQueryResult> {
    return normalizeQueryResult(
      await invokeTauri(JAVA_DATABASE_EXECUTE_COMMAND, { request }),
      request,
    );
  }
}

export { normalizeConnectionResult as normalizeJavaDatabaseConnectionResult };
export { normalizeQueryResult as normalizeJavaDatabaseQueryResult };
