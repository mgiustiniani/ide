# ADR 0029 — Reviewed Local Merges Through Git

**Status:** Accepted.

**Context:** Local Java work needs to integrate branch changes and recover from conflicts. Merge and abort can replace saved files beneath open editor models. An automatic merge commit would bypass the IDE's explicit index review, while an automatic save or stash would alter user-owned work.

**Decision:** Extend the existing Git port with explicit local merge and abort actions. Delegate history and conflict semantics to installed Git. Start only from a clean repository root on an attached branch, disable automatic commit, fast-forward advancement, squash and autostash, and protect ignored files from overwrite. Recognize Git's unresolved-conflict result only with the requested merge parent and unchanged HEAD. Keep the ordinary index review and authored commit as the completion step. Require an explicit acknowledgment before aborting saved resolutions.

Reuse the editor external-write guard and reconciliation lifecycle from ADR 0027 for merge and abort, including failures. Bind merge metadata and saved changed-file fingerprints into the inspected revision. The IDE does not reconstruct source from merge output or create a parallel semantic project model.

**Alternatives:** An automatic commit would skip review. Automatic stash or cleanup would hide or discard local work. A custom merge engine would duplicate Git's history and conflict rules.

**Consequences:** The person saves resolutions, refreshes Git, reviews and stages each result, then reviews the whole index before committing. A conflicted merge is an explicitly paused state. Abort can discard saved resolutions after acknowledgment. External writers and trusted Git programs retain their ordinary concurrency effects; revision checks are not an atomic filesystem transaction. Rebase, autostash recovery, octopus completion and wider repository layouts remain separate work.
