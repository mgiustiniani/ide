# ADR 0016 — Java Execution Through JDK and Build-tool Adapters

**Status:** Accepted.

**Context:** The user requested an active roadmap and completion of the Java development path. RefactorKit supplies analysis/refactoring but has no Java build/run/debug executor. Using the generic ten-second command runner would not support application lifetimes or debugger interaction.

**Decision:** Add a provider-neutral Java execution port with a desktop adapter and Rust-owned asynchronous sessions. Delegate compilation, launch and tests to the selected full JDK and Maven/Gradle. Require explicit workspace trust and save-before-execution. Keep launch settings workspace-specific, validate native caller/workspace/session identity, and stop owned tasks on Stop, workspace change, or application exit. Use one selected JDK for direct compiler/runtime/jdb invocations and build-tool launchers; project toolchains remain build-tool-owned.

Bind preparation to the trust grant captured when the developer requests execution. A fresh grant cannot authorize a retired request, because project monitoring, editor saves and compiler checks may complete after the original grant was withdrawn. The execution service continues to own work that already crossed the native boundary.

**Debugger scope:** Initially expose documented jdb operations and returned console output, not an invented structured variable model. Runtime dependency classpaths are explicit. Unix process groups provide debugger-child cleanup; other platforms need equivalent ownership before debugger availability is offered.

**Alternatives:** Waiting for RefactorKit execution commands blocks an otherwise independent capability. Routing long tasks through the generic terminal loses lifecycle control. Implementing a second semantic project model would duplicate RefactorKit responsibility. A structured DAP/JDI integration remains an appropriate later extension.

**Consequences:** Build plugins and application code run with the user's privileges; trust is not a sandbox. Maven/Gradle compatibility and dependency access are external prerequisites. Real-tool tests and native GUI acceptance remain distinct. Current capabilities and remaining execution limitations are maintained in [ARC42 section 6.3](../runtime-reference.md).
