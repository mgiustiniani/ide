@REQ-IDE-LAYOUT-PREFERENCES-001 @desktop @native-gui @functional-requirement @partial
Feature: Remember desktop tool window layout
  Scenario: Restore panel sizes and visibility after reopening the IDE
    Given the native desktop opens a workspace with the default panel layout
    When the person resizes the sidebar with the keyboard and drags the bottom panel larger
    And the person collapses both panels and restarts the desktop
    Then keyboard activity navigation opens the sidebar and both panels restore their preferred sizes
    And Reset Panel Layout restores the defaults without changing the open draft

  Scenario: Remember the Agent dock width while opening it explicitly
    Given the native desktop opens a workspace with the default panel layout
    When the person resizes the Agent dock with the keyboard and by dragging
    And the person closes Agent and restarts the desktop
    Then Agent stays closed until opened and returns to its preferred width
    And Reset Panel Layout restores the Agent dock width without changing the open draft

  Scenario: Collapse the sidebar from Search and return to the same tools
    Given the native desktop opens a workspace with the default panel layout
    When the person collapses and reopens Search from the activity rail with Agent open
    Then the editor draft and the Files explorer sections keep their state and Show Files opens the file tree

  Scenario: Keep the editor usable with both side tools open at the minimum window width
    Given the native desktop opens a workspace with the default panel layout
    When the person widens Files and then narrows the window with Agent and Problems open
    Then both side tools stay open and the editor still accepts pointer and keyboard input
    And widening the window restores the preferred tool widths and the retained HTTP and editor drafts

