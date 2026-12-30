import type {
  JavaDatabaseConstraintsResult,
  JavaDatabaseForeignKey,
  JavaDatabaseTable,
  JavaDatabaseTableIdentity,
} from "@ide/contracts";
import {
  generateCreateTableDdl,
  reverseEngineerTableDesign,
  sameTableIdentity,
  tableIdentityKey,
  type SqlDialectId,
} from "./sqlDialectDdl";

export interface ErEntityColumn {
  readonly name: string;
  readonly typeName: string;
  readonly nullable: boolean;
  readonly isPrimaryKey: boolean;
  readonly isForeignKey: boolean;
}

export interface ErEntityNode {
  readonly id: string;
  readonly table: JavaDatabaseTableIdentity;
  readonly displayName: string;
  readonly tableType: string;
  readonly columns: readonly ErEntityColumn[];
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ErRelationshipEdge {
  readonly id: string;
  readonly name: string | null;
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly fkColumns: readonly string[];
  readonly pkColumns: readonly string[];
  readonly childCardinality: "0..N" | "1..N";
  readonly inferred: boolean;
}

export interface ErDiagramModel {
  readonly nodes: readonly ErEntityNode[];
  readonly edges: readonly ErRelationshipEdge[];
  readonly width: number;
  readonly height: number;
}

const NODE_WIDTH = 248;
const HEADER_HEIGHT = 34;
const ROW_HEIGHT = 22;
const MAX_VISIBLE_COLS = 14;
const COL_GAP = 96;
const ROW_GAP = 42;
const PADDING = 32;

export function buildErDiagramModel(
  tables: readonly JavaDatabaseTable[],
  constraints?: Pick<JavaDatabaseConstraintsResult, "primaryKeys" | "foreignKeys"> | null,
  options: { readonly includeNamingConventionHints?: boolean; readonly schemaFilter?: string | null } = {},
): ErDiagramModel {
  const filteredTables = options.schemaFilter
    ? tables.filter((t) => (t.schema ?? "") === options.schemaFilter)
    : [...tables];

  if (filteredTables.length === 0) {
    return { nodes: [], edges: [], width: 480, height: 240 };
  }

  const pkMap = new Map<string, Set<string>>();
  for (const pk of constraints?.primaryKeys ?? []) {
    pkMap.set(tableIdentityKey(pk.table), new Set(pk.columns));
  }

  const tableById = new Map<string, JavaDatabaseTable>();
  for (const t of filteredTables) {
    tableById.set(tableIdentityKey(t), t);
  }

  const fkColsByTable = new Map<string, Set<string>>();
  const rawEdges: {
    name: string | null;
    fkTableKey: string;
    pkTableKey: string;
    fkColumns: readonly string[];
    pkColumns: readonly string[];
    inferred: boolean;
  }[] = [];
  const seenEdgeSigs = new Set<string>();

  for (const fk of constraints?.foreignKeys ?? []) {
    const fkKey = tableIdentityKey(fk.fkTable);
    const pkKey = tableIdentityKey(fk.pkTable);
    if (!tableById.has(fkKey) || !tableById.has(pkKey)) continue;
    const set = fkColsByTable.get(fkKey) ?? new Set<string>();
    for (const c of fk.fkColumns) set.add(c);
    fkColsByTable.set(fkKey, set);

    const sig = `${fkKey}:${fk.fkColumns.join(",")}->${pkKey}:${fk.pkColumns.join(",")}`;
    if (seenEdgeSigs.has(sig)) continue;
    seenEdgeSigs.add(sig);
    rawEdges.push({
      name: fk.name,
      fkTableKey: fkKey,
      pkTableKey: pkKey,
      fkColumns: fk.fkColumns,
      pkColumns: fk.pkColumns,
      inferred: false,
    });
  }

  if (options.includeNamingConventionHints) {
    const byLowerName = new Map<string, JavaDatabaseTable>();
    for (const t of filteredTables) {
      byLowerName.set(t.name.toLowerCase(), t);
    }
    for (const t of filteredTables) {
      const fkKey = tableIdentityKey(t);
      for (const col of t.columns) {
        const lowerCol = col.name.toLowerCase();
        if (!lowerCol.endsWith("_id") || lowerCol.length <= 3) continue;
        const stem = lowerCol.slice(0, -3);
        const target =
          byLowerName.get(stem) ??
          byLowerName.get(`${stem}s`) ??
          byLowerName.get(`${stem}es`);
        if (!target || sameTableIdentity(target, t)) continue;
        const pkKey = tableIdentityKey(target);
        const targetPkCols = pkMap.get(pkKey);
        const pkCol =
          targetPkCols && targetPkCols.size === 1
            ? [...targetPkCols][0]!
            : target.columns.find((c) => c.name.toLowerCase() === "id")?.name;
        if (!pkCol) continue;
        const sig = `${fkKey}:${col.name}->${pkKey}:${pkCol}`;
        if (seenEdgeSigs.has(sig)) continue;
        seenEdgeSigs.add(sig);
        const set = fkColsByTable.get(fkKey) ?? new Set<string>();
        set.add(col.name);
        fkColsByTable.set(fkKey, set);
        rawEdges.push({
          name: `hint_${t.name}_${col.name}`,
          fkTableKey: fkKey,
          pkTableKey: pkKey,
          fkColumns: [col.name],
          pkColumns: [pkCol],
          inferred: true,
        });
      }
    }
  }

  // Compute topological depth (referenced PK tables at depth 0, referencing FK tables deeper)
  const parentsOf = new Map<string, Set<string>>();
  for (const e of rawEdges) {
    if (e.fkTableKey === e.pkTableKey) continue;
    const set = parentsOf.get(e.fkTableKey) ?? new Set<string>();
    set.add(e.pkTableKey);
    parentsOf.set(e.fkTableKey, set);
  }

  const depthMemo = new Map<string, number>();
  const visiting = new Set<string>();
  const computeDepth = (key: string): number => {
    if (depthMemo.has(key)) return depthMemo.get(key)!;
    if (visiting.has(key)) return 0;
    visiting.add(key);
    let maxParent = -1;
    for (const parent of parentsOf.get(key) ?? []) {
      maxParent = Math.max(maxParent, computeDepth(parent));
    }
    visiting.delete(key);
    const d = Math.min(maxParent + 1, 5);
    depthMemo.set(key, d);
    return d;
  };

  for (const t of filteredTables) {
    computeDepth(tableIdentityKey(t));
  }

  // Group into columns (layers), wrapping tall layers after 4 tables per column
  const MAX_PER_COLUMN = 4;
  const layerBuckets = new Map<number, JavaDatabaseTable[]>();
  for (const t of filteredTables) {
    const d = depthMemo.get(tableIdentityKey(t)) ?? 0;
    const list = layerBuckets.get(d) ?? [];
    list.push(t);
    layerBuckets.set(d, list);
  }
  const sortedLayers = [...layerBuckets.keys()].sort((a, b) => a - b);
  const visualColumns: JavaDatabaseTable[][] = [];
  for (const layer of sortedLayers) {
    const items = layerBuckets.get(layer)!;
    items.sort((a, b) => a.name.localeCompare(b.name));
    for (let i = 0; i < items.length; i += MAX_PER_COLUMN) {
      visualColumns.push(items.slice(i, i + MAX_PER_COLUMN));
    }
  }

  const nodes: ErEntityNode[] = [];
  let maxRight = 480;
  let maxBottom = 240;

  visualColumns.forEach((colTables, colIdx) => {
    const x = PADDING + colIdx * (NODE_WIDTH + COL_GAP);
    let currentY = PADDING;
    for (const table of colTables) {
      const id = tableIdentityKey(table);
      const pks = pkMap.get(id) ?? new Set<string>();
      const fks = fkColsByTable.get(id) ?? new Set<string>();
      const visibleCols = table.columns.slice(0, MAX_VISIBLE_COLS);
      const extraRow = table.columns.length > MAX_VISIBLE_COLS ? 1 : 0;
      const height = HEADER_HEIGHT + (visibleCols.length + extraRow) * ROW_HEIGHT + 10;

      nodes.push({
        id,
        table: { catalog: table.catalog, schema: table.schema, name: table.name },
        displayName: table.schema ? `${table.schema}.${table.name}` : table.name,
        tableType: table.tableType,
        columns: visibleCols.map((c) => ({
          name: c.name,
          typeName: c.typeName,
          nullable: c.nullable,
          isPrimaryKey: pks.has(c.name),
          isForeignKey: fks.has(c.name),
        })),
        x,
        y: currentY,
        width: NODE_WIDTH,
        height,
      });

      maxRight = Math.max(maxRight, x + NODE_WIDTH + PADDING);
      maxBottom = Math.max(maxBottom, currentY + height + PADDING);
      currentY += height + ROW_GAP;
    }
  });

  const edges: ErRelationshipEdge[] = rawEdges.map((e, idx) => {
    const fkTable = tableById.get(e.fkTableKey);
    const anyNullable = e.fkColumns.some(
      (colName) => fkTable?.columns.find((c) => c.name === colName)?.nullable ?? true,
    );
    return {
      id: `edge-${idx}-${e.fkTableKey}-${e.pkTableKey}`,
      name: e.name,
      fromNodeId: e.fkTableKey,
      toNodeId: e.pkTableKey,
      fkColumns: e.fkColumns,
      pkColumns: e.pkColumns,
      childCardinality: anyNullable ? "0..N" : "1..N",
      inferred: e.inferred,
    };
  });

  return {
    nodes,
    edges,
    width: maxRight,
    height: maxBottom,
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function exportErDiagramSvg(model: ErDiagramModel): string {
  const nodeById = new Map(model.nodes.map((n) => [n.id, n]));
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${model.width}" height="${model.height}" viewBox="0 0 ${model.width} ${model.height}">`,
    `  <rect width="100%" height="100%" fill="#0f172a"/>`,
  ];

  for (const edge of model.edges) {
    const from = nodeById.get(edge.fromNodeId);
    const to = nodeById.get(edge.toNodeId);
    if (!from || !to) continue;
    const fromLeft = from.x > to.x;
    const sx = fromLeft ? from.x : from.x + from.width;
    const sy = from.y + HEADER_HEIGHT / 2;
    const tx = fromLeft ? to.x + to.width : to.x;
    const ty = to.y + HEADER_HEIGHT / 2;
    const midX = (sx + tx) / 2;
    const stroke = edge.inferred ? "#94a3b8" : "#38bdf8";
    const dash = edge.inferred ? ' stroke-dasharray="5,4"' : "";
    parts.push(
      `  <path d="M ${sx} ${sy} C ${midX} ${sy}, ${midX} ${ty}, ${tx} ${ty}" fill="none" stroke="${stroke}" stroke-width="1.75"${dash}/>`,
    );
  }

  for (const node of model.nodes) {
    parts.push(
      `  <g transform="translate(${node.x}, ${node.y})">`,
      `    <rect width="${node.width}" height="${node.height}" rx="6" fill="#1e293b" stroke="#334155" stroke-width="1.5"/>`,
      `    <rect width="${node.width}" height="${HEADER_HEIGHT}" rx="6" fill="#0284c7"/>`,
      `    <text x="10" y="21" fill="#f8fafc" font-family="monospace" font-size="12" font-weight="bold">${escapeXml(
        node.displayName,
      )}</text>`,
    );
    node.columns.forEach((col, idx) => {
      const cy = HEADER_HEIGHT + 17 + idx * ROW_HEIGHT;
      const badge = col.isPrimaryKey ? "PK " : col.isForeignKey ? "FK " : "   ";
      parts.push(
        `    <text x="10" y="${cy}" fill="#e2e8f0" font-family="monospace" font-size="11">${escapeXml(
          `${badge}${col.name}: ${col.typeName}`,
        )}</text>`,
      );
    });
    parts.push(`  </g>`);
  }

  parts.push(`</svg>`);
  return parts.join("\n");
}

export function exportErModelDdl(
  tables: readonly JavaDatabaseTable[],
  constraints: Pick<JavaDatabaseConstraintsResult, "primaryKeys" | "foreignKeys"> | null | undefined,
  dialect: SqlDialectId,
): string {
  const realTables = tables.filter((t) => t.tableType.toUpperCase() === "TABLE");
  const model = buildErDiagramModel(realTables, constraints, {
    includeNamingConventionHints: false,
  });
  const byKey = new Map(realTables.map((t) => [tableIdentityKey(t), t]));
  const ordered: JavaDatabaseTable[] = [];
  for (const node of model.nodes) {
    const t = byKey.get(node.id);
    if (t) ordered.push(t);
  }
  const fks = constraints?.foreignKeys ?? [];
  const pks = constraints?.primaryKeys ?? [];
  const chunks: string[] = [];
  for (const t of ordered) {
    const spec = reverseEngineerTableDesign(
      t,
      {
        primaryKeys: pks,
        foreignKeys: fks as JavaDatabaseForeignKey[],
      },
      null,
    );
    chunks.push(generateCreateTableDdl(spec, dialect));
  }
  return chunks.join("\n\n");
}
