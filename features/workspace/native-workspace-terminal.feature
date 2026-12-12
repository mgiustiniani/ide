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
    When the person withdraws and restores terminal trust during a pending launch
    Then the pending launch is retired and the existing shell remains available
    When the person hides the terminal, returns and resizes its native window
    Then the same shell remains attached and its real PTY dimensions change
    When the person interrupts a Java program that has run for more than ten seconds
    Then Ctrl+C ends that JVM and the same shell accepts another command
    When the person uses Commands to create, clear and stop selected terminal sessions
    Then Stop preserves the other session and terminates the selected shell and its background job
    When the person reloads the interface with a running terminal and then closes a fresh active session
    Then renderer reload revokes the old terminal and normal application close terminates the final owned jobs

  @native-codex-terminal
  Scenario: Start and stop the installed Codex terminal harness with workspace trust
    Given the native workspace terminal has an isolated Java source and two working directories
    When the production desktop opens its integrated terminal
    And the person trusts the workspace starts Codex from Commands and stops it

  @native-agent-workbench
  Scenario: Start a discovered terminal agent from the AI Workbench
    Given the native workspace terminal has an isolated Java source and two working directories
    When the production desktop opens its integrated terminal
    And the person starts Codex from the AI Workbench after granting workspace trust

  @native-terminal-launch-recovery
  Scenario: Recover an uncertain terminal launch without affecting another session
    Given the native workspace terminal has an isolated Java source and two working directories
    When the production desktop opens its integrated terminal
    Then native launch cancellation prevents a delayed start and stops only its own session
