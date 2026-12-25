Business Need: Trustworthy deterministic native Java clipboard import
  To validate the desktop import boundary without trusting a developer-installed provider
  A Java developer needs one reviewed clipboard class to cross the real native GUI and remain confined to an isolated workspace transaction.

  The validated scenarios use a deterministic sandbox-owned RefactorKit fixture and a fresh Linux X11 release/no-bundle Tauri executable. Separate partial scenarios use explicitly selected legacy and comment-preserving packaged daemons.
  The deterministic scenarios make no claim about a real, global, immutable, or packaged RefactorKit provider; provider metadata or provider no-write behavior; an application package or installer; Wayland or another operating system; user-facing rollback; or the cancellation and stale-generation matrix of REQ-REFACTORKIT-JAVA-IMPORT-001.
  It also makes no claim about raw IPC capture, syscall-level confinement, or global process or filesystem confinement.
  The @implemented-and-validated status is limited to this deterministic sandbox-daemon, Linux X11, release/no-bundle native integration boundary.

  @REQ-REFACTORKIT-JAVA-IMPORT-002 @desktop @native-gui @functional-requirement @security @resilience @implemented-and-validated
  Scenario: Cancel and then apply one clipboard class through the isolated native desktop integration
    Given one scenario sandbox contains the authorized Maven-like workspace and isolated HOME and XDG state
    And the workspace contains the existing package directory "src/main/java/example/imports"
    And "src/main/java/example/imports/ClipboardImportProof.java" does not exist
    And a sandbox-owned Linux X11 clipboard owner holds exactly:
      """
      package example.imports;

      public final class ClipboardImportProof {
        public static final String REQUIREMENT = "REQ-REFACTORKIT-JAVA-IMPORT-002";
      }
      """
    And a sandboxed deterministic daemon advertises all of these RefactorKit capabilities:
      | declaration                  | conformant contract                                           |
      | API version                  | 0.2                                                          |
      | java.importExternalClass     | targetDirectory, preview, apply, discard, and rollback       |
      | comment preservation        | advertised for managed Apply                                |
      | refactor.apply               | available                                                    |
      | refactor.discard             | available                                                    |
      | patch.rollback               | available                                                    |
    And its absolute executable is selected only through "IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE=1" and the guarded production "IDE_REFACTORKIT_DAEMON" override
    And the process environment cannot discover a global RefactorKit command or daemon
    When a freshly built production release/no-bundle Tauri executable is launched directly on Linux X11 with the scenario HOME, XDG, workspace, daemon, and clipboard state
    And the developer expands the actual File Explorer to "src/main/java/example/imports"
    And opens that directory's actual context menu and chooses "Paste Java Class from Clipboard"
    Then the first actual directory context-menu action produces exactly one corresponding native preview carrying the exact fixture from the sandbox-owned Linux X11 clipboard owner through the production native clipboard command, with no duplicate preview
    And the deterministic daemon accepts that exact fixture and selected directory for the first preview
    And the actual review dialog binds the first plan to all of this evidence:
      | evidence               | reviewed value                                                  |
      | target                 | src/main/java/example/imports                                    |
      | affected primary file  | create src/main/java/example/imports/ClipboardImportProof.java   |
      | provenance and license | clipboard source, no source URL, unknown license, warn policy    |
      | risk                   | high                                                             |
    And "src/main/java/example/imports/ClipboardImportProof.java" is still absent
    When the developer chooses "Cancel" in the actual review dialog
    Then exactly one discard is correlated to the first reviewed plan
    And no Apply request or project-content write occurs for that plan
    And "src/main/java/example/imports/ClipboardImportProof.java" remains absent
    When the developer repeats the actual directory context-menu action
    Then the repeated actual directory context-menu action produces exactly one corresponding native preview carrying the exact fixture from the sandbox-owned Linux X11 clipboard owner through the production native clipboard command, with no duplicate preview
    And the daemon returns a distinct fresh plan for the same exact fixture and selected directory
    And the actual review dialog requires acknowledgement of the fresh plan's unknown-license and high-risk evidence before Apply is enabled
    When the developer gives that acknowledgement and chooses "Apply Import"
    Then the production native path applies only the distinct fresh reviewed plan
    And the deterministic daemon receives only that exact planId, with no clipboard source, code, patch, target directory, or target package
    And after Apply the deterministic fixture daemon records exactly one target creation and reports it as the primary project file, "src/main/java/example/imports/ClipboardImportProof.java"
    And the exact workspace tree gains only that one reported primary project file
    Then the refreshed actual File Explorer shows "src/main/java/example/imports/ClipboardImportProof.java"
    And the selected editor tab is exactly "ClipboardImportProof.java"
    And real Monaco shows the exact logical clipboard fixture
    And the source-free retained daemon transcript proves exact preview, correlated discard, fresh-plan Apply, and the one reported target without containing clipboard source text
    When the native window is closed and scenario cleanup releases the X11 clipboard owner
    Then the application, deterministic daemon, and clipboard-owner processes exit cleanly
    And the configured HOME, XDG, workspace, daemon, transcript, and clipboard paths and sandbox-marked process artifacts remain confined to the scenario sandbox
    And the workspace contains no ".refactorkit/workspace.lock"

  @REQ-REFACTORKIT-JAVA-IMPORT-002 @desktop @native-gui @functional-requirement @security @resilience @implemented-and-validated
  Scenario: Review but do not apply when the provider cannot guarantee comment preservation
    Given one scenario sandbox contains the authorized Maven-like workspace and isolated HOME and XDG state
    And the workspace contains the existing package directory "src/main/java/example/imports"
    And "src/main/java/example/imports/ClipboardImportProof.java" does not exist
    And a sandbox-owned Linux X11 clipboard owner holds exactly:
      """
      package example.imports;

      public final class ClipboardImportProof {
        public static final String REQUIREMENT = "REQ-REFACTORKIT-JAVA-IMPORT-002";
      }
      """
    And a sandboxed deterministic daemon offers import without comment-preservation discovery
    And its absolute executable is selected only through "IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE=1" and the guarded production "IDE_REFACTORKIT_DAEMON" override
    And the process environment cannot discover a global RefactorKit command or daemon
    When a freshly built production release/no-bundle Tauri executable is launched directly on Linux X11 with the scenario HOME, XDG, workspace, daemon, and clipboard state
    And the developer expands the actual File Explorer to "src/main/java/example/imports"
    And opens that directory's actual context menu and chooses "Paste Java Class from Clipboard"
    Then the first actual directory context-menu action produces exactly one corresponding native preview carrying the exact fixture from the sandbox-owned Linux X11 clipboard owner through the production native clipboard command, with no duplicate preview
    And the review explains the missing comment guarantee and keeps Apply disabled even after acknowledgement
    When the developer chooses "Cancel" in the actual review dialog
    Then exactly one discard is correlated to the first reviewed plan
    And no Apply request or project-content write occurs for that plan
    When the native window is closed and scenario cleanup releases the X11 clipboard owner
    Then the application, deterministic daemon, and clipboard-owner processes exit cleanly
    And the configured paths and sandbox-marked processes remain confined without creating the target file
    And the workspace contains no ".refactorkit/workspace.lock"

  @REQ-REFACTORKIT-JAVA-IMPORT-002 @native-import-real-legacy @desktop @native-gui @functional-requirement @security @resilience @partial
  Scenario: Review an import from a legacy packaged provider without granting Apply
    Given one scenario sandbox contains the authorized Maven-like workspace and isolated HOME and XDG state
    And the workspace contains the existing package directory "src/main/java/example/imports"
    And "src/main/java/example/imports/ClipboardImportProof.java" does not exist
    And a sandbox-owned Linux X11 clipboard owner holds exactly:
      """
      package example.imports;

      public final class ClipboardImportProof {
        public static final String REQUIREMENT = "REQ-REFACTORKIT-JAVA-IMPORT-002";
      }
      """
    And an explicitly selected packaged legacy RefactorKit daemon is used for this isolated workspace
    And its absolute executable is selected only through "IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE=1" and the guarded production "IDE_REFACTORKIT_DAEMON" override
    And the process environment cannot discover a global RefactorKit command or daemon
    When a freshly built production release/no-bundle Tauri executable is launched directly on Linux X11 with the scenario HOME, XDG, workspace, daemon, and clipboard state
    Then the native capability reports legacy import preview without Apply
    And the native bridge can preview and discard the legacy import
    And the developer expands the actual File Explorer to "src/main/java/example/imports"
    And opens that directory's actual context menu and chooses "Paste Java Class from Clipboard"
    Then the review explains the missing comment guarantee and keeps Apply disabled even after acknowledgement
    And the review displays the unlocated build-model error without inventing a position
    When the developer chooses "Cancel" in the actual review dialog
    Then the legacy provider workspace retains its existing source and has no imported file
    When the native window is closed and scenario cleanup releases the X11 clipboard owner
    Then the application, selected daemon, and clipboard-owner processes exit cleanly

  @REQ-REFACTORKIT-JAVA-IMPORT-002 @desktop @native-gui @functional-requirement @security @native-import-real-comments @partial
  Scenario: Review and apply a documented class with the comment-preserving provider
    Given one scenario sandbox contains the authorized Maven-like workspace and isolated HOME and XDG state
    And the workspace contains the existing package directory "src/main/java/example/imports"
    And the workspace has a preexisting persistent identity
    And the workspace has a valid Maven project descriptor
    And "src/main/java/example/imports/ClipboardImportProof.java" does not exist
    And a sandbox-owned Linux X11 clipboard owner holds exactly:
      """
      // MIT License
      package incoming;

      /** Documentation retained with the imported type. */
      public final class ClipboardImportProof {
        public static final String REQUIREMENT = "REQ-REFACTORKIT-JAVA-IMPORT-002";
      }
      """
    And the comment-preserving packaged daemon uses a test-controlled response transport
    When the production desktop starts on Linux X11 with the isolated workspace, daemon, and clipboard
    Then the native capability permits comment-preserving import Apply
    And the native XCOM monitor reports the current workspace authority
    And the registered workspace retains that persistent identity
    And the developer expands the actual File Explorer to "src/main/java/example/imports"
    And the developer leaves an existing Java editor buffer unsaved
    And opens that directory's actual context menu and chooses "Paste Java Class from Clipboard"
    Then the provider's preview response is held while the review remains responsive
    When the developer cancels that pending preview, checks XCOM Settings and requests native setup preparation while the response is held
    Then the late preview is discarded without blocking the interface
    And XCOM Settings visibly retains a native preparation refusal after history reload
    And an isolated corrupted XCOM journal remains visible as a history failure across refreshes
    And an oversized XCOM journal is refused without modification
    When the developer requests a new preview from the same directory
    Then Apply refuses the unsaved buffer and preserves the preview and disk
    When the developer restores the existing buffer and requests a fresh preview
    Then the developer reviews and applies the preserved license and documentation
    When the developer attempts Undo while the imported editor buffer has unsaved changes
    Then Undo is refused and both the unsaved buffer and saved file remain intact
    When the developer restores the clean buffer and reopens the Undo review
    And an external edit changes the imported file before Undo
    Then Undo reports a conflict and preserves the external edit
    When the external edit is resolved to the imported version
    When the developer starts Undo and its completed rollback response is held
    And the developer closes the pending Undo review and releases the rollback response
    Then the imported file and its clean editor tab are removed without changing the existing source
    When the developer starts another import and its successful Apply response is held
    And the developer closes the pending review and releases that response
    Then the completed import offers Undo without reopening the review or file
    When the developer reviews and undoes that completed import
    Then the imported file and its clean editor tab are removed without changing the existing source
    When the developer starts another import and its successful Apply response is held
    And the developer closes the pending review and disconnects that response
    Then the unconfirmed import outcome remains visible and the committed file is preserved
    When the native window is closed and scenario cleanup releases the X11 clipboard owner
    Then the application, selected daemon, and clipboard-owner processes exit cleanly
