# ADR 0001 — Web-First Reusable Frontend Architecture

**Status:** Accepted.

**Context:** Desktop and browser variants need common editing and presentation behavior without introducing native dependencies into reusable code.

**Decision:** Share contracts, state, application-neutral services, and UI. Compose separate web and desktop entry points.

**Consequences:** Browser support does not imply availability of local tools. Platform-specific capabilities require adapters and explicit availability states.
