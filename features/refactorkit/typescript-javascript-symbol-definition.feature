Business Need: Trusted semantic navigation for TypeScript and JavaScript workspaces
  To explore saved code without allowing a workspace to choose or alter semantic tooling
  A TypeScript or JavaScript developer needs a searched symbol to open only at a definition proven by the authorized desktop session.

  @desktop @REQ-REFACTORKIT-TS-002 @functional-requirement @non-functional-requirement @compatibility @security @implemented-not-e2e-validated
  Scenario: Open a searched workspace symbol at its semantic definition
    Given a TypeScript or JavaScript developer has opened an authorized desktop workspace
    And each participating TypeScript or JavaScript editor buffer matches its saved file
    And accepted RefactorKit experimental language-server capability evidence advertises workspace symbol search and semantic definition lookup for that workspace
    And the only eligible toolchain uses external Node, typescript-language-server, and TypeScript paths explicitly approved by the developer
    When the developer searches for a workspace symbol in the existing generic Search surface
    And selects a semantic search result
    Then its semantic definition opens in the existing editor at the exact point reported by the provider coordinates
    And the selected result and definition come from the same authorized workspace, workspace generation, semantic session, and saved workspace snapshot
    And any opaque symbol identity is passed transiently between search and definition without being entered by the developer or persisted
    And semantic search and navigation are refused while a participating TypeScript or JavaScript editor buffer is dirty or has never been saved
    And the Search surface discloses that results may be incomplete for dynamic or mixed JavaScript
    But neither PATH nor workspace-local files are searched for semantic tooling
    And unavailable semantic evidence never falls back to structural identifiers
    And the operation does not execute project scripts or write to the workspace
    And symbol navigation uses the shared Search activity
    And no project action is added to global Settings
    And a browser without explicit desktop simulation reports the capability as unavailable

  @desktop @REQ-REFACTORKIT-TS-002 @functional-requirement @security @implemented-not-e2e-validated
  Scenario: Recover from a stale saved snapshot during definition lookup
    Given a TypeScript or JavaScript developer has opened an authorized desktop workspace
    And each participating TypeScript or JavaScript editor buffer matches its saved file
    And accepted RefactorKit experimental language-server capability evidence advertises workspace symbol search and semantic definition lookup for that workspace
    And the only eligible toolchain uses external Node, typescript-language-server, and TypeScript paths explicitly approved by the developer
    When the developer searches for a workspace symbol in the existing generic Search surface
    And the provider rejects a selected definition because its saved snapshot is stale
    Then the stale search and session are retired without opening a definition

  @desktop @REQ-REFACTORKIT-TS-002 @functional-requirement @security @implemented-not-e2e-validated
  Scenario: Recover when the semantic session ends during definition lookup
    Given a TypeScript or JavaScript developer has opened an authorized desktop workspace
    And each participating TypeScript or JavaScript editor buffer matches its saved file
    And accepted RefactorKit experimental language-server capability evidence advertises workspace symbol search and semantic definition lookup for that workspace
    And the only eligible toolchain uses external Node, typescript-language-server, and TypeScript paths explicitly approved by the developer
    When the developer searches for a workspace symbol in the existing generic Search surface
    And the semantic session ends while resolving a selected definition
    Then the search and ended session are retired without opening a definition

  @desktop @native-gui @native-ts-symbols @REQ-REFACTORKIT-TS-002 @functional-requirement @security @partial
  Scenario: Navigate saved TypeScript and JavaScript symbols with an explicitly approved runtime
    Given the native semantic search has an isolated TypeScript and JavaScript workspace
    When the developer searches for and opens a saved TypeScript symbol
    And the developer moves the editor cursor after navigation
    Then the editor preserves the developer's cursor position
    When the developer searches for and opens a saved JavaScript symbol
    And the developer searches again for the saved TypeScript symbol
    And the owned semantic daemon exits unexpectedly
    And the developer selects the retained TypeScript result
    Then the ended semantic session and its result are retired without changing the open document
    When the developer repeats the search after the failure
    And the developer searches again for the saved JavaScript symbol
    And the owned language server exits unexpectedly
    And the developer selects the retained JavaScript result
    Then the language-server failure retires the saved-snapshot result without changing the open document
    When the developer repeats the JavaScript search after the failure
    Then both definitions open at their verified UTF-16 positions without changing workspace files
    When the developer closes the native semantic search IDE
    Then the semantic search window exits cleanly

  @desktop @native-gui @native-ts-symbols @REQ-REFACTORKIT-TS-003 @functional-requirement @security @partial
  Scenario Outline: Follow the authorized file outline through saved content and an unsaved change
    Given the native semantic search has an isolated TypeScript and JavaScript workspace
    When the developer opens saved and draft declarations from Structure for <language>
    Then Structure rejects navigation after external source changes and preserves the workspace
    When the developer closes the native semantic search IDE
    Then the semantic search window exits cleanly

    Examples:
      | language   |
      | TypeScript |
      | JavaScript |
