# Workspace Folder Opening

Implemented desktop runtime, view `WorkspaceFolderOpening` in the [C4 model](workspace.dsl). See [workspace switching](../runtime-reference.md).

```mermaid
sequenceDiagram
    actor Person
    participant Desktop
    participant Native as Native backend and platform chooser
    participant Storage as Local folder and workspace registry
    Person->>Desktop: Open Folder in Welcome, the toolbar, Workspaces, or Commands
    Desktop->>Desktop: Check workspace transition guards
    Desktop->>Native: Open the platform chooser
    Person->>Native: Choose a local folder or cancel
    alt Folder selected
        Native-->>Desktop: Temporary selection identifier
        Desktop->>Desktop: Recheck the transition guards
        Desktop->>Native: Activate the selected folder
        Native->>Native: Consume the current selection and retire old workspace services
        Native->>Storage: Register the selected workspace
        Native-->>Desktop: Authorized workspace
        Desktop-->>Person: Files from the selected workspace
    else Cancelled
        Native-->>Desktop: No selection
        Desktop-->>Person: Current editor and workspace
    end
```

Welcome, **Recent Workspaces**, the toolbar's **Workspaces** view and **Workspace Explorer** in the Files sidebar use the same registered workspace IDs. Selecting one enters the ordinary guarded switch directly. **New Project** uses the [Java starter flow](../arc42/arc42-template.adoc) or the [XCOM 2 Project Foundry](../arc42/src/05_building_block_view.adoc).

## Clone and open

Supplemental runtime view for the Linux clone workflow.

```mermaid
sequenceDiagram
    actor Person
    participant Desktop
    participant Clone as Native clone service
    participant Git as Installed Git
    participant Registry as Native workspace registry
    Person->>Desktop: Choose a repository and folder name
    Desktop->>Clone: Choose an existing parent directory
    Clone-->>Desktop: Temporary destination selection
    Person->>Desktop: Clone
    Desktop->>Clone: Repository, folder name and selection
    Clone->>Git: Clone into a private directory
    alt Transfer cancelled, failed or retired
        Clone->>Git: Retire the owned process when needed
        Clone-->>Desktop: Report failure and clean up the private checkout
    else Checkout ready and destination still free
        Git-->>Clone: Completed checkout
        Clone->>Clone: Verify authority and publish without replacing a folder
        Clone-->>Desktop: Checkout and new folder selection
        Person->>Desktop: Open Workspace
        Desktop->>Desktop: Recheck draft and operation guards
        Desktop->>Registry: Activate the selected checkout
        Registry-->>Desktop: Authorized workspace
    end
```
