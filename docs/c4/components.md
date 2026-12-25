# C4 Workbench and Native Components

Each view opens one container. See [ARC42 chapter 5](../arc42/src/05_building_block_view.adoc) for the application boundaries.

## Desktop WebView

```mermaid
graph LR
  linkStyle default fill:#ffffff

  subgraph diagram ["Desktop workbench components"]
    style diagram fill:#ffffff,stroke:#ffffff

    subgraph 2 ["IDE Application"]
      style 2 fill:#ffffff,stroke:#0b4884,color:#0b4884

      subgraph 7 ["Desktop App"]
        style 7 fill:#ffffff,stroke:#2e6295,color:#2e6295

        10("<div style='font-weight: bold'>Workspace Entry</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Supplies shared workspace<br />actions to the toolbar,<br />Welcome and Commands. Binds<br />entry views to the current<br />workspace generation.</div>")
        style 10 fill:#85bbf0,stroke:#5d82a8,color:#000000
        112("<div style='font-weight: bold'>Document Structure</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Selects the language view for<br />the active file and rechecks<br />the document before opening a<br />declaration.</div>")
        style 112 fill:#85bbf0,stroke:#5d82a8,color:#000000
        13("<div style='font-weight: bold'>Desktop Editor Controller</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Coordinates guarded file<br />open/create, tab lifecycle,<br />authorized restore/reset, and<br />readiness; rejects<br />completions from stale<br />workspace generations.</div>")
        style 13 fill:#85bbf0,stroke:#5d82a8,color:#000000
        16("<div style='font-weight: bold'>Agent Workbench</div><div style='font-size: 70%; margin-top: 0px'>[Component: React]</div><div style='font-size: 80%; margin-top:10px'>Presents discovered harnesses<br />and retained terminals.<br />Scopes launch forms and<br />feedback to the active<br />workspace. Checks workspace<br />authority before starting or<br />reopening a session.</div>")
        style 16 fill:#85bbf0,stroke:#5d82a8,color:#000000
        23("<div style='font-weight: bold'>Editor Command Controller</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Coordinates buffer changes,<br />saves, tab activation/close<br />and Java document ordering<br />with workspace/effect and<br />buffer-lifetime guards and<br />retained-document<br />resynchronization.</div>")
        style 23 fill:#85bbf0,stroke:#5d82a8,color:#000000
        37("<div style='font-weight: bold'>RefactorKit Symbol Navigation Support</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Provides saved-snapshot<br />TypeScript/JavaScript<br />navigation and<br />capability-qualified Java<br />symbol selection.</div>")
        style 37 fill:#85bbf0,stroke:#5d82a8,color:#000000
        45("<div style='font-weight: bold'>RefactorKit and Clipboard Tauri Adapters</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, Tauri API]</div><div style='font-size: 80%; margin-top:10px'>Provides typed capability,<br />preview, exact-plan Apply,<br />discard, backend rollback,<br />and clipboard ports.</div>")
        style 45 fill:#85bbf0,stroke:#5d82a8,color:#000000
        47("<div style='font-weight: bold'>Desktop Bottom Tool-window Host</div><div style='font-size: 70%; margin-top: 0px'>[Component: React]</div><div style='font-size: 80%; margin-top:10px'>Presents contributed tabs and<br />views with accessible<br />metadata. Keeps retained<br />tools mounted while another<br />tab is selected.</div>")
        style 47 fill:#85bbf0,stroke:#5d82a8,color:#000000
        52("<div style='font-weight: bold'>Database Workbench</div><div style='font-size: 70%; margin-top: 0px'>[Component: React]</div><div style='font-size: 80%; margin-top:10px'>Selects registered provider<br />views and keeps opened views<br />mounted; does not execute or<br />authorize database<br />operations.</div>")
        style 52 fill:#85bbf0,stroke:#5d82a8,color:#000000
        65("<div style='font-weight: bold'>Tauri Adapters</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, Tauri API]</div><div style='font-size: 80%; margin-top:10px'>Typed desktop adapters for<br />workspace, editor, terminal,<br />Pi configuration, Java,<br />RefactorKit, and XCOM<br />boundaries.</div>")
        style 65 fill:#85bbf0,stroke:#5d82a8,color:#000000
        73("<div style='font-weight: bold'>Java Language Controller</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Owns Java sessions, versioned<br />document sync, diagnostics,<br />Problems projection,<br />semantics, and cancellation<br />with comprehensive identity<br />guards.</div>")
        style 73 fill:#85bbf0,stroke:#5d82a8,color:#000000
        8("<div style='font-weight: bold'>Desktop Composition Root and IDE UI State</div><div style='font-size: 70%; margin-top: 0px'>[Component: React, Monaco, Zustand]</div><div style='font-size: 80%; margin-top:10px'>Composes tool windows, the<br />editor, feature controllers<br />and the independent Agent<br />dock. The desktop workbench<br />applies live panel sizing<br />locally. Feature lifecycles<br />remain behind ports.</div>")
        style 8 fill:#85bbf0,stroke:#5d82a8,color:#000000
        9("<div style='font-weight: bold'>Workspace Controller</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Owns registry,<br />authorized-root transitions,<br />and monotonic<br />WorkspaceGeneration;<br />coordinates activation<br />revocation/start and setup<br />correlation.</div>")
        style 9 fill:#85bbf0,stroke:#5d82a8,color:#000000
      end

      113("<div style='font-weight: bold'>Rust Backend</div><div style='font-size: 70%; margin-top: 0px'>[Container: Rust, Tauri]</div><div style='font-size: 80%; margin-top:10px'>Authorizes workspace file<br />access and coordinates<br />operating-system resources,<br />local tools and provider<br />sessions.</div>")
      style 113 fill:#438dd5,stroke:#2e6295,color:#ffffff
    end

    65-. "<div>Reads source buffers and<br />saves captured content</div><div style='font-size: 70%'>[Tauri IPC]</div>" .->113
    8-. "<div>Delegates authorization,<br />switching, and explicit full<br />Workspace Refresh</div><div style='font-size: 70%'></div>" .->9
    8-. "<div>Composes workspace controls<br />and entry dialogs</div><div style='font-size: 70%'>[React composition]</div>" .->10
    10-. "<div>Submits folder requests and<br />registered workspace<br />selections</div><div style='font-size: 70%'>[Application call]</div>" .->9
    9-. "<div>Authorizes the root before<br />registry promotion and<br />dependent native reads</div><div style='font-size: 70%'>[Workspace port]</div>" .->65
    9-. "<div>Restores editor state after<br />authorization and resets it<br />before transitions</div><div style='font-size: 70%'></div>" .->13
    9-. "<div>Replaces stale sessions with<br />the authorized workspace<br />generation</div><div style='font-size: 70%'></div>" .->73
    9-. "<div>Invalidates transient<br />semantic sessions during<br />workspace changes</div><div style='font-size: 70%'></div>" .->37
    8-. "<div>Composes guarded file, tab,<br />restore, and readiness<br />coordination</div><div style='font-size: 70%'></div>" .->13
    8-. "<div>Composes edit, save,<br />activation, and close<br />ordering</div><div style='font-size: 70%'></div>" .->23
    8-. "<div>Hosts the independent dock<br />for the active workspace</div><div style='font-size: 70%'>[React composition]</div>" .->16
    8-. "<div>Wires saved-snapshot search<br />behind the workspace-write<br />policy</div><div style='font-size: 70%'></div>" .->37
    8-. "<div>Contributes one activity for<br />file declarations</div><div style='font-size: 70%'>[React composition]</div>" .->112
    112-. "<div>Uses the approved TypeScript<br />or JavaScript session</div><div style='font-size: 70%'>[Application call]</div>" .->37
    112-. "<div>Reads document symbols for a<br />saved file or a draft</div><div style='font-size: 70%'>[Typed port]</div>" .->45
    13-. "<div>Uses injected editor and<br />file-tree ports within the<br />authorized workspace</div><div style='font-size: 70%'></div>" .->65
    13-. "<div>Supplies a ready document and<br />workspace-safe lifecycle<br />signals</div><div style='font-size: 70%'></div>" .->73
    8-. "<div>Supplies Terminal, HTTP<br />Client, Database and<br />available project Problems</div><div style='font-size: 70%'>[React composition]</div>" .->47
    47-. "<div>Renders database provider<br />views</div><div style='font-size: 70%'></div>" .->52
    16-. "<div>Opens the latest selected<br />changed file in the current<br />workspace</div><div style='font-size: 70%'>[Application call]</div>" .->13
    23-. "<div>Coordinates tab<br />activation/close and buffer<br />persistence</div><div style='font-size: 70%'></div>" .->13
    23-. "<div>Flushes and synchronizes Java<br />documents around editor<br />commands</div><div style='font-size: 70%'></div>" .->73
    45-. "<div>Invokes bounded diagnostic<br />status commands</div><div style='font-size: 70%'>[Tauri invoke]</div>" .->113
    8-. "<div>Uses typed desktop ports</div><div style='font-size: 70%'></div>" .->65
    8-. "<div>Supplies ready editor state,<br />optimistic model changes,<br />saves, and closes</div><div style='font-size: 70%'></div>" .->73

  end
```

## Rust Backend

```mermaid
graph LR
  linkStyle default fill:#ffffff

  subgraph diagram ["Native workspace services"]
    style diagram fill:#ffffff,stroke:#ffffff

    171("<div style='font-weight: bold'>OS File System</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Stores authorized workspaces,<br />service data, RefactorKit<br />metadata, and bounded XCOM<br />transaction state.</div>")
    style 171 fill:#999999,stroke:#6b6b6b,color:#ffffff

    subgraph 2 ["IDE Application"]
      style 2 fill:#ffffff,stroke:#0b4884,color:#0b4884

      subgraph 111 ["Rust Backend"]
        style 111 fill:#ffffff,stroke:#2e6295,color:#2e6295

        112("<div style='font-weight: bold'>Workspace Terminal PTY Manager</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust, portable-pty, Linux procfs]</div><div style='font-size: 80%; margin-top:10px'>Owns trusted Linux shell and<br />agent terminals, including<br />their private launch<br />directories, nonblocking I/O,<br />bounded byte cursors and<br />OS-session cleanup. Revokes<br />old roots and renderer<br />identities.</div>")
        style 112 fill:#85bbf0,stroke:#5d82a8,color:#000000
        114("<div style='font-weight: bold'>Native Agent Conversation Service</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Owns the installed Codex App<br />Server process for bounded<br />history reads and authorized<br />read-only turns.</div>")
        style 114 fill:#85bbf0,stroke:#5d82a8,color:#000000
        121("<div style='font-weight: bold'>Bounded JDBC Command</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Confines the user-selected<br />driver to the active<br />workspace, compiles a private<br />Java bridge with the selected<br />JDK, and runs bounded<br />per-operation metadata and<br />SQL requests.</div>")
        style 121 fill:#85bbf0,stroke:#5d82a8,color:#000000
        128("<div style='font-weight: bold'>Editor Source File Workers</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Captures canonical roots and<br />runs bounded worker-thread<br />source reads and serialized<br />revision-checked atomic saves<br />without blocking the window<br />event loop.</div>")
        style 128 fill:#85bbf0,stroke:#5d82a8,color:#000000
        130("<div style='font-weight: bold'>Editor Recovery Journal</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust, JSON]</div><div style='font-size: 80%; margin-top:10px'>Native-issued main-workspace<br />sessions and worker-thread<br />file-locked atomic journals;<br />bounded private checkpoints<br />and local history, not<br />source-write authority.</div>")
        style 130 fill:#85bbf0,stroke:#5d82a8,color:#000000
        131("<div style='font-weight: bold'>Workspace Registry and Command Handlers</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Owns canonical workspace<br />bindings, the native folder<br />chooser, registry metadata,<br />and workspace markers.</div>")
        style 131 fill:#85bbf0,stroke:#5d82a8,color:#000000
        137("<div style='font-weight: bold'>RefactorKit Daemon Tauri Facade</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust, Tauri]</div><div style='font-size: 80%; margin-top:10px'>Inbound commands for<br />capability, read-only Java<br />navigation and project<br />context, import preview,<br />exact-plan Apply, discard,<br />backend rollback, and<br />shutdown.</div>")
        style 137 fill:#85bbf0,stroke:#5d82a8,color:#000000
        146("<div style='font-weight: bold'>Java Language Tauri Facade</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust, Tauri]</div><div style='font-size: 80%; margin-top:10px'>Exposes bounded Tauri<br />commands and delegates<br />lifecycle, events, document<br />sync, semantics, and<br />cancellation to the<br />application service.</div>")
        style 146 fill:#85bbf0,stroke:#5d82a8,color:#000000
      end

      7("<div style='font-weight: bold'>Desktop App</div><div style='font-size: 70%; margin-top: 0px'>[Container: React, Vite, Tauri WebView]</div><div style='font-size: 80%; margin-top:10px'>Composes workspace views,<br />editor buffers and<br />development workflows.<br />Delegates native operations<br />through typed ports.</div>")
      style 7 fill:#438dd5,stroke:#2e6295,color:#ffffff
    end

    7-. "<div>Reads source buffers and<br />saves captured content</div><div style='font-size: 70%'>[Tauri IPC]</div>" .->128
    128-. "<div>Resolves paths against<br />captured canonical roots</div><div style='font-size: 70%'></div>" .->131
    128-. "<div>Reads source revisions and<br />publishes revision-checked<br />atomic saves</div><div style='font-size: 70%'></div>" .->171
    7-. "<div>Checkpoints and reads<br />workspace-bound buffer<br />versions</div><div style='font-size: 70%'>[Recovery port / Tauri IPC]</div>" .->130
    130-. "<div>Rechecks registered root and<br />main-window authority</div><div style='font-size: 70%'></div>" .->131
    130-. "<div>Writes private atomic<br />checkpoint journals, not<br />project source files</div><div style='font-size: 70%'></div>" .->171
    131-. "<div>Revokes sessions before<br />workspace switching</div><div style='font-size: 70%'></div>" .->130
    7-. "<div>Starts, reads, writes,<br />resizes and stops correlated<br />shell sessions</div><div style='font-size: 70%'>[Tauri IPC]</div>" .->112
    7-. "<div>Sends selected history, turn<br />and cancellation requests</div><div style='font-size: 70%'>[Tauri IPC]</div>" .->114
    7-. "<div>Invokes correlated schema and<br />SQL operations</div><div style='font-size: 70%'>[Tauri IPC]</div>" .->121
    7-. "<div>Invokes cursor queries and<br />cancellation</div><div style='font-size: 70%'>[Tauri IPC]</div>" .->137
    7-. "<div>Invokes allowlisted commands</div><div style='font-size: 70%'>[Tauri invoke]</div>" .->131
    131-. "<div>Reads and writes authorized<br />workspace paths</div><div style='font-size: 70%'></div>" .->171
    114-. "<div>Resolves the current<br />workspace and discovered<br />executable</div><div style='font-size: 70%'>[Native application call]</div>" .->112
    7-. "<div>Invokes lifecycle, document,<br />and event commands</div><div style='font-size: 70%'>[Tauri invoke]</div>" .->146
    7-. "<div>Evaluates bounded module<br />evidence input</div><div style='font-size: 70%'></div>" .->171

  end
```

These overviews use `DesktopAppOverview` and `RustBackendOverview` in [workspace.dsl](workspace.dsl). Broader structural views in the same model use `DesktopAppComponents`, `RustBackendComponents` and `WebAppComponents`.

See also the [Java intelligence](java-intelligence-components.md), [Database Workbench](database-components.md), [Agent Workbench](agent-workbench-components.md) and [XCOM](xcom2-components.md) views.
