# ADR 0030 — Reviewed Linear Local Rebase

**Status:** Accepted.

**Context:** Java developers need to replay a local branch onto another without losing editor drafts or unknowingly changing shared history. Unlike the merge workflow, rebase can replace commits while the operation runs. Conflict, empty-commit and abort decisions need separate authority.

**Decision:** Extend the existing local Git port with a read-only, revision-bound history review and explicit start, continue, skip and abort actions. Display the original branch and HEAD, selected base and ordered replay candidates before asking the person to acknowledge rewriting history. Let installed Git perform the rebase with its merge backend, preserving intentionally empty commits and stopping when a replay becomes empty. Refuse merge commits in the reviewed range rather than silently flattening them. Disable automatic stash, squash and updates of other references. Keep original messages through a noninteractive editor; do not execute interactive todo commands through this workflow.

Reuse the external-write guard, actual-disk reconciliation and Java-context retirement from ADR 0027. Require whole-index review before continuation and separate acknowledgments for dropping a stopped commit or discarding resolutions on abort. Include bounded Git rebase metadata and saved changed-source fingerprints in the inspected revision. Refuse newly added tracked paths that would replace existing ignored or untracked inputs.

**Alternatives:** Starting without a history review would hide the scope of a rewrite. Automatically dropping empty commits would remove a choice from the person. Reconstructing commit history or source files in the IDE would duplicate Git's responsibility.

**Consequences:** The supported workflow is bounded linear local history, not an interactive rebase editor or a remote history-publishing policy. Shared history needs coordination outside the action. Unsupported Git options, complex or malformed rebase state and exceeded bounds fail visibly. Trusted hooks and external writers retain Git's normal effects; these checks do not create an atomic repository-wide transaction. Broader history shapes, interruption recovery, packages and other operating systems need separate qualification.
