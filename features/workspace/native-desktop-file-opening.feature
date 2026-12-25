Business Need: Open files and start projects through the native desktop
  To verify essential desktop interaction
  People evaluating the desktop IDE need direct file opening to become usable without leaked user state or an unresponsive editor.

  The desktop opens existing root and nested files, returns to a registered workspace, and offers project starters from Welcome.
  A workspace switch must preserve unsaved edits when the request is refused.
  Executing project tools and measuring performance are outside its scope.

  @REQ-DESKTOP-FILE-OPEN-001 @desktop @native-gui @functional-requirement @non-functional-requirement @resilience @accessibility @implemented-and-validated
  Scenario: Open a deterministic root file through the real native desktop interface
    Given an isolated temporary sandbox contains the authorized workspace and all desktop user state
    And the workspace root contains a deterministic file named "native-open-proof.ts"
    And its unique exact logical content is:
      """
      export const nativeOpenProof = "REQ-DESKTOP-FILE-OPEN-001";
      """
    When the production desktop application is launched for this workspace
    Then the authorized File Explorer becomes ready
    And it exposes "native-open-proof.ts" as a visible file item with an accessible name
    When the person clicks that file item
    Then within 15 seconds the selected path is exactly the sandboxed workspace path for "native-open-proof.ts"
    And within the same 15 seconds the active editor tab is exactly "native-open-proof.ts" and exposes its selected state
    And within the same 15 seconds Monaco is ready with the unique exact logical content of "native-open-proof.ts"
    And the editor shows neither an opening placeholder nor a file-open failure
    And the native window remains responsive without hanging
    When the person closes the native window
    Then the executable exits cleanly
    And no state has been written outside the temporary sandbox

  @REQ-DESKTOP-FILE-OPEN-001 @desktop @native-gui @functional-requirement @accessibility @implemented-and-validated
  Scenario Outline: Open a deeply nested Java source file through workspace Quick Open
    Given an isolated temporary sandbox contains the authorized workspace and all desktop user state
    And the workspace contains a nested Java file named "src/main/java/example/deep/MainController.java"
    And its unique exact logical content is:
      """
      package example.deep;

      public final class MainController {}
      """
    When the production desktop application is launched for this workspace
    Then the authorized File Explorer becomes ready
    When the person opens Go to File using the <entry point>
    And the person searches Quick Open for "MainController" and expects "src/main/java/example/deep/MainController.java"
    And the person opens the Quick Open result "src/main/java/example/deep/MainController.java"
    Then within the same 15 seconds the active editor tab is exactly "src/main/java/example/deep/MainController.java" and exposes its selected state
    And within the same 15 seconds Monaco is ready with the unique exact logical content of "src/main/java/example/deep/MainController.java"
    And the editor shows neither an opening placeholder nor a file-open failure
    When the person closes the native window
    Then the executable exits cleanly
    And no state has been written outside the temporary sandbox

    Examples:
      | entry point       |
      | Ctrl+P shortcut   |
      | empty editor      |

  @REQ-DESKTOP-FILE-OPEN-001 @desktop @native-gui @functional-requirement @accessibility @implemented-and-validated @native-recent-workspaces
  Scenario: Reopen a recent workspace from the empty editor
    Given the native IDE has opened a workspace with other registered workspaces in its history
    When the person inspects recent workspaces from the empty editor and cancels
    Then the person can reopen the most recent other workspace and read its source
    And an unsaved edit prevents switching workspaces from the same chooser in the command palette
    And the person discards the fixture edit and closes the IDE with both saved sources intact

  @REQ-DESKTOP-FILE-OPEN-001 @desktop @native-gui @functional-requirement @accessibility @implemented-and-validated @native-recent-workspaces
  Scenario: Create a project from the workspace welcome page
    Given the native IDE has opened a workspace with other registered workspaces in its history
    When the person opens and cancels the Gradle and XCOM 2 starters from Welcome
    Then the person can create a Maven starter from Welcome and inspect it in Java Project

  @REQ-DESKTOP-FILE-OPEN-001 @desktop @native-gui @functional-requirement @accessibility @partial @native-recent-workspaces @native-workspace-switcher
  Scenario: Choose another workspace from the toolbar while a document is open
    Given the native IDE has opened a workspace with other registered workspaces in its history
    When the person opens workspace actions from the toolbar with a source file open
    Then Open Folder, New and Clone enter their existing workflows and Cancel restores toolbar focus
    When the person opens the most recent other workspace from the toolbar
    Then a dirty edit prevents a toolbar workspace switch and remains in the editor
    And the person discards the fixture edit and closes the IDE with both saved sources intact
