@REQ-IDE-WORKSPACE-FOLDER-OPEN-001 @desktop @native-gui @functional-requirement @resilience @partial
Business Need: Open a local project folder without losing work
  The desktop uses the platform chooser to authorize an existing folder and opens it through the normal guarded workspace transition.
  Cancelling the chooser preserves the active workspace and its editor tabs.

  Scenario: Open a previously unregistered local folder from the empty editor
    Given the native IDE has an open source and an unregistered project folder nearby
    When the person opens and cancels the native workspace folder chooser
    Then the original source stays active and the new folder stays unregistered
    When the person modifies the original source and requests Open Folder from Commands
    Then opening is refused and the unsaved original source is preserved
    When the person discards the fixture edit and selects the new folder from the empty editor
    Then the IDE opens the selected folder and reads its distinct source
    And the two saved sources survive a clean native close
