# Kotlin Draft Call Hierarchy Runtime

This C4 dynamic view follows a developer from the editor to a saved call site. RefactorKit resolves direct Kotlin calls using the selected source set and the admitted Kotlin and Java drafts. The result is withdrawn when the editor or build context loses authority. If the destination changed on disk, the IDE asks the developer to rerun the command before opening it. [Kotlin editor workflows](../runtime-reference.md)

```mermaid
sequenceDiagram

  actor Developer as Developer<br />[Person]
  participant Desktop as Desktop App<br />[Container: React, Vite, Tauri WebView]
  participant Native as Rust Backend<br />[Container: Rust, Tauri]
  participant Engine as RefactorKit Engine<br />[Software System]
  participant Files as OS File System<br />[Software System]

  Developer->>Desktop: Requests Show Call Hierarchy from the Kotlin editor
  Desktop->>Native: Submits the cursor, selected JVM context and admitted Kotlin and Java draft versions<br />[Tauri IPC]
  Native->>Engine: Requests incoming and outgoing calls for the same captured callable<br />[CLI, NDJSON and LSP over stdio]
  Engine->>Files: Reads saved source and build inputs for the selected source set<br />[Transactional filesystem operations]
  Engine-->>Native: Returns call declarations and sites with their source evidence<br />[CLI, NDJSON and LSP over stdio]
  Native->>Desktop: Returns a hierarchy after correlating both directions or reports a refusal<br />[Tauri IPC]
  Desktop-->>Developer: Shows callers, callees and call sites while the editor capture is current
  Developer->>Desktop: Selects a saved call site
  Desktop->>Native: Requests the saved destination after checking the original capture<br />[Tauri IPC]
  Native->>Files: Reads the authorized destination file
  Native->>Desktop: Returns the saved text for comparison<br />[Tauri IPC]
  Desktop-->>Developer: Opens the exact call site if the saved text still matches
```

The diagram is exported from `KotlinDraftCallHierarchyRuntime` in the [Structurizr model](workspace.dsl).
