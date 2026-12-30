import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type {
  JavaDatabaseSessionState,
  JavaDatabaseTable,
} from "@ide/contracts";
import type { JavaDatabasePort } from "@ide/web-core/ports";
import { JavaDatabaseFeature } from "./JavaDatabaseFeature";

const tables: JavaDatabaseTable[] = [
  {
    catalog: null,
    schema: "public",
    name: "users",
    tableType: "TABLE",
    columns: [
      { name: "id", typeName: "BIGINT", nullable: false },
      { name: "email", typeName: "VARCHAR(255)", nullable: false },
    ],
    columnsTruncated: false,
  },
  {
    catalog: null,
    schema: "public",
    name: "orders",
    tableType: "TABLE",
    columns: [
      { name: "id", typeName: "BIGINT", nullable: false },
      { name: "user_id", typeName: "BIGINT", nullable: false },
      { name: "total", typeName: "NUMERIC(12,2)", nullable: false },
    ],
    columnsTruncated: false,
  },
];

function createNavicatMockPort() {
  const session: JavaDatabaseSessionState = {
    sessionId: "f".repeat(32),
    autoCommit: true,
    supportsTransactions: true,
    ddlCausesCommit: false,
    statementsSinceBoundary: 0,
  };

  const executeSession = vi.fn<NonNullable<JavaDatabasePort["executeSession"]>>(async (req) => {
    if (/^\s*SELECT\b/i.test(req.sql)) {
      return {
        ...req,
        columns: [
          { name: "id", typeName: "BIGINT" },
          { name: "email", typeName: "VARCHAR(255)" },
        ],
        rows: [["1", "ada@acme.test"]],
        updateCount: null,
        rowsTruncated: false,
        elapsedMs: 2,
        session,
      };
    }
    return {
      ...req,
      columns: [],
      rows: [],
      updateCount: 1,
      rowsTruncated: false,
      elapsedMs: 1,
      session,
    };
  });

  const inspectConstraints = vi.fn<NonNullable<JavaDatabasePort["inspectConstraints"]>>(
    async (req) => ({
      ...req,
      primaryKeys: [
        { table: { catalog: null, schema: "public", name: "users" }, constraintName: "pk_users", columns: ["id"] },
        { table: { catalog: null, schema: "public", name: "orders" }, constraintName: "pk_orders", columns: ["id"] },
      ],
      foreignKeys: [
        {
          name: "fk_orders_user",
          fkTable: { catalog: null, schema: "public", name: "orders" },
          fkColumns: ["user_id"],
          pkTable: { catalog: null, schema: "public", name: "users" },
          pkColumns: ["id"],
          updateRule: "no-action",
          deleteRule: "cascade",
        },
      ],
      truncated: false,
      session,
    }),
  );

  const port: JavaDatabasePort = {
    inspect: vi.fn(),
    execute: vi.fn(),
    connectSession: vi.fn(async (req) => ({
      workspaceId: req.workspaceId,
      generation: req.generation,
      requestId: req.requestId,
      productName: "PostgreSQL",
      productVersion: "17.2",
      identifierQuoteString: '"',
      tables,
      truncated: false,
      elapsedMs: 3,
      session,
    })),
    inspectSession: vi.fn(async (req) => ({
      ...req,
      productName: "PostgreSQL",
      productVersion: "17.2",
      identifierQuoteString: '"',
      tables,
      truncated: false,
      elapsedMs: 2,
      session,
    })),
    inspectConstraints,
    executeSession,
    controlSession: vi.fn(async (req) => ({
      ...req,
      session,
      outcome: "status" as const,
    })),
    closeSession: vi.fn(async (req) => ({
      ...req,
      closed: true,
      rollbackConfirmed: false,
    })),
  };

  return { port, executeSession, inspectConstraints };
}

describe("Navicat relational workbench views", () => {
  it("supports ER modeling & approved DDL designer, Visual Query Builder, Data Grid staged DML, and CSV Import Wizard", async () => {
    const { port, executeSession, inspectConstraints } = createNavicatMockPort();
    render(
      <JavaDatabaseFeature
        port={port}
        workspaceId="ws-navicat"
        generation={1}
        jdkHome="/jdk"
      />,
    );

    fireEvent.change(screen.getByLabelText("JDBC driver JAR"), {
      target: { value: "drivers/postgresql.jar" },
    });
    fireEvent.change(screen.getByLabelText("JDBC URL"), {
      target: { value: "jdbc:postgresql://localhost:5432/app" },
    });
    fireEvent.click(screen.getByLabelText("Trust JDBC driver and database operations"));
    fireEvent.click(screen.getByRole("button", { name: "Connect and inspect schema" }));
    await screen.findByText("PostgreSQL 17.2");

    // 1. Inspect PK / FK relationships from Schema Browser
    fireEvent.click(screen.getByRole("button", { name: "Inspect PK / FK" }));
    await waitFor(() => expect(inspectConstraints).toHaveBeenCalledOnce());
    await screen.findByText(/2 PK\(s\) · 1 FK\(s\)/);

    // 2. ER Model & Visual Table Designer with explicit DDL approval gate
    fireEvent.click(screen.getByRole("button", { name: "ER Model & Designer" }));
    expect(screen.getByRole("img", { name: "Entity-relationship diagram" })).toBeInTheDocument();
    expect(screen.getByText(/2 entities · 1 relationships/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Designed table name"), {
      target: { value: "invoices" },
    });
    const approveDdlBtn = screen.getByRole("button", { name: "Approve & Execute DDL" });
    expect(approveDdlBtn).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Approve executing table designer DDL migration"));
    expect(approveDdlBtn).not.toBeDisabled();
    fireEvent.click(approveDdlBtn);
    await waitFor(() =>
      expect(executeSession).toHaveBeenCalledWith(
        expect.objectContaining({
          sql: expect.stringContaining('CREATE TABLE "invoices"'),
        }),
      ),
    );

    // 3. Visual Query Builder with auto-suggested FK INNER JOIN and bound WHERE parameter
    fireEvent.click(screen.getByRole("button", { name: "Visual Query Builder" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add Join" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add Filter" }));
    fireEvent.change(screen.getByLabelText("Filter 1 value"), {
      target: { value: "ada@acme.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Run Visual Query" }));
    await waitFor(() =>
      expect(executeSession).toHaveBeenCalledWith(
        expect.objectContaining({
          sql: expect.stringContaining('INNER JOIN "public"."orders" ON "users"."id" = "orders"."user_id"'),
          parameters: [{ type: "string", value: "ada@acme.test" }],
        }),
      ),
    );

    // 4. Interactive Data Grid Editor with staged parameterized UPDATE + INSERT and explicit approval
    fireEvent.click(screen.getByRole("button", { name: "Data Grid Editor" }));
    fireEvent.click(screen.getByRole("button", { name: "Load Table Rows" }));
    const emailInput = await screen.findByLabelText("Row 1 email");
    fireEvent.change(emailInput, { target: { value: "ada.lovelace@acme.test" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Insert Row" }));
    fireEvent.change(screen.getByLabelText("New row 1 id"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("New row 1 email"), {
      target: { value: "grace@acme.test" },
    });

    const applyGridBtn = screen.getByRole("button", { name: "Approve & Apply Staged Changes" });
    expect(applyGridBtn).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Approve applying staged DML changes"));
    fireEvent.click(applyGridBtn);

    await waitFor(() =>
      expect(executeSession).toHaveBeenCalledWith(
        expect.objectContaining({
          sql: 'UPDATE "public"."users" SET "email" = ? WHERE "id" = ?',
          parameters: [
            { type: "string", value: "ada.lovelace@acme.test" },
            { type: "integer", value: "1" },
          ],
        }),
      ),
    );
    expect(executeSession).toHaveBeenCalledWith(
      expect.objectContaining({
        sql: 'INSERT INTO "public"."users" ("id", "email") VALUES (?, ?)',
        parameters: [
          { type: "integer", value: "2" },
          { type: "string", value: "grace@acme.test" },
        ],
      }),
    );

    // 5. Schema Sync Snapshot & CSV Import Wizard
    fireEvent.click(screen.getByRole("button", { name: "Schema Sync & Import" }));
    fireEvent.click(screen.getByRole("button", { name: "Capture Live Schema as Target" }));
    await screen.findByText(/Schemas match \(0 differences\)/);

    fireEvent.change(screen.getByLabelText("Import source records"), {
      target: { value: 'id,email\n10,"linus@acme.test"' },
    });
    fireEvent.click(screen.getByRole("button", { name: "Parse & Map Columns" }));
    const importBtn = await screen.findByRole("button", { name: "Approve & Import Rows" });
    expect(importBtn).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Approve importing staged rows"));
    fireEvent.click(importBtn);
    await waitFor(() =>
      expect(executeSession).toHaveBeenCalledWith(
        expect.objectContaining({
          sql: 'INSERT INTO "public"."users" ("id", "email") VALUES (?, ?)',
          parameters: [
            { type: "integer", value: "10" },
            { type: "string", value: "linus@acme.test" },
          ],
        }),
      ),
    );
  });
});
