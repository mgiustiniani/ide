# ADR 0020 — Initial Workspace Readiness Independent of Optional Providers

**Status:** Accepted.

**Context:** Opening authorized files and restoring editor state do not require an external tool to be installed or responsive. Previously, initial workspace readiness waited for Java, Pi, RefactorKit and XCOM checks. Synchronous native process probes could also prevent the window from handling input even after removing that frontend dependency.

**Decision:** Keep workspace authorization, registry promotion, file-tree loading, editor restoration and semantic-session invalidation as the initial readiness boundary. Check optional providers independently, retaining their own loading/error state and workspace-generation guards. Dispatch potentially blocking startup probes and contended Java event polling through Tauri blocking workers. Run native workspace transitions there too, preserving serialization with managed RefactorKit capability-session establishment.

**Alternatives:** A longer startup deadline retains the unnecessary dependency. Pretending unavailable providers succeeded would misrepresent capabilities. Omitting editor restoration or root authorization would weaken source-change protection. Running blocking probes directly in an async executor still occupies its execution threads.

**Consequences:** File readiness and tool availability can differ. Execution still requires its normal trust, save and provider checks. Old optional completions cannot settle a new workspace. Explicit full refresh/switch coordination keeps its existing loading behavior. Dispatching work does not cancel a stalled operating-system call, bound all descendant processes or make every native operation asynchronous. General startup reliability and other operating systems require separate qualification.
