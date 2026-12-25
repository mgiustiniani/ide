# ADR 0036 — Session-Scoped Local Model Configuration for Pi

**Status:** Accepted.

**Context:** A developer can keep a Pi conversation open while testing a separately started inference service. The existing workspace terminal already owns executable discovery, authorization, input and process cleanup.

**Decision:** Launch the configured Pi process as its own workspace terminal under [ADR 0022](0022-workspace-owned-interactive-shells-through-native-ptys.md). The terminal contribution accepts an explicit loopback model selection. Native code prepares one private Pi profile for that process. Named Workbench configurations preserve editable launch preferences independently of that private profile. The Workbench relies on Pi for model interaction and on the chosen service for inference.

**Consequences:** The new terminal has a separate profile and conversation lifetime. The developer's configured Pi profile and live workspace agent can be used alongside it. The model service remains separately operated. A recalled configuration requires current workspace trust, model discovery and an explicit launch. Each launch creates a new private profile.

[Current Workbench behavior](../arc42/arc42-template.adoc) · [Verification scope](../arc42/verification/agents-and-xcom.md)
