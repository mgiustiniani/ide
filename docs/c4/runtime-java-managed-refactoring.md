# Managed Java Refactoring Runtime

These C4 dynamic views show ordered cleanup of one saved Java file in a synchronized project. The Desktop App owns the review and editor write guard. The Rust Backend validates and transports the approved intent. The RefactorKit Engine owns the semantic plan and transaction on saved files. See [ARC42 chapter 6](../arc42/arc42-template.adoc) for admission, ownership and recovery.

## Review and Apply

The developer has selected a project SDK and synchronized the project. Each managed command uses the daemon's JSON-RPC transport. The preview is read-only with respect to project source files. A separate approval lets RefactorKit commit the exact reviewed plan.

```mermaid
sequenceDiagram

  actor Developer as Developer<br />[Person]
  participant Desktop as Desktop App<br />[Container: React, Vite, Tauri WebView]
  participant Native as Rust Backend<br />[Container: Rust, Tauri]
  participant Engine as RefactorKit Engine<br />[Software System]
  participant Files as OS File System<br />[Software System]

  Developer->>Desktop: Requests cleanup of a saved Java file
  Desktop->>Native: Requests preview for the exact file and project context<br />[Tauri IPC]
  Native->>Engine: Requests refactor.preview to organize imports then format<br />[JSON-RPC over stdio using NDJSON]
  Engine->>Files: Reads the saved project inputs<br />[Transactional filesystem operations]
  Engine-->>Native: Returns the retained plan, rendered diff and context evidence<br />[JSON-RPC over stdio using NDJSON]
  Native-->>Desktop: Returns the correlated preview for review<br />[Tauri IPC]
  Developer->>Desktop: Approves the displayed plan
  Desktop->>Native: Acquires editor write protection and submits the reviewed plan<br />[Tauri IPC]
  Native->>Engine: Sends refactor.apply for the retained plan and context<br />[JSON-RPC over stdio using NDJSON]
  Engine->>Files: Rechecks the snapshot and commits the reviewed file change<br />[Transactional filesystem operations]
  Engine-->>Native: Returns the transaction, changed file and committed snapshot<br />[JSON-RPC over stdio using NDJSON]
  Native-->>Desktop: Returns the confirmed result and affected file<br />[Tauri IPC]
  Desktop->>Native: Requests a fresh read for editor reconciliation<br />[Tauri IPC]
  Native->>Files: Reads the saved post-image and its revision
```

## Rollback

The developer requests Rollback for the confirmed transaction. If the saved file changed after Apply, the snapshot guard can refuse before any write. The IDE preserves the external edit and offers explicit retry for that confirmed pre-write refusal. When the result of a submitted write is unknown, the IDE asks the developer to inspect disk state. [Rollback and reconciliation](../arc42/arc42-template.adoc)

```mermaid
sequenceDiagram

  actor Developer as Developer<br />[Person]
  participant Desktop as Desktop App<br />[Container: React, Vite, Tauri WebView]
  participant Native as Rust Backend<br />[Container: Rust, Tauri]
  participant Engine as RefactorKit Engine<br />[Software System]
  participant Files as OS File System<br />[Software System]

  Developer->>Desktop: Chooses Rollback for the confirmed transaction
  Desktop->>Native: Acquires editor write protection and requests guarded rollback<br />[Tauri IPC]
  Native->>Engine: Sends patch.rollback with the transaction and committed snapshot<br />[JSON-RPC over stdio using NDJSON]
  Engine->>Files: Rechecks the post-image and restores the original saved source<br />[Transactional filesystem operations]
  Engine-->>Native: Returns the confirmed restoration and inverse file change<br />[JSON-RPC over stdio using NDJSON]
  Native-->>Desktop: Returns the correlated rollback result<br />[Tauri IPC]
  Desktop->>Native: Requests a fresh read for editor reconciliation<br />[Tauri IPC]
  Native->>Files: Reads the restored source and its revision
```

The diagrams are derived from `JavaSavedCleanupReviewAndApply` and `JavaSavedCleanupRollback` in the [Structurizr model](workspace.dsl). The [draft editor review](runtime-java-refactorkit-lsp.md) has separate write ownership. [C4 dynamic views](https://c4model.com/diagrams/dynamic)
