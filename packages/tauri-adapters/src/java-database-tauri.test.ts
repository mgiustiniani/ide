import { invoke } from "@tauri-apps/api/core";
import type { JavaDatabaseConnectionInput } from "@ide/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  JAVA_DATABASE_EXECUTE_COMMAND,
  JAVA_DATABASE_INSPECT_COMMAND,
  TauriJavaDatabaseAdapter,
} from "./java-database-tauri";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const request: JavaDatabaseConnectionInput = {
  workspaceId: "workspace-one",
  generation: 3,
  requestId: "database-1",
  jdkHome: "/jdk",
  driverJarPath: "drivers/h2.jar",
  jdbcUrl: "jdbc:h2:mem:ide",
  username: "sa",
  password: "secret",
};

describe("Tauri JDBC database adapter", () => {
  beforeEach(() => vi.mocked(invoke).mockReset());

  it("validates correlated schema metadata", async () => {
    const result = {
      workspaceId: request.workspaceId,
      generation: request.generation,
      requestId: request.requestId,
      productName: "H2",
      productVersion: "2.4.240",
      tables: [
        {
          catalog: "IDE",
          schema: "PUBLIC",
          name: "GREETING",
          tableType: "TABLE",
          columns: [{ name: "NAME", typeName: "CHARACTER VARYING", nullable: false }],
          columnsTruncated: false,
        },
      ],
      truncated: false,
      elapsedMs: 4,
    };
    vi.mocked(invoke).mockResolvedValue(result);

    await expect(new TauriJavaDatabaseAdapter().inspect(request)).resolves.toEqual(result);
    expect(invoke).toHaveBeenCalledWith(JAVA_DATABASE_INSPECT_COMMAND, { request });
  });

  it("validates bounded SQL results and rejects stale or malformed data", async () => {
    const sqlRequest = { ...request, requestId: "sql-1", sql: "select name from greeting" };
    const result = {
      workspaceId: request.workspaceId,
      generation: request.generation,
      requestId: sqlRequest.requestId,
      columns: [{ name: "NAME", typeName: "CHARACTER VARYING" }],
      rows: [["Ada"]],
      updateCount: null,
      rowsTruncated: false,
      elapsedMs: 3,
    };
    vi.mocked(invoke).mockResolvedValue(result);

    await expect(new TauriJavaDatabaseAdapter().execute(sqlRequest)).resolves.toEqual(result);
    expect(invoke).toHaveBeenCalledWith(JAVA_DATABASE_EXECUTE_COMMAND, { request: sqlRequest });

    vi.mocked(invoke).mockResolvedValueOnce({ ...result, generation: request.generation + 1 });
    await expect(new TauriJavaDatabaseAdapter().execute(sqlRequest)).rejects.toThrow(
      "Uncorrelated or malformed SQL result",
    );
    vi.mocked(invoke).mockResolvedValueOnce({ ...result, rows: [["Ada", "extra"]] });
    await expect(new TauriJavaDatabaseAdapter().execute(sqlRequest)).rejects.toThrow(
      "Malformed SQL result row",
    );
  });
});

it("forwards bound values and prepared mode without interpolation or numeric conversion", async () => {
  const sqlRequest = {
    ...request,
    sql: "SELECT CAST(? AS BIGINT)",
    parameters: [{ type: "integer" as const, value: "9223372036854775807" }],
  };
  vi.mocked(invoke).mockResolvedValue({
    ...request,
    columns: [{ name: "EXACT_ID", typeName: "BIGINT" }],
    rows: [["9223372036854775807"]],
    updateCount: null,
    rowsTruncated: false,
    elapsedMs: 1,
  });
  const adapter = new TauriJavaDatabaseAdapter();
  await adapter.execute(sqlRequest);
  expect(invoke).toHaveBeenLastCalledWith(JAVA_DATABASE_EXECUTE_COMMAND, { request: sqlRequest });
  const empty = { ...request, sql: "SELECT 1", parameters: [] };
  await adapter.execute(empty);
  expect(invoke).toHaveBeenLastCalledWith(JAVA_DATABASE_EXECUTE_COMMAND, { request: empty });
});

it("correlates persistent session ownership and requires the requested transaction outcome", async () => {
  const adapter = new TauriJavaDatabaseAdapter();
  const session = {
    sessionId: "a".repeat(32),
    autoCommit: false,
    supportsTransactions: true,
    ddlCausesCommit: true,
    statementsSinceBoundary: 0,
  };
  const scope = {
    workspaceId: request.workspaceId,
    generation: request.generation,
    requestId: "commit-1",
    sessionId: session.sessionId,
  };
  vi.mocked(invoke).mockResolvedValueOnce({ ...scope, session, outcome: "committed" });
  await expect(adapter.controlSession({ ...scope, action: "commit" })).resolves.toMatchObject({
    outcome: "committed",
    session,
  });
  expect(invoke).toHaveBeenLastCalledWith("control_java_database_session", {
    request: { ...scope, action: "commit" },
  });
  vi.mocked(invoke).mockResolvedValueOnce({ ...scope, session, outcome: "rolled-back" });
  await expect(adapter.controlSession({ ...scope, action: "commit" })).rejects.toThrow(
    "Uncorrelated",
  );
  vi.mocked(invoke).mockResolvedValueOnce({
    ...scope,
    session: { ...session, sessionId: "b".repeat(32) },
    outcome: "committed",
  });
  await expect(adapter.controlSession({ ...scope, action: "commit" })).rejects.toThrow(
    "mismatched JDBC session",
  );
  vi.mocked(invoke).mockResolvedValueOnce({ ...scope, closed: true });
  await expect(adapter.closeSession({ ...scope, allowRollback: true })).rejects.toThrow(
    "Unconfirmed JDBC disconnect",
  );
  vi.mocked(invoke).mockResolvedValueOnce({ ...scope, closed: true, rollbackConfirmed: true });
  await expect(adapter.closeSession({ ...scope, allowRollback: true })).resolves.toMatchObject({
    closed: true,
    rollbackConfirmed: true,
  });
});

it("correlates the savepoint outcome and rejects a different or malformed savepoint stack", async () => {
  const adapter = new TauriJavaDatabaseAdapter();
  const scope = {
    workspaceId: request.workspaceId, generation: request.generation, requestId: "rollback-to-1",
    sessionId: "a".repeat(32),
  };
  const session = {
    autoCommit: false, supportsTransactions: true, ddlCausesCommit: true, statementsSinceBoundary: 4,
    sessionId: scope.sessionId, savepoints: [1, 3],
  };
  const command = { ...scope, action: "rollback-to" as const, savepointId: 3 };
  const result = { ...scope, savepointId: 3, outcome: "savepoint-rolled-back", session };
  vi.mocked(invoke).mockResolvedValueOnce(result);
  await expect(adapter.controlSession(command)).resolves.toEqual({ ...command, session, outcome: "savepoint-rolled-back" });
  vi.mocked(invoke).mockResolvedValueOnce({ ...result, savepointId: 1 });
  await expect(adapter.controlSession(command)).rejects.toThrow("Uncorrelated JDBC savepoint");
  vi.mocked(invoke).mockResolvedValueOnce({ ...result, session: { ...session, savepoints: [3, 3] } });
  await expect(adapter.controlSession(command)).rejects.toThrow("Malformed or mismatched JDBC session");
  vi.mocked(invoke).mockResolvedValueOnce({ ...result, session: { ...session, savepoints: [1, 3, 4] } });
  await expect(adapter.controlSession(command)).rejects.toThrow("Uncorrelated JDBC savepoint");
});

describe("unusable connection responses", () => {
  beforeEach(() => vi.mocked(invoke).mockReset());
  afterEach(() => vi.mocked(invoke).mockReset());

  it("leaves a valid session open", async () => {
    const session = { sessionId: "a".repeat(32), autoCommit: true, supportsTransactions: true,
      ddlCausesCommit: false, statementsSinceBoundary: 0 };
    vi.mocked(invoke).mockResolvedValueOnce({ workspaceId: request.workspaceId, generation: request.generation,
      requestId: request.requestId, productName: "H2", productVersion: "2", tables: [],
      truncated: false, elapsedMs: 1, session });
    await expect(new TauriJavaDatabaseAdapter().connectSession(request)).resolves.toMatchObject({ session });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("does not claim cleanup after the host rejects startup", async () => {
    vi.mocked(invoke).mockRejectedValueOnce(new Error("startup unavailable"));
    await expect(new TauriJavaDatabaseAdapter().connectSession(request)).rejects.toThrow("startup unavailable");
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("stops the owned opening when the desktop returns unusable session metadata", async () => {
    const stop = { workspaceId: request.workspaceId, generation: request.generation,
      requestId: request.requestId, connectionRequestId: request.requestId };
    vi.mocked(invoke).mockResolvedValueOnce({ workspaceId: "another-workspace", session: { sessionId: "b".repeat(32) } })
      .mockResolvedValueOnce({ ...stop, stopped: true, outcome: "unknown" });
    await expect(new TauriJavaDatabaseAdapter().connectSession(request)).rejects.toThrow("Uncorrelated");
    expect(invoke).toHaveBeenLastCalledWith("cancel_java_database_session", { request: stop });
    const sent = vi.mocked(invoke).mock.lastCall?.[1] as { request: object };
    expect(sent.request).not.toHaveProperty("password");
    expect(sent.request).not.toHaveProperty("sessionId");
  });

  it("also stops the opening when only the returned session state is invalid", async () => {
    const stop = { workspaceId: request.workspaceId, generation: request.generation,
      requestId: request.requestId, connectionRequestId: request.requestId };
    vi.mocked(invoke).mockResolvedValueOnce({ workspaceId: request.workspaceId, generation: request.generation,
      requestId: request.requestId, productName: "H2", productVersion: "2", tables: [],
      truncated: false, elapsedMs: 1, session: { sessionId: "bad" } })
      .mockResolvedValueOnce({ ...stop, stopped: true, outcome: "unknown" });
    await expect(new TauriJavaDatabaseAdapter().connectSession(request)).rejects.toThrow();
    expect(invoke).toHaveBeenLastCalledWith("cancel_java_database_session", { request: stop });
  });

  it("reports when cleanup of an unusable session response is not confirmed", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("unavailable"));
    await expect(new TauriJavaDatabaseAdapter().connectSession(request)).rejects.toThrow(
      "The database connection could not be retired",
    );
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("does not accept an uncorrelated cleanup confirmation", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(null).mockResolvedValueOnce({ stopped: true, outcome: "unknown" });
    await expect(new TauriJavaDatabaseAdapter().connectSession(request)).rejects.toThrow(
      "The database connection could not be retired",
    );
  });
});

it("accepts only a correlated stop confirmation with an unknown database outcome", async () => {
  const adapter = new TauriJavaDatabaseAdapter();
  const cancellation = {
    workspaceId: request.workspaceId,
    generation: request.generation,
    requestId: "stop-1",
    connectionRequestId: "connect-1",
  };
  vi.mocked(invoke).mockResolvedValueOnce({ ...cancellation, stopped: true, outcome: "unknown" });
  await expect(adapter.cancelSession(cancellation)).resolves.toEqual({
    ...cancellation,
    stopped: true,
    outcome: "unknown",
  });
  expect(invoke).toHaveBeenLastCalledWith("cancel_java_database_session", {
    request: cancellation,
  });
  for (const changed of [
    { connectionRequestId: "another-connect" },
    { stopped: false },
    { outcome: "rolled-back" },
    { sessionId: "b".repeat(32) },
  ]) {
    vi.mocked(invoke).mockResolvedValueOnce({
      ...cancellation,
      stopped: true,
      outcome: "unknown",
      ...changed,
    });
    await expect(adapter.cancelSession(cancellation)).rejects.toThrow("did not confirm");
  }
});

it("preserves driver quoting and current catalog while accepting older metadata without guessing", async () => {
  const base = {
    workspaceId: request.workspaceId,
    generation: request.generation,
    requestId: request.requestId,
    productName: "H2",
    productVersion: "2",
    tables: [],
    truncated: false,
    elapsedMs: 0,
  };
  vi.mocked(invoke).mockResolvedValueOnce({
    ...base,
    identifierQuoteString: '"',
    currentCatalog: "IDE",
  });
  expect(await new TauriJavaDatabaseAdapter().inspect(request)).toMatchObject({
    identifierQuoteString: '"',
    currentCatalog: "IDE",
  });
  vi.mocked(invoke).mockResolvedValueOnce(base);
  expect(
    (await new TauriJavaDatabaseAdapter().inspect(request)).identifierQuoteString,
  ).toBeUndefined();
});
it.each([
  { identifierQuoteString: 7 },
  { identifierQuoteString: "x".repeat(17) },
  { currentCatalog: "" },
  { currentCatalog: 7 },
])("refuses malformed optional identifier metadata", async (fields) => {
  vi.mocked(invoke).mockResolvedValueOnce({
    workspaceId: request.workspaceId,
    generation: request.generation,
    requestId: request.requestId,
    productName: "H2",
    productVersion: "2",
    tables: [],
    truncated: false,
    elapsedMs: 0,
    ...fields,
  });
  await expect(new TauriJavaDatabaseAdapter().inspect(request)).rejects.toThrow(
    "malformed database metadata",
  );
});

describe("captured SQL result export boundary", () => {
  const exportRequest = {
    workspaceId: "ws",
    generation: 2,
    requestId: "export",
    sourceRequestId: "query",
    format: "csv" as const,
    spreadsheetText: true,
    allowPartial: false,
  };
  const exported = {
    ...exportRequest,
    filePath: "/tmp/résultat.csv",
    byteLength: 100,
    rowCount: 2,
    rowsTruncated: false,
  };
  beforeEach(() => vi.mocked(invoke).mockReset());
  it("sends only result identity and export options, and distinguishes cancellation", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(exported).mockResolvedValueOnce(null);
    const adapter = new TauriJavaDatabaseAdapter();
    await expect(adapter.exportResult(exportRequest)).resolves.toEqual(exported);
    expect(invoke).toHaveBeenCalledWith("export_java_database_result", { request: exportRequest });
    await expect(adapter.exportResult(exportRequest)).resolves.toBeNull();
  });
  it.each([
    { workspaceId: "other" },
    { generation: 3 },
    { requestId: "stale" },
    { sourceRequestId: "stale" },
    { format: "json" },
    { filePath: "relative.csv" },
    { filePath: "/tmp/wrong.json" },
    { filePath: "/tmp/control\n.csv" },
    { byteLength: 2 * 1024 * 1024 + 1 },
    { rowCount: 201 },
    { rowCount: 1.5 },
    { rowsTruncated: true },
    { spreadsheetText: false },
  ])("refuses mismatched or malformed export response %o", async (patch) => {
    vi.mocked(invoke).mockResolvedValue({ ...exported, ...patch });
    await expect(new TauriJavaDatabaseAdapter().exportResult(exportRequest)).rejects.toThrow(
      /SQL result export/,
    );
  });
});

describe("JDBC index metadata", () => {
  const inspection = {
    workspaceId: "one", generation: 2, requestId: "indices", sessionId: "a".repeat(32),
    table: { catalog: null, schema: "PUBLIC", name: "Job_%" },
  };
  const compound = {
    name: "by_route", qualifier: null, unique: true, filter: null,
    columns: [{ name: "route", direction: "descending" }, { name: "priority", direction: "ascending" }],
  };
  const result = {
    ...inspection, indexes: [compound],
    session: { sessionId: inspection.sessionId, autoCommit: false, supportsTransactions: true,
      ddlCausesCommit: true, statementsSinceBoundary: 1 },
  };

  it("retains compound index order and uses the selected JDBC session and table", async () => {
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue(result);
    await expect(new TauriJavaDatabaseAdapter().inspectIndexes(inspection)).resolves.toEqual(result);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("inspect_java_database_indexes", { request: inspection });
  });

  it.each([
    { table: { ...inspection.table, schema: "OTHER" } },
    { requestId: "retired" },
    { indexes: [compound, compound] },
    { indexes: [{ ...compound, columns: [{ name: "route", direction: "random" }] }] },
    { session: { ...result.session, sessionId: "b".repeat(32) } },
  ])("rejects foreign or malformed index metadata %o", async change => {
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue({ ...result, ...change });
    await expect(new TauriJavaDatabaseAdapter().inspectIndexes(inspection)).rejects.toThrow();
  });
});

describe("JDBC PK/FK constraint metadata and extended multi-format export", () => {
  const scope = {
    workspaceId: "one",
    generation: 2,
    requestId: "constraints-1",
    sessionId: "a".repeat(32),
  };
  const session = {
    sessionId: scope.sessionId,
    autoCommit: true,
    supportsTransactions: true,
    ddlCausesCommit: false,
    statementsSinceBoundary: 0,
  };
  const validConstraints = {
    ...scope,
    primaryKeys: [
      {
        table: { catalog: null, schema: "PUBLIC", name: "USERS" },
        constraintName: "PK_USERS",
        columns: ["ID"],
      },
    ],
    foreignKeys: [
      {
        name: "FK_ORDERS_USER",
        fkTable: { catalog: null, schema: "PUBLIC", name: "ORDERS" },
        fkColumns: ["USER_ID"],
        pkTable: { catalog: null, schema: "PUBLIC", name: "USERS" },
        pkColumns: ["ID"],
        updateRule: "no-action" as const,
        deleteRule: "cascade" as const,
      },
    ],
    truncated: false,
    session,
  };

  it("correlates PK/FK constraint metadata and rejects mismatched column arity", async () => {
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValueOnce(validConstraints);
    const adapter = new TauriJavaDatabaseAdapter();
    await expect(adapter.inspectConstraints(scope)).resolves.toEqual(validConstraints);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("inspect_java_database_constraints", {
      request: scope,
    });

    vi.mocked(invoke).mockResolvedValueOnce({
      ...validConstraints,
      foreignKeys: [
        { ...validConstraints.foreignKeys[0]!, fkColumns: ["A", "B"], pkColumns: ["ID"] },
      ],
    });
    await expect(adapter.inspectConstraints(scope)).rejects.toThrow(/Invalid JDBC constraint/);
  });

  it.each(["xml", "sql", "tsv"] as const)(
    "accepts correlated %s result export files",
    async (format) => {
      vi.mocked(invoke).mockReset();
      const req = {
        workspaceId: "ws",
        generation: 2,
        requestId: `exp-${format}`,
        sourceRequestId: "q-1",
        format,
        spreadsheetText: false,
        allowPartial: false,
      };
      const resp = {
        ...req,
        filePath: `/tmp/out.${format}`,
        byteLength: 128,
        rowCount: 2,
        rowsTruncated: false,
      };
      vi.mocked(invoke).mockResolvedValueOnce(resp);
      await expect(new TauriJavaDatabaseAdapter().exportResult(req)).resolves.toEqual(resp);
    },
  );
});

describe("estimated JDBC plan boundary", () => {
  const scope = {
    workspaceId: "one",
    generation: 2,
    requestId: "plan",
    sessionId: "a".repeat(32),
    sql: "SELECT name FROM notes WHERE id=?",
    parameters: [{ type: "integer" as const, value: "9007199254740993" }],
  };
  const result = () => ({
    ...scope,
    planDialect: "h2",
    session: {
      sessionId: scope.sessionId,
      autoCommit: false,
      supportsTransactions: true,
      ddlCausesCommit: true,
      statementsSinceBoundary: 1,
    },
    columns: [{ name: "PLAN", typeName: "CHARACTER VARYING" }],
    rows: [["SELECT ..."]],
    updateCount: null,
    rowsTruncated: false,
    elapsedMs: 2,
  });
  it("uses the dedicated command and preserves the attested plan and session", async () => {
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue(result());
    const value = await new TauriJavaDatabaseAdapter().explainSession(scope);
    expect(invoke).toHaveBeenCalledWith("explain_java_database_session", { request: scope });
    expect(value.planDialect).toBe("h2");
    expect(value.session.sessionId).toBe(scope.sessionId);
  });
  it("retains SQLite plan steps and refuses an ordinary result labeled as a plan", async () => {
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValueOnce({
      ...result(),
      planDialect: "sqlite",
      columns: ["id", "parent", "notused", "detail"].map(name => ({ name, typeName: "TEXT" })),
      rows: [["2", "0", "32", "SEARCH notes USING INTEGER PRIMARY KEY (rowid=?)"]],
    }).mockResolvedValueOnce({ ...result(), planDialect: "sqlite" });
    const adapter = new TauriJavaDatabaseAdapter();
    await expect(adapter.explainSession(scope)).resolves.toMatchObject({
      planDialect: "sqlite",
      rows: [["2", "0", "32", expect.stringContaining("SEARCH notes")]],
    });
    await expect(adapter.explainSession(scope)).rejects.toThrow("supported estimated query plan");
  });
  it.each([
    { planDialect: undefined },
    { planDialect: "oracle" },
    { planDialect: "postgresql" },
    { updateCount: 1 },
    { session: { ...result().session, sessionId: "b".repeat(32) } },
    { requestId: "old" },
    { rows: [[null]] },
    { columns: [] },
  ])("refuses unconfirmed, mismatched or malformed plans %o", async (change) => {
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue({ ...result(), ...change });
    await expect(new TauriJavaDatabaseAdapter().explainSession(scope)).rejects.toThrow();
  });
  it("preserves PostgreSQL plan lines and requires at least one non-null line", async () => {
    const plan = {
      ...result(),
      planDialect: "postgresql",
      columns: [{ name: "QUERY PLAN", typeName: "text" }],
      rows: [["Delete on notes"], ["  -> Index Scan using notes_pkey"]],
    };
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValueOnce(plan)
      .mockResolvedValueOnce({ ...plan, rows: [] })
      .mockResolvedValueOnce({ ...plan, rows: [[null]] });
    const adapter = new TauriJavaDatabaseAdapter();
    await expect(adapter.explainSession(scope)).resolves.toMatchObject({ rows: plan.rows, planDialect: "postgresql" });
    await expect(adapter.explainSession(scope)).rejects.toThrow("supported estimated query plan");
    await expect(adapter.explainSession(scope)).rejects.toThrow("supported estimated query plan");
  });
  it("does not accept an unknown plan dialect in metadata", async () => {
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue({
      ...scope,
      productName: "H2",
      productVersion: "2.4.240",
      estimatedPlanDialect: "guessed",
      tables: [],
      truncated: false,
      elapsedMs: 1,
      session: result().session,
    });
    await expect(new TauriJavaDatabaseAdapter().inspectSession(scope)).rejects.toThrow();
  });
});
