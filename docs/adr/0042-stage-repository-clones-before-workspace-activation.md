# ADR 0042 — Stage repository clones before workspace activation

**Status:** Accepted.

The desktop needs to download a checkout while the current workspace and its editor buffers remain usable. A Git transfer can fail or run for much longer than workspace activation. The chosen destination can also change while Git is running.

The main window retains the selected parent and its directory identity. The clone service delegates transport and checkout to installed Git in a private directory on the same filesystem. The child uses isolated Git configuration and the selected transport. When Git succeeds, the service checks the workspace revision and the parent again and publishes the checkout with an atomic no-replace rename. An explicit Open Workspace action consumes a new selection through the existing guarded workspace activation.

The root activation lock stays available during transport. A normal cancellation can stop the child process group and retire the staged checkout before publication. A successful clone remains on disk if the user declines to open it or the editor refuses activation. The initial implementation uses Linux directory descriptors and no-replace rename semantics. See [clone behavior and limits](../arc42/arc42-template.adoc).
