# Paranoid IDE

[![Version](https://img.shields.io/badge/version-0.1.0--alpha-blue)](apps/desktop/src-tauri/Cargo.toml)
[![CI — M0 Core](https://github.com/mgiustiniani/ide/actions/workflows/m0-core.yml/badge.svg)](.github/workflows/m0-core.yml)
[![Platform](https://img.shields.io/badge/primary%20platform-Linux%20x86--64-lightgrey)](docs/arc42/src/07_deployment_view.adoc)

A Tauri 2 desktop IDE with a reusable React/TypeScript web frontend, bundled
Monaco editing, Java/Kotlin/C/TypeScript language integrations, RefactorKit
reviewed refactoring, local Git source control, HTTP and database workbenches,
workspace-scoped AI agent sessions, and first-party XCOM 2 tooling.

> **Status:** `0.1.0-alpha` prerelease. Native workflow qualification is
> currently concentrated on **Linux x86-64** (X11 and KWin Wayland). macOS
> arm64 and Windows x64 builds compile in CI but still require native GUI and
> installer acceptance.

## Features

- **Safe editing & recovery** — local Monaco editor, revision-checked saves, external-change diff warnings, and crash-recovery draft checkpoints.
- **Code intelligence & refactoring** — Eclipse JDT LS and RefactorKit integration for Java (including **Lombok / MapStruct / Immutables / AutoValue** annotation-processor build audits and **JDK `8 → 17 → 21 → 25` Modernization Recipes**), **Spring / Jakarta Enterprise JVM** inspector (`Project → Spring / Jakarta` for Spring Boot, Jakarta EE, Micronaut, and Quarkus DI bean graphs & inspections, REST/JAX-RS/Micronaut `Endpoints` discovery with one-click **Try in HTTP Client**, and configuration profile bindings), scoped Kotlin and saved C symbol workflows, and RefactorKit-backed multi-language diagnostics (including automatic background diagnostics on save), live Monaco editor assistance (**Hover**, **Autocomplete**, **Signature Help**, and in-memory **Quick Fix / Code Actions**), hierarchical navigation (**Go to Definition** `F12`, **Go to Type Definition** `Ctrl/Cmd+Shift+F12`, **Go to Implementation** `Ctrl/Cmd+F12`, **Find References** `Shift+F12`, and **Call Hierarchy** `Ctrl/Cmd+Alt+H`), hierarchical **Structure** file outlines (`Ctrl/Cmd+Shift+O`), **Search Everywhere** workspace symbols, formatting preview, and compiler/AST-gated **Rename** (`F2`), **Organize Imports / Keys** (`Alt+Shift+O`), **Extract Variable / Function** (`Ctrl/Cmd+Alt+V`/`M`), **Inline Symbol / Value** (`Ctrl/Cmd+Alt+N`), **Safe Delete** (`Alt+Delete`), and **Change Signature** (`Ctrl/Cmd+F6`) across all fifteen managed language families — supporting both saved-disk WAL transactions (`Apply` + `Rollback`) and unsaved-buffer draft overlay previews (`Apply to Open Editor Buffer(s)` without touching disk) across TypeScript/JavaScript (`ts.createLanguageService`, including WAL **Relocate Source File**), zero-config **HTML / Vue SFC (`.vue`) / Svelte Runes (`.svelte`) / Angular Templates (`*.component.html` ↔ `*.component.ts`)**, **CSS / CSS Modules**, and **Tailwind CSS v3/v4** (`@theme` tokens, hover CSS rule previews, utility completion, and conflict diagnostics), **YAML** and **Properties** configuration descriptors, Rust, Python, C/C++, Objective-C/C++, Go, Scala, Swift, Groovy (`CompilationUnit` AST), C#, and Clojure.
- **Build, test & debug** — Maven and Gradle project synchronization, JUnit/TestNG execution, JaCoCo coverage, JFR profiling, and structured JDI/jdb debugging for JVM projects, plus workspace-scoped polyglot Build, Test, Run, and Debug Adapter Protocol (DAP) debugging (`browser-chromium-cdp` loopback Chromium / Chrome / Brave / Edge CDP→DAP bridge, `nodejs-inspector` V8 Inspector bridge, `lldb-dap` / GNU `gdb -i dap`, `debugpy`, `dlv dap`, `netcoredbg`) for Browser Web Apps, Node.js / TypeScript, Rust, Python, Go, .NET, and C/C++.
- **Git, HTTP & databases** — reviewed local Git operations, explicit HTTP/OAuth client, and a Navicat-class **Database Workbench** featuring a JDBC relational suite (**SQL Console** with transactions, savepoints & estimated plans, PK/FK relationship inspection, interactive SVG **ER / Physical Data Modeler**, **Visual Table Designer** with reviewed multi-dialect DDL, **Visual SQL Query Builder**, transactional **Data Grid Editor** with staged parameterized DML approval, **Schema Comparison & Synchronization**, `CSV`/`JSON`/`XML`/`SQL INSERT`/`TSV` result export, and `CSV`/`JSON` data import wizard), local Redis/Valkey key browser, and optional MongoDB read browser with a **Visual Aggregation Pipeline Builder**.
- **Agent Workbench** — workspace-scoped Pi terminal sessions, discovered terminal agents, Codex App Server conversations, and optional loopback Synapse-LIE profiles.
- **First-party XCOM 2 tooling** — SDK setup monitor/transactions, Project Foundry scaffolding, and lexical UnrealScript highlighting.

## Quick Start

### Prerequisites

- Node.js 22 and pnpm (repository lockfile version)
- Rust toolchain (`1.89+`) and Tauri 2 system prerequisites for desktop builds
- External tools as needed: full JDK, Maven/Gradle, Eclipse JDT LS, RefactorKit, Git, Pi, or Codex

### Run in Development

```sh
pnpm install

# Browser workbench (native-only features report unavailability):
pnpm dev:web

# Desktop application:
pnpm --filter @ide/desktop tauri dev
```

For packaging, Linux AppImage installation (`--install-appimage`), external
runtime selection, and M0 regression commands, see the
[Packaging, Build & Verification Runbook](docs/runbooks/packaging-and-verification.md).

## Documentation

- **[User Manual](docs/usermanual/index.adoc)** — end-user guide covering installation, workflows, settings, and troubleshooting (screenshot captures tracked in `docs/usermanual/images/`).
- **[Architecture (arc42)](docs/arc42/arc42-template.adoc)** — modular AsciiDoc architecture documentation, C4 views, ADRs, quality requirements, risks, glossary, and appendices (executable requirements, roadmap, runbooks, verification evidence, and Definition of Done).

## Contributing

Follow the repository rules in [AGENTS.md](AGENTS.md) and the mandatory
[Definition of Done](docs/process/definition-of-done.md).

## License

A top-level `LICENSE` file has not been published yet. Third-party notices
currently tracked for the desktop crate are in
[THIRD_PARTY_LICENSES.md](apps/desktop/src-tauri/THIRD_PARTY_LICENSES.md); full
dependency and licensing review remains a release gate.
