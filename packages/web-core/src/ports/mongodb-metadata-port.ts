import type { MongoMetadataAuthorization, MongoMetadataRequest, MongoMetadataResult, MongoMetadataStatus } from "@ide/contracts";

/** The provider owns worker execution and confirms cleanup independently of cancellation. */
export interface MongoMetadataPort {
  prepare(request: MongoMetadataRequest): Promise<MongoMetadataAuthorization>;
  execute(authorization: MongoMetadataAuthorization): Promise<MongoMetadataResult>;
  cancel(authorization: MongoMetadataAuthorization): Promise<boolean>;
  retryCleanup(authorization: MongoMetadataAuthorization): Promise<MongoMetadataStatus>;
}
