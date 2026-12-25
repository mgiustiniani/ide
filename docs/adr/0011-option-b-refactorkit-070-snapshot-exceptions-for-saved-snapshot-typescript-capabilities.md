# ADR 0011 — Option-B RefactorKit 0.7.0-SNAPSHOT Exceptions for Saved-Snapshot TypeScript Capabilities

**Status:** Accepted.

**Context:** The accepted TypeScript integrations originally depended on source-built provider capabilities rather than a generally qualified packaged release.

**Decision:** Admit only the individually tested, strictly correlated diagnostics and saved-snapshot navigation contracts. Reject malformed, incomplete, mismatched, stale, or fallback output. Do not infer support for other TypeScript operations from the provider's presence.

**Consequences:** Saved-snapshot behavior does not establish live unsaved-document support, native GUI behavior, or general cross-platform/provider compatibility. Future provider upgrades require their own acceptance checks.
