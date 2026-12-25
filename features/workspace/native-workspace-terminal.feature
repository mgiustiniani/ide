@REQ-IDE-WORKSPACE-TERMINAL-001 @desktop @native-gui @functional-requirement @resilience @partial @native-workspace-terminal
Business Need: Use an owned interactive shell for saved workspace files
  Java developers need a real terminal for compiler commands, interactive programs and long-running jobs.
  These Linux scenarios exercise the production PTY, native launch recovery and real GUI keyboard input.
  They cover workspace trust, shell state, Java compilation, Ctrl+C, terminal resize, hidden-panel reattachment,
  independent sessions, renderer reload and normal application close. The tested AppImage and display scope is recorded in ARC42;
  other operating systems and packages remain unqualified.

  Scenario: Compile Java and stop only processes belonging to the selected terminal
    Given the native workspace terminal has an isolated Java source and two working directories
    When the production desktop opens its integrated terminal
    Then no shell starts before the person trusts workspace shell execution
    When the person starts a shell and compiles Java through the terminal keyboard
    Then the real terminal output and saved files prove Java execution and retained shell state
    When the person starts another terminal in a missing directory
    Then the launch error remains visible while the original terminal produces output and can be dismissed
    When the person withdraws and restores terminal trust during a pending launch
    Then the pending launch is retired and the existing shell remains available
    When the person hides the terminal, returns and resizes its native window
    Then the same shell remains attached and its real PTY dimensions change
    When the person interrupts a Java program that has run for more than ten seconds
    Then Ctrl+C ends that JVM and the same shell accepts another command
    When the person uses Commands to create, clear and stop selected terminal sessions
    Then Stop retains the selected shell's final output and terminates only the selected session and its jobs
    When the person reloads the interface with a running terminal and then closes a fresh active session
    Then renderer reload revokes the old terminal and normal application close terminates the final owned jobs

  @native-codex-terminal
  Scenario: Start and stop the installed Codex terminal harness with workspace trust
    Given the native workspace terminal has an isolated Java source and two working directories
    When the production desktop opens its integrated terminal
    And the person trusts the workspace starts Codex from Commands and stops it

  @native-agent-workbench
  Scenario: Manage a discovered terminal agent from the AI Workbench
    Given the native workspace terminal has an isolated Java source and two working directories
    When the production desktop opens its integrated terminal
    And the person opens the AI Workbench beside the editor and keeps Files and Terminal available
    And the person starts, reopens, stops and closes Codex from the AI Workbench after granting workspace trust

  @native-agent-workbench
  Scenario: Recover the workspace Pi attachment without interrupting Codex
    Given the native workspace terminal has an isolated Java source and two working directories
    When the production desktop opens its terminal before Pi is available
    And the person opens the AI Workbench beside the editor and keeps Files and Terminal available
    And the person starts Codex while the Pi attachment offers recovery
    And the person makes Pi available and retries its attachment in the Workbench
    Then Pi opens for the same workspace and Codex remains available until the IDE closes

  @native-agent-conversation-history
  Scenario: Inspect saved Codex conversations without starting a terminal or resuming a thread
    Given the native workspace terminal has an isolated Java source and two working directories
    When the person reads saved Codex messages for the trusted workspace

  @native-agent-conversation-follow-up
  Scenario: Keep Codex drafts and a live reply while navigating the Workbench
    Given the native workspace terminal has an isolated Java source and two working directories
    When the person keeps separate Codex drafts and continues a live turn across dock visibility and Pi discovery changes

  @native-agent-conversation-start
  Scenario: Start, reopen and continue a new read-only Codex conversation
    Given the native workspace terminal has an isolated Java source and two working directories
    When the person creates a read-only Codex conversation, reopens it and continues after stopping a turn

  @native-multiple-harnesses
  Scenario: Manage Pi and Codex as independent Workbench terminals
    Given the native workspace terminal has an isolated Java source and two working directories
    When the production desktop opens its integrated terminal
    And the person starts Codex while keeping a local model configuration open and retries the configured Pi launch after the model returns
    Then reopening and stopping Pi leaves Codex and the dedicated Pi agent running
    And the Workbench closes both terminal sessions and exits cleanly

  @native-multiple-harnesses
  Scenario: Refresh a changed Codex executable while keeping Pi terminals open
    Given the native workspace terminal has an isolated Java source and two working directories
    When the production desktop opens its terminal before Codex is available
    And the person starts separate Pi and Codex terminals from the Workbench after granting workspace trust
    Then reopening and stopping Pi leaves Codex and the dedicated Pi agent running
    And the Workbench closes both terminal sessions and exits cleanly

  @native-terminal-launch-recovery
  Scenario: Recover an uncertain terminal launch without affecting another session
    Given the native workspace terminal has an isolated Java source and two working directories
    When the production desktop opens its integrated terminal
    Then native launch cancellation prevents a delayed start and stops only its own session

  @native-local-model-terminal
  Scenario: Configure a separate Pi terminal with a local Synapse-LIE model
    Given the native Workbench has an isolated workspace with installed Pi and local Synapse-LIE inference
    When the person discovers the model and starts its terminal from the Workbench after granting workspace trust
    Then the configured Pi terminal reads the fixture and shows the model response
    And stopping and closing the configured terminal in the Workbench removes its private profile and preserves the original Pi session and workspace

  @native-local-model-presets
  Scenario: Reuse a saved local model profile after restarting the IDE
    Given the native Workbench has an isolated workspace with installed Pi and local Synapse-LIE inference
    When the person saves a named local model profile without starting Pi and restarts the IDE
    And the person grants trust again and recalls the profile, verifies the catalog and starts its terminal
    Then the configured Pi terminal reads the fixture and shows the model response
    And closing the terminal and removing the saved profile preserves the original Pi session and workspace
