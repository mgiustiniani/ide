# ADR 0031 — Native Export of Captured JDBC Results

**Status:** Accepted.

**Context:** Developers need to save displayed SQL results without repeating a query, changing a transaction or granting the renderer arbitrary external filesystem writes. A result can become stale while a native chooser is open, and CSV importers can reinterpret string values.

**Decision:** Keep one immutable bounded response in the native host. Correlate export requests with the workspace activation and original query identity, and invalidate the captured response when a newer query or connection begins or its session closes. Open the main window's native Save As dialog through a dedicated optional database-port action. Accept export options and result identity only; do not accept a renderer path or data payload. Recheck ownership and exact captured-response identity after the dialog. Require explicit acknowledgment for partial results.

Publish only a new local UTF-8 CSV or JSON file through a private temporary file and atomic hard-link creation, following the create-only authority described in ADR 0028. Keep the dialog outside workspace locks. JSON uses column descriptors and row arrays to retain duplicate labels and exact text/null values. CSV uses standard quoting with an initially enabled, explicitly described apostrophe prefix for spreadsheet text. Do not claim universal formula protection or infer numeric JavaScript values.

**Alternatives:** Executing SQL during export would change the result and possibly the transaction. Accepting renderer-provided rows or paths would broaden authority and permit mismatches. Mapping JSON rows by column label would lose duplicate columns. Quoting CSV alone would not prevent spreadsheet formula interpretation.

**Consequences:** Export is an explicit desktop transfer of captured data, not backup or streaming query execution. Existing files are refused, and filesystems without create-only publication support fail visibly. Query results can contain sensitive values even though connection and query metadata are excluded. Partial exports, CSV interpretation and the output size bound remain visible. Packages and other operating systems require separate qualification.
