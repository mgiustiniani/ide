# ADR 0003 — Desktop Tool Window Layout and Resizing

**Status:** Accepted.

**Context:** Navigation and editor tools need predictable resizing, collapse behavior, and keyboard access.

**Decision:** Keep the activity rail and left sidebar full-height within application content. Give independent editor tools a right dock in the editor row. Put bottom tools below the entire row. Use accessible separators and retain dimensions when panels are hidden.

Desktop composition persists preferred sizes and deliberate visibility changes for the left sidebar and bottom panel in the local renderer profile. Store the Agent dock width in the same profile so it can be reused across workspaces. Keep Agent visibility with the active workspace so opening a workspace remains independent of the docked session view. Store sizes when a keyboard resize or a drag completes. Workspace tools can reveal panels for the current session independently of the stored preference.

The shared layout allocates horizontal space in one calculation. Reserve room for the editor so its text remains reachable when both side tool windows are open. Give each visible side tool its minimum width when space permits and reduce those widths proportionally when necessary. Beyond the tool minima, give the left sidebar its preferred width first and let the dock use the remaining room up to its own limit. These constraints affect the rendered split. A larger viewport can restore the saved preferences.

**Consequences:** Tool contributions must not change shell geometry or remove recovery controls. Different screen sizes and input methods need their own verification.
