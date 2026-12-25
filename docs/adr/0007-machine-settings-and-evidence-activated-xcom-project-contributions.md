# ADR 0007 — Machine Settings and Evidence-Activated XCOM Project Contributions

**Status:** Accepted.

**Context:** Machine SDK setup and project-specific XCOM tools have different authority and lifecycle requirements.

**Decision:** Keep machine operations in Settings. Recognize project contributions through bounded conventional evidence or explicit activation configuration. Invalid configuration must explain the problem without authorizing tools or hiding independent valid recognition.

**Consequences:** Recognition is not execution permission. Configuration is project-owned and read-only. Proprietary content and unsupported setup actions remain outside the implemented scope.
