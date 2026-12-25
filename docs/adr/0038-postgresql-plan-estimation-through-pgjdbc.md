# ADR 0038 — PostgreSQL Plan Estimation Through PgJDBC

**Status:** Accepted.

**Context:** A developer needs to inspect a PostgreSQL plan without running the statement. PostgreSQL has quoted strings and comments that can contain semicolons. A planning error can also abort an active transaction and prevent the developer from using pending work on that connection.

**Decision:** Keep PostgreSQL plan admission in the JDBC worker. Reuse the installed driver's statement parser in its live SQL string mode and require the extended query protocol for the prepared estimate. The worker supplies the EXPLAIN options and binds values separately. In manual mode, isolate the estimate with a private savepoint and restore that savepoint before returning. Refuse when the driver interface or the session cannot provide these guarantees.

**Consequences:** Each estimate sees pending work on the selected connection and preserves the user's transaction and savepoint handles when restoration succeeds. The planner and its server-side extensions still run. The adapter depends on a compatible PgJDBC parser interface. Planning remains unavailable in simple query mode. Keep SQL analysis and schema-aware source refactoring with their designated providers. [Database Workbench runtime](../runtime-reference.md)
