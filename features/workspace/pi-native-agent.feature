Business Need: Workspace-bound native Pi Agent continuity
  To work with Pi without losing its native interaction model or project context
  Desktop users need one composite Agent screen that follows the IDE workspace while the real Pi TUI continues in a backend-owned terminal session.

  The existing Workspace Registry, File Explorer, editor, and Pi runtime remain the respective authorities for workspace identity, files, documents, and conversation behavior.
  Terminal input belongs to the process generation that received the user's keystrokes; input delayed past a restart is refused rather than delivered to a later process.
  Queued input is bounded and retired with its attachment or process. Native replay verifies that input after a workspace switch or a restart can proceed while the renderer still waits for an earlier acknowledgement.
  When the PTY stops accepting input on Linux, terminal resize and Stop remain available. A timed-out write reports when the PTY accepted part of the input.
  A Stop confirmation belongs to the process and attachment shown when it opened; a later session requires a fresh confirmation.
  Restart belongs to the stopped process and attachment selected by the person.
  A process that can no longer be adopted after a restart is terminated by its own handle; a cleanup failure is reported.
  An initial attachment that loses its workspace authority is withdrawn without detaching a newer view or stopping an existing Pi session.
  Application exit refuses new starts and attachments, retires owned processes and reports when pending startup cleanup cannot finish within the wait.
  Changes, Activity, Resources, and Sessions are read-only accessory views; they never mirror Pi messages or act as chat, tool, model, trust, command, extension, compaction, or history authority.
  The docked Changes view keeps the latest file or hunk selection and retires pending selections when the view closes or its workspace changes.
  A docked or detached renderer is only an attachment. Closing either view must not stop Pi; termination requires the separate confirmed Stop Pi action.
  A delayed detach belongs to its original view attachment and must not remove a later attachment to the same workspace.
  A delayed resize belongs to its original process and attachment and must not resize a later terminal.
  A view sends only its latest pending size after an earlier resize finishes.

  @REQ-PI-WORKSPACE-AGENT-001 @desktop @tauri-harness @native-gui @functional-requirement @non-functional-requirement @resilience @accessibility @implemented-and-validated
  Scenario: Keep two native Pi TUI sessions isolated while navigating, detaching, and restoring workspaces
    Given the existing IDE Workspace Registry contains distinct workspaces A and B
    And workspace A and workspace B each contain a distinct file visible through the existing File Explorer
    And Pi is available as a fixed executable that can run its real interactive TUI in a pseudoterminal
    When the person selects the existing Agent activity for workspace A
    Then the composite Agent screen attaches to a backend-owned Pi pseudoterminal rooted at the exact registered root of workspace A
    And the terminal forwards raw keyboard input, paste, modified Enter sequences, ANSI output, and resize without a synthetic prompt or command parser
    And Pi remains the sole authority for chat messages, history, tools, commands, extensions, models, trust, compaction, retry, and session behavior
    When the person enters a distinctive workspace A interaction in the native Pi TUI
    Then workspace A output is retained in a bounded reattachment transcript owned by the backend terminal transport
    And the same Agent screen exposes Changes, Activity, Resources, and Sessions as read-only accessory views
    And Resources includes every installed Pi package even when a package registers no slash command
    And Sessions identifies the workspace-bound Pi session without projecting its conversation
    When the person switches to workspace B through the Workspace Explorer and opens the Agent dock
    Then the Agent screen detaches from workspace A without EOF, signal, or termination
    And it attaches to a distinct backend-owned Pi pseudoterminal rooted at the exact registered root of workspace B
    And no workspace A input or output is delivered to workspace B
    When the person enters a distinctive workspace B interaction, returns to workspace A and opens the Agent dock
    Then the original live workspace A Pi process and bounded transcript are reattached
    And no workspace B input or output is delivered to workspace A
    When the person selects workspace A's distinct file in the Files activity
    Then the existing editor authority opens that file without a second file or workspace model
    When the person detaches the Agent screen
    Then one larger Agent window is pinned to workspace A and attaches to the same Pi process and session
    And its Changes view reviews workspace A even when the main window selects workspace B
    And opening a detached diff range protects unsaved workspace B changes before showing the range in workspace A
    When the person reloads and closes the detached Agent window and later reopens the docked Agent screen
    Then workspace A Pi is still running and its bounded transcript is available for reattachment
    When the person requests Stop Pi for workspace A
    Then a separate confirmation names workspace A and warns that the live process will terminate
    And cancelling the confirmation leaves Pi running
    When the person confirms Stop Pi
    Then only workspace A's Pi process is terminated
    And workspace B's Pi process and session remain unaffected
    When Pi is started again for workspace A
    Then the same deterministic Pi session identifier restores Pi-owned session history
    And the IDE still has not created a parallel workspace, file, editor, chat, tool, extension, model, or history authority

  @REQ-PI-WORKSPACE-AGENT-001 @desktop @native-gui @native-real-pi @functional-requirement @resilience @partial
  Scenario: Keep an unsent input in the installed Pi terminal when the Agent activity is reopened
    Given an isolated workspace and an explicitly selected installed Pi executable
    When the person opens Pi in the native Agent activity and types without submitting
    Then the same Pi process and unsent input remain when the Agent activity is reopened
    When the person restarts Pi and start, write, and stop from the previous process arrive late
    Then the old operations are refused and the current Pi terminal accepts input
    When the person confirms stopping the real Pi process and closes the IDE
    Then the workspace remains unchanged and both processes have exited

  @REQ-PI-WORKSPACE-AGENT-001 @desktop @native-gui @native-real-pi @functional-requirement @resilience @partial
  Scenario: Close the IDE while the installed Pi process is running
    Given an isolated workspace and an explicitly selected installed Pi executable
    When the person opens Pi in the native Agent activity and types without submitting
    Then the same Pi process and unsent input remain when the Agent activity is reopened
    When the person closes the IDE while Pi is still running
    Then the workspace remains unchanged and both processes have exited

  @REQ-PI-WORKSPACE-AGENT-001 @desktop @native-gui @native-real-pi @native-synthetic-lie @functional-requirement @resilience @partial
  Scenario: Use a synthetic Synapse-LIE endpoint through the installed Pi terminal
    Given an isolated workspace with installed Pi and an explicitly selected synthetic LIE server
    When the person completes a synthetic LIE read round trip in the native Pi terminal
    Then the same Pi process and unsent input remain when the Agent activity is reopened
    When the person confirms stopping the real Pi process and closes the IDE
    Then the workspace and synthetic LIE server are left intact and stopped

  @REQ-PI-WORKSPACE-AGENT-001 @desktop @native-gui @native-real-pi @native-inference-lie @functional-requirement @resilience @partial
  Scenario: Read a workspace file with a local Synapse-LIE model through the installed Pi terminal
    Given an isolated workspace with installed Pi and an explicitly selected Synapse-LIE runtime and weights
    When the person asks the local model to read the test file from the native Pi terminal
    Then the same Pi process and unsent input remain when the Agent activity is reopened
    When the person confirms stopping the real Pi process and closes the IDE
    Then Pi has received the file contents and the workspace and inference server are left intact and stopped
