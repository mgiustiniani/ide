# ADR 0010 — Deterministic Project Foundry v1 for XCOM 2

**Status:** Accepted.

**Context:** Project creation must use the approved template, avoid destination replacement, and explain cleanup failures.

**Decision:** Use one Rust renderer over pinned committed template objects. TypeScript validates and retains the reviewed plan. Native apply revalidates the approved plan and destination, stages output, and publishes without replacing an existing destination. Failures distinguish verified cleanup from unverified cleanup.

**Consequences:** Cancel, stale selection, or a consumed approval grants no further write authority. Linux-specific publication and third-party licensing constrain distribution. Preview does not grant Build/Deploy/Cook/Launch permission.
