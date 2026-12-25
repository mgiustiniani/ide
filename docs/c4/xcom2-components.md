# C4 XCOM 2 Components

These implemented views show the boundaries for project recognition and recipe inspection. See [ARC42 chapter 5](../arc42/src/05_building_block_view.adoc) for machine setup, Project Foundry and the scope of first-party integration.

## Desktop project recognition

```mermaid
graph LR
  linkStyle default fill:#ffffff

  subgraph diagram ["XCOM 2 Project Activation — Desktop Components"]
    style diagram fill:#ffffff,stroke:#ffffff

    1["<div style='font-weight: bold'>Developer</div><div style='font-size: 70%; margin-top: 0px'>[Person]</div><div style='font-size: 80%; margin-top:10px'>Edits and reviews source,<br />runs development tools, and<br />authorizes changes in a<br />workspace.</div>"]
    style 1 fill:#08427b,stroke:#052e56,color:#ffffff

    subgraph 2 ["IDE Application"]
      style 2 fill:#ffffff,stroke:#0b4884,color:#0b4884

      subgraph 7 ["Desktop App"]
        style 7 fill:#ffffff,stroke:#2e6295,color:#2e6295

        45("<div style='font-weight: bold'>Desktop Left Sidebar Accordion</div><div style='font-size: 70%; margin-top: 0px'>[Component: React]</div><div style='font-size: 80%; margin-top:10px'>Shows File Explorer above<br />Workspace Explorer as<br />independent sections; lists<br />registered workspaces with<br />switch, refresh, loading, and<br />error states.</div>")
        style 45 fill:#85bbf0,stroke:#5d82a8,color:#000000
        74("<div style='font-weight: bold'>Fixed XCOM 2 Feature Descriptor and Contracts</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript]</div><div style='font-size: 80%; margin-top:10px'>Defines first-party machine<br />setup and project activation<br />data without creating a<br />plugin runtime or execution<br />grant.</div>")
        style 74 fill:#85bbf0,stroke:#5d82a8,color:#000000
        8("<div style='font-weight: bold'>Desktop Composition Root and IDE UI State</div><div style='font-size: 70%; margin-top: 0px'>[Component: React, Monaco, Zustand]</div><div style='font-size: 80%; margin-top:10px'>Composes task-oriented tool<br />windows, active-model Monaco<br />layout readiness, feature<br />controllers and the<br />independent Agent dock.<br />Records bounded bootstrap<br />stages and faults. Feature<br />lifecycles remain behind<br />ports.</div>")
        style 8 fill:#85bbf0,stroke:#5d82a8,color:#000000
        82("<div style='font-weight: bold'>XCOM Project Activation Controller</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Evaluates native-issued<br />facts, acknowledges selected<br />opaque handles, and revokes<br />native authority before<br />workspace lifecycle<br />transitions.</div>")
        style 82 fill:#85bbf0,stroke:#5d82a8,color:#000000
        85("<div style='font-weight: bold'>XCOM Native Activation Evidence Tauri Adapter</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, Tauri API]</div><div style='font-size: 80%; margin-top:10px'>Validates begin, opaque<br />acknowledgment, and<br />revocation envelopes without<br />sending roots or<br />configuration back as<br />authority.</div>")
        style 85 fill:#85bbf0,stroke:#5d82a8,color:#000000
        86("<div style='font-weight: bold'>Pure XCOM Module Recognition Evaluator</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript]</div><div style='font-size: 80%; margin-top:10px'>Evaluates recognition policy<br />for exact observations<br />grouped by module root and<br />returns deterministic<br />reasons.</div>")
        style 86 fill:#85bbf0,stroke:#5d82a8,color:#000000
        87("<div style='font-weight: bold'>Pure XCOM Project Activation Evaluator</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript]</div><div style='font-size: 80%; margin-top:10px'>Removes invalid configured<br />authority while preserving an<br />independently strong Option A<br />recognition decision.</div>")
        style 87 fill:#85bbf0,stroke:#5d82a8,color:#000000
        88("<div style='font-weight: bold'>Pure XCOM Configuration Diagnostic Mapper</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript]</div><div style='font-size: 80%; margin-top:10px'>Maps exactly eight bounded<br />codes to fixed,<br />non-interpolated title, file<br />label, summary, remediation,<br />and support identifier.</div>")
        style 88 fill:#85bbf0,stroke:#5d82a8,color:#000000
        89("<div style='font-weight: bold'>Atomic XCOM Configuration Warning</div><div style='font-size: 70%; margin-top: 0px'>[Component: React]</div><div style='font-size: 80%; margin-top:10px'>Renders one shared atomic<br />alert in Workspace Settings<br />and mirrors it only in an<br />independently recognized<br />project activity.</div>")
        style 89 fill:#85bbf0,stroke:#5d82a8,color:#000000
        9("<div style='font-weight: bold'>Workspace Controller</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Owns registry,<br />authorized-root transitions,<br />and monotonic<br />WorkspaceGeneration;<br />coordinates activation<br />revocation/start and setup<br />correlation.</div>")
        style 9 fill:#85bbf0,stroke:#5d82a8,color:#000000
        90("<div style='font-weight: bold'>XCOM 2 Project Activity</div><div style='font-size: 70%; margin-top: 0px'>[Component: React]</div><div style='font-size: 80%; margin-top:10px'>Shows active roots and<br />confidence and hosts<br />build-recipe review only for<br />a native-authorized active<br />module.</div>")
        style 90 fill:#85bbf0,stroke:#5d82a8,color:#000000
        91("<div style='font-weight: bold'>XCOM Build Recipe Review Controller</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Requests token-free<br />inspection for one authorized<br />module and owns metadata<br />review, approval, discard,<br />and UI state; it does not<br />call the consumption seam.</div>")
        style 91 fill:#85bbf0,stroke:#5d82a8,color:#000000
        92("<div style='font-weight: bold'>XCOM Build Recipe Review Service</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript]</div><div style='font-size: 80%; margin-top:10px'>Coordinates metadata review<br />and exposes an async decision<br />seam that revokes before<br />fresh inspection; no<br />production caller or<br />execution capability exists.</div>")
        style 92 fill:#85bbf0,stroke:#5d82a8,color:#000000
        93("<div style='font-weight: bold'>XCOM Build Recipe Review Policy</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript]</div><div style='font-size: 80%; margin-top:10px'>Validates closed metadata,<br />binds the stable<br />inspection-authority<br />generation into the digest,<br />and authorizes identical<br />reviewed facts once.</div>")
        style 93 fill:#85bbf0,stroke:#5d82a8,color:#000000
        94("<div style='font-weight: bold'>XCOM Build Recipe Inspection Tauri Adapter</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, Tauri API]</div><div style='font-size: 80%; margin-top:10px'>Sends only workspaceId,<br />generation, and moduleRoot<br />and rejects metadata outside<br />the closed non-executable<br />contract.</div>")
        style 94 fill:#85bbf0,stroke:#5d82a8,color:#000000
        95("<div style='font-weight: bold'>Default Build Recipe Review</div><div style='font-size: 70%; margin-top: 0px'>[Component: React]</div><div style='font-size: 80%; margin-top:10px'>Presents escaped bounded MIT<br />notice text separately from<br />notice identity, unresolved<br />prerequisites, approval, and<br />discard without execution<br />actions.</div>")
        style 95 fill:#85bbf0,stroke:#5d82a8,color:#000000
      end

      111("<div style='font-weight: bold'>Rust Backend</div><div style='font-size: 70%; margin-top: 0px'>[Container: Rust, Tauri]</div><div style='font-size: 80%; margin-top:10px'>Authorizes workspace file<br />access and coordinates<br />operating-system resources,<br />local tools and provider<br />sessions.</div>")
      style 111 fill:#438dd5,stroke:#2e6295,color:#ffffff
    end

    1-. "<div>Uses the editor and<br />persistent shell controls</div><div style='font-size: 70%'></div>" .->8
    8-. "<div>Delegates authorization,<br />switching, and explicit full<br />Workspace Refresh</div><div style='font-size: 70%'></div>" .->9
    8-. "<div>Hosts File Explorer above<br />Workspace Explorer</div><div style='font-size: 70%'></div>" .->45
    1-. "<div>Collapses sections, switches<br />workspaces, refreshes<br />metadata, and sees errors</div><div style='font-size: 70%'></div>" .->45
    45-. "<div>Requests registry refresh and<br />exact workspace switching</div><div style='font-size: 70%'></div>" .->9
    9-. "<div>Revokes synchronously; starts<br />native evidence after<br />authorization or refresh</div><div style='font-size: 70%'></div>" .->82
    8-. "<div>Composes workspace-scoped<br />project activation</div><div style='font-size: 70%'></div>" .->82
    8-. "<div>Contributes the activity only<br />for active project decisions</div><div style='font-size: 70%'></div>" .->90
    1-. "<div>Reviews configured or<br />recognized activation and<br />safe diagnostics</div><div style='font-size: 70%'></div>" .->90
    1-. "<div>Reads one complete warning in<br />Settings > Workspace ><br />Current workspace</div><div style='font-size: 70%'></div>" .->89
    82-. "<div>Uses immutable activation,<br />configuration, recognition,<br />and correlation contracts</div><div style='font-size: 70%'></div>" .->74
    82-. "<div>Begins native evidence,<br />acknowledges opaque handles,<br />and revokes authority</div><div style='font-size: 70%'>[Tauri adapter]</div>" .->85
    85-. "<div>Invokes begin,<br />acknowledgment, and lifecycle<br />commands</div><div style='font-size: 70%'>[Tauri invoke]</div>" .->111
    82-. "<div>Evaluates the correlated scan<br />snapshot</div><div style='font-size: 70%'></div>" .->86
    82-. "<div>Combines configured intent<br />with independent recognition</div><div style='font-size: 70%'></div>" .->87
    82-. "<div>Exposes current activation<br />and checking state</div><div style='font-size: 70%'></div>" .->8
    8-. "<div>Maps the current correlated<br />diagnostic code</div><div style='font-size: 70%'></div>" .->88
    88-. "<div>Exhaustively maps the eight<br />presentation-safe stop codes</div><div style='font-size: 70%'></div>" .->74
    8-. "<div>Hosts the warning in<br />Workspace Settings after<br />neutral checking</div><div style='font-size: 70%'></div>" .->89
    88-. "<div>Supplies the selected fixed<br />presentation</div><div style='font-size: 70%'></div>" .->89
    82-. "<div>Publishes active decisions;<br />diagnostics grant no activity<br />authority</div><div style='font-size: 70%'></div>" .->90
    90-. "<div>Mirrors the complete warning<br />when recognition<br />independently survives</div><div style='font-size: 70%'></div>" .->89
    8-. "<div>Composes review for one<br />native-authorized active<br />module</div><div style='font-size: 70%'></div>" .->91
    91-. "<div>Requests token-free<br />authorization for a current<br />accepted root</div><div style='font-size: 70%'></div>" .->82
    1-. "<div>Reviews metadata, approves<br />once, or discards without<br />execution</div><div style='font-size: 70%'></div>" .->95
    95-. "<div>Requests inspection, exact<br />approval, or discard</div><div style='font-size: 70%'></div>" .->91
    91-. "<div>Contributes review beneath<br />the matching active module</div><div style='font-size: 70%'></div>" .->90
    91-. "<div>Requests review, approval,<br />and discard decisions</div><div style='font-size: 70%'></div>" .->92
    92-. "<div>Requests metadata with<br />workspaceId, generation, and<br />moduleRoot</div><div style='font-size: 70%'>[Inspection port]</div>" .->94
    94-. "<div>Invokes the strict<br />metadata-only inspection<br />command</div><div style='font-size: 70%'>[Tauri invoke]</div>" .->111
    92-. "<div>Validates, reconciles, and<br />decides exact one-shot<br />metadata authority</div><div style='font-size: 70%'></div>" .->93

  end
```

## Native project evidence

```mermaid
graph LR
  linkStyle default fill:#ffffff

  subgraph diagram ["XCOM 2 Project Activation — Rust Components"]
    style diagram fill:#ffffff,stroke:#ffffff

    171("<div style='font-weight: bold'>OS File System</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Stores authorized workspaces,<br />service data, RefactorKit<br />metadata, and bounded XCOM<br />transaction state.</div>")
    style 171 fill:#999999,stroke:#6b6b6b,color:#ffffff

    subgraph 2 ["IDE Application"]
      style 2 fill:#ffffff,stroke:#0b4884,color:#0b4884

      subgraph 111 ["Rust Backend"]
        style 111 fill:#ffffff,stroke:#2e6295,color:#2e6295

        152("<div style='font-weight: bold'>XCOM Module Configuration Reader</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Reads fixed .ide/xcom2.json<br />and contained roots without<br />XCOM input writes; returns<br />safe codes without path,<br />content, or native-error<br />disclosure.</div>")
        style 152 fill:#85bbf0,stroke:#5d82a8,color:#000000
        153("<div style='font-weight: bold'>XCOM Module Filesystem Evidence Scanner</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Reads only authorized-root<br />entry metadata and exact<br />names; it does not parse<br />content, follow symlinks,<br />write, or accept external<br />roots.</div>")
        style 153 fill:#85bbf0,stroke:#5d82a8,color:#000000
        154("<div style='font-weight: bold'>Native XCOM Activation Authority</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Reserves one positive JS-safe<br />inspection generation once an<br />attempt reaches reservation;<br />accepted authority retains<br />it, and exhaustion fails<br />closed.</div>")
        style 154 fill:#85bbf0,stroke:#5d82a8,color:#000000
        155("<div style='font-weight: bold'>Native XCOM Build Recipe Inspector</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Authorizes token-free<br />active-root requests and<br />returns fresh bounded<br />metadata with the accepted<br />authority's stable<br />generation.</div>")
        style 155 fill:#85bbf0,stroke:#5d82a8,color:#000000
      end

      7("<div style='font-weight: bold'>Desktop App</div><div style='font-size: 70%; margin-top: 0px'>[Container: React, Vite, Tauri WebView]</div><div style='font-size: 80%; margin-top:10px'>Composes workspace views,<br />editor buffers and<br />development workflows.<br />Delegates native operations<br />through typed ports.</div>")
      style 7 fill:#438dd5,stroke:#2e6295,color:#ffffff
    end

    7-. "<div>Invokes begin,<br />acknowledgment, and lifecycle<br />commands</div><div style='font-size: 70%'>[Tauri invoke]</div>" .->154
    154-. "<div>Requests the fixed project<br />configuration for one native<br />attempt</div><div style='font-size: 70%'></div>" .->152
    154-. "<div>Requests bounded convention<br />facts for one native attempt</div><div style='font-size: 70%'></div>" .->153
    152-. "<div>Reads fixed configuration and<br />contained roots without XCOM<br />input writes</div><div style='font-size: 70%'>[Read-only filesystem access]</div>" .->171
    153-. "<div>Reads bounded metadata and<br />exact names below the<br />authorized root</div><div style='font-size: 70%'>[Read-only filesystem metadata]</div>" .->171
    154-. "<div>Binds workspace and module<br />identities for volatile<br />accepted-root authority</div><div style='font-size: 70%'>[Read-only filesystem metadata]</div>" .->171
    7-. "<div>Invokes the strict<br />metadata-only inspection<br />command</div><div style='font-size: 70%'>[Tauri invoke]</div>" .->155
    155-. "<div>Matches the request to<br />accepted authority and<br />obtains its stable generation</div><div style='font-size: 70%'></div>" .->154
    155-. "<div>Reads contained script and<br />dependency metadata without<br />execution</div><div style='font-size: 70%'>[Read-only filesystem access]</div>" .->171
    7-. "<div>Evaluates bounded module<br />evidence input</div><div style='font-size: 70%'></div>" .->171

  end
```

Structurizr views `Xcom2RecognitionDesktopComponents` and `Xcom2RecognitionRustComponents` in [workspace.dsl](workspace.dsl). The same model contains the `Xcom2FoundryDesktopComponents` and `Xcom2FoundryRustComponents` views. [Planned XCOM extensions](planned-xcom2-extensions.md)
