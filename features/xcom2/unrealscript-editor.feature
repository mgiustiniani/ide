Feature: UnrealScript lexical presentation in the desktop editor
  XCOM 2 developers need readable source files while semantic intelligence remains separate.

  @REQ-XCOM2-UNREALSCRIPT-EDITOR-001 @desktop @native-gui @functional-requirement @partial
  Scenario: Open and highlight an UnrealScript source file without changing it
    Given an isolated UnrealScript editor sandbox is ready
    And the workspace contains an UnrealScript source fixture
    When the production desktop application is launched for this workspace
    Then the authorized File Explorer becomes ready
    And it exposes "Example.uc" as a visible file item with an accessible name
    When the person clicks that file item
    Then within 15 seconds the selected path is exactly the sandboxed workspace path for "Example.uc"
    And within the same 15 seconds the active editor tab is exactly "Example.uc" and exposes its selected state
    And within the same 15 seconds Monaco is ready with the unique exact logical content of "Example.uc"
    And Monaco renders UnrealScript keywords and comments with distinct lexical styling
    And the editor shows neither an opening placeholder nor a file-open failure
    When the person closes the native window
    Then the executable exits cleanly
    And no state has been written outside the temporary sandbox
