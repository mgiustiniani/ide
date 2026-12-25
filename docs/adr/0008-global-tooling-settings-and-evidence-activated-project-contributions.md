# ADR 0008 — Global Tooling Settings and Evidence-Activated Project Contributions

**Status:** Accepted.

**Context:** A global tool installation is not the same as a project operation.

**Decision:** Settings owns tool discovery and lifecycle information. Project activities own scans, navigation, transformation, execution, and contextual results. XCOM machine monitoring runs only while its Settings lifecycle is active.

**Consequences:** Hidden polling and accidental project actions must be prevented. Activity visibility and availability depend on the corresponding project/tool context.
