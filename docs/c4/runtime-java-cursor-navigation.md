# Java Cursor Navigation Runtime

This C4 dynamic view follows a Java definition from an unsaved caller to an unopened, saved target in a synchronized project. RefactorKit resolves the binding from the immutable capture. The desktop checks the returned source against the opened file and checks that the original request is still valid before revealing the location. The cursor query uses the daemon’s JSON-RPC transport over NDJSON. [Runtime scenario](../runtime-reference.md)

```mermaid
sequenceDiagram

  actor Developer as Developer<br />[Person]
  participant Desktop as Desktop App<br />[Container: React, Vite, Tauri WebView]
  participant Native as Rust Backend<br />[Container: Rust, Tauri]
  participant Engine as RefactorKit Engine<br />[Software System]
  participant Files as OS File System<br />[Software System]

  Developer->>Desktop: Requests a definition from a Java draft
  Desktop->>Native: Captures the cursor, buffer versions and selected project, then requests analysis<br />[Tauri IPC]
  Native->>Engine: Checks the project session and sends the cursor query over NDJSON<br />[CLI, NDJSON and LSP over stdio]
  Engine->>Files: Reads the saved project inputs used by the compiler<br />[Transactional filesystem operations]
  Engine-->>Native: Returns the exact source location and evidence for the captured text<br />[CLI, NDJSON and LSP over stdio]
  Native-->>Desktop: Returns the correlated location and read-only source text<br />[Tauri IPC]
  Developer->>Desktop: Selects the returned source location
  Desktop->>Native: Rechecks the capture and requests the unopened target file<br />[Tauri IPC]
  Native->>Files: Reads the saved target file
  Native-->>Desktop: Returns the target text for comparison<br />[Tauri IPC]
```

The diagram is exported from `JavaCursorNavigationRuntime` in the [Structurizr model](workspace.dsl). [C4 dynamic views](https://c4model.com/diagrams/dynamic)

## JDT LS Navigation tool

The explicit language-service commands use the synchronized document and the current cursor. The desktop checks that capture again after the reply and before opening a location. [Language-service runtime](../runtime-reference.md)

```mermaid
sequenceDiagram
  actor Developer as Developer<br />[Person]
  participant Desktop as Desktop App<br />[Container: React, Vite, Tauri WebView]
  participant Native as Rust Backend<br />[Container: Rust, Tauri]
  participant Jdt as Eclipse JDT LS<br />[Software System]

  Developer->>Desktop: Requests definitions, references or call hierarchy from JDT LS
  Desktop->>Native: Captures the cursor and synchronized document and requests navigation<br />[Tauri IPC]
  Native->>Jdt: Queries the current Java document version<br />[LSP over stdio]
  Native->>Desktop: Returns correlated Java locations or a refusal<br />[Tauri IPC]
  Desktop-->>Developer: Shows current locations and retires them when the cursor capture changes
  Developer->>Desktop: Selects a location from the current result
  Desktop->>Native: Rechecks the source capture before opening the destination<br />[Tauri IPC]
```

See `JavaLanguageServiceNavigationRuntime` in the [Structurizr model](workspace.dsl).
