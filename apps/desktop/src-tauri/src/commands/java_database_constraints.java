import java.sql.DatabaseMetaData;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;

/**
 * Bounded JDBC primary-key and foreign-key relationship inspection across the
 * captured schema tables for Navicat-class ER modeling, data editing, and sync.
 */
final class IdeJdbcConstraints {
  private static final int MAX_PRIMARY_KEYS = 256;
  private static final int MAX_FOREIGN_KEYS = 512;
  private static final int MAX_KEY_COLUMNS = 32;
  private static final int MAX_IDENTIFIER = 512;
  private static final int MAX_RESULT_CHARS = 250_000;

  private static final class PrimaryKey {
    final IdeJdbcIndexes.Table table;
    String constraintName;
    final Map<Integer, String> columns = new TreeMap<>();

    PrimaryKey(IdeJdbcIndexes.Table table, String constraintName) {
      this.table = table;
      this.constraintName = constraintName;
    }
  }

  private static final class ForeignKey {
    final String name;
    final IdeJdbcIndexes.Table fkTable;
    final IdeJdbcIndexes.Table pkTable;
    final String updateRule;
    final String deleteRule;
    final Map<Integer, String> fkColumns = new TreeMap<>();
    final Map<Integer, String> pkColumns = new TreeMap<>();

    ForeignKey(
        String name,
        IdeJdbcIndexes.Table fkTable,
        IdeJdbcIndexes.Table pkTable,
        String updateRule,
        String deleteRule) {
      this.name = name;
      this.fkTable = fkTable;
      this.pkTable = pkTable;
      this.updateRule = updateRule;
      this.deleteRule = deleteRule;
    }
  }

  private IdeJdbcConstraints() {}

  static String inspect(DatabaseMetaData metadata, Set<IdeJdbcIndexes.Table> schemaTables)
      throws SQLException {
    List<IdeJdbcIndexes.Table> orderedTables = new ArrayList<>(schemaTables);
    orderedTables.sort(
        Comparator.comparing((IdeJdbcIndexes.Table t) -> t.catalog == null ? "" : t.catalog)
            .thenComparing(t -> t.schema == null ? "" : t.schema)
            .thenComparing(t -> t.name));

    List<PrimaryKey> primaryKeys = new ArrayList<>();
    List<ForeignKey> foreignKeys = new ArrayList<>();
    boolean truncated = false;

    for (IdeJdbcIndexes.Table table : orderedTables) {
      if (!table.inspectable()) continue;
      if (primaryKeys.size() < MAX_PRIMARY_KEYS) {
        PrimaryKey pk = readPrimaryKey(metadata, table);
        if (pk != null && !pk.columns.isEmpty()) {
          primaryKeys.add(pk);
        }
      } else {
        truncated = true;
      }

      if (foreignKeys.size() < MAX_FOREIGN_KEYS) {
        int remaining = MAX_FOREIGN_KEYS - foreignKeys.size();
        List<ForeignKey> tableFks = readImportedKeys(metadata, table, remaining + 1);
        if (tableFks.size() > remaining) {
          foreignKeys.addAll(tableFks.subList(0, remaining));
          truncated = true;
        } else {
          foreignKeys.addAll(tableFks);
        }
      } else {
        truncated = true;
      }
    }

    return encode(primaryKeys, foreignKeys, truncated);
  }

  private static PrimaryKey readPrimaryKey(DatabaseMetaData metadata, IdeJdbcIndexes.Table table) {
    try (ResultSet rows = metadata.getPrimaryKeys(table.catalog, table.schema, table.name)) {
      if (rows == null) return null;
      PrimaryKey pk = null;
      int seqFallback = 1;
      while (rows.next()) {
        IdeJdbcIndexes.Table rowTable =
            new IdeJdbcIndexes.Table(
                rows.getString("TABLE_CAT"),
                rows.getString("TABLE_SCHEM"),
                rows.getString("TABLE_NAME"));
        if (!table.equals(rowTable)) continue;
        String column = absentIfEmpty(rows.getString("COLUMN_NAME"));
        if (!validIdentifier(column)) continue;
        String pkName = absentIfEmpty(rows.getString("PK_NAME"));
        if (pkName != null && !validIdentifier(pkName)) pkName = null;
        if (pk == null) {
          pk = new PrimaryKey(table, pkName);
        } else if (pk.constraintName == null && pkName != null) {
          pk.constraintName = pkName;
        }
        int seq = rows.getInt("KEY_SEQ");
        if (rows.wasNull() || seq <= 0) seq = seqFallback;
        seqFallback = Math.max(seqFallback + 1, seq + 1);
        if (pk.columns.size() >= MAX_KEY_COLUMNS) break;
        pk.columns.putIfAbsent(seq, column);
      }
      return pk;
    } catch (SQLException | AbstractMethodError | UnsupportedOperationException ignored) {
      return null;
    }
  }

  private static List<ForeignKey> readImportedKeys(
      DatabaseMetaData metadata, IdeJdbcIndexes.Table table, int limit) {
    Map<String, ForeignKey> grouped = new LinkedHashMap<>();
    try (ResultSet rows = metadata.getImportedKeys(table.catalog, table.schema, table.name)) {
      if (rows == null) return new ArrayList<>();
      int seqFallback = 1;
      while (rows.next()) {
        IdeJdbcIndexes.Table fkTable =
            new IdeJdbcIndexes.Table(
                rows.getString("FKTABLE_CAT"),
                rows.getString("FKTABLE_SCHEM"),
                rows.getString("FKTABLE_NAME"));
        if (!table.equals(fkTable)) continue;
        IdeJdbcIndexes.Table pkTable =
            new IdeJdbcIndexes.Table(
                rows.getString("PKTABLE_CAT"),
                rows.getString("PKTABLE_SCHEM"),
                rows.getString("PKTABLE_NAME"));
        if (!pkTable.inspectable()) continue;
        String fkCol = absentIfEmpty(rows.getString("FKCOLUMN_NAME"));
        String pkCol = absentIfEmpty(rows.getString("PKCOLUMN_NAME"));
        if (!validIdentifier(fkCol) || !validIdentifier(pkCol)) continue;

        String fkName = absentIfEmpty(rows.getString("FK_NAME"));
        if (fkName != null && !validIdentifier(fkName)) fkName = null;
        int seq = rows.getInt("KEY_SEQ");
        if (rows.wasNull() || seq <= 0) seq = seqFallback;
        seqFallback = Math.max(seqFallback + 1, seq + 1);

        String updateRule = mapRule(rows, "UPDATE_RULE");
        String deleteRule = mapRule(rows, "DELETE_RULE");

        String groupKey =
            (fkName != null ? "N:" + fkName : "A:" + grouped.size() + ":" + (seq == 1 ? grouped.size() + 1 : grouped.size()))
                + '\0'
                + (pkTable.catalog == null ? "" : pkTable.catalog)
                + '\0'
                + (pkTable.schema == null ? "" : pkTable.schema)
                + '\0'
                + pkTable.name;
        if (fkName == null && seq > 1 && !grouped.isEmpty()) {
          String lastKey = null;
          for (String k : grouped.keySet()) lastKey = k;
          ForeignKey last = lastKey == null ? null : grouped.get(lastKey);
          if (last != null && Objects.equals(last.pkTable, pkTable)) {
            groupKey = lastKey;
          }
        }

        ForeignKey fk = grouped.get(groupKey);
        if (fk == null) {
          if (grouped.size() >= limit) break;
          fk = new ForeignKey(fkName, fkTable, pkTable, updateRule, deleteRule);
          grouped.put(groupKey, fk);
        }
        if (fk.fkColumns.size() < MAX_KEY_COLUMNS) {
          fk.fkColumns.putIfAbsent(seq, fkCol);
          fk.pkColumns.putIfAbsent(seq, pkCol);
        }
      }
    } catch (SQLException | AbstractMethodError | UnsupportedOperationException ignored) {
      return new ArrayList<>();
    }
    List<ForeignKey> valid = new ArrayList<>();
    for (ForeignKey fk : grouped.values()) {
      if (!fk.fkColumns.isEmpty() && fk.fkColumns.size() == fk.pkColumns.size()) {
        valid.add(fk);
      }
    }
    return valid;
  }

  private static String mapRule(ResultSet rows, String column) {
    try {
      short code = rows.getShort(column);
      if (rows.wasNull()) return null;
      switch (code) {
        case DatabaseMetaData.importedKeyCascade:
          return "cascade";
        case DatabaseMetaData.importedKeyRestrict:
          return "restrict";
        case DatabaseMetaData.importedKeySetNull:
          return "set-null";
        case DatabaseMetaData.importedKeySetDefault:
          return "set-default";
        case DatabaseMetaData.importedKeyNoAction:
          return "no-action";
        default:
          return null;
      }
    } catch (SQLException ignored) {
      return null;
    }
  }

  private static String encode(
      List<PrimaryKey> primaryKeys, List<ForeignKey> foreignKeys, boolean truncated) {
    StringBuilder out = new StringBuilder("{\"primaryKeys\":[");
    int pkWritten = 0;
    boolean localTruncated = truncated;
    for (PrimaryKey pk : primaryKeys) {
      StringBuilder entry = new StringBuilder("{\"table\":");
      appendTable(entry, pk.table);
      entry.append(",\"constraintName\":");
      IdeDatabaseBridge.appendNullableString(entry, pk.constraintName);
      entry.append(",\"columns\":");
      appendStringList(entry, pk.columns.values());
      entry.append('}');
      if (out.length() + entry.length() > MAX_RESULT_CHARS - 1024) {
        localTruncated = true;
        break;
      }
      if (pkWritten++ > 0) out.append(',');
      out.append(entry);
    }
    out.append("],\"foreignKeys\":[");
    int fkWritten = 0;
    for (ForeignKey fk : foreignKeys) {
      StringBuilder entry = new StringBuilder("{\"name\":");
      IdeDatabaseBridge.appendNullableString(entry, fk.name);
      entry.append(",\"fkTable\":");
      appendTable(entry, fk.fkTable);
      entry.append(",\"fkColumns\":");
      appendStringList(entry, fk.fkColumns.values());
      entry.append(",\"pkTable\":");
      appendTable(entry, fk.pkTable);
      entry.append(",\"pkColumns\":");
      appendStringList(entry, fk.pkColumns.values());
      entry.append(",\"updateRule\":");
      IdeDatabaseBridge.appendNullableString(entry, fk.updateRule);
      entry.append(",\"deleteRule\":");
      IdeDatabaseBridge.appendNullableString(entry, fk.deleteRule);
      entry.append('}');
      if (out.length() + entry.length() > MAX_RESULT_CHARS - 128) {
        localTruncated = true;
        break;
      }
      if (fkWritten++ > 0) out.append(',');
      out.append(entry);
    }
    out.append("],\"truncated\":").append(localTruncated).append('}');
    return out.toString();
  }

  private static void appendTable(StringBuilder out, IdeJdbcIndexes.Table table) {
    out.append("{\"catalog\":");
    IdeDatabaseBridge.appendNullableString(out, table.catalog);
    out.append(",\"schema\":");
    IdeDatabaseBridge.appendNullableString(out, table.schema);
    out.append(",\"name\":");
    IdeDatabaseBridge.appendNullableString(out, table.name);
    out.append('}');
  }

  private static void appendStringList(StringBuilder out, Iterable<String> values) {
    out.append('[');
    int idx = 0;
    for (String v : values) {
      if (idx++ > 0) out.append(',');
      IdeDatabaseBridge.appendNullableString(out, v);
    }
    out.append(']');
  }

  private static boolean validIdentifier(String value) {
    return value != null
        && !value.isEmpty()
        && value.length() < MAX_IDENTIFIER
        && value.codePoints().noneMatch(Character::isISOControl);
  }

  private static String absentIfEmpty(String value) {
    return value == null || value.isEmpty() ? null : value;
  }
}
