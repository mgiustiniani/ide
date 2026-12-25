@REQ-IDE-JAVA-SAVED-SYMBOLS-001 @desktop @native-gui @functional-requirement @partial
Feature: Search saved Java declarations by source set
  Scenario: Distinguish Maven main and test declarations and refuse a stale result
    Given the native IDE has synchronized a Maven project with the same type name in main and test sources
    When the person opens scoped Java symbol search with Ctrl+T
    Then the main search distinguishes overloaded declarations and opens the selected range
    When the person searches the test source set from Search Everywhere
    Then the test search identifies its own declaration and retires the result after a disk edit
    And the search preserves the saved inputs and exits cleanly

  @native-java-gradle-saved-symbols
  Scenario: Search declarations in the selected source set of an evaluated Gradle included build
    Given the native IDE has evaluated a nested Gradle composite with two projects named :app
    When the person searches the main and test source sets of both Gradle projects
    Then each result belongs to its selected project and source set
    And a build input edit retires the Gradle result and preserves the workspace
