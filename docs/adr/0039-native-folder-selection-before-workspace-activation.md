# ADR 0039 — Native Folder Selection Before Workspace Activation

**Status:** Accepted.

**Context:** Opening an unregistered folder expands the filesystem scope of the desktop. Cancelling the folder chooser should leave the current editor and tools usable. A selection that returns after a workspace change or renderer reload must lose its authority.

**Decision:** The main native window owns the platform chooser and retains its canonical local selection. The workspace port returns a temporary identifier to the controller. After selection, the controller rechecks draft and operation guards and uses the same transition as reopening a registered workspace. The native backend consumes the identifier once under the workspace activation lock and checks its revision before registration. A later chooser or document retirement discards the previous selection.

**Consequences:** The renderer can request activation of a folder the person selected. It supplies the selection identifier and cannot set the new root by passing a path. Cancelling the chooser needs no workspace reset or registry write. An accepted transition still retires workspace-scoped services and requires writable workspace metadata. Selection and registration remain separate filesystem operations. [Workspace runtime](../runtime-reference.md)
