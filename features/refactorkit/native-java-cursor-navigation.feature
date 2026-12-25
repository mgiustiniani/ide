@REQ-IDE-JAVA-CURSOR-NAVIGATION-NATIVE-001 @desktop @native-gui @functional-requirement @partial
Business Need: Navigate Java bindings from the cursor in the real desktop editor
  A Java developer needs workspace-symbol search, definitions and references for the selected expression, including overloaded methods and UTF-16 positions.
  The native Linux profiles use a configured RefactorKit daemon and a two-module Maven reactor where app depends on core.
  The scenario uses RefactorKit for the editor's saved-source F12 definition and Ctrl+F12 implementation under one selected project context. It also verifies the separate Java Intelligence implementations list and an immutable dirty-buffer overlay. Dependency sources, broader effective-project synchronization and other operating systems have separate acceptance criteria.
  The closed-overlay scenario resolves four navigation operations against three unsaved Java buffers. An external write after the implementations query must revoke its result before navigation and preserve the draft and the new disk bytes. The person synchronizes again after the fixture restores its saved base, then opens the implementation from the list and with Ctrl+F12.

  Scenario: Resolve an overloaded method, open its references and preserve a dirty-buffer overlay
    Given the native Java cursor GUI has an isolated two-module Maven reactor and installed RefactorKit and JDT LS tools
    When the production editor opens the Java call after an astral Unicode character
    When the person presses Ctrl+F12 on the concrete Java method call
    Then the editor opens the concrete method with JDT LS after the verified empty RefactorKit search
    When the person presses Ctrl+F12 on the Java interface declaration
    Then the editor opens the concrete workspace implementation from RefactorKit
    When the person requests F12 at the overloaded method call
    Then the native editor opens the integer overload at its exact declaration position
    When the person opens Go to Type Definition on the Java constructor type
    Then the editor opens the bound type in the other Maven module
    When the person requests RefactorKit implementations for the Java interface method
    Then RefactorKit shows and opens its concrete workspace method implementation
    When the person opens Java workspace-symbol search with Ctrl+T
    Then the Java workspace-symbol query receives focus in the native UI
    When the person searches for Helper and opens its class result
    Then the editor opens Helper at its exact workspace declaration
    When the person Ctrl-clicks the overloaded Java method call
    Then Ctrl-click opens the exact integer overload declaration
    When the person requests Shift F12 at the saved Java call
    Then the native reference preview shows the saved declaration and call site
    When the person opens the call site from the native reference preview
    Then the editor reveals the exact UTF-16 call position and finds saved and draft local references without replacing saved source
    When the person requests Java supertypes for the selected source type
    Then the type hierarchy shows and opens its workspace superclass
    When the person requests callers for the selected Java method
    Then the call hierarchy shows the caller and opens its call site
    When the person checks usages of an external method and an unused workspace method
    Then the Java panel distinguishes an incomplete empty result from a verified empty result when the provider supports it
    When the person moves the cursor while a Java panel query is running
    Then the pending query is retired and another query can be run at the current cursor
    When the person changes the Java call to a string overload without saving and requests F12
    Then Java navigation follows the dirty string-overload overlay without changing workspace sources
    When the person requests native window close with the unsaved Java edit
    Then the window stays open with the Java edit still unsaved
    When the person discards the fixture edit and closes the clean navigation IDE
    Then the navigation IDE exits with unchanged Java sources and project descriptor

  @native-java-closed-overlay-navigation
  Scenario: Open compiler-bound results only while all captured Java sources are current
    Given the native Java cursor GUI has an isolated two-module Maven reactor and installed RefactorKit and JDT LS tools
    When the production editor opens the Java call after an astral Unicode character
    And the person opens the type, subtype, callee and implementation supplied by unsaved Java buffers
    Then the navigation IDE exits with unchanged Java sources and project descriptor

  @native-java-overlay-definition-cancellation
  Scenario: Cancel a definition preview without retiring the selected Java project
    Given the native Java cursor GUI uses a real RefactorKit daemon with a delayed overlay definition reply
    When the production editor opens the Java call after an astral Unicode character
    And the person cancels a definition preview and follows the exact overload through the same session
    Then the navigation IDE exits with unchanged Java sources and project descriptor
