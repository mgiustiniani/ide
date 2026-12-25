import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;

/** Detects supported estimated-plan dialects and admits H2 and SQLite statements. */
final class IdeSqlPlans {
  private IdeSqlPlans() {}

  enum Dialect {
    H2("h2", "EXPLAIN PLAN FOR "),
    SQLITE("sqlite", "EXPLAIN QUERY PLAN "),
    POSTGRESQL("postgresql", "EXPLAIN (ANALYZE FALSE, FORMAT TEXT) ");

    final String id;
    final String prefix;

    Dialect(String id, String prefix) {
      this.id = id;
      this.prefix = prefix;
    }
  }

  static Dialect detect(DatabaseMetaData metadata) throws SQLException {
    String product = metadata.getDatabaseProductName();
    if ("H2".equals(product) && metadata.getDatabaseMajorVersion() == 2) return Dialect.H2;
    if ("SQLite".equals(product) && metadata.getDatabaseMajorVersion() == 3 && metadata.getDatabaseMinorVersion() >= 24 &&
        "SQLite JDBC".equals(metadata.getDriverName())) return Dialect.SQLITE;
    if ("PostgreSQL".equals(product) && metadata.getDatabaseMajorVersion() >= 15 &&
        "PostgreSQL JDBC Driver".equals(metadata.getDriverName()) && metadata.getDriverMajorVersion() == 42 &&
        IdePostgresqlPlan.isAvailable(metadata.getConnection())) return Dialect.POSTGRESQL;
    return null;
  }

  private static int afterQuotedSqlToken(String sql, int start) throws IdeDatabaseBridge.ParameterException {
    char quote = sql.charAt(start);
    for (int i = start + 1; i < sql.length();) {
      if (sql.charAt(i++) != quote) continue;
      if (i == sql.length() || sql.charAt(i) != quote) return i;
      i++;
    }
    throw new IdeDatabaseBridge.ParameterException("Close the SQL string or identifier before estimating a plan.");
  }

  static int afterNestedComment(String sql, int start) throws IdeDatabaseBridge.ParameterException {
    int depth = 1;
    for (int offset = start + 2; offset < sql.length();) {
      if (sql.startsWith("/*", offset)) {
        depth++;
        offset += 2;
      } else if (sql.startsWith("*/", offset)) {
        offset += 2;
        if (--depth == 0) return offset;
      } else {
        offset++;
      }
    }
    throw new IdeDatabaseBridge.ParameterException("Close the SQL comment before estimating a plan.");
  }

  /** Admission fence for one H2 statement, not a SQL parser or semantic model. */
  static void requireSingleH2Statement(String sql) throws IdeDatabaseBridge.ParameterException {
    boolean terminated = false;
    String first = null;
    for (int i = 0; i < sql.length();) {
      char c = sql.charAt(i);
      char next = i + 1 < sql.length() ? sql.charAt(i + 1) : 0;
      if (Character.isWhitespace(c)) { i++; continue; }
      if ((c == '-' && next == '-') || (c == '/' && next == '/')) {
        i += 2;
        while (i < sql.length() && sql.charAt(i) != '\n' && sql.charAt(i) != '\r') i++;
        continue;
      }
      if (c == '/' && next == '*') {
        i = afterNestedComment(sql, i);
        continue;
      }
      if (terminated) throw new IdeDatabaseBridge.ParameterException("Estimate one SQL statement at a time.");
      if (first == null) {
        int start = i;
        while (i < sql.length() && ((sql.charAt(i) >= 'a' && sql.charAt(i) <= 'z') || (sql.charAt(i) >= 'A' && sql.charAt(i) <= 'Z'))) i++;
        first = sql.substring(start, i).toUpperCase(java.util.Locale.ROOT);
        if (!java.util.Arrays.asList("SELECT", "WITH", "TABLE", "VALUES", "INSERT", "UPDATE", "DELETE", "MERGE").contains(first))
          throw new IdeDatabaseBridge.ParameterException("Estimate a query or INSERT, UPDATE, DELETE or MERGE statement; do not include EXPLAIN or ANALYZE.");
        continue;
      }
      if (c == ';') { terminated = true; i++; continue; }
      if (c == '\'' || c == '"' || c == '`') {
        i = afterQuotedSqlToken(sql, i);
        continue;
      }
      if (c == '$' && next == '$') {
        // H2 identifiers can contain dollar signs. Requiring the documented
        // preceding whitespace prevents treating an identifier suffix as a string.
        if (i == 0 || !Character.isWhitespace(sql.charAt(i-1)))
          throw new IdeDatabaseBridge.ParameterException("Separate dollar-quoted strings from preceding tokens with whitespace.");
        int end = sql.indexOf("$$", i+2);
        if (end < 0) throw new IdeDatabaseBridge.ParameterException("Close the dollar-quoted SQL string before estimating a plan.");
        i = end+2; continue;
      }
      i++;
    }
    if (first == null) throw new IdeDatabaseBridge.ParameterException("Enter one SQL statement to estimate its plan.");
  }

  private static boolean sqliteIdentifierCharacter(char c) {
    return c >= 128 || c == '_' || c == '$' || c >= '0' && c <= '9' ||
        c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z';
  }

  /** SQLite comments and bracketed identifiers have different boundaries from H2. */
  static void requireSingleSqliteStatement(String sql) throws IdeDatabaseBridge.ParameterException {
    if (sql.indexOf(0) >= 0) throw new IdeDatabaseBridge.ParameterException("SQL cannot contain a NUL character.");
    boolean started = false;
    boolean terminated = false;
    for (int i = 0; i < sql.length();) {
      char c = sql.charAt(i);
      if (c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\f') { i++; continue; }
      if (sql.startsWith("--", i)) {
        int end = sql.indexOf('\n', i + 2);
        i = end < 0 ? sql.length() : end + 1;
        continue;
      }
      if (sql.startsWith("/*", i)) {
        int end = sql.indexOf("*/", i + 2);
        if (end < 0) throw new IdeDatabaseBridge.ParameterException("Close the SQL comment before estimating a plan.");
        i = end + 2;
        continue;
      }
      if (terminated) throw new IdeDatabaseBridge.ParameterException("Estimate one SQL statement at a time.");
      if (!started) {
        int start = i;
        while (i < sql.length() && sqliteIdentifierCharacter(sql.charAt(i))) i++;
        String verb = sql.substring(start, i).toUpperCase(java.util.Locale.ROOT);
        if (!java.util.Arrays.asList("SELECT", "WITH", "VALUES", "INSERT", "UPDATE", "DELETE", "REPLACE").contains(verb))
          throw new IdeDatabaseBridge.ParameterException("Estimate a SQLite query or data change without EXPLAIN, ANALYZE or PRAGMA.");
        started = true;
      } else if (c == ';') {
        terminated = true;
        i++;
      } else if (c == '\'' || c == '"' || c == '`') {
        i = afterQuotedSqlToken(sql, i);
      } else if (c == '[') {
        int end = sql.indexOf(']', i + 1);
        if (end < 0) throw new IdeDatabaseBridge.ParameterException("Close the SQL identifier before estimating a plan.");
        i = end + 1;
      } else if (c == '$' || c == ':' || c == '@' || c == '#') {
        // SQLite's extended named parameters can contain punctuation that has
        // a different meaning outside the token. The workbench binds positions.
        throw new IdeDatabaseBridge.ParameterException("Use positional ? parameters to estimate a SQLite query plan.");
      } else if (sqliteIdentifierCharacter(c)) {
        do { i++; } while (i < sql.length() && sqliteIdentifierCharacter(sql.charAt(i)));
      } else {
        i++;
      }
    }
    if (!started) throw new IdeDatabaseBridge.ParameterException("Enter one SQL statement to estimate its plan.");
  }

  static void requireH2RegularMode(Connection connection) throws Exception {
    // Compatibility modes have different lexical rules. Recheck the live mode on
    // every request because the SQL console can change it after schema inspection.
    try (Statement statement = connection.createStatement()) {
      statement.setQueryTimeout(25);
      try (ResultSet result = statement.executeQuery("SELECT SETTING_VALUE FROM INFORMATION_SCHEMA.SETTINGS WHERE SETTING_NAME = 'MODE'")) {
        if (!result.next() || !"REGULAR".equals(result.getString(1)))
          throw new IdeDatabaseBridge.ParameterException("Estimated query plans currently require H2 REGULAR mode.");
      }
    }
  }

}
