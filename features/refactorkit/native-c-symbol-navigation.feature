@REQ-IDE-C-SYMBOL-NAVIGATION-001 @desktop @native-gui @native-c-symbols @functional-requirement @partial
Business Need: Navigate compiler-bound declarations in saved C projects
  Developers working in C need to distinguish declarations with the same spelling and open only the locations verified by their captured compilation database.

  @native-mixed-c-typescript
  Scenario: Navigate saved C and read TypeScript declarations in one workspace
    Given the mixed C11, C17 and TypeScript workspace is open with approved Clang and TypeScript tools
    When the developer presses F12 on the first translation unit's local call
    Then the editor reveals the first local definition at its compiler position
    When the developer presses F12 on a call defined in the other translation unit
    Then the editor reveals the definition in the second saved file
    When the developer presses Shift+F12 on the second file's local declaration
    Then the reference list stays in the second translation unit and opens its exact call site
    And TypeScript Structure still resolves the edited draft and the saved mixed workspace is unchanged
    When the developer closes the C workbench without editing source files
    Then the C symbol workflow exits cleanly and preserves the workspace inputs

  Scenario: Navigate distinct C declarations and references in a saved compilation database
    Given the C symbols workbench has a saved C11 and C17 workspace and an explicitly approved compiler toolchain
    When the developer searches for both file-local square declarations
    Then both C declarations are shown with their own translation unit
    When the developer opens the first definition and the second translation unit's reference
    Then each location opens at the exact compiler-bound position without saving a source file
    When the developer looks for references to the unused local function
    Then the workbench presents the empty reference result with unverified completeness
    When an external writer changes the saved compilation database before opening a selected C declaration
    Then the old result cannot navigate and the new compilation database is preserved
    When the developer searches again against the changed compilation database
    Then withdrawing the toolchain approval retires its daemon and disables saved C search
    When the developer approves the same toolchain again and searches
    And the developer leaves an unsaved C edit in the editor
    Then saved C search is unavailable until the edit is discarded
    When the developer discards the C draft and closes the workbench
    Then the C symbol workflow exits cleanly and preserves the workspace inputs

  @native-c-independent-method-catalog
  Scenario: Search saved C symbols with a method catalog that omits TypeScript diagnostics
    Given the approved C symbols workbench uses a method catalog without TypeScript diagnostics
    When the developer searches for both file-local square declarations
    Then both C declarations appear with their translation units independently of TypeScript diagnostics
    When the developer closes the C workbench without editing source files
    Then the C symbol workflow exits cleanly and preserves the workspace inputs

  @native-c-cursor
  Scenario: Navigate from a saved C cursor to its compiler-bound declaration and references
    Given the saved C workspace is open with an approved cursor-navigation provider
    When the developer presses F12 on the first translation unit's local call
    Then the editor reveals the first local definition at its compiler position
    When the developer presses F12 on a call defined in the other translation unit
    Then the editor reveals the definition in the second saved file
    When the developer presses Shift+F12 on the second file's local declaration
    Then the reference list stays in the second translation unit and opens its exact call site
    When the compilation database changes before opening that retained cursor reference
    Then the old result cannot navigate and the new compilation database is preserved
    When the developer leaves an unsaved C edit in the editor
    Then saved C search is unavailable until the edit is discarded
    When the developer discards the C draft and closes the workbench
    Then the C symbol workflow exits cleanly and preserves the workspace inputs

  @native-c-cursor-refusal
  Scenario: Explain an unsupported saved C cursor position while Files is open
    Given the saved C workspace is open with an approved cursor-navigation provider
    When the developer presses F12 on an empty line with Files open
    Then Search shows the compiler refusal and the empty-line cursor stays in the same file
    When the developer closes the workbench after the cursor refusal
    Then the C symbol workflow exits cleanly and preserves the workspace inputs

  @native-c-cursor-parallel
  Scenario: Inspect one saved C declaration and its references using concurrent compiler reads
    Given the saved C workspace is open with an approved cursor-navigation provider
    When the developer finds references from the second translation unit's call
    Then one captured compiler family supplies the local definition alongside its references
    When the developer opens the verified definition from the C reference list
    And the developer finds references from the second translation unit's call
    Then a changed compilation database prevents opening the retained C definition
    When the developer closes the workbench after the cursor refusal
    Then the C symbol workflow exits cleanly and preserves the workspace inputs
