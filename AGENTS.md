# Repository guidance

## Documentation

1. **Follow the official modular arc42 standard in AsciiDoc.** Architecture documentation lives in [`docs/arc42/arc42-template.adoc`](docs/arc42/arc42-template.adoc) and its chapters [`docs/arc42/src/01_...adoc`](docs/arc42/src/01_introduction_and_goals.adoc) through `12_glossary.adoc`, keeping PDF export compatibility (`asciidoctor-pdf`). Do not turn arc42 into a monolithic dump, roadmap tracker, user manual, or test-execution log.
2. **Route non-architectural documents to arc42 Appendices.** Supporting documents that do not belong inside the 12 core sections (executable requirements, roadmap, runbooks, verification evidence, Definition of Done, detailed runtime reference) live in their own files and are indexed from [`docs/arc42/src/13_appendices.adoc`](docs/arc42/src/13_appendices.adoc).
3. **Link the User Manual directly from `README.md`.** The end-user manual ([`docs/usermanual/index.adoc`](docs/usermanual/index.adoc)) is the sole exception to the appendices rule and is linked alongside arc42 from the GitHub-standard [`README.md`](README.md). Illustrate workflows with real screenshots stored under `docs/usermanual/images/`.
4. Write documentation for **human readers**, always in **English**. Explain purpose, behavior, consequences, and limitations before implementation details.
5. Use established technical terminology supported by published references: arc42, C4, architecture decision records, language-server and debugger protocols, and relevant platform specifications. Define domain terms and necessary abbreviations in the glossary (Chapter 12).
6. **Index every architectural decision record in arc42 Chapter 9** ([`docs/arc42/src/09_architecture_decisions.adoc`](docs/arc42/src/09_architecture_decisions.adoc)) with its `Status`. Keep each decision's rationale in one place under `docs/adr/`; do not duplicate its body in §4, §6, or §8.
7. Reference **C4 diagrams in the chapters appropriate to their scope**: system context in chapter 3, containers and components in chapter 5, runtime interactions in chapter 6, and deployment in chapter 7. Label planned designs separately from implemented ones.
8. Every referenced document must either be a **relative link to a file included in the same repository revision** or an **HTTP(S) web link**. Never link to a developer's filesystem, temporary directory, home directory, or an absolute local path.
9. Remove redundant documentation checksums, SHA-256 verification tables, and links to individual commits. Git already versions repository documentation. This does **not** authorize removing integrity checks from software, package downloads, security controls, or transaction protocols.
10. Distinguish **implemented**, **tested**, **planned**, and **unavailable** behavior in plain language. State the scope of verification (unit tests, external tools, native UI, package, operating system) without implying that one proves another.
11. Update documentation with behavior changes. Keep command examples usable and avoid historical execution transcripts or repeating test counts throughout multiple files.

### Published references

- [arc42 documentation template](https://arc42.org/overview)
- [C4 model](https://c4model.com/)
- [Documenting architecture decisions — Michael Nygard](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions)
- [Language Server Protocol](https://microsoft.github.io/language-server-protocol/)
- [Debug Adapter Protocol](https://microsoft.github.io/debug-adapter-protocol/)

## Development

- Apply the [Definition of Done](docs/process/definition-of-done.md) as a mandatory rule for every change, roadmap item, milestone, upstream request and goal. It applies to all agents and subagents.

- Preserve the ports-and-adapters boundary: UI and web core must not import Tauri APIs.
- Keep RefactorKit responsible for its project analysis and refactoring; do not duplicate its semantic project model in an unrelated IDE subsystem. Build tools and the JDK own compilation, test execution, application execution, and debugging.
- Protect unsaved edits, reject stale workspace operations, and never substitute fabricated success for an unavailable provider.
- Test behavior through production code. Run relevant checks and report failures honestly. Native GUI or cross-platform validation must not be inferred from an in-process test double.
- Preserve unrelated working-tree changes. Do not stage everything, amend, push, or discard work without explicit approval.
