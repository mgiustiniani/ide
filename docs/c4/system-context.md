# C4 System Context

The context view shows the IDE, its developer and the external services it uses. See [ARC42 chapter 3](../arc42/src/03_context_and_scope.adoc).

```mermaid
graph LR
  linkStyle default fill:#ffffff

  subgraph diagram ["IDE System Context"]
    style diagram fill:#ffffff,stroke:#ffffff

    1["<div style='font-weight: bold'>Developer</div><div style='font-size: 70%; margin-top: 0px'>[Person]</div><div style='font-size: 80%; margin-top:10px'>Edits and reviews source,<br />runs development tools, and<br />authorizes changes in a<br />workspace.</div>"]
    style 1 fill:#08427b,stroke:#052e56,color:#ffffff
    170("<div style='font-weight: bold'>Web Browser</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Runs the web SPA or supplies<br />external OAuth login and<br />consent for the desktop; owns<br />its browser session.</div>")
    style 170 fill:#999999,stroke:#6b6b6b,color:#ffffff
    171("<div style='font-weight: bold'>OS File System</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Stores authorized workspaces,<br />service data, RefactorKit<br />metadata, and bounded XCOM<br />transaction state.</div>")
    style 171 fill:#999999,stroke:#6b6b6b,color:#ffffff
    172("<div style='font-weight: bold'>OS Clipboard</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Provides text for an explicit<br />directory-tree Java import<br />only after the advertised API<br />and exact required methods<br />pass.</div>")
    style 172 fill:#999999,stroke:#6b6b6b,color:#ffffff
    173("<div style='font-weight: bold'>OS Programs</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Executables launched directly<br />from PATH by bounded one-shot<br />commands outside the Pi<br />runtime.</div>")
    style 173 fill:#999999,stroke:#6b6b6b,color:#ffffff
    174("<div style='font-weight: bold'>Installed Git</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Owns working-tree status,<br />index, local commits and<br />branches, checkout,<br />configuration and trusted<br />hooks or filters.</div>")
    style 174 fill:#999999,stroke:#6b6b6b,color:#ffffff
    175("<div style='font-weight: bold'>Pi Interactive Runtime</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Runs the real native terminal<br />UI and exclusively owns<br />conversation history, tools,<br />model selection, commands,<br />extensions, trust,<br />compaction, and retry.</div>")
    style 175 fill:#999999,stroke:#6b6b6b,color:#ffffff
    176("<div style='font-weight: bold'>Codex CLI and App Server</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Owns Codex terminal<br />interaction, model<br />configuration and saved<br />conversations. The App Server<br />supplies history and<br />read-only turns to the<br />Workbench.</div>")
    style 176 fill:#999999,stroke:#6b6b6b,color:#ffffff
    177("<div style='font-weight: bold'>Synapse-LIE</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Runs local model inference<br />for Pi when its provider<br />profile selects the loopback<br />service.</div>")
    style 177 fill:#999999,stroke:#6b6b6b,color:#ffffff
    178("<div style='font-weight: bold'>Maven and Gradle</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Compile and test trusted<br />project code and resolve<br />dependencies using installed<br />tools or project wrappers.</div>")
    style 178 fill:#999999,stroke:#6b6b6b,color:#ffffff
    179("<div style='font-weight: bold'>Full Java JDK</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>External non-bundled JDK<br />capability-probed through<br />java and javac; licensing is<br />determined by the user's<br />chosen distribution.</div>")
    style 179 fill:#999999,stroke:#6b6b6b,color:#ffffff
    180("<div style='font-weight: bold'>Eclipse JDT LS</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>External non-bundled EPL-2.0<br />language server with<br />checksum-verified<br />installation of a pinned<br />snapshot.</div>")
    style 180 fill:#999999,stroke:#6b6b6b,color:#ffffff
    181("<div style='font-weight: bold'>RefactorKit Engine</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Supplies capability-qualified<br />analysis, symbols,<br />navigation, imports and<br />reviewed refactoring. Import<br />and general engine commands<br />have separate adapters.</div>")
    style 181 fill:#999999,stroke:#6b6b6b,color:#ffffff
    182("<div style='font-weight: bold'>Local Steam Installation Metadata</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Desktop-only Steam library<br />and appmanifest evidence<br />accessed through bounded,<br />read-only AppID allowlisting<br />and redacted exports.</div>")
    style 182 fill:#999999,stroke:#6b6b6b,color:#ffffff
    183("<div style='font-weight: bold'>Installed WOTC Game and Vanilla SDK</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Allowlisted external<br />installation whose setup<br />fingerprint and approved<br />changes exclude proprietary<br />paths and content.</div>")
    style 183 fill:#999999,stroke:#6b6b6b,color:#ffffff
    184("<div style='font-weight: bold'>External SDK Write Approval</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Least-privilege authority<br />granting one transaction only<br />when its reviewed digest<br />matches exactly.</div>")
    style 184 fill:#999999,stroke:#6b6b6b,color:#ffffff
    187("<div style='font-weight: bold'>User-selected Authorization Server</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Owns OAuth login, consent,<br />code issuance and token<br />validity.</div>")
    style 187 fill:#999999,stroke:#6b6b6b,color:#ffffff
    188("<div style='font-weight: bold'>User-selected HTTP Service</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>An HTTP or HTTPS service<br />addressed explicitly by the<br />person using the desktop HTTP<br />client.</div>")
    style 188 fill:#999999,stroke:#6b6b6b,color:#ffffff
    190("<div style='font-weight: bold'>User-selected JDBC Database</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>A local or server database<br />addressed explicitly by a<br />JDBC URL.</div>")
    style 190 fill:#999999,stroke:#6b6b6b,color:#ffffff
    191("<div style='font-weight: bold'>Local Redis or Valkey Server</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Separately run standalone<br />key-value store inspected<br />over loopback after consent.</div>")
    style 191 fill:#999999,stroke:#6b6b6b,color:#ffffff
    192("<div style='font-weight: bold'>Local MongoDB Server</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Separately run standalone<br />document store queried over<br />loopback for fixed read<br />operations.</div>")
    style 192 fill:#999999,stroke:#6b6b6b,color:#ffffff
    2("<div style='font-weight: bold'>IDE Application</div><div style='font-size: 70%; margin-top: 0px'>[Software System]</div><div style='font-size: 80%; margin-top:10px'>Edits, navigates and reviews<br />source code, coordinates<br />development tools and<br />provides agent and database<br />workbenches.</div>")
    style 2 fill:#1168bd,stroke:#0b4884,color:#ffffff

    2-. "<div>Requests code intelligence<br />and reviewed refactoring</div><div style='font-size: 70%'>[CLI, NDJSON and LSP over stdio]</div>" .->181
    2-. "<div>Runs Codex App Server for<br />saved history and read-only<br />turns</div><div style='font-size: 70%'>[JSON-RPC over stdio using NDJSON]</div>" .->176
    2-. "<div>Runs bounded owned commands<br />with literal paths</div><div style='font-size: 70%'></div>" .->174
    174-. "<div>Reads and checks out saved<br />files; updates Git index,<br />objects and references</div><div style='font-size: 70%'></div>" .->171
    174-. "<div>Runs explicitly trusted<br />configured hooks, filters and<br />signing tools</div><div style='font-size: 70%'></div>" .->173
    2-. "<div>Reads source revisions and<br />publishes revision-checked<br />atomic saves</div><div style='font-size: 70%'></div>" .->171
    2-. "<div>Compiles, launches and debugs<br />with one selected JDK</div><div style='font-size: 70%'>[Process argv/stdin/stdout]</div>" .->179
    2-. "<div>Delegates project build, run,<br />tests and JaCoCo measurement</div><div style='font-size: 70%'>[Process argv/stdout]</div>" .->178
    1-. "<div>Uses the editor and<br />persistent shell controls</div><div style='font-size: 70%'></div>" .->2
    2-. "<div>Requests the system browser<br />through the OS URL handler</div><div style='font-size: 70%'></div>" .->170
    170-. "<div>Reviews login and consent</div><div style='font-size: 70%'>[HTTPS]</div>" .->187
    170-. "<div>Delivers state, issuer and<br />code to the temporary<br />loopback listener</div><div style='font-size: 70%'>[Loopback HTTP]</div>" .->2
    2-. "<div>Exchanges one captured code<br />with the native verifier</div><div style='font-size: 70%'>[HTTPS]</div>" .->187
    2-. "<div>Uses the owned connection for<br />explicit statements and<br />transactions</div><div style='font-size: 70%'>[JDBC]</div>" .->190
    2-. "<div>Checks the connection and<br />reads the current scan or<br />selected key</div><div style='font-size: 70%'>[RESP over loopback TCP]</div>" .->191
    2-. "<div>Lists names or samples<br />documents from the selected<br />scope</div><div style='font-size: 70%'>[MongoDB protocol over loopback TCP]</div>" .->192
    2-. "<div>Sends explicitly submitted<br />request and receives bounded<br />response</div><div style='font-size: 70%'>[HTTP/HTTPS]</div>" .->188
    2-. "<div>Starts bounded one-shot<br />commands</div><div style='font-size: 70%'>[Direct argv]</div>" .->173
    2-. "<div>Starts fixed argv, exchanges<br />bytes, and resizes the<br />authorized workspace PTY</div><div style='font-size: 70%'>[Portable PTY]</div>" .->175
    175-. "<div>Requests inference through<br />the selected provider profile</div><div style='font-size: 70%'>[OpenAI-compatible HTTP on loopback]</div>" .->177
    2-. "<div>Reads the selected local<br />model catalog before starting<br />Pi</div><div style='font-size: 70%'>[HTTP GET on loopback]</div>" .->177
    2-. "<div>Reads text once after the<br />required Java-import methods<br />pass</div><div style='font-size: 70%'></div>" .->172
    2-. "<div>Manages one external process<br />for the active workspace</div><div style='font-size: 70%'>[LSP over stdio]</div>" .->180
    2-. "<div>Reads allowlisted metadata<br />without mutation</div><div style='font-size: 70%'>[Bounded filesystem reads]</div>" .->182
    2-. "<div>Audits vanilla installation<br />and targets only the<br />allowlisted installed game<br />link</div><div style='font-size: 70%'>[Bounded filesystem operations]</div>" .->183
    2-. "<div>Requires an exact-digest<br />grant scoped to one<br />transaction</div><div style='font-size: 70%'>[External approval]</div>" .->184
    181-. "<div>Analyzes saved inputs and<br />applies or restores changes<br />through the provider's<br />recorded transaction</div><div style='font-size: 70%'>[Transactional filesystem operations]</div>" .->171
    181-. "<div>Requests a Gradle metadata<br />export after explicit<br />evaluation consent</div><div style='font-size: 70%'>[Owned Gradle invocation]</div>" .->178
    178-. "<div>Provides evaluated project<br />metadata or a refusal</div><div style='font-size: 70%'>[Gradle metadata export]</div>" .->181

  end
```

Structurizr view `IdeSystemContext` in [workspace.dsl](workspace.dsl).
