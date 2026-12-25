@REQ-IDE-JAVA-DATABASE-001 @partial @desktop @native-gui @functional-requirement @e2e @java-database-native
Feature: Inspect and query JDBC databases
  Developers can use a trusted JDBC driver to inspect a schema and submit SQL explicitly.
  Credentials remain in memory, and result and schema views are bounded.

  @database-workbench-catalog
  Scenario: Connect to H2, change data explicitly, and inspect the updated schema
    Given the native Java database tool has an isolated workspace and H2 driver
    When the person connects to the empty H2 database and inspects its schema
    Then the database connection is explicit and the workspace remains unchanged
    When the person creates a table, inserts a row, refreshes the schema, and selects the row
    Then the IDE shows the updated table and returned row
    When the person replaces an acknowledged partial SQL result with another partial result
    Then exporting the replacement requires a fresh acknowledgment
    When the person closes the database IDE window
    Then the database IDE exits cleanly and the workspace remains unchanged

  Scenario: Bind typed values without changing SQL and recover from a binding error
    Given the native Java database tool has an isolated workspace and H2 driver
    When the person connects to the empty H2 database and inspects its schema
    Then the database connection is explicit and the workspace remains unchanged
    When the person creates a table, inserts a row, refreshes the schema, and selects the row
    Then the IDE shows the updated table and returned row
    When the person runs typed bound SQL queries and recovers from an incorrect parameter count
    Then the bound values are returned literally and the database console recovers
    When the person closes the database IDE window
    Then the database IDE exits cleanly and the workspace remains unchanged

  @database-workbench-catalog @database-workbench-transaction
  Scenario: Keep a transaction across panel changes and protect pending work on close and workspace switch
    Given the native Java database tool has an isolated workspace and H2 driver
    When the person connects to the empty H2 database and inspects its schema
    Then the database connection is explicit and the workspace remains unchanged
    When the person commits and rolls back on the same connection with pending work protected across panel and provider changes
    Then committed data survives reconnection and explicitly discarded data is absent
    When the person closes the database IDE window
    Then the database IDE exits cleanly and the workspace remains unchanged

  @database-workbench-catalog @database-workbench-stop
  Scenario: Stop a running query and a pending connection while preserving the SQL draft
    Given the native Java database tool has an isolated workspace and H2 driver
    When the person connects to the empty H2 database and inspects its schema
    Then the database connection is explicit and the workspace remains unchanged
    When the person stops a running JDBC query and a pending JDBC connection, then reconnects explicitly
    Then both JDBC workers stop with an unknown database outcome and the SQL draft remains reviewable
    When the person closes the database IDE window
    Then the database IDE exits cleanly and the workspace remains unchanged

  Scenario: Insert driver-quoted schema names without executing a SQL draft
    Given the native Java database tool has an isolated workspace and H2 driver
    When the person connects to the empty H2 database and inspects its schema
    Then the database connection is explicit and the workspace remains unchanged
    When the person composes and runs a quoted SQL query using schema suggestions
    Then schema insertion preserves explicit execution and the quoted query returns the expected row
    When the person closes the database IDE window
    Then the database IDE exits cleanly and the workspace remains unchanged

  @native-java-database-indexes
  Scenario Outline: Inspect ordered JDBC index columns without submitting the SQL draft
    Given the native Java database tool has an isolated workspace and <driver>
    When the person connects to <database> database and inspects its schema
    And the person inspects indexes on a selected table during a manual transaction
    Then index inspection preserves the SQL draft, captured result and pending work
    When the person closes the database IDE window
    Then the database IDE exits cleanly and the workspace remains unchanged

    Examples:
      | driver                 | database               |
      | H2 driver              | the empty H2           |
      | SQLite JDBC driver     | the empty SQLite       |
      | PostgreSQL JDBC driver | a dedicated PostgreSQL |

  @native-java-database-plans
  Scenario: Inspect estimated plans without applying a planned write and preserve JDBC transaction control
    Given the native Java database tool has an isolated workspace and H2 driver
    When the person connects to the empty H2 database and inspects its schema
    Then the database connection is explicit and the workspace remains unchanged
    When the person estimates bound SQL plans and refuses execution forms on the same JDBC transaction
    Then estimated plans preserve data and bindings, export the captured plan, and retain transaction control
    When the person closes the database IDE window
    Then the database IDE exits cleanly and the workspace remains unchanged

  @native-java-sqlite-plans
  Scenario: Inspect and export SQLite plans without applying a planned write
    Given the native Java database tool has an isolated workspace and SQLite JDBC driver
    When the person connects to the empty SQLite database and inspects its schema
    Then the database connection is explicit and the workspace remains unchanged
    When the person estimates bound SQL plans and refuses execution forms on the same JDBC transaction
    Then estimated plans preserve data and bindings, export the captured plan, and retain transaction control
    When the person closes the database IDE window
    Then the database IDE exits cleanly and the workspace remains unchanged

  @native-java-postgresql-plans
  Scenario: Estimate PostgreSQL plans and recover from a planner error inside a transaction
    Given the native Java database tool has an isolated workspace and PostgreSQL JDBC driver
    When the person connects to a dedicated PostgreSQL database and inspects its schema
    Then the database connection is explicit and the workspace remains unchanged
    When the person estimates bound SQL plans and refuses execution forms on the same JDBC transaction
    Then estimated plans preserve data and bindings, export the captured plan, and retain transaction control
    And a PostgreSQL planner error leaves the earlier pending work usable
    When the person closes the database IDE window
    Then the database IDE exits cleanly and the workspace remains unchanged

  @native-java-database-savepoints
  Scenario Outline: Keep earlier JDBC work after rolling back to a savepoint
    Given the native Java database tool has an isolated workspace and <driver>
    When the person connects to the empty <engine> database and inspects its schema
    Then the database connection is explicit and the workspace remains unchanged
    When the person creates nested savepoints, partially rolls back and commits the retained changes
    Then savepoints protect the workspace and only explicitly committed changes survive reconnection
    When the person closes the database IDE window
    Then the database IDE exits cleanly and the workspace remains unchanged

    Examples:
      | driver             | engine |
      | H2 driver          | H2     |
      | SQLite JDBC driver | SQLite |
