# ADR 0024 — JDT LS Project Metadata and Build Ownership

**Status:** Accepted.

**Context:** JDT LS can generate Eclipse project metadata in a Maven project's root and can compile project sources in the background. Those writes can alter build inputs or compiled outputs while RefactorKit holds context-bound evidence for a reviewed transformation. Concurrent compilation can therefore make a valid preview stale or block Apply/Rollback, and generated `.project` files can appear as unrelated project changes.

**Decision:** Launch managed JDT LS with `-Djava.import.generatesMetadataFilesAtProjectRoot=false` and send `java.autobuild.enabled=false` in the initialized settings and `workspace/didChangeConfiguration`. Keep JDT LS for document intelligence and project import, while leaving compilation and tests to Maven, Gradle or the selected JDK. Do not ask RefactorKit to rebuild as a workaround for language-server side effects.

**Alternatives:** Leaving autobuild enabled allows JDT LS to mutate outputs independently of the selected build tool and RefactorKit's snapshot. Disabling JDT LS or omitting Java project import would remove completion, diagnostics and other language features. Requiring every RefactorKit operation to tolerate concurrent output mutation would weaken snapshot-based refusal and transaction safety.

**Consequences:** JDT LS does not automatically compile project outputs; build and test actions must use the project's selected build tool or JDK. Linux native GUI checks pass both focused Maven RefactorKit Apply/Rollback with JDT LS active and JDT LS diagnostics, completion, hover, signature help and restart with autobuild disabled. These do not qualify packaged applications, every JDT LS version, all project layouts, diagnostic refresh after every build/classpath change, or other operating systems. Metadata redirection and build ownership are separate from authorization to import and evaluate Gradle projects.
