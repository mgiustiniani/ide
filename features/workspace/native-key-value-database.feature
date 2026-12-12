@REQ-IDE-DATABASE-KEY-VALUE-001 @partial @desktop @native-gui @functional-requirement @e2e
Feature: Browse a local key-value database
  Developers can inspect keys and string values on an explicitly trusted local server without
  changing its data. Results are bounded and reflect observations rather than a snapshot.

  @local-valkey-key-browser
  Scenario: Browse and inspect a local Valkey database without changing its contents
    Given the native database workbench has an isolated workspace
    When the person browses, filters and inspects a dedicated local Valkey database
    Then a refused connection is cleaned up before reconnecting
    And identical-looking text, binary and empty keys remain distinguishable
    And key inspection preserves data and closes connections on disconnect and workspace change
    When the person closes the database IDE window
    Then the database IDE exits cleanly and the workspace remains unchanged

  @local-redis-key-browser
  Scenario: Browse and inspect a local Redis database without changing its contents
    Given the native database workbench has an isolated workspace
    When the person browses, filters and inspects a dedicated local Redis database
    Then a refused connection is cleaned up before reconnecting
    And identical-looking text, binary and empty keys remain distinguishable
    And key inspection preserves data and closes connections on disconnect and workspace change
    When the person closes the database IDE window
    Then the database IDE exits cleanly and the workspace remains unchanged
