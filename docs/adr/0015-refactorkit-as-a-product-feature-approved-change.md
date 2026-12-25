# ADR 0015 — RefactorKit as a Product Feature (Approved Change)

**Status:** Accepted.

**Context:** RefactorKit is an IDE capability, not merely a development-time refactoring utility.

**Decision:** Expose its supported analysis and transformation capabilities as first-party product features. Capability probing and reviewed transformations remain mandatory.

**Consequences:** Product integration does not authorize unrelated testing infrastructure or fabricate unsupported capabilities. RefactorKit remains external and must be qualified for the capabilities actually offered.
