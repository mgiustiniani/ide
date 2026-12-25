# ADR 0005 — Hybrid Java Intelligence with JDT LS and RefactorKit

**Status:** Accepted.

**Context:** Live document intelligence and reviewed project transformations have different latency, consistency, and safety requirements.

**Decision:** Use JDT LS for synchronized document diagnostics, completion, hover, and signature help. Use RefactorKit for capability-qualified project analysis, navigation, imports, and refactoring. Keep its semantic project-model responsibility there rather than building a competing model library in the IDE.

**Consequences:** Providers have separate lifecycles and compatibility requirements. Editor versions and workspace identity must be checked before showing results.

**Related decisions:** [ADR 0016](0016-java-execution-through-jdk-and-build-tool-adapters.md) governs execution. [ADR 0017](0017-refactorkit-first-refactoring-and-shared-change-coordination.md) sets the semantic authority and the conditions for replacing a provider path. The [active roadmap](../roadmap.md) supersedes the earlier expansion freeze.
