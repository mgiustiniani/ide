@REQ-IDE-JAVA-STATIC-COMPLETION-001 @desktop @native-gui @functional-requirement @partial
Feature: Complete a Java static method from an unsaved source
  Scenario Outline: Insert and undo a static method completion in a <build tool> Java draft
    Given the native desktop synchronizes a <build tool> main source set for static method completion
    When the person enters a static method prefix matching a method in another unsaved Java buffer
    Then RefactorKit offers the static method from the unsaved buffer
    When the person moves the caret away and repeats static method completion at the prefix
    Then choosing the method replaces only the prefix without saving either buffer
    And editor Undo restores the original unsaved prefix and the desktop closes without saved source changes

    @maven
    Examples:
      | build tool |
      | Maven      |

    @gradle
    Examples:
      | build tool |
      | Gradle     |

  @native-java-assistance-switching
  Scenario: Switch Java assistance and choose a completion with the keyboard
    Given the native desktop synchronizes a Maven main source set for static method completion
    When the person enters a static method prefix matching a method in another unsaved Java buffer
    Then RefactorKit offers the static method from the unsaved buffer
    When the person requests Java Signature Help at the same caret
    Then the earlier static method proposal is withdrawn
    When the person requests static method completion again
    Then Escape dismisses the proposal and restores editor focus
    When the person requests static method completion again
    Then Enter on the focused proposal replaces only the prefix
    And editor Undo restores the original unsaved prefix and the desktop closes without saved source changes

  @native-java-maven-completion-recovery
  Scenario: Recover static completion after Maven class output directories appear
    Given the native desktop synchronizes a Maven project before its class output directories exist
    When the person enters a static method prefix matching a method in another unsaved Java buffer
    And empty Maven class output directories appear
    Then static completion offers project recovery without querying the stale snapshot
    When the person opens Java Project from the completion notice and synchronizes again
    Then RefactorKit offers the static method from the unsaved buffer
    And choosing the method replaces only the prefix without saving either buffer
    And editor Undo restores the original unsaved prefix and the desktop closes without saved source changes
