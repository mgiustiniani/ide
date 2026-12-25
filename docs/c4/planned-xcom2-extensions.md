# C4 Planned XCOM 2 Extensions

The target views show design candidates for contextual language and build contributions, and separately authorized provisioning. Yellow components are planned. See the [implemented XCOM views](xcom2-components.md) and [ARC42 roadmap](../roadmap.md).

## Planned desktop components

```mermaid
graph LR
  linkStyle default fill:#ffffff

  subgraph diagram ["Planned XCOM 2 desktop extensions"]
    style diagram fill:#ffffff,stroke:#ffffff

    1["<div style='font-weight: bold'>Developer</div><div style='font-size: 70%; margin-top: 0px'>[Person]</div><div style='font-size: 80%; margin-top:10px'>Edits and reviews source,<br />runs development tools, and<br />authorizes changes in a<br />workspace.</div>"]
    style 1 fill:#08427b,stroke:#052e56,color:#ffffff

    185("<div style='font-weight: bold'>Optional Steam and Prefix Provisioning</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Separately authorized Steam,<br />compatibility-prefix,<br />package-manager, and<br />interactive setup services.</div>")
    style 185 fill:#fff2cc,stroke:#bf9000,color:#7f6000

    subgraph 2 ["IDE Application"]
      style 2 fill:#ffffff,stroke:#0b4884,color:#0b4884

      subgraph 7 ["Desktop App"]
        style 7 fill:#ffffff,stroke:#2e6295,color:#2e6295

        100("<div style='font-weight: bold'>XCOM Confirmation and External-root Grants</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Adds manual confirmation and<br />separately authorized<br />external roots without<br />weakening project-contained<br />activation.</div>")
        style 100 fill:#fff2cc,stroke:#bf9000,color:#7f6000
        101("<div style='font-weight: bold'>Contextual XCOM Contribution Coordinator</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript, React]</div><div style='font-size: 80%; margin-top:10px'>Scopes Problems, Build,<br />Tests, Logs, and XCOM tools<br />to modules authorized beyond<br />recognition-only mode.</div>")
        style 101 fill:#fff2cc,stroke:#bf9000,color:#7f6000
        102("<div style='font-weight: bold'>Optional Steam and Prefix Provisioning</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript]</div><div style='font-size: 80%; margin-top:10px'>Describes separately<br />authorized Steam,<br />compatibility-prefix,<br />package-manager, and<br />interactive setup work.</div>")
        style 102 fill:#fff2cc,stroke:#bf9000,color:#7f6000
        103("<div style='font-weight: bold'>XCOM 2 Language and Build Adapters</div><div style='font-size: 70%; margin-top: 0px'>[Component: TypeScript]</div><div style='font-size: 80%; margin-top:10px'>Provides bounded project<br />language and build<br />interactions only after their<br />own activation and<br />authorization policy.</div>")
        style 103 fill:#fff2cc,stroke:#bf9000,color:#7f6000
      end

      111("<div style='font-weight: bold'>Rust Backend</div><div style='font-size: 70%; margin-top: 0px'>[Container: Rust, Tauri]</div><div style='font-size: 80%; margin-top:10px'>Authorizes workspace file<br />access and coordinates<br />operating-system resources,<br />local tools and provider<br />sessions.</div>")
      style 111 fill:#438dd5,stroke:#2e6295,color:#ffffff
    end

    102-. "<div>Describes separately<br />authorized provisioning</div><div style='font-size: 70%'></div>" .->185
    1-. "<div>Uses contextual tools only<br />after additional project<br />authorization</div><div style='font-size: 70%'></div>" .->101
    101-. "<div>Enables Build, Problems,<br />Logs, and language tools for<br />authorized modules</div><div style='font-size: 70%'></div>" .->103
    103-. "<div>Uses an authorized native<br />boundary</div><div style='font-size: 70%'></div>" .->111

  end
```

## Planned native components

```mermaid
graph LR
  linkStyle default fill:#ffffff

  subgraph diagram ["Planned XCOM 2 native extensions"]
    style diagram fill:#ffffff,stroke:#ffffff

    183("<div style='font-weight: bold'>Installed WOTC Game and Vanilla SDK</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Allowlisted external<br />installation whose setup<br />fingerprint and approved<br />changes exclude proprietary<br />paths and content.</div>")
    style 183 fill:#999999,stroke:#6b6b6b,color:#ffffff

    subgraph 2 ["IDE Application"]
      style 2 fill:#ffffff,stroke:#0b4884,color:#0b4884

      subgraph 111 ["Rust Backend"]
        style 111 fill:#ffffff,stroke:#2e6295,color:#2e6295

        154("<div style='font-weight: bold'>Native XCOM Activation Authority</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Reserves one positive JS-safe<br />inspection generation once an<br />attempt reaches reservation;<br />accepted authority retains<br />it, and exhaustion fails<br />closed.</div>")
        style 154 fill:#85bbf0,stroke:#5d82a8,color:#000000
        160("<div style='font-weight: bold'>XCOM 2 Language and Build Bridge</div><div style='font-size: 70%; margin-top: 0px'>[Component: Rust]</div><div style='font-size: 80%; margin-top:10px'>Provides bounded and<br />cancellable integration with<br />separately approved tools.</div>")
        style 160 fill:#fff2cc,stroke:#bf9000,color:#7f6000
      end

      7("<div style='font-weight: bold'>Desktop App</div><div style='font-size: 70%; margin-top: 0px'>[Container: React, Vite, Tauri WebView]</div><div style='font-size: 80%; margin-top:10px'>Composes workspace views,<br />editor buffers and<br />development workflows.<br />Delegates native operations<br />through typed ports.</div>")
      style 7 fill:#438dd5,stroke:#2e6295,color:#ffffff
    end

    7-. "<div>Invokes begin,<br />acknowledgment, and lifecycle<br />commands</div><div style='font-size: 70%'>[Tauri invoke]</div>" .->154
    7-. "<div>Uses an authorized native<br />boundary</div><div style='font-size: 70%'></div>" .->160
    160-. "<div>Uses separately approved<br />bounded protocols</div><div style='font-size: 70%'></div>" .->183

  end
```

Structurizr views `PlannedXcom2DesktopExtensions` and `PlannedXcom2NativeExtensions` in [workspace.dsl](workspace.dsl).
