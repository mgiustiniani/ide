# ADR 0004 — Package Isolation Boundaries (pnpm Workspace)

**Status:** Accepted.

**Context:** A monorepo can accidentally couple reusable frontend packages to native APIs.

**Decision:** Use pnpm workspaces and explicit package boundaries. Only native adapters and desktop composition may import Tauri APIs.

**Consequences:** Boundary checks are required alongside normal builds. Package isolation is not a security sandbox.
