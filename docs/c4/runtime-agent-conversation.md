# Agent Conversation Runtime

This C4 dynamic view follows a read-only Codex turn through a refresh that changes Pi discovery and a hide and reopen of the Agent dock. The selected Codex discovery remains valid, so the turn and its reply stay attached to the same conversation. Codex stores the conversation, and the IDE reads the saved messages once the turn has settled. [Runtime scenario](../runtime-reference.md)

```mermaid
sequenceDiagram

  actor 1 as Developer<br />[Person]
  participant 7 as Desktop App<br />[Container: React, Vite, Tauri WebView]
  participant 113 as Rust Backend<br />[Container: Rust, Tauri]
  participant 178 as Codex CLI and App Server<br />[Software System]

  1->>7: Sends a read-only follow-up in the selected Codex conversation
  7->>113: Submits the turn with the current workspace and executable discovery<br />[Tauri IPC]
  113->>178: Resumes the saved conversation and starts the read-only turn<br />[JSON-RPC over stdio using NDJSON]
  178-->>113: Streams reply text for the accepted turn<br />[JSON-RPC over stdio using NDJSON]
  113->>7: Publishes the correlated reply text<br />[Tauri IPC]
  1->>7: Refreshes available agents
  7->>113: Requests a refresh of terminal harness discovery<br />[Tauri IPC]
  113->>7: Returns changed Pi discovery and the same Codex identity<br />[Tauri IPC]
  1->>7: Hides the Agent dock
  1->>7: Reopens the dock and sees the same active reply
  178-->>113: Completes the accepted turn<br />[JSON-RPC over stdio using NDJSON]
  113->>7: Returns the confirmed result for the retained conversation<br />[Tauri IPC]
  7->>113: Requests the saved messages once the turn has settled<br />[Tauri IPC]
  113->>178: Reads the authorized conversation from the saved history<br />[JSON-RPC over stdio using NDJSON]
  178-->>113: Returns the stored messages<br />[JSON-RPC over stdio using NDJSON]
  113->>7: Returns the bounded saved transcript<br />[Tauri IPC]
```

Exported from `AgentConversationDiscoveryRefresh` in the [Structurizr model](workspace.dsl). [C4 dynamic views](https://c4model.com/diagrams/dynamic)
