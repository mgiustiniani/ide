import { describe, expect, it } from "vitest";
import type {
  JavaDatabaseConnectionResult,
  JavaDatabaseForeignKey,
  JavaDatabasePrimaryKey,
  JavaDatabaseTable,
} from "@ide/contracts";
import {
  buildErDiagramModel,
  exportErDiagramSvg,
  exportErModelDdl,
} from "./erModelEngine";
import {
  compareSchemas,
  createSchemaSnapshot,
  parseSchemaSnapshotJson,
} from "./schemaDiffSync";
import {
  detectSqlDialect,
  generateAlterTableMigrationDdl,
  generateCreateTableDdl,
  reverseEngineerTableDesign,
} from "./sqlDialectDdl";
import { planStagedDataGridDml } from "./stagedDataGridDml";
import {
  buildMongoAggregationPipeline,
  parseTabularImportInput,
  planTabularImportInserts,
} from "./tabularImportAndMongoPipeline";
import {
  buildVisualSqlQuery,
  suggestJoinForTables,
} from "./visualQueryBuilder";

const usersTable: JavaDatabaseTable = {
  catalog: null,
  schema: "public",
  name: "users",
  tableType: "TABLE",
  columns: [
    { name: "id", typeName: "BIGINT", nullable: false },
    { name: "email", typeName: "VARCHAR(255)", nullable: false },
    { name: "active", typeName: "BOOLEAN", nullable: false },
  ],
  columnsTruncated: false,
};

const ordersTable: JavaDatabaseTable = {
  catalog: null,
  schema: "public",
  name: "orders",
  tableType: "TABLE",
  columns: [
    { name: "id", typeName: "BIGINT", nullable: false },
    { name: "user_id", typeName: "BIGINT", nullable: false },
    { name: "amount", typeName: "NUMERIC(12,2)", nullable: false },
    { name: "note", typeName: "TEXT", nullable: true },
  ],
  columnsTruncated: false,
};

const primaryKeys: JavaDatabasePrimaryKey[] = [
  { table: { catalog: null, schema: "public", name: "users" }, constraintName: "pk_users", columns: ["id"] },
  { table: { catalog: null, schema: "public", name: "orders" }, constraintName: "pk_orders", columns: ["id"] },
];

const foreignKeys: JavaDatabaseForeignKey[] = [
  {
    name: "fk_orders_user",
    fkTable: { catalog: null, schema: "public", name: "orders" },
    fkColumns: ["user_id"],
    pkTable: { catalog: null, schema: "public", name: "users" },
    pkColumns: ["id"],
    updateRule: "no-action",
    deleteRule: "cascade",
  },
];

describe("sqlDialectDdl & erModelEngine", () => {
  it("detects SQL dialects, generates dialect-quoted CREATE/ALTER DDL, and gates DROP COLUMN", () => {
    expect(detectSqlDialect("PostgreSQL", '"')).toBe("postgresql");
    expect(detectSqlDialect("MySQL", "`")).toBe("mysql");
    expect(detectSqlDialect("Microsoft SQL Server", "[")).toBe("sqlserver");

    const baseSpec = reverseEngineerTableDesign(ordersTable, { primaryKeys, foreignKeys }, null);
    const mysqlCreate = generateCreateTableDdl(baseSpec, "mysql");
    expect(mysqlCreate).toContain("CREATE TABLE `public`.`orders`");
    expect(mysqlCreate).toContain("PRIMARY KEY (`id`)");
    expect(mysqlCreate).toContain(
      "FOREIGN KEY (`user_id`) REFERENCES `public`.`users` (`id`) ON DELETE CASCADE",
    );

    const alteredSpec = {
      ...baseSpec,
      columns: [
        baseSpec.columns[0]!,
        { ...baseSpec.columns[1]!, name: "customer_id" },
        { ...baseSpec.columns[2]!, typeName: "NUMERIC(14,2)" },
        // drop `note` and add `currency`
        {
          id: "col-new",
          originalName: null,
          name: "currency",
          typeName: "VARCHAR(3)",
          nullable: false,
          primaryKey: false,
          unique: false,
          defaultExpression: "'EUR'",
        },
      ],
    };

    const safeAlter = generateAlterTableMigrationDdl(baseSpec, alteredSpec, "postgresql", {
      allowDropColumns: false,
    });
    expect(safeAlter.some((s) => s.includes('RENAME COLUMN "user_id" TO "customer_id"'))).toBe(true);
    expect(safeAlter.some((s) => s.includes('ALTER COLUMN "amount" TYPE NUMERIC(14,2)'))).toBe(true);
    expect(safeAlter.some((s) => s.includes("ADD COLUMN \"currency\" VARCHAR(3) NOT NULL DEFAULT 'EUR'"))).toBe(true);
    expect(safeAlter.some((s) => s.startsWith("-- Destructive DROP skipped"))).toBe(true);

    const dropAlter = generateAlterTableMigrationDdl(baseSpec, alteredSpec, "postgresql", {
      allowDropColumns: true,
    });
    expect(dropAlter.some((s) => s === 'ALTER TABLE "public"."orders" DROP COLUMN "note";')).toBe(true);
  });

  it("lays out ER diagrams topologically (PK parent before FK child) and exports SVG and DDL", () => {
    const model = buildErDiagramModel([ordersTable, usersTable], { primaryKeys, foreignKeys });
    expect(model.nodes).toHaveLength(2);
    expect(model.edges).toHaveLength(1);
    const usersNode = model.nodes.find((n) => n.table.name === "users")!;
    const ordersNode = model.nodes.find((n) => n.table.name === "orders")!;
    expect(usersNode.x).toBeLessThan(ordersNode.x);
    expect(model.edges[0]?.childCardinality).toBe("1..N");

    const svg = exportErDiagramSvg(model);
    expect(svg).toContain("<svg");
    expect(svg).toContain("public.users");
    expect(svg).toContain("public.orders");

    const fullDdl = exportErModelDdl([ordersTable, usersTable], { primaryKeys, foreignKeys }, "postgresql");
    expect(fullDdl.indexOf('CREATE TABLE "public"."users"')).toBeLessThan(
      fullDdl.indexOf('CREATE TABLE "public"."orders"'),
    );
  });
});

describe("visualQueryBuilder & stagedDataGridDml", () => {
  it("suggests FK joins and emits dialect-specific limits with bound JDBC parameters", () => {
    const join = suggestJoinForTables(usersTable, ordersTable, foreignKeys);
    expect(join).toEqual({ leftColumn: "id", rightColumn: "user_id" });

    const pgQuery = buildVisualSqlQuery(
      {
        baseTable: { catalog: null, schema: "public", name: "users" },
        distinct: true,
        joins: [
          {
            id: "j1",
            joinType: "INNER",
            targetTable: { catalog: null, schema: "public", name: "orders" },
            leftTableRef: "users",
            leftColumn: "id",
            rightColumn: "user_id",
          },
        ],
        projections: [
          { id: "p1", tableRef: "users", column: "email" },
          { id: "p2", tableRef: "orders", column: "amount", aggregate: "SUM", alias: "total_spent" },
        ],
        filters: [
          {
            id: "f1",
            conjunction: "AND",
            tableRef: "users",
            column: "active",
            operator: "=",
            parameterType: "boolean",
            value: "true",
          },
        ],
        groupBy: [{ tableRef: "users", column: "email" }],
        orderBy: [{ id: "o1", tableRef: "orders", column: "amount", direction: "DESC" }],
        limit: 25,
      },
      "postgresql",
    );

    expect(pgQuery.sql).toContain('SELECT DISTINCT "users"."email", SUM("orders"."amount") AS "total_spent"');
    expect(pgQuery.sql).toContain('INNER JOIN "public"."orders" ON "users"."id" = "orders"."user_id"');
    expect(pgQuery.sql).toContain('WHERE "users"."active" = ?');
    expect(pgQuery.sql).toContain("LIMIT 25");
    expect(pgQuery.parameters).toEqual([{ type: "boolean", value: "true" }]);

    const mssqlQuery = buildVisualSqlQuery(
      {
        baseTable: { catalog: null, schema: "dbo", name: "users" },
        distinct: false,
        joins: [],
        projections: [],
        filters: [],
        groupBy: [],
        orderBy: [],
        limit: 10,
      },
      "sqlserver",
    );
    expect(mssqlQuery.sql).toContain("SELECT TOP (10) *");
  });

  it("plans PK-anchored DELETE, UPDATE, and INSERT statements with typed JDBC parameters", () => {
    const plan = planStagedDataGridDml(
      {
        table: ordersTable,
        primaryKeyColumns: ["id"],
        originalRows: [
          ["101", "7", "49.90", "initial"],
          ["102", "8", "15.00", null],
        ],
        editedCells: {
          0: { 2: "59.95", 3: null },
        },
        deletedRowIndices: new Set([1]),
        insertedRows: [
          { draftId: "new-1", values: ["103", "7", "99.00", "express"] },
        ],
      },
      "postgresql",
    );

    expect(plan.requiresFullRowMatchWarning).toBe(false);
    expect(plan.statements.map((s) => s.kind)).toEqual(["delete", "update", "insert"]);
    expect(plan.statements[0]).toMatchObject({
      sql: 'DELETE FROM "public"."orders" WHERE "id" = ?',
      parameters: [{ type: "integer", value: "102" }],
    });
    expect(plan.statements[1]).toMatchObject({
      sql: 'UPDATE "public"."orders" SET "amount" = ?, "note" = ? WHERE "id" = ?',
      parameters: [
        { type: "decimal", value: "59.95" },
        { type: "null", value: "" },
        { type: "integer", value: "101" },
      ],
    });
    expect(plan.statements[2]?.parameters[0]).toEqual({ type: "integer", value: "103" });
  });
});

describe("schemaDiffSync & tabularImportAndMongoPipeline", () => {
  it("diffs target vs live schema snapshots and gates DROP TABLE behind includeDrops", () => {
    const makeConn = (tables: JavaDatabaseTable[]): JavaDatabaseConnectionResult => ({
      workspaceId: "ws",
      generation: 1,
      requestId: "r1",
      productName: "PostgreSQL",
      productVersion: "17.0",
      tables,
      truncated: false,
      elapsedMs: 1,
    });

    const desired = createSchemaSnapshot(
      "Target v2",
      makeConn([usersTable, ordersTable]),
      { primaryKeys, foreignKeys },
      "2026-12-30T18:00:00Z",
    );
    const roundtripped = parseSchemaSnapshotJson(JSON.stringify(desired));
    expect(roundtripped.label).toBe("Target v2");

    const legacyTable: JavaDatabaseTable = {
      catalog: null,
      schema: "public",
      name: "legacy_audit",
      tableType: "TABLE",
      columns: [{ name: "id", typeName: "INTEGER", nullable: false }],
      columnsTruncated: false,
    };
    const live = createSchemaSnapshot(
      "Live v1",
      makeConn([usersTable, legacyTable]),
      { primaryKeys: [primaryKeys[0]!], foreignKeys: [] },
    );

    const safeReport = compareSchemas(roundtripped, live, "postgresql", { includeDrops: false });
    expect(safeReport.hasDestructiveDrops).toBe(true);
    expect(safeReport.migrationStatements.some((s) => s.includes('CREATE TABLE "public"."orders"'))).toBe(true);
    expect(safeReport.migrationStatements.some((s) => s.startsWith("-- Destructive DROP skipped"))).toBe(true);

    const dropReport = compareSchemas(roundtripped, live, "postgresql", { includeDrops: true });
    expect(dropReport.migrationStatements.some((s) => s === 'DROP TABLE "public"."legacy_audit";')).toBe(true);
  });

  it("parses CSV/JSON imports into typed INSERT plans and validates MongoDB aggregation pipelines", () => {
    const csv = 'id,email,active\r\n1,"ada@acme.test",true\r\n2,"grace, ""hopper""@acme.test",false\r\n';
    const parsed = parseTabularImportInput("csv", csv);
    expect(parsed.headers).toEqual(["id", "email", "active"]);
    expect(parsed.rows).toEqual([
      ["1", "ada@acme.test", "true"],
      ["2", 'grace, "hopper"@acme.test', "false"],
    ]);

    const importPlan = planTabularImportInserts(
      parsed,
      usersTable,
      { 0: "id", 1: "email", 2: "active" },
      "postgresql",
    );
    expect(importPlan.statements).toHaveLength(2);
    expect(importPlan.statements[0]?.parameters).toEqual([
      { type: "integer", value: "1" },
      { type: "string", value: "ada@acme.test" },
      { type: "boolean", value: "true" },
    ]);

    const mongo = buildMongoAggregationPipeline("events", [
      { id: "s1", operator: "$match", enabled: true, expressionText: '{"kind": "purchase"}' },
      { id: "s2", operator: "$unwind", enabled: true, expressionText: '"$items"' },
      { id: "s3", operator: "$limit", enabled: true, expressionText: "20" },
      { id: "s4", operator: "$skip", enabled: false, expressionText: "invalid-but-disabled" },
    ]);
    expect(mongo.stages).toHaveLength(3);
    expect(mongo.mongoshQuery).toContain('db.getCollection("events").aggregate(');

    expect(() =>
      buildMongoAggregationPipeline("events", [
        { id: "bad", operator: "$match", enabled: true, expressionText: "{broken" },
      ]),
    ).toThrow(/not valid JSON/);
  });
});
