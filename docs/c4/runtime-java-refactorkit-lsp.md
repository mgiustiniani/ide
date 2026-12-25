# RefactorKit Java Draft Review and Transactions

The RefactorKit language server proposes versioned edits. The IDE applies the reviewed edit to captured buffers and writes source only when the developer saves. The [managed saved-source flow](runtime-java-managed-refactoring.md) has separate transaction ownership. [Runtime scope](../arc42/arc42-template.adoc) · [Verification](../arc42/verification/java-intelligence-and-refactoring.md#java-draft-review-and-transport)

## Apply a client-managed LSP proposal

```mermaid
sequenceDiagram
    actor Developer
    participant Monaco as Monaco Java editor
    participant App as Desktop application
    participant Project as Java Project controller
    participant Adapter as Tauri refactoring adapter
    participant Native as Native RefactorKit LSP client
    participant LSP as RefactorKit LSP server
    participant Disk as Workspace files

    App->>Adapter: Discover capabilities for workspace, generation and project JDK
    Adapter->>Native: Typed capability request
    Native->>Native: Verify active workspace and selected project JDK
    Native->>LSP: Start process and initialize with workspace root
    LSP-->>Native: Advertised execute-command capabilities
    Native->>LSP: shutdown and exit
    Native-->>Adapter: Available operations or explicit unavailability
    Adapter-->>App: Capability-gated Java actions

    opt Advertised field review requires fresh project context
        Developer->>App: Search for the field review in Commands
        App-->>Developer: Offer Java Project synchronization
        Developer->>App: Select the synchronization command
        App->>Project: Synchronize saved project inputs
        Project-->>App: Verified context or a refusal
    end

    Developer->>Monaco: Request a Java refactoring
    Monaco->>App: Active source, cursor or selection
    App->>App: Bind the current project context and capture versioned Java buffers
    App->>Adapter: Preview request for current workspace generation
    Adapter->>Native: Operation, selected project root and JDK, Java documents
    Native->>Native: Verify workspace identity, generation, project root, paths and versions
    Native->>Native: Measure each serialized document notification
    break A document notification exceeds the provider's request limit
        Native-->>Adapter: Refusal naming the oversized Java file
        Adapter-->>App: Show the refusal and preserve all drafts
    end
    Native->>LSP: Start process and initialize with selected Java project root
    loop Each saved Java document in selected project
        Native->>LSP: textDocument/didOpen with captured version and buffer text
    end
    Native->>LSP: workspace/executeCommand with operation arguments
    LSP-->>Native: Client-managed versioned WorkspaceEdit
    Native->>Native: Check ownership, versions, workspace paths and operation shape
    Native->>LSP: shutdown and exit
    Native-->>Adapter: Normalized proposal or explicit refusal
    Adapter-->>App: Preview for the captured documents
    App->>App: Stage exact before/after transaction without mutation
    App-->>Developer: Review proposed editor changes
    Note over Developer,App: Escape dismisses the review and retires any pending reply

    Developer->>App: Apply to editor buffers
    App->>App: Recheck workspace generation, project context, JDK and every captured buffer
    App->>Monaco: Commit the reviewed edits to unsaved buffers together
    opt Extract Superclass proposes CreateFile
        App->>Monaco: Open generated Java source as a dirty tab
        Note over Monaco,Disk: No workspace file is written by Apply
        Developer->>Monaco: Save generated source
        Monaco->>Disk: Create file atomically without overwriting a new destination
        Disk-->>App: Save succeeds or reports a destination conflict
        App->>App: Refresh the file tree after successful first save
    end
```

## Commit a durable editor transaction

The daemon prepares and confirms the journaled transaction. Its scoped file phase preserves saved source bytes during approved moves. The editor commits the captured draft text under its own guard. A lost acknowledgement leaves recovery available for a known transaction. [Transaction and recovery rules](../arc42/arc42-template.adoc) · [Structurizr view `JavaDurableDraftTransaction`](workspace.dsl)

```mermaid
sequenceDiagram

  actor 1 as Developer<br />[Person]
  participant 7 as Desktop App<br />[Container: React, Vite, Tauri WebView]
  participant 111 as Rust Backend<br />[Container: Rust, Tauri]
  participant 181 as RefactorKit Engine<br />[Software System]
  participant 171 as OS File System<br />[Software System]

  1->>7: Approves the reviewed draft change for the captured buffers
  7->>111: Acquires the editor guard and submits the approved plan and current documents<br />[Tauri IPC]
  111->>181: Prepares the exact retained editor plan<br />[CLI, NDJSON and LSP over stdio]
  181-->>111: Returns the journaled transaction and versioned workspace edits<br />[CLI, NDJSON and LSP over stdio]
  111->>7: Returns the prepared editor transformation<br />[Tauri IPC]
  7->>111: Stages the edits and requests the guarded file phase<br />[Tauri IPC]
  111->>171: Moves approved paths without overwriting existing files or saving draft text
  111->>7: Acknowledges exact file effects and saved revisions<br />[Tauri IPC]
  7->>111: Commits editor buffers and submits their actual text and versions for confirmation<br />[Tauri IPC]
  111->>181: Confirms the resulting document state against the journal<br />[CLI, NDJSON and LSP over stdio]
  181-->>111: Returns the correlated transaction outcome<br />[CLI, NDJSON and LSP over stdio]
  111->>7: Returns the confirmed result for the current editor transaction<br />[Tauri IPC]
```
