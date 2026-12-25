# C4 Linux AppImage Deployment

This view places the desktop processes, local files and Java tools on a single Linux workstation. See [ARC42 chapter 7](../arc42/src/07_deployment_view.adoc) for distribution formats and qualification limits.

```mermaid
graph TB
  linkStyle default fill:#ffffff

  subgraph diagram ["Linux AppImage deployment for Java editing and refactoring"]
    style diagram fill:#ffffff,stroke:#ffffff

    subgraph 651 ["Developer workstation"]
      style 651 fill:#ffffff,stroke:#444444,color:#444444

      subgraph 652 ["Desktop session"]
        style 652 fill:#ffffff,stroke:#444444,color:#444444

        subgraph 653 ["Tauri core process"]
          style 653 fill:#ffffff,stroke:#444444,color:#444444

          654("<div style='font-weight: bold'>Rust Backend</div><div style='font-size: 70%; margin-top: 0px'>[Container: Rust, Tauri]</div><div style='font-size: 80%; margin-top:10px'>Authorizes workspace file<br />access and coordinates<br />operating-system resources,<br />local tools and provider<br />sessions.</div>")
          style 654 fill:#438dd5,stroke:#2e6295,color:#ffffff
        end

        subgraph 655 ["WebView process"]
          style 655 fill:#ffffff,stroke:#444444,color:#444444

          656("<div style='font-weight: bold'>Desktop App</div><div style='font-size: 70%; margin-top: 0px'>[Container: React, Vite, Tauri WebView]</div><div style='font-size: 80%; margin-top:10px'>Composes workspace views,<br />editor buffers and<br />development workflows.<br />Delegates native operations<br />through typed ports.</div>")
          style 656 fill:#438dd5,stroke:#2e6295,color:#ffffff
        end

      end

      subgraph 659 ["Local Java tool processes"]
        style 659 fill:#ffffff,stroke:#444444,color:#444444

        660("<div style='font-weight: bold'>RefactorKit Engine</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Supplies capability-qualified<br />analysis, symbols,<br />navigation, imports and<br />reviewed refactoring. Import<br />and general engine commands<br />have separate adapters.</div>")
        style 660 fill:#999999,stroke:#6b6b6b,color:#ffffff
        662("<div style='font-weight: bold'>Eclipse JDT LS</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>External non-bundled EPL-2.0<br />language server with<br />checksum-verified<br />installation of a pinned<br />snapshot.</div>")
        style 662 fill:#999999,stroke:#6b6b6b,color:#ffffff
        664("<div style='font-weight: bold'>Full Java JDK</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>External non-bundled JDK<br />capability-probed through<br />java and javac; licensing is<br />determined by the user's<br />chosen distribution.</div>")
        style 664 fill:#999999,stroke:#6b6b6b,color:#ffffff
        666("<div style='font-weight: bold'>Maven and Gradle</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Compile and test trusted<br />project code and resolve<br />dependencies using installed<br />tools or project wrappers.</div>")
        style 666 fill:#999999,stroke:#6b6b6b,color:#ffffff
      end

      subgraph 668 ["Local files and application data"]
        style 668 fill:#ffffff,stroke:#444444,color:#444444

        669("<div style='font-weight: bold'>OS File System</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Stores authorized workspaces,<br />service data, RefactorKit<br />metadata, and bounded XCOM<br />transaction state.</div>")
        style 669 fill:#999999,stroke:#6b6b6b,color:#ffffff
      end

    end

    656-. "<div>Invokes authorized native<br />operations</div><div style='font-size: 70%'>[Tauri IPC]</div>" .->654
    654-. "<div>Requests code intelligence<br />and reviewed refactoring</div><div style='font-size: 70%'>[CLI, NDJSON and LSP over stdio]</div>" .->660
    654-. "<div>Manages one external process<br />for the active workspace</div><div style='font-size: 70%'>[LSP over stdio]</div>" .->662
    654-. "<div>Compiles, launches and debugs<br />with one selected JDK</div><div style='font-size: 70%'>[Process argv/stdin/stdout]</div>" .->664
    654-. "<div>Delegates project build, run,<br />tests and JaCoCo measurement</div><div style='font-size: 70%'>[Process argv/stdout]</div>" .->666
    666-. "<div>Provides evaluated project<br />metadata or a refusal</div><div style='font-size: 70%'>[Gradle metadata export]</div>" .->660
    660-. "<div>Requests a Gradle metadata<br />export after explicit<br />evaluation consent</div><div style='font-size: 70%'>[Owned Gradle invocation]</div>" .->666
    654-. "<div>Reads source revisions and<br />publishes revision-checked<br />atomic saves</div><div style='font-size: 70%'></div>" .->669
    660-. "<div>Analyzes saved inputs and<br />applies or restores changes<br />through the provider's<br />recorded transaction</div><div style='font-size: 70%'>[Transactional filesystem operations]</div>" .->669

  end
```

Structurizr view `LinuxAppImageDeployment` in [workspace.dsl](workspace.dsl).
