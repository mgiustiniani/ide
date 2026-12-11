@REQ-IDE-KOTLIN-LANGUAGE-001 @functional-requirement @partial @kotlin
Feature: Edit and navigate Kotlin sources
  Kotlin source highlighting is available in both the browser and desktop editors.
  Semantic navigation requires a configured Kotlin compiler and a RefactorKit
  runtime that supports the selected project's source layout.

  @web @kotlin-browser-highlighting
  Scenario Outline: Highlight a Kotlin document in the standalone browser
    Given a person starts a generic standalone web workspace
    When the person creates and edits a Kotlin file named "<file>" in the browser
    Then the browser highlights Kotlin keywords, string literals, and interpolation names
    And the browser offers no local Kotlin semantic provider

    Examples:
      | file        |
      | Greeting.kt |
      | Example.kts |

  @desktop @native-gui @native-kotlin-editor
  Scenario: Open a saved Kotlin definition and reveal a verified usage
    Given the packaged Kotlin editor has an isolated Maven JVM project and no configured compiler
    When the person loads the Kotlin compiler from a local repository and saves it in Languages settings
    And the person presses F12 on the saved Kotlin call
    Then the Kotlin editor moves to the exact declaration without changing the source
    When the person searches for usages of the saved Kotlin function
    Then the editor opens the exact Kotlin call from the partial results and preserves the saved source
