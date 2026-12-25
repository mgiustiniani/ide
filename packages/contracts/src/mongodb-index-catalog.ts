export const MAX_MONGODB_INDEXES = 64;

export interface MongoIndexKey {
  readonly field: string;
  readonly kind: 1 | -1 | string;
}

export interface MongoIndex {
  readonly name: string;
  readonly keys: readonly MongoIndexKey[];
  /** Canonical Extended JSON for the remaining fields returned by listIndexes. */
  readonly options: string;
}

export interface MongoIndexCatalog {
  readonly indexes: readonly MongoIndex[];
}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function utf8Size(value: unknown, limit: number): number {
  if (typeof value !== "string" || value.length > limit) return -1;
  const bytes = encoder.encode(value);
  return bytes.length <= limit && decoder.decode(bytes) === value ? bytes.length : -1;
}

function nameSize(value: unknown): number {
  return typeof value === "string" && value && !/\p{Cc}/u.test(value) ? utf8Size(value, 255) : -1;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function indexSize(value: unknown): number {
  if (!isRecord(value) || Object.keys(value).length !== 3 || typeof value.options !== "string" ||
      !Array.isArray(value.keys) || value.keys.length < 1 || value.keys.length > 32) return -1;
  const name = nameSize(value.name);
  const options = utf8Size(value.options, 8192);
  if (name < 1 || options < 2) return -1;
  try {
    const specification: unknown = JSON.parse(value.options);
    if (!isRecord(specification) || Object.hasOwn(specification, "name") || Object.hasOwn(specification, "key")) return -1;
  } catch { return -1; }
  const fields = new Set<string>();
  let total = name + options;
  for (const entry of value.keys) {
    if (!isRecord(entry) || Object.keys(entry).length !== 2 || typeof entry.field !== "string" ||
        fields.has(entry.field)) return -1;
    const field = nameSize(entry.field);
    const kind = entry.kind === 1 ? 1 : entry.kind === -1 ? 2 : nameSize(entry.kind);
    if (field < 1 || kind < 1) return -1;
    total += field + kind;
    fields.add(entry.field);
  }
  return total <= 8192 ? total : -1;
}

export function isMongoIndexCatalog(value: object): value is MongoIndexCatalog {
  if (!("indexes" in value) || !Array.isArray(value.indexes) || value.indexes.length > MAX_MONGODB_INDEXES) return false;
  const names = new Set<unknown>();
  let total = 0;
  for (const index of value.indexes) {
    const size = indexSize(index);
    if (size < 0 || names.has(index.name)) return false;
    total += size;
    if (total > 48 * 1024) return false;
    names.add(index.name);
  }
  return true;
}
