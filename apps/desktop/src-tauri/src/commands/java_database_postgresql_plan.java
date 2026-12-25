import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Savepoint;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/** Qualifies a single estimated statement against the installed PgJDBC parser. */
final class IdePostgresqlPlan {
  private static final List<String> EXTENDED_MODES =
      Arrays.asList("EXTENDED", "EXTENDED_FOR_PREPARED", "EXTENDED_CACHE_EVERYTHING");
  private static final List<String> PLANNABLE =
      Arrays.asList("SELECT", "WITH", "TABLE", "VALUES", "INSERT", "UPDATE", "DELETE", "MERGE");
  private static final String UNAVAILABLE =
      "Estimated PostgreSQL plans require PgJDBC with the extended query protocol.";

  private IdePostgresqlPlan() {}

  static boolean isAvailable(Connection connection) {
    try {
      return connection != null && driver(connection).usesExtendedProtocol();
    } catch (ReflectiveOperationException | SQLException | LinkageError unavailable) {
      return false;
    }
  }

  static String admit(Connection connection, String prefix, String sql)
      throws SQLException, IdeDatabaseBridge.ParameterException {
    if (sql.indexOf(0) >= 0) throw new IdeDatabaseBridge.ParameterException("SQL cannot contain a NUL character.");
    requirePlannableCommand(sql);
    String statement = prefix + sql;
    try {
      Driver driver = driver(connection);
      if (!driver.usesExtendedProtocol()) throw new IdeDatabaseBridge.ParameterException(UNAVAILABLE);
      // Check the same JDBC escape expansion and statement boundaries used by the
      // driver's prepared-query path. The server independently parses one command
      // per extended-protocol Parse message.
      List<?> queries = driver.parse(connection.nativeSQL(statement));
      driver.requireSingleStatement(queries);
      return statement;
    } catch (ReflectiveOperationException | LinkageError unavailable) {
      throw new IdeDatabaseBridge.ParameterException(UNAVAILABLE);
    }
  }

  private static void requirePlannableCommand(String sql) throws IdeDatabaseBridge.ParameterException {
    int start = skipTrivia(sql);
    int end = start;
    while (end < sql.length() && asciiLetter(sql.charAt(end))) end++;
    String command = sql.substring(start, end).toUpperCase(Locale.ROOT);
    if (!PLANNABLE.contains(command) || (end < sql.length() && identifierSuffix(sql.charAt(end)))) {
      throw new IdeDatabaseBridge.ParameterException(
          "Estimate a PostgreSQL query or data change without EXPLAIN or ANALYZE.");
    }
  }

  private static boolean asciiLetter(char value) {
    return value >= 'a' && value <= 'z' || value >= 'A' && value <= 'Z';
  }

  private static boolean identifierSuffix(char value) {
    return value == '_' || value == '$' || value >= '0' && value <= '9' || value >= 128;
  }

  private static int skipTrivia(String sql) throws IdeDatabaseBridge.ParameterException {
    int offset = 0;
    while (offset < sql.length()) {
      char value = sql.charAt(offset);
      if (" \t\n\r\f\u000B".indexOf(value) >= 0) offset++;
      else if (sql.startsWith("--", offset)) offset = afterLineComment(sql, offset + 2);
      else if (sql.startsWith("/*", offset)) offset = IdeSqlPlans.afterNestedComment(sql, offset);
      else break;
    }
    return offset;
  }

  private static int afterLineComment(String sql, int offset) {
    while (offset < sql.length() && sql.charAt(offset) != '\n' && sql.charAt(offset) != '\r') offset++;
    return offset;
  }

  private static Driver driver(Connection connection) throws ReflectiveOperationException, SQLException {
    ClassLoader loader = connection.getClass().getClassLoader();
    Class<?> pgConnection = Class.forName("org.postgresql.PGConnection", false, loader);
    Class<?> parser = Class.forName("org.postgresql.core.Parser", false, loader);
    Class<?> query = Class.forName("org.postgresql.core.NativeQuery", false, loader);
    Method parse = parser.getMethod("parseJdbcSql", String.class, boolean.class, boolean.class,
        boolean.class, boolean.class, boolean.class, String[].class);
    return new Driver(connection.unwrap(pgConnection), pgConnection.getMethod("getPreferQueryMode"),
        pgConnection.getMethod("getParameterStatus", String.class), parse, query.getField("nativeSql"));
  }

  private static final class Driver {
    private final Object connection;
    private final Method queryMode;
    private final Method parameterStatus;
    private final Method parser;
    private final Field queryText;

    Driver(Object connection, Method queryMode, Method parameterStatus, Method parser, Field queryText) {
      this.connection = connection;
      this.queryMode = queryMode;
      this.parameterStatus = parameterStatus;
      this.parser = parser;
      this.queryText = queryText;
    }

    boolean usesExtendedProtocol() throws ReflectiveOperationException {
      Object mode = queryMode.invoke(connection);
      return mode instanceof Enum<?> && EXTENDED_MODES.contains(((Enum<?>) mode).name());
    }

    List<?> parse(String sql) throws ReflectiveOperationException, IdeDatabaseBridge.ParameterException {
      Object strings = parameterStatus.invoke(connection, "standard_conforming_strings");
      if (!"on".equals(strings) && !"off".equals(strings)) {
        throw new IdeDatabaseBridge.ParameterException("PostgreSQL did not report its SQL string mode.");
      }
      return (List<?>) parser.invoke(null, sql, "on".equals(strings), true, true, false, false, new String[0]);
    }

    void requireSingleStatement(List<?> queries)
        throws ReflectiveOperationException, IdeDatabaseBridge.ParameterException {
      int statements = 0;
      for (Object query : queries) {
        String text = (String) queryText.get(query);
        if (skipTrivia(text) < text.length()) statements++;
      }
      if (statements != 1) {
        throw new IdeDatabaseBridge.ParameterException("Estimate one SQL statement at a time.");
      }
    }
  }

  interface Estimate {
    String run() throws Exception;
  }

  static String estimate(Connection connection, Estimate operation) throws Exception {
    if (connection.getAutoCommit()) return operation.run();
    Savepoint checkpoint = connection.setSavepoint();
    try {
      return operation.run();
    } finally {
      restore(connection, checkpoint);
    }
  }

  private static void restore(Connection connection, Savepoint checkpoint)
      throws IdeDatabaseBridge.ParameterException {
    try {
      connection.rollback(checkpoint);
      connection.releaseSavepoint(checkpoint);
    } catch (SQLException failure) {
      throw new IdeDatabaseBridge.ParameterException(
          "The PostgreSQL plan could not restore its transaction savepoint. Roll back before continuing.");
    }
  }
}
