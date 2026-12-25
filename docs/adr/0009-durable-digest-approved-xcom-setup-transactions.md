# ADR 0009 — Durable Digest-Approved XCOM Setup Transactions

**Status:** Accepted.

**Context:** Preparing an external SDK changes installed files and must be reversible and conflict-safe.

**Decision:** Review the exact prepared operation set before apply. Preserve original data in durable journals/backups. Restore the captured baseline without overwriting external conflicts. Restrict operations to the approved SDK scope.

**Consequences:** Partial failure and recovery are explicit states. A read-only preparation audit is not evidence that a live SDK apply succeeded. Interactive Proton/Steam/package-manager setup remains separate work.
