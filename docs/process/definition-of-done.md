# Process, Change Acceptance, and Definition of Done

> **Appendix E of [arc42](../arc42/arc42-template.adoc).** Mandatory engineering, documentation, and acceptance process for all contributors and agents.


### 10.3 Definition of Done

A change is complete when every applicable criterion below has evidence. Record any criterion that does not apply and explain why. Keep limitations and outstanding verification visible. Partial, blocked or unverified capabilities remain open regardless of component or mock test results.

- Implement the expected behavior through the production entry points. Pass the applicable BDD, unit, integration and regression tests.
- Respect architectural boundaries and domain ownership. Preserve source, workspace and recovery guarantees, security, compatibility and previously qualified behavior. Use the existing semantic authority and keep domain responsibility in one place.
- Keep code human-readable and cohesive. Review files at 50 lines and functions at 10 lines. Larger cohesive mappings, configuration, schemas, algorithms, generated sources and scenarios can be justified by their purpose. Decompose around domain behavior without unnecessary wrappers, artificial fragmentation or compressed formatting.
- Keep ARC42, relevant C4 views, applicable ADRs, requirements and executable specifications consistent. Cite the required operational evidence at its actual scope.
- Verify affected integrations with real providers and toolchains. Qualify native GUI and packaged behavior when applicable and preserve release evidence separately. Run reproducible measurements for performance-sensitive changes.
- Document remaining limits, exceptions, skipped checks and technical debt. Inform the other project agent through the existing channel when changes affect its domain and verify cross-repository integration and compatibility where affected.

The first maintainability priorities are the desktop composition root, native Java language application service, Kotlin structure handling and RefactorKit adapters. Extract cohesive use cases and policy where code is changing. Use automated review signals to make growth visible and review existing debt alongside new changes.

ESLint rejects direct Tauri imports in the reusable UI, web core and browser production sources. The platform boundary test checks all three layers and the allowed adapter. Initial size warnings cover the desktop composition root and the Java review contribution code. The contribution catalog stays together so both entry points can review the same mapping. The oversized composition root and native services remain decomposition work.

The local key browser's native session owner also exceeds the preferred review size. Its connection, protocol and tests are separate, but workspace authorization and session lifecycle still share a module; further decomposition should preserve their close/open and workspace-change guarantees.


### 8.5 Change Acceptance

Apply the [Definition of Done](#103-definition-of-done) to every change, roadmap item, milestone, upstream request and goal. The same criteria apply to work performed by delegated agents. Review authority, domain dependencies and existing compatibility before implementation. Use executable acceptance tests, quality gates and architecture fitness checks where they can distinguish safe from unsafe behavior.

For RefactorKit handoffs use the established Codex channel and the Integration, Qualification, Engine and Assessment classifications. Check the current provider first. Include the existing requirement identifier, language and versions, reproducer, actual and expected behavior, semantic context, required API, safety and acceptance criteria. Report relevant IDE changes and verify cross-repository compatibility. Continue independent IDE work while provider work is pending.


### 8.3 Documentation and Diagrams

ARC42 holds the architecture, product roadmap and qualification scope. Each architectural decision has its own record linked from chapter 9. The [Structurizr model](../c4/workspace.dsl) defines the C4 views. Link context from chapter 3, containers and components from chapter 5, runtime interactions from chapter 6, and deployment from chapter 7. Label planned designs and link them to the roadmap. Keep detailed test evidence in the linked verification appendix. The documentation checks verify local links, the decision index and links from the declared chapters to each [indexed C4 diagram](../c4/README.md). [Documentation checks](../../scripts/validate-documentation.mjs)
