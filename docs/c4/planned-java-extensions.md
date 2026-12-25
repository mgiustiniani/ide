# C4 Planned Java Extensions

These are target views for contextual Java contributions, shared refactoring coordination and additional providers. The planned components are shown in yellow. The current provider boundary is shown in the [implemented Java intelligence views](java-intelligence-components.md). See the [product roadmap](../roadmap.md) for delivery and acceptance.

## Planned desktop components

```mermaid
graph LR
  linkStyle default fill:#ffffff

  subgraph diagram ["Planned Java editor extensions"]
    style diagram fill:#ffffff,stroke:#ffffff

    1["<div style='font-weight: bold'>Developer</div><div style='font-size: 70%; margin-top: 0px'>[Person]</div><div style='font-size: 80%; margin-top:10px'>Edits and reviews source,<br />runs development tools, and<br />authorizes changes in a<br />workspace.</div>"]
    style 1 fill:#08427b,stroke:#052e56,color:#ffffff

    subgraph 2 ["IDE Application"]
      style 2 fill:#ffffff,stroke:#0b4884,color:#0b4884

      subgraph 7 ["Desktop App"]
        style 7 fill:#ffffff,stroke:#2e6295,color:#2e6295

        104("<div style='font-weight: bold'>Java Module Activation Evaluator</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript]</div><div style='font-size: 80%; margin-top:10px'>Evaluates bounded Java module<br />roots, state, confidence, and<br />reasons from explicit or<br />evidence-based inputs.</div>")
        style 104 fill:#fff2cc,stroke:#bf9000,color:#7f6000
        105("<div style='font-weight: bold'>Contextual Java Contribution Coordinator</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Scopes broader project-aware<br />Java contributions and module<br />lifecycle beyond current<br />execution controls.</div>")
        style 105 fill:#fff2cc,stroke:#bf9000,color:#7f6000
        106("<div style='font-weight: bold'>Broader Java Monaco Workflows</div><div style='font-size: 70%; margin-top: 0px'>[Component: React, Monaco]</div><div style='font-size: 80%; margin-top:10px'>Groups Monaco definition,<br />references, symbols,<br />hierarchy, code actions,<br />formatting, rename, and<br />broader IntelliSense<br />workflows.</div>")
        style 106 fill:#fff2cc,stroke:#bf9000,color:#7f6000
        107("<div style='font-weight: bold'>Broader Java Intelligence Coordinator</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript]</div><div style='font-size: 80%; margin-top:10px'>Coordinates broader<br />cursor-based semantic actions<br />and hierarchy beyond current<br />symbol-selection workflows.</div>")
        style 107 fill:#fff2cc,stroke:#bf9000,color:#7f6000
        108("<div style='font-weight: bold'>Shared RefactorKit Change Coordinator</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript]</div><div style='font-size: 80%; margin-top:10px'>Planned semantic-target<br />selection, snapshot-bound<br />review, exact-plan<br />application and editor<br />reconciliation across IDE<br />refactoring entry points.</div>")
        style 108 fill:#fff2cc,stroke:#bf9000,color:#7f6000
        109("<div style='font-weight: bold'>General Java Refactoring Port</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript]</div><div style='font-size: 80%; margin-top:10px'>Defines provider-neutral<br />reviewed preview,<br />application, discard and<br />capability-qualified rollback<br />separately from Java import.</div>")
        style 109 fill:#85bbf0,stroke:#5d82a8,color:#000000
        110("<div style='font-weight: bold'>Additional Provider Adapters</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript]</div><div style='font-size: 80%; margin-top:10px'>Adapts additional framework,<br />remote, search, or semantic<br />providers through typed<br />contracts.</div>")
        style 110 fill:#fff2cc,stroke:#bf9000,color:#7f6000
        72("<div style='font-weight: bold'>Java Language Controller</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Owns Java sessions, versioned<br />document sync, diagnostics,<br />Problems projection,<br />semantics, and cancellation<br />with comprehensive identity<br />guards.</div>")
        style 72 fill:#85bbf0,stroke:#5d82a8,color:#000000
      end

      111("<div style='font-weight: bold'>Rust Backend</div><div style='font-size: 70%; margin-top: 0px'>[Container: Rust, Tauri]</div><div style='font-size: 80%; margin-top:10px'>Authorizes workspace file<br />access and coordinates<br />operating-system resources,<br />local tools and provider<br />sessions.</div>")
      style 111 fill:#438dd5,stroke:#2e6295,color:#ffffff
    end

    1-. "<div>Uses contextual Java tools<br />within an authorized module</div><div style='font-size: 70%'></div>" .->105
    105-. "<div>Uses module roots and<br />activation decisions</div><div style='font-size: 70%'></div>" .->104
    105-. "<div>Scopes broader Java workflows<br />to authorized modules</div><div style='font-size: 70%'></div>" .->106
    1-. "<div>Uses navigation, editing,<br />formatting, rename, and<br />hierarchy workflows</div><div style='font-size: 70%'></div>" .->106
    106-. "<div>Supplies gestures and renders<br />provider-labeled results</div><div style='font-size: 70%'></div>" .->107
    107-. "<div>Reuses synchronization,<br />cancellation, and stale<br />guards</div><div style='font-size: 70%'></div>" .->72
    107-. "<div>Routes planned contextual<br />refactoring requests</div><div style='font-size: 70%'></div>" .->108
    108-. "<div>Requests qualified engine<br />plans and controlled<br />application</div><div style='font-size: 70%'></div>" .->109
    107-. "<div>Requests bounded provider<br />capabilities</div><div style='font-size: 70%'></div>" .->110
    107-. "<div>Uses native semantic and<br />mutation transport</div><div style='font-size: 70%'></div>" .->111
    109-. "<div>Uses reviewed plans and<br />transaction controls</div><div style='font-size: 70%'>[Provider-neutral invocation]</div>" .->111
    110-. "<div>Uses the bounded native<br />adapter boundary</div><div style='font-size: 70%'></div>" .->111

  end
```

## Planned native components

```mermaid
graph LR
  linkStyle default fill:#ffffff

  subgraph diagram ["Planned Java native extensions"]
    style diagram fill:#ffffff,stroke:#ffffff

    180("<div style='font-weight: bold'>Eclipse JDT LS</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>External non-bundled EPL-2.0<br />language server with<br />checksum-verified<br />installation of a pinned<br />snapshot.</div>")
    style 180 fill:#999999,stroke:#6b6b6b,color:#ffffff
    186("<div style='font-weight: bold'>Additional Provider Runtimes</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Additional framework, remote,<br />search, or semantic provider<br />runtimes behind bounded<br />protocols.</div>")
    style 186 fill:#fff2cc,stroke:#bf9000,color:#7f6000

    subgraph 2 ["IDE Application"]
      style 2 fill:#ffffff,stroke:#0b4884,color:#0b4884

      subgraph 111 ["Rust Backend"]
        style 111 fill:#ffffff,stroke:#2e6295,color:#2e6295

        162("<div style='font-weight: bold'>Broader Java Semantic Bridge</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust, JSON-RPC/LSP]</div><div style='font-size: 80%; margin-top:10px'>Transports broader<br />editor-context semantic<br />operations over bounded LSP<br />requests.</div>")
        style 162 fill:#fff2cc,stroke:#bf9000,color:#7f6000
        164("<div style='font-weight: bold'>Additional Runtime Adapters</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Adapts additional provider<br />integrations through<br />workspace, resource, and<br />protocol policies.</div>")
        style 164 fill:#fff2cc,stroke:#bf9000,color:#7f6000
      end

      7("<div style='font-weight: bold'>Desktop App</div><div style='font-size: 70%; margin-top: 0px'>[Container: React, Vite, Tauri WebView]</div><div style='font-size: 80%; margin-top:10px'>Composes workspace views,<br />editor buffers and<br />development workflows.<br />Delegates native operations<br />through typed ports.</div>")
      style 7 fill:#438dd5,stroke:#2e6295,color:#ffffff
    end

    7-. "<div>Uses native semantic and<br />mutation transport</div><div style='font-size: 70%'></div>" .->162
    162-. "<div>Requests broader Java<br />semantic operations</div><div style='font-size: 70%'>[LSP over stdio]</div>" .->180
    7-. "<div>Uses the bounded native<br />adapter boundary</div><div style='font-size: 70%'></div>" .->164
    164-. "<div>Uses approved provider<br />protocols</div><div style='font-size: 70%'></div>" .->186

  end
```

Structurizr views `PlannedJavaDesktopExtensions` and `PlannedJavaNativeExtensions` in [workspace.dsl](workspace.dsl).
