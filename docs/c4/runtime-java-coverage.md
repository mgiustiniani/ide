# Java Coverage Runtime

This interaction measures compiled production code from the selected build-tool test execution. Synchronized Gradle coverage reports on the app and its project dependencies after the test process exits. Direct and nested included builds share the execution data and JaCoCo classpath from that run. Editor links require an unchanged captured buffer and a verified source association. [Coverage behavior and limits](../arc42/arc42-template.adoc) · [Verification](../arc42/verification/jvm-execution.md#coverage-history-and-thresholds)

## Measure tests and import reports

This view follows a completed native coverage request. The test runner supplies the test outcome. Only an admitted JaCoCo report supplies counters. [Structurizr view `JavaCoverageMeasurement`](workspace.dsl)

```mermaid
sequenceDiagram

  actor 1 as Developer<br />[Person]
  participant 7 as Desktop App<br />[Container: React, Vite, Tauri WebView]
  participant 111 as Rust Backend<br />[Container: Rust, Tauri]
  participant 178 as Maven and Gradle<br />[Software System]
  participant 171 as OS File System<br />[Software System]

  1->>7: Grants workspace trust and requests test coverage
  7->>111: Submits the saved launch configuration and selected test scope<br />[Tauri IPC]
  111->>178: Runs the selected tests with an owned JaCoCo session<br />[Process argv/stdout]
  178-->>111: Returns the test outcome and writes test execution data<br />[Process argv/stdout]
  111->>178: Obtains production report XML for this session<br />[Process argv/stdout]
  111->>171: Reads bounded JaCoCo reports with the current session identifier
  111->>7: Returns the test result and the coverage import outcome<br />[Tauri IPC]
  7-->>1: Shows counters and the separate threshold result and retains an eligible history summary
```

When Stop or workspace retirement interrupts the test, the native service terminates its owned processes and leaves complete coverage unavailable. The editor can use an individually verified report entry for a source link. Thresholds and comparisons require complete counters. [Report, source and threshold rules](../arc42/arc42-template.adoc)
