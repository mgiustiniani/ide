Feature: Startup tooling appropriate to each workspace
  To avoid offering tools that cannot operate in the current environment
  People opening a workspace need its startup tooling to match how it is running.

  @web @REQ-WEB-001 @functional-requirement @implemented-and-validated
  Scenario: A generic standalone web workspace exposes only core web tooling
    Given a person starts a generic standalone web workspace
    When the workspace is ready
    Then only core web tooling is offered
    And the terminal reports that process execution is unavailable in the browser
    But desktop-only Java tooling is not offered
    And desktop-only XCOM tooling is not offered

  @web @REQ-WEB-001 @functional-requirement @implemented-and-validated
  Scenario: The workspace follows the system color scheme without closing the editor or terminal
    Given a person starts a generic standalone web workspace
    When the workspace is ready
    And the person creates and edits a Java file with the terminal open
    Then the editor and terminal follow light and dark appearance changes without losing the draft
