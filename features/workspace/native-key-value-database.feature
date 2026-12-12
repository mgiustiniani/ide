@REQ-IDE-DATABASE-KEY-VALUE-001 @partial @desktop @native-gui @functional-requirement @e2e @local-valkey-key-browser
Feature: Browse a local key-value database
  Developers can inspect keys and string values on an explicitly trusted local server without
  changing its data. Results are bounded and reflect observations rather than a snapshot.

  Scenario: Browse and inspect a local key-value database without changing its contents
    Given the native database workbench has an isolated workspace
    When the person browses, filters and inspects a dedicated local Valkey database
    Then key inspection preserves data and closes connections on disconnect and workspace change
    When the person closes the database IDE window
    Then the database IDE exits cleanly and the workspace remains unchanged
