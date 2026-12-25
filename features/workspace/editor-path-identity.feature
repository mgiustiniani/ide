Feature: Preserve file identity in the desktop explorer and editor
  A workspace may contain distinct names that must never be treated as the same file.

  @REQ-IDE-EDITOR-PATH-IDENTITY-001 @desktop @native-gui @functional-requirement @partial
  Scenario: Refuse an unsupported literal backslash without opening a different file
    Given an isolated editor path identity workspace is ready
    When the production desktop application is launched for this workspace
    Then the authorized File Explorer becomes ready
    When the person edits a separate file without saving
    When the person selects the literal backslash file
    Then the editor refuses that path without opening its sibling
    And the separate unsaved draft is preserved and can be undone
    When the person opens the distinct file inside the folder
    Then the exact sibling source opens with UnrealScript highlighting and retains an unsaved edit
    When the person closes the native window
    Then the executable exits cleanly
    And no state has been written outside the temporary sandbox
