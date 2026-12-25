# Java Intelligence Components

These C4 component views show the implemented Java intelligence paths. Each view opens one container and shows the other containers or systems it calls. See [ARC42 chapter 5](../arc42/src/05_building_block_view.adoc) for ownership and capability limits.

## Desktop App

Monaco’s Java providers use synchronized document assistance through the Java Language Controller. The Java Cursor Navigation Controller uses the project context and a separate native adapter for RefactorKit queries. The Java tool’s explicit JDT LS queries use a separate cursor controller for definitions, references and call hierarchy. Both provider paths open verified locations through guarded editor navigation.

```mermaid
graph LR
  linkStyle default fill:#ffffff

  subgraph diagram ["Java intelligence in the Desktop App"]
    style diagram fill:#ffffff,stroke:#ffffff

    subgraph 2 ["IDE Application"]
      style 2 fill:#ffffff,stroke:#0b4884,color:#0b4884

      subgraph 7 ["Desktop App"]
        style 7 fill:#ffffff,stroke:#2e6295,color:#2e6295

        20("<div style='font-weight: bold'>Document Navigation Controller</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Owns document-preview<br />visibility and diagnostic<br />navigation; opens through the<br />Desktop Editor Controller<br />before bounded reveal<br />requests.</div>")
        style 20 fill:#85bbf0,stroke:#5d82a8,color:#000000
        40("<div style='font-weight: bold'>Java Project Context Controller</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Presents provider-owned<br />modules, source sets, ordered<br />classpaths and source<br />ownership with explicit SDK<br />settings and saved-context<br />identity; preserves editor<br />drafts and revokes obsolete<br />results.</div>")
        style 40 fill:#85bbf0,stroke:#5d82a8,color:#000000
        41("<div style='font-weight: bold'>Java Cursor Navigation Controller</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Captures saved or immutable<br />draft source, carries the<br />selected project context, and<br />rechecks the reviewed source<br />before opening a location.</div>")
        style 41 fill:#85bbf0,stroke:#5d82a8,color:#000000
        43("<div style='font-weight: bold'>Tauri Java Navigation Adapter</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, Tauri API]</div><div style='font-size: 80%; margin-top:10px'>Translates the Java<br />navigation port into native<br />queries and cancellation and<br />validates correlated results.</div>")
        style 43 fill:#85bbf0,stroke:#5d82a8,color:#000000
        65("<div style='font-weight: bold'>Tauri Adapters</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, Tauri API]</div><div style='font-size: 80%; margin-top:10px'>Typed desktop adapters for<br />workspace, editor, terminal,<br />Pi configuration, Java,<br />RefactorKit, and XCOM<br />boundaries.</div>")
        style 65 fill:#85bbf0,stroke:#5d82a8,color:#000000
        67("<div style='font-weight: bold'>Tauri Java Intelligence Adapter</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, Tauri API]</div><div style='font-size: 80%; margin-top:10px'>Implements completion, hover,<br />signature-help,<br />semantic-token, and<br />cancellation calls; rejects<br />malformed, mismatched, or<br />stale native payloads.</div>")
        style 67 fill:#85bbf0,stroke:#5d82a8,color:#000000
        73("<div style='font-weight: bold'>Java Language Controller</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Owns Java sessions, versioned<br />document sync, diagnostics,<br />Problems projection,<br />semantics, and cancellation<br />with comprehensive identity<br />guards.</div>")
        style 73 fill:#85bbf0,stroke:#5d82a8,color:#000000
        74("<div style='font-weight: bold'>Java Language-Service Navigation</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Binds JDT LS definitions,<br />references and call hierarchy<br />to the current editor cursor.<br />Retires stale requests and<br />reveals only current result<br />locations.</div>")
        style 74 fill:#85bbf0,stroke:#5d82a8,color:#000000
        75("<div style='font-weight: bold'>Guarded Monaco Java Providers</div><div style='font-size: 70%; margin-top: 0px'>[Component: React, Monaco]</div><div style='font-size: 80%; margin-top:10px'>Registers guarded Java<br />semantics, including<br />negotiated full-document<br />semantic tokens, for the<br />exact synchronized model;<br />limits completion edits and<br />renders untrusted Markdown<br />without HTML.</div>")
        style 75 fill:#85bbf0,stroke:#5d82a8,color:#000000
        8("<div style='font-weight: bold'>Desktop Composition Root and IDE UI State</div><div style='font-size: 70%; margin-top: 0px'>[Component: React, Monaco, Zustand]</div><div style='font-size: 80%; margin-top:10px'>Composes tool windows, the<br />editor, feature controllers<br />and the independent Agent<br />dock. The desktop workbench<br />applies live panel sizing<br />locally. Feature lifecycles<br />remain behind ports.</div>")
        style 8 fill:#85bbf0,stroke:#5d82a8,color:#000000
      end

      114("<div style='font-weight: bold'>Rust Backend</div><div style='font-size: 70%; margin-top: 0px'>[Container: Rust, Tauri]</div><div style='font-size: 80%; margin-top:10px'>Authorizes workspace file<br />access and coordinates<br />operating-system resources,<br />local tools and provider<br />sessions.</div>")
      style 114 fill:#438dd5,stroke:#2e6295,color:#ffffff
    end

    65-. "<div>Reads source buffers and<br />saves captured content</div><div style='font-size: 70%'>[Tauri IPC]</div>" .->114
    8-. "<div>Composes preview visibility<br />and diagnostic navigation</div><div style='font-size: 70%'></div>" .->20
    8-. "<div>Hosts saved Java project<br />synchronization and source<br />ownership inspection</div><div style='font-size: 70%'></div>" .->40
    40-. "<div>Uses the typed<br />project-context port without<br />accessing Tauri APIs</div><div style='font-size: 70%'></div>" .->65
    8-. "<div>Provides definitions and<br />references through Monaco's<br />Java navigation interface</div><div style='font-size: 70%'></div>" .->41
    40-. "<div>Supplies the selected saved<br />project and SDK context</div><div style='font-size: 70%'></div>" .->41
    41-. "<div>Requests typed Java<br />navigation for the captured<br />source</div><div style='font-size: 70%'></div>" .->43
    43-. "<div>Invokes cursor queries and<br />cancellation</div><div style='font-size: 70%'>[Tauri IPC]</div>" .->114
    41-. "<div>Opens verified locations<br />through current editor and<br />context guards</div><div style='font-size: 70%'></div>" .->20
    8-. "<div>Uses typed desktop ports</div><div style='font-size: 70%'></div>" .->65
    8-. "<div>Supplies ready editor state,<br />optimistic model changes,<br />saves, and closes</div><div style='font-size: 70%'></div>" .->73
    75-. "<div>Requests guarded semantics<br />and cancellation</div><div style='font-size: 70%'></div>" .->73
    8-. "<div>Routes explicit JDT LS<br />navigation from the Java tool</div><div style='font-size: 70%'></div>" .->74
    74-. "<div>Queries the synchronized<br />buffer and cancels retired<br />requests</div><div style='font-size: 70%'></div>" .->73
    74-. "<div>Rechecks the cursor capture<br />before opening a result</div><div style='font-size: 70%'></div>" .->20
    73-. "<div>Flushes didChange before<br />completion, hover,<br />signature-help, or<br />semantic-token requests</div><div style='font-size: 70%'>[Tauri adapter]</div>" .->67
    67-. "<div>Invokes correlated semantic<br />and cancellation commands</div><div style='font-size: 70%'>[Tauri invoke]</div>" .->114

  end
```

## Rust Backend

The lifecycle and semantic services coordinate JDT LS over the Language Server Protocol. The RefactorKit navigation service checks the selected project session and uses its daemon transport.

```mermaid
graph LR
  linkStyle default fill:#ffffff

  subgraph diagram ["Java intelligence in the Rust Backend"]
    style diagram fill:#ffffff,stroke:#ffffff

    179("<div style='font-weight: bold'>Full Java JDK</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>External non-bundled JDK<br />capability-probed through<br />java and javac; licensing is<br />determined by the user's<br />chosen distribution.</div>")
    style 179 fill:#999999,stroke:#6b6b6b,color:#ffffff
    180("<div style='font-weight: bold'>Eclipse JDT LS</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>External non-bundled EPL-2.0<br />language server with<br />checksum-verified<br />installation of a pinned<br />snapshot.</div>")
    style 180 fill:#999999,stroke:#6b6b6b,color:#ffffff
    181("<div style='font-weight: bold'>RefactorKit Engine</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Supplies capability-qualified<br />analysis, symbols,<br />navigation, imports and<br />reviewed refactoring. Import<br />and general engine commands<br />have separate adapters.</div>")
    style 181 fill:#999999,stroke:#6b6b6b,color:#ffffff

    subgraph 2 ["IDE Application"]
      style 2 fill:#ffffff,stroke:#0b4884,color:#0b4884

      subgraph 111 ["Rust Backend"]
        style 111 fill:#ffffff,stroke:#2e6295,color:#2e6295

        137("<div style='font-weight: bold'>RefactorKit Daemon Tauri Facade</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust, Tauri]</div><div style='font-size: 80%; margin-top:10px'>Inbound commands for<br />capability, read-only Java<br />navigation and project<br />context, import preview,<br />exact-plan Apply, discard,<br />backend rollback, and<br />shutdown.</div>")
        style 137 fill:#85bbf0,stroke:#5d82a8,color:#000000
        140("<div style='font-weight: bold'>RefactorKit NDJSON Transport</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust, NDJSON]</div><div style='font-size: 80%; margin-top:10px'>Owns the fixed-argv daemon<br />process, capped NDJSON<br />request/response transport,<br />timeouts, and fail-closed<br />process termination.</div>")
        style 140 fill:#85bbf0,stroke:#5d82a8,color:#000000
        142("<div style='font-weight: bold'>RefactorKit Java Project Context Service</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Acquires typed read-only<br />project context through an<br />owned daemon session;<br />validates workspace, SDK,<br />provider policies and<br />snapshot/context correlation.</div>")
        style 142 fill:#85bbf0,stroke:#5d82a8,color:#000000
        144("<div style='font-weight: bold'>RefactorKit Java Position Navigation Service</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Queries compiler-backed<br />locations for saved source or<br />an admitted immutable draft,<br />with checked project evidence<br />and workspace-relative paths.</div>")
        style 144 fill:#85bbf0,stroke:#5d82a8,color:#000000
        146("<div style='font-weight: bold'>Java Language Tauri Facade</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust, Tauri]</div><div style='font-size: 80%; margin-top:10px'>Exposes bounded Tauri<br />commands and delegates<br />lifecycle, events, document<br />sync, semantics, and<br />cancellation to the<br />application service.</div>")
        style 146 fill:#85bbf0,stroke:#5d82a8,color:#000000
        148("<div style='font-weight: bold'>Java Language Application Service</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Owns Java session lifecycle,<br />process and document state,<br />event queues, correlation,<br />cancellation, and<br />language-module<br />orchestration.</div>")
        style 148 fill:#85bbf0,stroke:#5d82a8,color:#000000
        161("<div style='font-weight: bold'>Java Protocol, Semantic, Toolchain, and Support Modules</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust, JSON-RPC/LSP]</div><div style='font-size: 80%; margin-top:10px'>Encodes bounded LSP sync,<br />diagnostics, semantics and<br />cancellation; discovers<br />fixed-argv tools and supplies<br />fail-closed synchronization<br />helpers.</div>")
        style 161 fill:#85bbf0,stroke:#5d82a8,color:#000000
      end

      7("<div style='font-weight: bold'>Desktop App</div><div style='font-size: 70%; margin-top: 0px'>[Container: React, Vite, Tauri WebView]</div><div style='font-size: 80%; margin-top:10px'>Composes workspace views,<br />editor buffers and<br />development workflows.<br />Delegates native operations<br />through typed ports.</div>")
      style 7 fill:#438dd5,stroke:#2e6295,color:#ffffff
    end

    7-. "<div>Invokes cursor queries and<br />cancellation</div><div style='font-size: 70%'>[Tauri IPC]</div>" .->137
    137-. "<div>Delegates saved and draft<br />position queries on blocking<br />workers</div><div style='font-size: 70%'></div>" .->144
    144-. "<div>Reuses selected project and<br />SDK configuration validation</div><div style='font-size: 70%'></div>" .->142
    144-. "<div>Uses the captured saved<br />project or revalidates the<br />selected project session</div><div style='font-size: 70%'></div>" .->140
    137-. "<div>Delegates project context and<br />cancellation on blocking<br />workers</div><div style='font-size: 70%'></div>" .->142
    142-. "<div>Discovers capabilities and<br />queries the read-only project<br />context</div><div style='font-size: 70%'></div>" .->140
    7-. "<div>Invokes lifecycle, document,<br />and event commands</div><div style='font-size: 70%'>[Tauri invoke]</div>" .->146
    146-. "<div>Delegates inbound commands to<br />the application service</div><div style='font-size: 70%'></div>" .->148
    148-. "<div>Uses protocol, semantic,<br />toolchain, and support<br />modules</div><div style='font-size: 70%'></div>" .->161
    148-. "<div>Probes complete JDK<br />installations and launches a<br />runtime compatible with JDT<br />LS</div><div style='font-size: 70%'>[Direct fixed argv]</div>" .->179
    148-. "<div>Manages one external process<br />for the active workspace</div><div style='font-size: 70%'>[LSP over stdio]</div>" .->180
    161-. "<div>Synchronizes documents and<br />requests guarded Java<br />semantics</div><div style='font-size: 70%'>[LSP over stdio]</div>" .->180
    140-. "<div>Sends analysis, project<br />context and managed<br />transaction requests to a<br />workspace-bound daemon</div><div style='font-size: 70%'>[JSON-RPC over stdio using NDJSON]</div>" .->181

  end
```

The diagrams are exported from the [Structurizr model](workspace.dsl). [Cursor navigation runtime](runtime-java-cursor-navigation.md) · [Java execution and debugging](../runtime-reference.md) · [Authority for semantic changes](../arc42/src/08_concepts.adoc) · [C4 component views](https://c4model.com/diagrams/component)
