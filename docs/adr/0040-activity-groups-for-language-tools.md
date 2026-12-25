# ADR 0040 — Activity Groups for Language Tools

**Status:** Accepted.

**Context:** Navigation by language puts several copies of the same task in the primary rail and makes changing source languages a layout change. Keyboard commands and source navigation still need to reach a specific view with its own authority and lifecycle.

**Decision:** Organize the desktop rail by task. The host can contribute several views to an activity. The shared layout presents one rail entry and shows a view selector when there is a choice. Structure selects the contributing view by the language of the active document. Commands can address a view directly, and the host mounts only the selected view.

**Consequences:** A new language tool can contribute a view without adding another primary rail entry for the same task. View selection preserves each provider's workspace, file, and synchronization checks. Views that are withdrawn by the host disappear from the selector. The editor, right dock and bottom tools retain their existing placement. [Tool window layout](../arc42/src/08_concepts.adoc)
