import { isMongoDocumentId, matchesMongoDocumentId, sameMongoDocumentId, type MongoDocumentId } from "./mongodb-document-id";
import { isMongoIndexCatalog, type MongoIndexCatalog } from "./mongodb-index-catalog";

/** One local, read-only request; authorization is established by the native provider. */
export interface MongoMetadataRequest {
  workspaceId: string;
  generation: number;
  authorityRevision: number;
  requestId: string;
  port: number;
  database?: string;
  collection?: string;
  lookup?: MongoDocumentId;
  operation?: "listIndexes";
  trusted: true;
}

export interface MongoMetadataAuthorization extends MongoMetadataRequest {
  handle: string;
}

export const MAX_MONGODB_SAMPLE_DOCUMENTS = 20;

export interface MongoDocumentSample {
  documents: readonly string[];
  hasMore: boolean;
}

export type MongoMetadataResult = MongoMetadataAuthorization & ({ names: string[] } | MongoDocumentSample | MongoIndexCatalog);

/** Cancellation is a request; only settled confirms that this authorization no longer has work. */
export type MongoMetadataStatus = "prepared" | "running" | "cancelling" | "settled" | "cleanupPending";

export function isMongoMetadataAuthorization(value: unknown, request: MongoMetadataRequest): value is MongoMetadataAuthorization {
  if (!value || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  const lookup = result.lookup;
  return result.workspaceId === request.workspaceId && result.generation === request.generation &&
    result.authorityRevision === request.authorityRevision &&
    result.requestId === request.requestId && result.port === request.port &&
    result.database === request.database && result.collection === request.collection && result.trusted === true &&
    result.operation === request.operation &&
    (result.operation === undefined || result.operation === "listIndexes" &&
      request.database !== undefined && request.collection !== undefined && lookup === undefined) &&
    (lookup === undefined ? request.lookup === undefined : request.database !== undefined &&
      request.collection !== undefined && isMongoDocumentId(lookup) && sameMongoDocumentId(lookup, request.lookup)) &&
    typeof result.handle === "string" && /^[a-f0-9]{32}$/u.test(result.handle);
}

export function isMongoMetadataResult(value: unknown, authorization: MongoMetadataAuthorization): value is MongoMetadataResult {
  if (!isMongoMetadataAuthorization(value, authorization)) return false;
  if (value.handle !== authorization.handle) return false;
  if (authorization.operation === "listIndexes")
    return !("names" in value) && !("documents" in value) && !("hasMore" in value) && isMongoIndexCatalog(value);
  if ("indexes" in value) return false;
  if (authorization.collection !== undefined)
    return authorization.database !== undefined && !("names" in value) && isMongoDocumentSample(value, authorization.lookup);
  return "names" in value && !("documents" in value) && !("hasMore" in value) && validNames(value.names);
}

function validNames(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > 256) return false;
  const seen = new Set<string>();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let total = 0;
  for (const name of value) {
    if (typeof name !== "string" || !name || /\p{Cc}/u.test(name) || seen.has(name)) return false;
    const bytes = encoder.encode(name);
    if (bytes.length > 255 || decoder.decode(bytes) !== name) return false;
    total += bytes.length;
    if (total > 32 * 1024) return false;
    seen.add(name);
  }
  return true;
}

function isMongoDocumentSample(value: object, lookup?: MongoDocumentId): value is MongoDocumentSample {
  if (!("documents" in value) || !Array.isArray(value.documents) || !("hasMore" in value) ||
      typeof value.hasMore !== "boolean" || value.documents.length > MAX_MONGODB_SAMPLE_DOCUMENTS ||
      (value.hasMore && value.documents.length !== MAX_MONGODB_SAMPLE_DOCUMENTS) ||
      (lookup !== undefined && (value.hasMore || value.documents.length > 1))) return false;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let total = 0;
  return value.documents.every((text: unknown) => {
    if (typeof text !== "string" || text.length > 8 * 1024) return false;
    const bytes = encoder.encode(text);
    total += bytes.length;
    if (bytes.length > 8 * 1024 || total > 48 * 1024 || decoder.decode(bytes) !== text) return false;
    try {
      const document: unknown = JSON.parse(text);
      return document !== null && typeof document === "object" && !Array.isArray(document) &&
        (lookup === undefined || matchesMongoDocumentId(Reflect.get(document, "_id"), lookup));
    } catch { return false; }
  });
}
