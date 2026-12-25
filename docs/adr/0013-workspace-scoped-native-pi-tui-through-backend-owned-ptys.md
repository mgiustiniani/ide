# ADR 0013 — Workspace-Scoped Native Pi TUI Through Backend-Owned PTYs

**Status:** Accepted.

**Context:** Pi needs native terminal interaction and continuity across renderer attachment changes.

**Decision:** Rust owns each workspace's Pi PTY/process. Docked and detached views are authorized, non-owning attachments. Pi remains responsible for its conversation, models, tools, history, and commands. Stopping Pi requires an explicit workspace-specific action.

The renderer uses a provider-neutral terminal capability for session lifecycle and raw bytes. Provider-specific terminal chords, settings, accessories and detached-window authority remain at the composition boundary. A structured agent interface can evolve independently of terminal transport.

**Consequences:** Closing a view does not stop the process. Output and resize requests must remain correlated to current attachments. Native tests with a deterministic provider do not verify external model/auth/network behavior.
