import {
  isMongoMetadataAuthorization, isMongoMetadataResult,
  type MongoMetadataAuthorization, type MongoMetadataRequest, type MongoMetadataResult,
  type MongoMetadataStatus,
} from "@ide/contracts";
import type { MongoMetadataPort } from "@ide/web-core/ports";
import { invokeTauri } from "./errors";
import { installMongoDocumentIdentity } from "./mongodb-document-identity";

let pageIdentity: (() => string | null) | undefined;
function currentDocument(): string | null {
  pageIdentity ??= installMongoDocumentIdentity(window);
  return pageIdentity();
}

/** Transport for the optional bundled MongoDB worker. */
export class TauriMongoMetadataAdapter implements MongoMetadataPort {
  constructor(private readonly documentId = currentDocument) {}

  async available(): Promise<boolean> {
    try {
      return await invokeTauri<unknown>("local_mongodb_metadata_available") === true && !!this.documentId();
    } catch { return false; }
  }

  async prepare(request: MongoMetadataRequest): Promise<MongoMetadataAuthorization> {
    const documentId = this.documentId();
    if (!documentId) throw new Error("The MongoDB request is no longer current.");
    const handle = await invokeTauri<unknown>("prepare_local_mongodb_metadata", { request: { ...request, documentId } });
    const authorization = { ...request, handle };
    if (!isMongoMetadataAuthorization(authorization, request)) throw new Error("Invalid MongoDB authorization.");
    // The controller retires a prepared handle if the page or workspace changed in flight.
    return authorization;
  }

  async execute(authorization: MongoMetadataAuthorization): Promise<MongoMetadataResult> {
    const documentId = this.documentId();
    if (!documentId) throw new Error("The MongoDB request is no longer current.");
    const payload = await invokeTauri<unknown>("list_local_mongodb_metadata", { handle: authorization.handle, documentId });
    let result: unknown;
    if (Array.isArray(payload)) {
      result = { ...authorization, names: payload };
    } else if (payload && typeof payload === "object") {
      const fields = Object.keys(payload);
      if (fields.length === 1 && fields[0] === "indexes") {
        result = { ...authorization, indexes: Reflect.get(payload, "indexes") };
      } else if (fields.length === 2 && fields.includes("documents") && fields.includes("hasMore")) {
        result = { ...authorization, documents: Reflect.get(payload, "documents"), hasMore: Reflect.get(payload, "hasMore") };
      }
    }
    if (this.documentId() !== documentId || !isMongoMetadataResult(result, authorization))
      throw new Error("Invalid or stale MongoDB response.");
    return result;
  }

  async cancel({ handle }: MongoMetadataAuthorization): Promise<boolean> {
    const accepted = await invokeTauri<unknown>("cancel_local_mongodb_metadata", { handle });
    if (typeof accepted !== "boolean") throw new Error("Invalid MongoDB cancellation response.");
    return accepted;
  }

  async retryCleanup({ handle }: MongoMetadataAuthorization): Promise<MongoMetadataStatus> {
    const status = await invokeTauri<unknown>("retry_local_mongodb_metadata_cleanup", { handle });
    switch (status) {
      case "prepared": case "running": case "cancelling": case "settled": case "cleanupPending":
        return status;
      default: throw new Error("Invalid MongoDB cleanup response.");
    }
  }
}
