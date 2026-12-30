# User Manual Screenshots

Real PNG screenshots captured from running builds of Paranoid IDE and
referenced from [`../index.adoc`](../index.adoc) with descriptive alt text and
captions.

Rules:
- Real captures only (no synthetic mockups presented as screenshots, and no
  test-failure screenshots).
- Clean demo workspaces containing no secrets, tokens, or private developer paths.

## Standalone Browser Build (`apps/web`)
- `02-workbench-layout-dark.png` — web workbench layout in dark theme with `App.tsx` open in Monaco.
- `02-workbench-layout-light.png` — web workbench layout in light theme with `App.tsx` open in Monaco.

## Native Linux x86-64 AppImage Desktop Build (`apps/desktop`)
- `01-welcome-screen.png` — workspace welcome view and project creation/opening actions.
- `03-native-desktop-workbench.png` — native desktop workbench running Python via `Polyglot Build, Test & Run` (`SUCCEEDED`) with RefactorKit 0.8.0 active.
- `03-settings-appearance-keymap.png` — searchable `Settings` dialog opened on `Appearance` (color theme & menu bar style).
- `04-editor-disk-conflict.png` — external disk-change banner and `Compare with disk` side-by-side comparison modal.
- `05-java-refactoring-review.png` — RefactorKit `Java Refactor` (`organize-imports`) diff preview with `JDT_BINDING` evidence and `Apply` / `Cancel` controls.
- `06-java-run-and-jdi-debug.png` — structured `JDI` debugger paused at a line breakpoint in `Main.java` with stack frames and local variables.
- `07-git-review.png` — `Git Source Control` view on branch `main` with activity-rail badge, modified files, `Worktrees` tab, and commit controls.
- `08-http-client.png` — bottom `HTTP Client` workbench showing a live `POST` request and `200 OK` JSON response alongside a `.http` editor buffer.
- `09-database-workbench.png` — bottom `Database` workbench (`Redis / Valkey (local)`) scanning keys and inspecting type, TTL, and JSON value.
- `10-agent-workbench.png` — right `Agent` dock attached to a live workspace-scoped `Pi` TUI session beside `Main.java`.
- `11-xcom2-editor.png` — `X2Ability_OverwatchPlus.uc` open in Monaco with lexical UnrealScript syntax highlighting.
