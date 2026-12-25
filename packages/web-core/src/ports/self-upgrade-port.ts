import type { UpdateCheckRequest, UpdateCheckResult } from "@ide/contracts";

/** Explicit release-manifest check for self-upgrade channels (no silent background fetches). */
export interface SelfUpgradePort {
  checkForUpdate(request: UpdateCheckRequest): Promise<UpdateCheckResult>;
}
