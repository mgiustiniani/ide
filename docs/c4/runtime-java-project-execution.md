# Java project source-set execution

Implemented interaction for a selected module and source set. RefactorKit supplies project metadata. The JDK and build tool compile and execute the project. See [ARC42 section 6.3](../runtime-reference.md) for operation rules, [section 6.8](../runtime-reference.md) for provider context, and the [verification appendix](../arc42/verification/jvm-execution.md) for the tested toolchains and packages.

```mermaid
sequenceDiagram
    actor Person
    participant UI as Java Run
    participant Native as Native execution service
    participant RK as RefactorKit project context
    participant Gradle as Gradle build
    participant Maven as Maven build
    participant JVM as Selected JDK
    participant JDT as JDT LS workspace index

    Person->>UI: Request an operation for a selected source set, or repeat captured Run/Debug
    UI->>UI: Capture the workspace activation, provider and trust grant
    UI->>RK: Release active project monitoring before a build-supported change
    UI->>UI: Check that the captured authority still holds
    UI->>UI: Save open buffers; capture reviewed saved revisions
    alt New operation
        UI->>RK: Refresh exact provider/module/source-set context
        RK-->>UI: Current snapshot and selected source-set evidence
        UI->>UI: Verify saved revisions, workspace, original trust grant, project settings and selection
        UI->>Native: Start operation with refreshed project authority
    else Restart or rerun a captured Run or Debug session
        UI->>UI: Verify the original trust grant and retained session identity
        UI->>Native: Request restart of exact session with bound breakpoints
        Native->>RK: Validate retained provider settings and session
        opt Previous owned process is still running
            Native->>JVM: Stop previous owned process and wait for exit
        end
        Native->>Native: Replace exact session; retain captured launch configuration
    end
    Native->>RK: Resolve operation-specific execution evidence
    RK-->>Native: Snapshot, source-set outputs and runtime classpath
    alt Custom Gradle Discovery
        Native->>Gradle: Require one Test task with matching classes and runtime classpath
        Native->>Gradle: Dry-run mapped task to collect test descriptors
        Gradle-->>Native: Actual task exit and discovery data
    else Custom Gradle Test
        Native->>Gradle: Require one Test task with matching classes and runtime classpath
        Native->>Gradle: Run selected task with the test filter and JVM options
        Gradle-->>Native: Actual task exit and fresh JUnit reports
    else Custom Gradle Coverage
        Native->>Gradle: Require one Test task with matching classes and runtime classpath
        Native->>Gradle: Run mapped task with JaCoCo, filter and JVM options
        Gradle-->>Native: Actual task exit, fresh JUnit reports and selected-source-set coverage
    else Gradle Build, Run or Debug
        Native->>Gradle: Run private task depending on selected classesTaskName
        opt Run or Debug
            Gradle->>Gradle: Resolve selected source set runtimeClasspath
        end
        Gradle-->>Native: Actual task exit and output
    else Maven Failsafe integration tests
        Native->>RK: Request context v4 for provider, module and integration-test source-set kind
        RK-->>Native: One declared execution, selectors and reportsDirectory
        Native->>Native: Require complete unique execution and workspace-relative report path
        Native->>Maven: Run verify and optional it.test selector
        Maven-->>Native: Actual task exit and fresh XML from declared reportsDirectory
        Native->>Native: Require complete fresh Failsafe reports; reject missing results
    else Maven main or test source set
        Native->>Maven: Run selected module compile or runtime preparation task
        Maven-->>Native: Actual task exit and output
    end
    opt Run or Debug
        Native->>RK: Re-resolve context after compilation
        RK-->>Native: Current module, source set and runtime evidence
        Native->>Native: Refuse if project or selected source set changed
        Native->>JVM: Launch selected main class with provider runtime classpath
        JVM-->>Native: Process output and exit; Debug also owns the JDI session
    end
    Native-->>UI: Report task or process status and captured output
    UI-->>Person: Show result for the captured workspace session
    opt Person opens a reported test source
        Person->>UI: Open test source
        UI->>JDT: Search the reported Java class in the current workspace generation
        JDT-->>UI: Bounded class symbols and source ranges
        UI->>UI: Require one class declaration inside the selected test module
        UI->>UI: Open the resolved source without using report paths
        alt Failed case has an exact class frame and line in the saved buffer
            UI-->>Person: Reveal the bounded failure line
        else No usable failure frame
            UI-->>Person: Reveal the class declaration
        end
    end
```

If the original trust grant is withdrawn during preparation, granting trust again requires a new request. An already-submitted native operation remains governed by the session lifecycle. See the [runtime authority rules](../arc42/arc42-template.adoc).

## Evaluate a Gradle project

The person explicitly authorizes build-script evaluation. This interaction uses the RefactorKit daemon. After successful evaluation, the native service validates the current saved snapshot and project JDK before publishing the context. A refusal leaves the effective context unavailable. [Workspace and SDK rules](../arc42/arc42-template.adoc)

```mermaid
sequenceDiagram

  actor 1 as Developer<br />[Person]
  participant 7 as Desktop App<br />[Container: React, Vite, Tauri WebView]
  participant 111 as Rust Backend<br />[Container: Rust, Tauri]
  participant 181 as RefactorKit Engine<br />[Software System]
  participant 171 as OS File System<br />[Software System]
  participant 178 as Maven and Gradle<br />[Software System]

  1->>7: Chooses Evaluate Gradle project with the selected JDK and Gradle settings
  7->>111: Submits the current workspace, project and explicit evaluation request<br />[Tauri IPC]
  111->>181: Discovers project synchronization and opens the saved project<br />[CLI, NDJSON and LSP over stdio]
  181->>171: Captures saved project inputs<br />[Transactional filesystem operations]
  181-->>111: Returns the saved snapshot<br />[CLI, NDJSON and LSP over stdio]
  111->>181: Requests project.sync for that snapshot and the selected SDK and Gradle settings<br />[CLI, NDJSON and LSP over stdio]
  181->>178: Runs the Gradle metadata exporter with offline dependency resolution<br />[Owned Gradle invocation]
  178->>181: Returns the evaluated metadata<br />[Gradle metadata export]
  181-->>111: Returns the correlated evaluation result and snapshot<br />[CLI, NDJSON and LSP over stdio]
  111->>181: Requests the typed Java project context after successful evaluation<br />[CLI, NDJSON and LSP over stdio]
  181-->>111: Returns the provider model with availability and SDK evidence<br />[CLI, NDJSON and LSP over stdio]
  111->>7: Publishes the current context after validating the response<br />[Tauri IPC]
```

## Retire a launch during preparation

The controller test holds the monitoring reply while trust changes.

```mermaid
sequenceDiagram

  actor 1 as Developer<br />[Person]
  participant 7 as Desktop App<br />[Container: React, Vite, Tauri WebView]
  participant 109 as Rust Backend<br />[Container: Rust, Tauri]

  1->>7: Requests Run for a synchronized project under the current grant
  7->>109: Waits for the active project monitor to stop<br />[Tauri IPC]
  1->>7: Withdraws trust and grants it again before the monitor finishes
  109-->>7: Returns the result of stopping the monitor<br />[Tauri IPC]
  7-->>1: Reports the retired grant and leaves saving and execution for a fresh action
```

The [Structurizr model](workspace.dsl) includes `SynchronizedJavaRun`, `EvaluateGradleProjectContext` and `JavaLaunchTrustRetirement`.
