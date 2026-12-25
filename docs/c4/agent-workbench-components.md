# Agent Workbench Components

These C4 component views describe the separate terminal, conversation and model paths. [Architecture and authority](../arc42/src/05_building_block_view.adoc)

## Desktop App

The Workbench composes an independent Pi screen, terminal options, saved model preferences and the conversation views supplied by the discovered harnesses.

```mermaid
graph LR
  linkStyle default fill:#ffffff

  subgraph diagram ["Agent Workbench components in the Desktop App"]
    style diagram fill:#ffffff,stroke:#ffffff

    subgraph 2 ["IDE Application"]
      style 2 fill:#ffffff,stroke:#0b4884,color:#0b4884

      subgraph 7 ["Desktop App"]
        style 7 fill:#ffffff,stroke:#2e6295,color:#2e6295

        15("<div style='font-weight: bold'>Terminal Controller</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Coordinates trusted workspace<br />PTYs, bounded raw output<br />replay, acknowledgements of<br />accepted input bytes, resize<br />ordering and<br />workspace/renderer/session<br />identity checks.</div>")
        style 15 fill:#85bbf0,stroke:#5d82a8,color:#000000
        16("<div style='font-weight: bold'>Agent Workbench</div><div style='font-size: 70%; margin-top: 0px'>[Component: React]</div><div style='font-size: 80%; margin-top:10px'>Presents discovered harnesses<br />and retained terminals.<br />Scopes launch forms and<br />feedback to the active<br />workspace. Checks workspace<br />authority before starting or<br />reopening a session.</div>")
        style 16 fill:#85bbf0,stroke:#5d82a8,color:#000000
        17("<div style='font-weight: bold'>Harness Conversation Views</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Keeps drafts by conversation<br />and retains active replies<br />when the dock is hidden.<br />Retires drafts, reads and<br />streamed results when the<br />selected harness or workspace<br />loses authority.</div>")
        style 17 fill:#85bbf0,stroke:#5d82a8,color:#000000
        18("<div style='font-weight: bold'>Saved Local Model Profiles</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript]</div><div style='font-size: 80%; margin-top:10px'>Manages named launch<br />preferences by workspace and<br />harness. The Workbench<br />verifies the current model<br />catalog before starting a<br />terminal.</div>")
        style 18 fill:#85bbf0,stroke:#5d82a8,color:#000000
        27("<div style='font-weight: bold'>Workspace Pi Agent Screen</div><div style='font-size: 70%; margin-top: 0px'>[Component: React]</div><div style='font-size: 80%; margin-top:10px'>Hosts raw Pi transport,<br />caller-authorized session<br />detail, rootless<br />retained-session summaries,<br />and bounded read-only<br />accessories.</div>")
        style 27 fill:#85bbf0,stroke:#5d82a8,color:#000000
        65("<div style='font-weight: bold'>Tauri Adapters</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, Tauri API]</div><div style='font-size: 80%; margin-top:10px'>Typed desktop adapters for<br />workspace, editor, terminal,<br />Pi configuration, Java,<br />RefactorKit, and XCOM<br />boundaries.</div>")
        style 65 fill:#85bbf0,stroke:#5d82a8,color:#000000
      end

      114("<div style='font-weight: bold'>Rust Backend</div><div style='font-size: 70%; margin-top: 0px'>[Container: Rust, Tauri]</div><div style='font-size: 80%; margin-top:10px'>Authorizes workspace file<br />access and coordinates<br />operating-system resources,<br />local tools and provider<br />sessions.</div>")
      style 114 fill:#438dd5,stroke:#2e6295,color:#ffffff
    end

    65-. "<div>Reads source buffers and<br />saves captured content</div><div style='font-size: 70%'>[Tauri IPC]</div>" .->114
    15-. "<div>Invokes the provider-neutral<br />workspace terminal port</div><div style='font-size: 70%'></div>" .->65
    16-. "<div>Keeps the existing Pi view<br />alongside terminal harnesses</div><div style='font-size: 70%'>[React composition]</div>" .->27
    16-. "<div>Refreshes discovery and<br />submits trusted launch and<br />retained-session actions</div><div style='font-size: 70%'>[Harness ports]</div>" .->15
    16-. "<div>Presents the conversation<br />actions supplied by the<br />discovered harness</div><div style='font-size: 70%'>[React composition]</div>" .->17
    17-. "<div>Reads available history and<br />streams turns for the<br />selected harness</div><div style='font-size: 70%'>[Harness port]</div>" .->15
    16-. "<div>Saves and recalls editable<br />endpoint preferences</div><div style='font-size: 70%'>[Application call]</div>" .->18
    18-. "<div>Requests validated<br />local-model preference reads<br />and writes</div><div style='font-size: 70%'>[Typed adapter]</div>" .->65

  end
```

## Rust Backend

The workspace terminal manager and the dedicated Pi runtime own separate PTYs. Both use installed-agent discovery on Linux. The conversation service admits registered operations for the captured workspace and dispatches them to the Codex adapter. Configured Pi sessions use the selected loopback model service.

```mermaid
graph LR
  linkStyle default fill:#ffffff

  subgraph diagram ["Agent Workbench components in the Rust Backend"]
    style diagram fill:#ffffff,stroke:#ffffff

    180("<div style='font-weight: bold'>Pi Interactive Runtime</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Runs the real native terminal<br />UI and exclusively owns<br />conversation history, tools,<br />model selection, commands,<br />extensions, trust,<br />compaction, and retry.</div>")
    style 180 fill:#999999,stroke:#6b6b6b,color:#ffffff
    181("<div style='font-weight: bold'>Codex CLI and App Server</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Owns Codex terminal<br />interaction, model<br />configuration and saved<br />conversations. The App Server<br />supplies history and<br />read-only turns to the<br />Workbench.</div>")
    style 181 fill:#999999,stroke:#6b6b6b,color:#ffffff
    182("<div style='font-weight: bold'>Synapse-LIE</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Runs local model inference<br />for Pi when its provider<br />profile selects the loopback<br />service.</div>")
    style 182 fill:#999999,stroke:#6b6b6b,color:#ffffff

    subgraph 2 ["IDE Application"]
      style 2 fill:#ffffff,stroke:#0b4884,color:#0b4884

      subgraph 114 ["Rust Backend"]
        style 114 fill:#ffffff,stroke:#2e6295,color:#2e6295

        115("<div style='font-weight: bold'>Workspace Terminal PTY Manager</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust, portable-pty, Linux procfs]</div><div style='font-size: 80%; margin-top:10px'>Owns trusted Linux shell and<br />agent terminals, including<br />their private launch<br />directories, nonblocking I/O,<br />bounded byte cursors and<br />OS-session cleanup. Revokes<br />old roots and renderer<br />identities.</div>")
        style 115 fill:#85bbf0,stroke:#5d82a8,color:#000000
        116("<div style='font-weight: bold'>Native Terminal Harness Contributions</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Discovers installed Pi and<br />Codex and supplies their<br />launch arguments and<br />environment. The configured<br />Pi contribution supplies its<br />model and settings files.</div>")
        style 116 fill:#85bbf0,stroke:#5d82a8,color:#000000
        117("<div style='font-weight: bold'>Installed Agent Discovery</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Resolves executable files<br />from absolute PATH entries<br />outside the workspace on<br />Linux.</div>")
        style 117 fill:#85bbf0,stroke:#5d82a8,color:#000000
        118("<div style='font-weight: bold'>Native Agent Conversation Service</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Checks workspace, renderer<br />and request authority. Admits<br />registered conversation<br />operations and owns turn<br />registration and<br />cancellation.</div>")
        style 118 fill:#85bbf0,stroke:#5d82a8,color:#000000
        119("<div style='font-weight: bold'>Codex Conversation Adapter</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Supplies Codex App Server<br />launch arguments,<br />conversation identity<br />validation, history<br />projection and read-only<br />turns.</div>")
        style 119 fill:#85bbf0,stroke:#5d82a8,color:#000000
        120("<div style='font-weight: bold'>Local Model Preference Store</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Saves validated launch<br />preferences atomically in<br />application data for the<br />current workspace activation.</div>")
        style 120 fill:#85bbf0,stroke:#5d82a8,color:#000000
        139("<div style='font-weight: bold'>Per-workspace Pi PTY Runtime</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust, portable-pty]</div><div style='font-size: 80%; margin-top:10px'>Owns workspace roots, Pi<br />processes, PTYs, generations,<br />attachments, transport tails,<br />current snapshots, and<br />rootless retained summaries.</div>")
        style 139 fill:#85bbf0,stroke:#5d82a8,color:#000000
      end

      7("<div style='font-weight: bold'>Desktop App</div><div style='font-size: 70%; margin-top: 0px'>[Container: React, Vite, Tauri WebView]</div><div style='font-size: 80%; margin-top:10px'>Composes workspace views,<br />editor buffers and<br />development workflows.<br />Delegates native operations<br />through typed ports.</div>")
      style 7 fill:#438dd5,stroke:#2e6295,color:#ffffff
    end

    7-. "<div>Starts, reads, writes,<br />resizes and stops correlated<br />shell sessions</div><div style='font-size: 70%'>[Tauri IPC]</div>" .->115
    7-. "<div>Sends selected history, turn<br />and cancellation requests</div><div style='font-size: 70%'>[Tauri IPC]</div>" .->118
    7-. "<div>Reads or replaces profiles<br />for the active workspace</div><div style='font-size: 70%'>[Tauri IPC]</div>" .->120
    139-. "<div>Resolves Pi for initial<br />attachment and restart on<br />Linux</div><div style='font-size: 70%'>[Rust call]</div>" .->117
    139-. "<div>Starts fixed argv, exchanges<br />bytes, and resizes the<br />authorized workspace PTY</div><div style='font-size: 70%'>[Portable PTY]</div>" .->180
    180-. "<div>Requests inference through<br />the selected provider profile</div><div style='font-size: 70%'>[OpenAI-compatible HTTP on loopback]</div>" .->182
    115-. "<div>Discovers available<br />harnesses, rechecks<br />executables and obtains the<br />selected launch configuration</div><div style='font-size: 70%'>[Native application call]</div>" .->116
    115-. "<div>Starts a separate Pi session<br />after workspace terminal<br />trust</div><div style='font-size: 70%'>[Portable PTY]</div>" .->180
    115-. "<div>Starts a separate Codex<br />terminal after workspace<br />terminal trust</div><div style='font-size: 70%'>[Portable PTY]</div>" .->181
    118-. "<div>Resolves the current<br />workspace and discovered<br />executable</div><div style='font-size: 70%'>[Native application call]</div>" .->115
    118-. "<div>Selects the registered<br />conversation operation</div><div style='font-size: 70%'>[Native application call]</div>" .->116
    116-. "<div>Registers history, follow-up<br />and conversation start</div><div style='font-size: 70%'>[Native composition]</div>" .->119
    116-. "<div>Selects eligible executables<br />for discovery and launch<br />admission</div><div style='font-size: 70%'>[Rust call]</div>" .->117
    118-. "<div>Runs an admitted operation<br />with its workspace authority<br />and process slot</div><div style='font-size: 70%'>[Native application call]</div>" .->119
    119-. "<div>Reads saved history and runs<br />bounded read-only turns</div><div style='font-size: 70%'>[JSON-RPC over stdio using NDJSON]</div>" .->181
    115-. "<div>Reads the selected local<br />model catalog before starting<br />Pi</div><div style='font-size: 70%'>[HTTP GET on loopback]</div>" .->182

  end
```

These implemented views are exported from the [Structurizr model](workspace.dsl). [Conversation runtime](runtime-agent-conversation.md) · [C4 component views](https://c4model.com/diagrams/component)
