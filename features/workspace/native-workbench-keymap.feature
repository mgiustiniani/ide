@REQ-IDE-WORKBENCH-KEYMAP-001 @desktop @native-gui @functional-requirement @partial
Feature: Configure desktop workbench shortcuts
  Scenario: Use the IntelliJ preset and save a personal shortcut
    Given the native desktop opens a workspace with the default workbench keymap
    When the person selects the IntelliJ keymap in Settings
    Then the IntelliJ shortcuts open Commands, Go to File and Search Everywhere
    When the person replaces the Commands shortcut and tries to assign one already in use
    Then the customized shortcut survives a desktop restart and leaves terminal input local

