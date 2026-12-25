# Workspace Search

Supplemental desktop runtime view. See [workspace search and commands](../runtime-reference.md) for behavior and scope.

```mermaid
sequenceDiagram
    actor Developer
    participant Search as Desktop search dialog
    participant Workspace as Native workspace file and text reads
    participant Java as Java language controller and JDT LS
    participant Editor as Document navigation and editor

    Developer->>Search: Search current workspace
    Search->>Search: Capture query, configured sources and workspace generation
    Search->>Workspace: Start independent file and project text reads
    Search->>Java: Request workspace symbols when available
    Workspace-->>Search: One source finishes first
    Search-->>Developer: Show the available matches
    alt Developer opens a result while Java is pending
        Developer->>Search: Select an available match
        Search->>Editor: Open file or reveal location under the current scope
        opt Dialog closes during navigation
            Search->>Editor: Cancel the pending open or reveal
        end
        Search->>Java: Cancel the request when the dialog retires
    else Dialog remains open
        Java-->>Search: Java symbols when ready
        Search-->>Developer: Additional results with the current selection retained
    end
```

```mermaid
sequenceDiagram
    actor Developer
    participant Search as Saved Java Symbols dialog
    participant Native as Selected Java project session
    participant Provider as RefactorKit daemon
    participant Editor as Document navigation and editor

    Developer->>Search: Choose a Maven or evaluated Gradle source set and search
    Search->>Native: Submit query with current project authority
    Native->>Provider: Verify capability and search the exact module and source set
    alt Search is cancelled
        Search->>Native: Cancel the request
        Native->>Provider: Cancel that query
    else Scope and capture are current
        Provider-->>Native: Return compiler declarations and source digests
        Native-->>Search: Publish only verified results for the selected scope
        alt Project context changes
            Search->>Search: Withdraw results from the previous context
        else Developer opens a declaration
            Developer->>Search: Select result
            Search->>Editor: Verify current source before revealing the range
        end
    else Provider refuses the capture
        Native-->>Search: Show the refusal
    end
```
