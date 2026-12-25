@REQ-IDE-APPEARANCE-001 @desktop @native-gui @functional-requirement @partial
Feature: Consistent desktop appearance
  The disk comparison opens as a modal, keeps focus inside it and returns focus to its opener.
  Activity labels and the selection marker retain readable contrast in both appearances.
  Settings, HTTP and database form controls have readable text and boundaries.
  Keyboard focus on the request URL is visible in both appearances.
  The HTTP request line is visible above the request source controls when the tool opens.
  Normal terminal text remains readable when a shell requests low-contrast ANSI, indexed or true-color foregrounds.
  The status bar uses the appearance palette and makes keyboard focus visible within the active control.

  Scenario: Choose a readable appearance without interrupting editing or the terminal
    Given the native desktop opens a workspace with a source and an available shell
    Then the Agent settings notice is readable in the desktop appearance
    When the person edits the source and starts a workspace terminal
    Then Light and Dark update the editor, terminal and disk comparison while preserving their contents
    And the workbench form controls remain readable in both appearances
    And the selected appearance is restored when restarting the desktop
    And the saved Git patch remains readable in both appearances

