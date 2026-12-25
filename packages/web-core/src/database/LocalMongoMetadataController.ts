import {
  isMongoDocumentId, isMongoMetadataAuthorization, isMongoMetadataResult, sameMongoDocumentId,
  type MongoDocumentId, type MongoDocumentSample, type MongoIndexCatalog, type MongoMetadataAuthorization, type MongoMetadataRequest,
} from "@ide/contracts";
import type { MongoMetadataPort } from "../ports/mongodb-metadata-port";

export type MongoContext = Pick<MongoMetadataRequest, "workspaceId" | "generation" | "authorityRevision">;
export interface MongoMetadataView {
  context: MongoContext | null;
  trusted: boolean;
  status: "idle" | "preparing" | "reading" | "cancelling" | "cleanup";
  names: readonly string[];
  hasResult: boolean;
  database: string | null;
  collectionNames: readonly string[] | null;
  collection: string | null;
  lookup: MongoDocumentId | null;
  operation: MongoMetadataRequest["operation"];
  sample: MongoDocumentSample | null;
  indexCatalog: MongoIndexCatalog | null;
  error: string | null;
}

interface Attempt {
  request: MongoMetadataRequest;
  authorization: MongoMetadataAuthorization | null;
  retired: boolean;
  cancelAcknowledged: boolean;
  cleanupRunning: boolean;
  recheck: boolean;
}

function validContext(context: MongoContext): boolean {
  if (!context.workspaceId || /\p{Cc}/u.test(context.workspaceId) ||
      !Number.isSafeInteger(context.generation) || context.generation < 1 ||
      !Number.isSafeInteger(context.authorityRevision) || context.authorityRevision < 1) return false;
  const bytes = new TextEncoder().encode(context.workspaceId);
  return bytes.length <= 256 && new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) === context.workspaceId;
}

const emptyBrowse = {
  names: [], hasResult: false, database: null, collectionNames: null, collection: null, lookup: null,
  operation: undefined, sample: null, indexCatalog: null,
} as const;

const emptyCollectionResult = { sample: null, indexCatalog: null } as const;

/** Controls presentation and request retirement; the provider owns process cleanup. */
export class LocalMongoMetadataController {
  private readonly listeners = new Set<() => void>();
  private attempt: Attempt | null = null;
  private listedPort: number | null = null;
  private view: MongoMetadataView = {
    ...emptyBrowse, context: null, trusted: false, status: "idle", error: null,
  };

  constructor(private readonly port: MongoMetadataPort) {}
  getSnapshot = (): MongoMetadataView => this.view;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private publish(patch: Partial<MongoMetadataView>): void {
    this.view = { ...this.view, ...patch };
    for (const listener of this.listeners) listener();
  }

  private current(attempt: Attempt): boolean {
    const context = this.view.context;
    return this.attempt === attempt && !attempt.retired && this.view.trusted &&
      context?.workspaceId === attempt.request.workspaceId && context.generation === attempt.request.generation &&
      context.authorityRevision === attempt.request.authorityRevision &&
      (this.view.database ?? undefined) === attempt.request.database &&
      (this.view.collection ?? undefined) === attempt.request.collection &&
      this.view.operation === attempt.request.operation &&
      sameMongoDocumentId(this.view.lookup ?? undefined, attempt.request.lookup);
  }

  private retire(patch: Partial<MongoMetadataView>, discardSelection = false): void {
    const attempt = this.attempt;
    if (attempt) attempt.retired = true;
    const scoped = !discardSelection && this.view.database !== null;
    if (!scoped) this.listedPort = null;
    const cleared = this.view.collection === null ? { collectionNames: null } : emptyCollectionResult;
    this.publish({
      ...(scoped ? { ...cleared, trusted: false } : emptyBrowse),
      status: attempt ? "cancelling" : "idle", error: null, ...patch,
    });
    if (attempt?.authorization) this.cleanup(attempt);
  }

  setContext(context: MongoContext | null): void {
    if (context && !validContext(context)) context = null;
    const previous = this.view.context;
    if (previous?.workspaceId === context?.workspaceId && previous?.generation === context?.generation &&
        previous?.authorityRevision === context?.authorityRevision) return;
    this.retire({ context: context ? { ...context } : null, trusted: false }, true);
  }

  resetEndpoint(): void { this.retire({ trusted: false }, true); }

  setTrusted(trusted: boolean): void {
    if (!trusted) this.retire({ trusted: false });
    else if (this.view.context) this.publish({ trusted: true, error: null });
  }

  cancel(): void { if (this.attempt && !this.attempt.retired) this.retire({}); }
  dispose(): void { this.setContext(null); }
  retryCleanup(): void { if (this.attempt?.retired) this.cleanup(this.attempt); }
  clearResult(): void {
    if (!this.attempt) this.retire({ trusted: this.view.database === null && this.view.trusted }, true);
  }

  selectDatabase(database: string | null): void {
    if (this.attempt || !this.view.context || this.listedPort === null || database === this.view.database ||
        (database !== null && !this.view.names.includes(database))) return;
    this.publish({ database, collectionNames: null, collection: null, lookup: null, operation: undefined,
      ...emptyCollectionResult, trusted: false, error: null });
  }

  selectCollection(collection: string | null): void {
    if (this.attempt || !this.view.context || this.view.database === null || collection === this.view.collection ||
        (collection !== null && !this.view.collectionNames?.includes(collection))) return;
    this.publish({ collection, lookup: null, operation: undefined, ...emptyCollectionResult, trusted: false, error: null });
  }

  setLookup(lookup: MongoDocumentId | null): void {
    if (!this.view.context || this.view.collection === null ||
        (this.view.operation === undefined && sameMongoDocumentId(this.view.lookup ?? undefined, lookup ?? undefined))) return;
    this.retire({ lookup: lookup && Object.freeze({ ...lookup }), operation: undefined });
  }

  inspectIndexes(): void {
    if (!this.view.context || this.view.collection === null || this.view.operation === "listIndexes") return;
    this.retire({ lookup: null, operation: "listIndexes" });
  }

  private cleanup(attempt: Attempt): void {
    const authorization = attempt.authorization;
    if (this.attempt !== attempt || !authorization) return;
    if (attempt.cleanupRunning) { attempt.recheck = true; return; }
    attempt.cleanupRunning = true;
    this.publish({ status: "cancelling" });
    void Promise.resolve().then(async () => {
      if (!attempt.cancelAcknowledged) {
        await this.port.cancel(authorization);
        attempt.cancelAcknowledged = true;
      }
      const status = await this.port.retryCleanup(authorization);
      if (this.attempt !== attempt) return;
      if (status === "settled") {
        this.attempt = null;
        this.publish({ status: "idle" });
      } else {
        if (status === "prepared" || status === "running") attempt.cancelAcknowledged = false;
        this.publish({ status: "cleanup" });
      }
    }).catch(() => {
      if (this.attempt === attempt) this.publish({ status: "cleanup" });
    }).finally(() => {
      attempt.cleanupRunning = false;
      if (this.attempt === attempt && attempt.recheck) {
        attempt.recheck = false;
        this.cleanup(attempt);
      }
    });
  }

  async browse(port: number): Promise<void> {
    const { context, database, collection, lookup, operation } = this.view;
    if (!context || !this.view.trusted || this.attempt || !Number.isInteger(port) || port < 1 || port > 65535) return;
    if (database !== null && this.listedPort !== port) return;
    if (lookup !== null && (collection === null || !isMongoDocumentId(lookup))) return;
    let requestId: string;
    try {
      requestId = crypto.randomUUID();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(requestId)) throw new Error("Invalid request identity");
    }
    catch { this.publish({ error: "Could not create a secure request identity." }); return; }
    const request = Object.freeze({
      ...context, requestId, port,
      ...(database !== null ? { database } : {}),
      ...(collection !== null ? { collection } : {}),
      ...(lookup !== null ? { lookup } : {}),
      ...(operation !== undefined ? { operation } : {}),
      trusted: true as const,
    });
    const attempt: Attempt = {
      request, authorization: null,
      retired: false, cancelAcknowledged: false, cleanupRunning: false, recheck: false,
    };
    this.attempt = attempt;
    if (database === null) this.listedPort = null;
    this.publish({
      ...(database === null ? emptyBrowse : collection === null ? { collectionNames: null } : emptyCollectionResult),
      status: "preparing", error: null,
    });
    if (!this.current(attempt)) { if (this.attempt === attempt) { this.attempt = null; this.publish({ status: "idle" }); } return; }
    let authorization: MongoMetadataAuthorization;
    try {
      const response = await this.port.prepare(attempt.request);
      if (!isMongoMetadataAuthorization(response, attempt.request)) throw new Error("Uncorrelated authorization");
      authorization = Object.freeze({ ...attempt.request, handle: response.handle });
    } catch {
      if (this.attempt === attempt) {
        this.attempt = null;
        this.publish({ status: "idle", ...(attempt.retired ? {} : { error: "Could not prepare the local MongoDB request." }) });
      }
      return;
    }
    attempt.authorization = authorization;
    if (!this.current(attempt)) { this.cleanup(attempt); return; }
    this.publish({ status: "reading" });
    if (!this.current(attempt)) { this.cleanup(attempt); return; }
    try {
      const result = await this.port.execute(authorization);
      if (!this.current(attempt)) { this.cleanup(attempt); return; }
      if (!isMongoMetadataResult(result, authorization)) throw new Error("Invalid metadata response");
      if ("indexes" in result) {
        const indexes = result.indexes.map(({ name, keys, options }) => Object.freeze({
          name, keys: Object.freeze(keys.map(({ field, kind }) => Object.freeze({ field, kind }))), options,
        }));
        const indexCatalog = Object.freeze({ indexes: Object.freeze(indexes) });
        if (!isMongoMetadataResult({ ...authorization, ...indexCatalog }, authorization))
          throw new Error("Invalid index catalog");
        this.attempt = null;
        this.publish({ status: "idle", indexCatalog });
        return;
      }
      if ("documents" in result) {
        const sample = { documents: Object.freeze([...result.documents]), hasMore: result.hasMore };
        if (!isMongoMetadataResult({ ...authorization, ...sample }, authorization)) throw new Error("Invalid document sample");
        this.attempt = null;
        this.publish({ status: "idle", sample: Object.freeze(sample) });
        return;
      }
      const names = [...result.names];
      if (!isMongoMetadataResult({ ...authorization, names }, authorization)) throw new Error("Invalid metadata response");
      this.attempt = null;
      if (database === null) {
        this.listedPort = port;
        this.publish({ status: "idle", names: Object.freeze(names), hasResult: true });
      } else {
        this.publish({ status: "idle", collectionNames: Object.freeze(names) });
      }
    } catch {
      if (this.current(attempt)) this.retire({
        error: operation === "listIndexes" ? "Could not list indexes for this local MongoDB collection."
          : lookup !== null ? "Could not look up the local MongoDB document."
          : collection !== null ? "Could not read the local MongoDB document sample."
          : database === null ? "Could not read local MongoDB database names." : "Could not read local MongoDB collection names.",
      });
      else this.cleanup(attempt);
    }
  }
}
