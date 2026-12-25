# Java Debugger Attachment and Class Reload

These implemented interactions describe debugger ownership and class redefinition. [Runtime behavior and limits](../arc42/arc42-template.adoc) · [Decision](../adr/0021-structured-java-debugging-through-an-owned-jdi-process.md)

## Attach and inspect an external JVM

The debugger owns the connection and verifies the local file used for source locations. The external JVM continues independently and retains its application output. A local file match does not establish the origin of loaded bytecode. [Structurizr view `JavaAttachDebugSession`](workspace.dsl)

```mermaid
sequenceDiagram

  actor 1 as Developer<br />[Person]
  participant 7 as Desktop App<br />[Container: React, Vite, Tauri WebView]
  participant 111 as Rust Backend<br />[Container: Rust, Tauri]
  participant 171 as OS File System<br />[Software System]
  participant 165 as JDI Debugger Helper<br />[Container: Java, JDI]
  participant 169 as Externally Started Java VM<br />[Software System]

  1->>7: Grants workspace trust and requests Attach for a JDWP host and port
  7->>111: Submits the endpoint and current workspace authority<br />[Tauri IPC]
  111->>171: Captures bounded saved Java sources under the selected project
  111->>165: Starts the owned debugger helper with the selected JDK<br />[Private transfer and typed result]
  165->>169: Opens a debugger connection to the existing JVM<br />[JDI SocketAttach/JDWP]
  165->>111: Reports the connected runtime state<br />[Bounded typed state]
  1->>7: Selects a suspended frame or adds a source breakpoint
  7->>111: Requests source or breakpoint inspection for the current session<br />[Tauri IPC]
  111->>171: Checks the uniquely mapped local file against its captured contents
  111->>165: Sends an admitted breakpoint request for the captured source<br />[Private transfer and typed result]
  165->>169: Checks the executable location and installs the requested breakpoint<br />[JDI SocketAttach/JDWP]
  165->>111: Reports the actual breakpoint state<br />[Bounded typed state]
  111->>7: Shows the verified local location and runtime state<br />[Tauri IPC]
  1->>7: Selects Detach
  7->>111: Requests retirement of the current attachment<br />[Tauri IPC]
  111->>165: Closes the owned debugger session<br />[Private transfer and typed result]
  165->>169: Disposes the connection and leaves the target running<br />[JDI SocketAttach/JDWP]
```

## Review and reload compiled classes

```mermaid
sequenceDiagram
    actor Person
    participant UI as Java Run and execution controller
    participant Adapter as Java execution adapter
    participant Native as Rust debugger session
    participant Build as Selected JDK or project build tool
    participant Storage as Private transfer file
    participant Helper as Owned JDI helper
    participant VM as Connected JVM
    Person->>UI: Refresh loaded JVM classes
    UI->>Adapter: Read-only class-list action
    Adapter->>Native: Current trusted workspace/session
    Native->>Helper: listLoadedClasses
    Helper->>VM: Enumerate prepared types
    VM-->>Helper: Bounded supported binary names and class-loader counts
    Helper-->>Native: Structured loaded-class state
    Native-->>UI: Names for class-name suggestions
    Note over UI,VM: Names do not identify a workspace source or output file
    Person->>UI: Choose Build and review changed classes
    UI->>UI: Save dirty editor buffers
    UI->>Adapter: Build request bound to active JDI session
    Adapter->>Native: Typed workspace/session request and trust
    Native->>Native: Validate current trusted JDI authority
    Native->>Native: Hash existing unambiguous outputs for listed JVM names
    Native->>Build: Run a separate build task
    Build-->>Native: Exit status and bounded output
    Native->>Native: Recheck scope and compare compiled files
    Native-->>UI: Build result and changed files, or comparison unavailable
    Note over UI,VM: File changes do not establish the bytes loaded by the JVM
    alt No usable changed-class selection
        UI-->>Person: Show actual build result and comparison status; no proposal is applied
    else Changed compiled files are available
    Person->>UI: Review and use changed classes; explicitly request Reload
    UI->>Adapter: Current trust, workspace, session and stop
    Adapter->>Native: Typed class reload request
    Native->>Native: Validate authority and actual VM capability
    Native->>Native: Refuse bytes that differ from the reviewed file hashes
    Native->>Storage: Capture bounded compiled bytes and integrity hash
    Native->>Native: Recheck state and retire local source binding
    Native->>Helper: Queue transfer path, hash and request identity
    Native-->>UI: Queued, without claiming application success
    Helper->>Storage: Read and verify captured transfer
    Helper->>VM: Resolve unique loaded types
    Helper->>VM: Redefine selected classes through JDI
    alt JVM accepts definitions
        VM-->>Helper: Actual redefinition returns
        Helper->>Helper: Retire affected breakpoints and old suspended identities
        Helper-->>Native: Applied result and refreshed runtime state
        Native-->>UI: Applied; active obsolete frames remain visible
    else JVM refuses the change
        VM-->>Helper: Actual error
        Helper-->>Native: Failed result
        Native-->>UI: Visible JVM refusal
    end
    Note over UI,Build: Manual Build and reload retains preselected files and the same build/session guards.
    Note over UI,VM: Review and compilation alone never request redefinition. Manual Reload does not build.
    Native->>Storage: Remove acknowledged transfer file
    end
    Note over Native,VM: Stop or Detach closes the owned helper; attachment preserves the external target.
    Note over Native,Build: Stop/Detach also cancels a build running beside this debugger session.
```
