import type { JavaDatabaseEstimatedPlanResult, JavaDatabasePlanDialect } from "@ide/contracts";
import { SqlResultTable } from "./SqlResultTable";

const dialectLabels: Record<JavaDatabasePlanDialect, string> = {
  h2: "H2",
  sqlite: "SQLite",
  postgresql: "PostgreSQL",
};

/** Present the captured engine plan without interpreting its SQL or changing the result rows. */
export function SqlEstimatedPlan({ result }: { result: JavaDatabaseEstimatedPlanResult }) {
  return (
    <section aria-label="Estimated SQL plan" className="p-2">
      <h3>Estimated query plan · {dialectLabels[result.planDialect]}</h3>
      <p className="text-xs text-[var(--text-secondary)]">
        Database estimate, without ANALYZE. Planning behavior depends on the driver and database engine.
      </p>
      {result.planDialect === "sqlite" ? (
        result.rows.length > 0
          ? <SqlResultTable result={result} label="SQLite query plan steps" />
          : <p>The database returned no plan steps.</p>
      ) : (
        <pre className="whitespace-pre-wrap break-words text-xs">{result.rows.map(row => row[0]).join("\n")}</pre>
      )}
    </section>
  );
}
