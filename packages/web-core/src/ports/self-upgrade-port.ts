import type { UpdateApplyResult, UpdateCheckRequest, UpdateCheckResult } from "@ide/contracts";

/** Explicit release-manifest check and verified update install (no silent background actions). */
export interface SelfUpgradePort {
  checkForUpdate(request: UpdateCheckRequest): Promise<UpdateCheckResult>;
  applyUpdate?(request: UpdateCheckRequest): Promise<UpdateApplyResult>;
  restartApp?(installedPath?: string): Promise<void>;
}
