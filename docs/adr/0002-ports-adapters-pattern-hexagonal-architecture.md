# ADR 0002 — Ports & Adapters Pattern (Hexagonal Architecture)

**Status:** Accepted.

**Context:** UI components must not depend on filesystem, process, or operating-system APIs.

**Decision:** Application logic depends on provider-neutral ports. Browser and Tauri adapters implement those interfaces. Native code owns native side effects.

**Consequences:** Platform changes are localized. Contract validation and integration tests are necessary at each adapter boundary.
