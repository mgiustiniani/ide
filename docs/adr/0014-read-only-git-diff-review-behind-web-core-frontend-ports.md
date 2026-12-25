# ADR 0014 — Read-Only Git Diff Review Behind Web-Core Frontend Ports

**Status:** Accepted.

**Context:** Developers need to inspect agent or working-tree changes without handing the UI repository-write authority.

**Decision:** Provide status, hunk-level diffs, and editor-range navigation through ports. Native adapters obtain Git results; unsupported providers report unavailable.

**Consequences:** This is not an integrated commit/branch/merge client. Broader VCS workflows require separate decisions and recovery behavior. The associated agent decision keeps Pi as one supported agent, not the exclusive provider or model authority; additional agent adapters require their own explicit contracts.
