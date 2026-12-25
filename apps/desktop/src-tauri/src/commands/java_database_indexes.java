import java.sql.DatabaseMetaData;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.SQLFeatureNotSupportedException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;

/** Bounded JDBC index descriptions for one table from the connection's schema view. */
final class IdeJdbcIndexes {
  private static final int MAX_ROWS = 512;
  private static final int MAX_INDEXES = 128;
  private static final int MAX_COLUMNS = 64;
  private static final int MAX_IDENTIFIER = 512;
  private static final int MAX_FILTER = 1024;
  private static final int MAX_RESULT_CHARS = 250_000;
  private static final String INVALID = "The driver returned incomplete or inconsistent index metadata.";
  private static final String LIMIT = "The table exceeds the index inspection limit.";
  private static final String UNSUPPORTED = "This JDBC driver does not support index inspection.";

  static final class Table {
    final String catalog;
    final String schema;
    final String name;

    Table(String catalog, String schema, String name) {
      this.catalog = absentIfEmpty(catalog);
      this.schema = absentIfEmpty(schema);
      this.name = name;
    }

    boolean inspectable() {
      return validIdentifier(name) && (catalog == null || validIdentifier(catalog))
          && (schema == null || validIdentifier(schema));
    }

    @Override public boolean equals(Object other) {
      if (!(other instanceof Table)) return false;
      Table table = (Table) other;
      return Objects.equals(catalog, table.catalog) && Objects.equals(schema, table.schema)
          && Objects.equals(name, table.name);
    }

    @Override public int hashCode() {
      return Objects.hash(catalog, schema, name);
    }
  }

  private static final class Index {
    final String qualifier;
    final String name;
    final Boolean unique;
    final String filter;
    final Map<Integer, Column> columns = new TreeMap<>();

    Index(String qualifier, String name, Boolean unique, String filter) {
      this.qualifier = qualifier;
      this.name = name;
      this.unique = unique;
      this.filter = filter;
    }
  }

  private static final class Column {
    final String name;
    final String direction;

    Column(String name, String direction) {
      this.name = name;
      this.direction = direction;
    }
  }

  private IdeJdbcIndexes() {}

  static String inspect(DatabaseMetaData metadata, Table table) throws SQLException, IdeDatabaseBridge.ParameterException {
    Map<String, Index> indexes = new LinkedHashMap<>();
    try (ResultSet rows = metadata.getIndexInfo(table.catalog == null ? "" : table.catalog,
        table.schema == null ? "" : table.schema, table.name, false, true)) {
      if (rows == null) throw new IdeDatabaseBridge.ParameterException(UNSUPPORTED);
      for (int count = 0; rows.next(); count++) {
        if (count == MAX_ROWS) throw new IdeDatabaseBridge.ParameterException(LIMIT);
        if (rows.getShort("TYPE") == DatabaseMetaData.tableIndexStatistic) continue;
        if (!table.equals(new Table(rows.getString("TABLE_CAT"), rows.getString("TABLE_SCHEM"),
            rows.getString("TABLE_NAME")))) throw new IdeDatabaseBridge.ParameterException(INVALID);
        addColumn(indexes, rows);
      }
    } catch (SQLFeatureNotSupportedException | AbstractMethodError | UnsupportedOperationException error) {
      throw new IdeDatabaseBridge.ParameterException(UNSUPPORTED);
    }
    return encode(table, indexes);
  }

  private static void addColumn(Map<String, Index> indexes, ResultSet row)
      throws SQLException, IdeDatabaseBridge.ParameterException {
    String qualifier = absentIfEmpty(row.getString("INDEX_QUALIFIER"));
    String name = row.getString("INDEX_NAME");
    boolean nonUnique = row.getBoolean("NON_UNIQUE");
    Boolean unique = row.wasNull() ? null : !nonUnique;
    String filter = absentIfEmpty(row.getString("FILTER_CONDITION"));
    if (!validIdentifier(name) || (qualifier != null && !validIdentifier(qualifier))
        || (filter != null && filter.length() > MAX_FILTER)) {
      throw new IdeDatabaseBridge.ParameterException(INVALID);
    }
    // Control characters are excluded from both components, so the separator is unambiguous.
    String key = (qualifier == null ? "" : qualifier) + '\0' + name;
    Index index = indexes.get(key);
    if (index == null) {
      if (indexes.size() == MAX_INDEXES) throw new IdeDatabaseBridge.ParameterException(LIMIT);
      index = new Index(qualifier, name, unique, filter);
      indexes.put(key, index);
    } else if (!Objects.equals(index.unique, unique) || !Objects.equals(index.filter, filter)) {
      throw new IdeDatabaseBridge.ParameterException(INVALID);
    }

    int ordinal = row.getInt("ORDINAL_POSITION");
    if (ordinal > MAX_COLUMNS) throw new IdeDatabaseBridge.ParameterException(LIMIT);
    String column = absentIfEmpty(row.getString("COLUMN_NAME"));
    if (ordinal <= 0 || (column != null && column.length() >= MAX_IDENTIFIER)) {
      throw new IdeDatabaseBridge.ParameterException(INVALID);
    }
    String order = row.getString("ASC_OR_DESC");
    String direction = "A".equals(order) ? "ascending" : "D".equals(order) ? "descending" : null;
    if (index.columns.putIfAbsent(ordinal, new Column(column, direction)) != null) {
      throw new IdeDatabaseBridge.ParameterException(INVALID);
    }
  }

  private static String encode(Table table, Map<String, Index> indexes) throws IdeDatabaseBridge.ParameterException {
    StringBuilder output = new StringBuilder("{\"table\":{\"catalog\":");
    IdeDatabaseBridge.appendNullableString(output, table.catalog);
    field(output, "schema", table.schema);
    field(output, "name", table.name);
    output.append("},\"indexes\":[");
    int count = 0;
    for (Index index : indexes.values()) {
      if (count++ > 0) output.append(',');
      appendIndex(output, index);
      if (output.length() > MAX_RESULT_CHARS) throw new IdeDatabaseBridge.ParameterException(LIMIT);
    }
    return output.append("]}").toString();
  }

  private static void appendIndex(StringBuilder output, Index index) throws IdeDatabaseBridge.ParameterException {
    output.append("{\"qualifier\":");
    IdeDatabaseBridge.appendNullableString(output, index.qualifier);
    field(output, "name", index.name);
    output.append(",\"unique\":").append(index.unique);
    field(output, "filter", index.filter);
    output.append(",\"columns\":[");
    int expected = 1;
    for (Map.Entry<Integer, Column> entry : index.columns.entrySet()) {
      if (entry.getKey() != expected) throw new IdeDatabaseBridge.ParameterException(INVALID);
      if (expected++ > 1) output.append(',');
      output.append("{\"name\":");
      IdeDatabaseBridge.appendNullableString(output, entry.getValue().name);
      field(output, "direction", entry.getValue().direction);
      output.append('}');
    }
    output.append("]}");
  }

  private static void field(StringBuilder output, String name, String value) {
    output.append(",\"").append(name).append("\":");
    IdeDatabaseBridge.appendNullableString(output, value);
  }

  private static boolean validIdentifier(String value) {
    return value != null && !value.isEmpty() && value.length() < MAX_IDENTIFIER &&
        value.codePoints().noneMatch(Character::isISOControl);
  }

  private static String absentIfEmpty(String value) {
    return value == null || value.isEmpty() ? null : value;
  }
}
