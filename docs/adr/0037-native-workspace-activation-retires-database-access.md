# ADR 0037 — Native Workspace Activation Retires Database Access

**Status:** Accepted.

**Context:** A workspace transition can reach the native registry before the WebView finishes retiring its database views. Redis and Valkey sockets can remain open in that interval, and a queued connection can arrive at its worker after the previous document has retired. JDBC also has unresolved writes that need an explicit transaction decision.

**Decision:** Coordinate database retirement in native workspace activation. Check JDBC pending work first. Each provider owns its cleanup. Retire key-value sockets and pending admissions, and retire the optional MongoDB reader through its existing authorization broker. Capture the key browser's retirement revision at the native request boundary. Check it before socket admission and again before adopting the connection. Keep the renderer's independent view and draft guards.

**Consequences:** Replacing or closing a view and changing the native workspace both have defined cleanup paths. A provider refusal can stop activation after an earlier provider has already retired. The developer reconnects to the newly selected workspace after activation. JDBC, key-value and document providers retain their own execution and result models. [Database Workbench runtime](../runtime-reference.md)
