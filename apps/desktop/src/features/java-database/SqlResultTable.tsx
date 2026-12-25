import type { JavaDatabaseQueryResult } from "@ide/contracts";

export function SqlResultTable({ result, label = "SQL results" }: {
  result: JavaDatabaseQueryResult;
  label?: string;
}) {
  return (
    <table aria-label={label} className="w-full border-collapse text-left text-xs">
      <thead className="sticky top-0 bg-[var(--surface-header)]">
        <tr>
          {result.columns.map((column, index) => (
            <th key={`${index}:${column.name}`} className="border-b border-[var(--border-default)] p-2">
              <span>{column.name}</span>
              <span className="ml-1 font-normal text-[var(--text-secondary)]">{column.typeName}</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {result.rows.map((row, rowIndex) => (
          <tr key={rowIndex}>
            {row.map((value, columnIndex) => (
              <td key={columnIndex} className="max-w-96 border-b border-[var(--border-default)] p-2 align-top font-mono">
                <span className="block max-h-24 overflow-auto whitespace-pre-wrap break-all">
                  {value ?? "NULL"}
                </span>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
