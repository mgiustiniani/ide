# ADR 0006 — Lazy Local Monaco-Only Editor

**Status:** Accepted.

**Context:** The editor must work offline and avoid loading heavy assets for invisible or empty hosts.

**Decision:** Bundle Monaco and its workers locally. Mount it when its host is visible and has positive dimensions. Use one model per file, a source-free loading placeholder, and an explicit retry on failure. Do not substitute a different editor silently.

**Consequences:** Model identity, layout restoration, workers, and language contributions need dedicated tests. Highlighting does not establish semantic support.
