# Appendix D — Verification Evidence

> Indexed from [arc42 Appendices](../src/13_appendices.adoc).

These records retain the fixtures, tested tool versions, negative results, and procedures for individual verification runs. Interpret each result within its stated build, provider, and platform.

## Evidence Records

- [Desktop and Workspace](desktop-workspace.md)
- [Java Intelligence and Refactoring](java-intelligence-and-refactoring.md)
- [Kotlin Editor and Refactoring](kotlin-editor.md)
- [C and TypeScript/JavaScript](c-and-web-languages.md)
- [JVM Build, Run, Test and Debug](jvm-execution.md)
- [Agent Runtimes and XCOM 2](agents-and-xcom.md)
- [HTTP and Database Workbench](http-and-databases.md)
- [Regression and package evidence](regression-gates.md)

## Verification Scope

The strongest desktop evidence is for **Linux x86-64**. Native replays use Tauri and WebKitGTK. Where a workflow was exercised from an AppImage on X11 and KWin Wayland, both display backends apply to the tested package and provider combination. A release build run directly proves the workflow in that build. An extracted provider replay proves the engine and transport for that fixture. See [deployment and packaging](../src/07_deployment_view.adoc) for distribution and installation scope.

This section records the qualified workflows and their boundaries. The linked evidence records above give the underlying fixtures, provider versions, commands, measurements and negative results. Use the [executable requirements (Appendix A)](../appendix-requirements.adoc) for individual scenarios and the [Packaging, Build & Verification Runbook (Appendix C)](../../runbooks/packaging-and-verification.md) for the current gate commands. Each result applies to its recorded build. Platform, package and provider changes need their own evidence.

#### Desktop and workspace

| Workflow | Verified behavior | Qualification limits and evidence |
| --- | --- | --- |
| Editing, appearance and layout | Linux AppImage replays on X11 and KWin verify appearance, persistent panel sizes, keyboard navigation and a readable review. Chromium separately verifies shared editor appearance and preservation of unsaved text during a theme change. | The browser run covers its own presentation. Native workflows depend on desktop services. [Desktop UI and workspace evidence](desktop-workspace.md#explorer-appearance-and-layout) |
| Save, recovery and startup | Linux native runs exercise conflict refusal, close guards, acknowledged draft and history recovery, and startup with an intentionally delayed provider. AppImage replays on both display backends verify disk comparison during a formatting change and preservation of drafts. | Recovery is bounded to acknowledged checkpoints. Broader workspace activation reliability, abnormal exits beyond the tested cases and other operating systems remain open. [Save and recovery evidence](desktop-workspace.md#save-close-startup-and-recovery) |
| AppImage installation and replacement | The two-package Linux replay verifies per-user installation, replacement at the registered executable path, checkpoint recovery and real desktop launch. The Ubuntu 24.04 candidate passes an extracted-package ABI check. | The scenario uses explicitly supplied packages and fixtures. macOS and Windows installation and upgrade require separate qualification. [Installation evidence](desktop-workspace.md#linux-appimage-installation) |
| Local Git | Real Git checks verify reviewed staging, history, branch switching, merge, linear rebase and branch deletion on private repositories. Native project scenarios verify editor reconciliation and explicit Java resynchronization around branch changes. | Local repository operations are scoped to saved files. Remote and additional repository workflows remain roadmap work. [Git evidence](desktop-workspace.md#local-git-and-project-reconciliation) |

#### Code intelligence and refactoring

| Workflow | Verified behavior | Qualification limits and evidence |
| --- | --- | --- |
| Java editor intelligence | Real JDT LS and RefactorKit replays cover their respective Java assistance paths, including SDK-bound cursor navigation and static-source-member completion. Maven and evaluated Gradle fixtures exercise the applicable capture and context guards. | Results apply to the tested provider, build model and package. [Java language-service evidence](java-intelligence-and-refactoring.md#java-editor-intelligence-and-navigation) · [Cursor navigation and explicit assistance](java-intelligence-and-refactoring.md#java-cursor-navigation-and-explicit-assistance) |
| Java refactoring | Selected saved-source operations use the RefactorKit plan from preview through Apply and rollback. Linux AppImage replays cover Maven and Gradle for ordered cleanup and other scoped operations. Separate draft reviews apply versioned editor edits and preserve saved files. The oversized-request scenario refuses locally, retains the draft and succeeds on explicit retry after the oversized companion closes. | Every operation must meet its provider and target requirements. Managed Safe Delete requires a verified Maven closure in the qualified case. Editor-owned draft edits have their own recovery path. [Saved-source evidence](java-intelligence-and-refactoring.md#java-project-refactorings-and-managed-transactions) · [Draft-review evidence](java-intelligence-and-refactoring.md#java-draft-review-and-transport) |
| Kotlin editor and managed changes | AppImage replays with real Kotlin K2 and RefactorKit cover bounded Maven and evaluated Gradle source sets. They exercise saved and draft editor intelligence, verified cross-language references, and selected compiler-backed changes with exact rollback. | Each operation is gated by the described source-set, signature and dependency shape. Standalone scripts and effective Gradle Kotlin DSL use separate contexts and have separate evidence. [Kotlin evidence](kotlin-editor.md) |
| C and TypeScript/JavaScript | Linux AppImage runs verify saved C declaration search, cursor definition and references with real Clang/clangd, and managed rename of one file-local function with compile and Undo. Separate runs verify saved TypeScript and JavaScript navigation and Structure on saved files and single drafts. The mixed workspace replay exercises saved C navigation and TypeScript Structure in one workspace. | C cursor and rename evidence covers saved ASCII C11/C17 fixtures with a compilation database. The mixed replay requires a RefactorKit build that admits unrelated TypeScript files during saved C reads. C mutations in mixed workspaces, C overlays and wider language coverage require separate verification. [C and TypeScript/JavaScript evidence](c-and-web-languages.md) · [Mixed workspace replay](c-and-web-languages.md#saved-c-navigation-alongside-typescript-structure) |
| Framework and architecture inspection | The packaged managed JPQL replay verifies mapped-column preservation and matching Hibernate/H2 query results across Apply and rollback. Dependency-cycle inspection replays saved Maven edges and Gradle changes after explicit evaluation. | JPQL coverage is bounded to the static Spring Data and Jakarta named-query forms in the fixture. The dependency view covers recorded main compilation dependencies. [JPQL evidence](java-intelligence-and-refactoring.md#managed-jpql) · [Dependency-cycle evidence](java-intelligence-and-refactoring.md#project-dependency-cycles) |

#### Build, run, test and debug

Real JDK, Maven and Gradle checks exercise the production execution boundary. Separate Linux application and AppImage replays cover plain-JDK execution, synchronized Maven and Gradle projects, selected test discovery, execution and report navigation, structured Java debugging and source-bound Kotlin Run/Debug. Specific JUnit, TestNG, Failsafe, JaCoCo, composite-build and custom source-set cases are qualified for the exact provider model and selected SDK. Coverage and debugging use separate process lifecycles. Unresolved target ownership or ambiguous task metadata prevents execution. See [execution evidence](jvm-execution.md) and [Java project context](../../runtime-reference.md).

#### Agent runtimes, HTTP, databases and XCOM 2

| Workflow | Verified behavior | Qualification limits and evidence |
| --- | --- | --- |
| Pi, Codex and Synapse-LIE | Linux AppImage replays on X11 and KWin qualify independent Pi and Codex terminals, a configured Pi terminal with real Synapse-LIE inference, and saved Codex conversations with guarded navigation and UTF-8 input validation. | Codex uses the installed App Server with a controlled Responses endpoint. Authenticated inference and Codex through Synapse-LIE require separate qualification. [Agent evidence](agents-and-xcom.md#pi-codex-and-synapse-lie) · [Conversation discovery evidence](agents-and-xcom.md#conversation-ownership-through-discovery-and-visibility-changes) · [Conversation navigation evidence](agents-and-xcom.md#conversation-navigation-and-message-limits) |
| HTTP and databases | Real loopback HTTP tests exercise request execution and bounds. Linux desktop workflows cover explicit JDBC queries and captured-result export, H2 transactions and savepoints, and estimated plans with H2, SQLite and PostgreSQL. AppImage on X11 and KWin also qualifies read-only local Redis and Valkey browsing and the optional MongoDB provider's listing, sampling, exact string ID lookup and index inspection. Real-server integration tests cover the other supported MongoDB ID types and compound index order. | SQL behavior is driver-specific. Redis, Valkey and MongoDB cover bounded standalone loopback profiles. The optional MongoDB bundle and the standard AppImage have separate evidence. [HTTP and database verification](http-and-databases.md) · [Database providers](../../runtime-reference.md) |
| XCOM 2 | AppImage replays on X11 and KWin verify that the bundled setup executable is present and the desktop renders UnrealScript syntax. Separate controlled checks exercise workspace identity and transaction refusal. | UnrealScript highlighting is lexical. The replay does not establish Steam provisioning, a live game build or cross-platform setup. [XCOM evidence](agents-and-xcom.md#xcom-2-machine-setup-and-editor) |
