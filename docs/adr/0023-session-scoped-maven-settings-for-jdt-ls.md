# ADR 0023 — Session-scoped Maven Settings for JDT LS

**Status:** Accepted.

**Context:** Java build execution and RefactorKit project analysis use the Java Project panel's selected Maven local repository, while JDT LS imports Maven projects through Maven settings. Leaving JDT LS on a different local cache can make editor diagnostics and classpaths disagree with project operations. Rewriting the user's `settings.xml` would change an external tool's configuration and risks losing repository mirrors, proxies or credentials.

**Decision:** When a project-specific Maven local repository is selected, the native Java language-service boundary creates a temporary derived user `settings.xml` from the default user settings, changes only `localRepository`, and supplies the result through JDT LS's `java.configuration.maven.userSettings`. Keep the file for the language-server session, restrict its permissions on Unix, and remove it after the process stops. Do not write to the user's settings file. With no repository selection, retain Maven's default settings.

**Alternatives:** Ignoring the selection preserves JDT LS defaults but leaves two project subsystems using different caches. Editing the user's settings in place creates an external side effect and cannot safely restore concurrent user changes. Creating a minimal settings file discards existing mirrors, proxies and server credentials.

**Consequences:** JDT LS and Java execution now receive the same local repository path while preserving the default Maven user's other settings. This does not prove that both providers resolved identical artifacts or effective dependency graphs, and it does not expose arbitrary custom user/global settings-file selection. Normal language-service shutdown removes the derived file; abrupt process termination may leave it in the IDE's private language-service storage until that storage is cleaned.
