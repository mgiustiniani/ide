# ADR 0032 — Explicit OAuth Client Credentials and Protected Request Policy

**Status:** Accepted.

**Context:** Java service development needs to exercise APIs protected by service-account tokens. Token acquisition must not persist credentials with reusable request templates or silently submit the protected API request. The existing HTTP client follows bounded redirects for ordinary requests, which is unsuitable for automatically forwarding client secrets or OAuth-derived credentials.

**Decision:** Add an optional typed Client Credentials action to the HTTP port and a separate main-window native command. Use the existing bounded HTTP transport with redirects disabled and a smaller complete-response limit. Require HTTPS, permitting numeric-loopback HTTP only through an explicit development option. Encode client authentication using the selected standard form, accept only supported Bearer responses, redact arbitrary endpoint errors, and correlate native and renderer results with their workspace activation.

Keep acquisition, token selection and protected request submission as separate actions. Preserve reported expiry through variable resolution and refuse known-expired tokens. Mark acquired credentials in memory so request preparation enforces HTTPS or the explicit loopback exception and requests the host's advertised no-redirect capability. Saved requests contain neither this authentication nor client credentials or token responses. Loading a template, changing activation or explicit clearing retires the helper state. Manually replacing the Bearer value supplies a separate manual credential.

**Alternatives:** Storing tokens in environments would expose them through ordinary collection persistence and exports. Automatically sending an API request on acquisition would skip URL and body review. Using the ordinary redirect policy could forward sensitive data beyond the selected endpoint. Inferring expiry from token spelling would assume a token format and trust claims the IDE has not verified.

**Consequences:** The feature supports explicitly configured service-account clients, not interactive sign-in or universal OAuth interoperability. The server owns grant issuance and token validity. An in-flight request may complete remotely after local authority retirement; the IDE discards its late result. Unknown lifetime stays unknown. Refresh, discovery, revocation, sender-constrained credentials, encrypted account storage, packages and other operating systems require separate implementation or qualification.
