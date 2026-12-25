# ADR 0018 — Workspace-scoped Editor Recovery and Checkpoint History

**Status:** Accepted.

**Context:** Close guards and revision-checked saves cannot recover unsaved buffers after a terminated process. Recovery must preserve source files, external edits, other sessions' drafts and unrelated dirty buffers.

**Decision:** Provide a separate recovery port backed by bounded native journals in private application storage, keyed by canonical workspace root. Native-issued sessions bind the actual main window, workspace and generation. Serialize journals with file locks and publish flushed checkpoints atomically. Persist dirty-buffer checkpoints on a fixed-delay schedule and attempt an immediate checkpoint before save or explicit buffer discard. Retain previous checkpoint versions as local history; do not treat it as an exhaustive filesystem history.

**Recovery:** Offer explicit before/after review and replace only the still-current buffer, marking it dirty without changing its disk-save revision. Language-document synchronization is separate. Keep the original checkpoint until explicit removal; missing source files remain readable for copying instead of being silently recreated. RefactorKit transaction recovery remains separate from ordinary buffer recovery.

**Consequences:** Only acknowledged checkpoints are durable; edits before acknowledgment and every external write are not covered. Retention trims old history, never silently evicts pending drafts, and reports storage/corruption/capacity failures. Source code is stored unencrypted under private application permissions, not in Git or a cloud service. This is not an encrypted backup, a transaction-wide refactoring rollback or proof of power-loss/cross-platform behavior. Save remains possible if recovery storage fails, with recovery failure visible.

Current behavior is described in the [editor recovery runtime view](../runtime-reference.md).
