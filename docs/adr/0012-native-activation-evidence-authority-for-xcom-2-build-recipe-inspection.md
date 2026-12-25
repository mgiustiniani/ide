# ADR 0012 — Native Activation-Evidence Authority for XCOM 2 Build-Recipe Inspection

**Status:** Accepted.

**Context:** Build-recipe review must depend on accepted project recognition, not on arbitrary caller-provided paths.

**Decision:** Native inspection checks the current accepted activation and returns bounded recipe metadata. Approval is one-shot and applies only to unchanged reviewed facts. Keep the inspection and review path non-executable.

**Consequences:** A reviewed script remains untrusted executable code. The existing approval service is not a build executor. Metadata changes or stale activation invalidate approval.
