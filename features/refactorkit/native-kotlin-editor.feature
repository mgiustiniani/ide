@REQ-IDE-KOTLIN-EDITOR-NATIVE-001 @functional-requirement @partial @desktop @native-gui @native-kotlin-editor
Feature: Navigate Kotlin declarations in JVM projects

  @native-kotlin-structural-editing
  Scenario: Edit, fold and expand templates in Kotlin buffers without a compiler
    Given the packaged editor has a Kotlin source file and script with no configured compiler
    When the person toggles line and block comments and undoes the edits in both buffers
    Then both Kotlin buffers can expand and shrink selections, jump between brackets, and fold and unfold a block
    And template completion leaves nested comments and raw strings alone
    And the person expands a Kotlin main and a script loop without saving either buffer
    And the person creates a Kotlin file with a backtick-quoted package and saves it
    And the original Kotlin files remain saved and the editor closes cleanly

  @native-kotlin-automatic-pairs
  Scenario: Type automatic pairs around Kotlin strings without a compiler
    Given the packaged editor has a Kotlin source file and script with no configured compiler
    Then three opening quotes complete a raw string in both Kotlin buffers
    And automatic pairs respect comments, Kotlin strings and interpolation
    And short Kotlin interpolation names are highlighted separately from string text
    And Kotlin numeric suffixes stay highlighted with the literal
    And Kotlin Unicode identifiers retain their highlighting in source code
    And Enter continues KDoc margins only in comments
    And typing a KDoc opener inserts its closing delimiter only in code
    And Backspace removes the generated Kotlin closing delimiter
    And the original Kotlin files remain saved and the editor closes cleanly

  @native-kotlin-import-preamble
  Scenario Outline: Edit Kotlin imports after the existing source header in <build>
    Given the packaged Kotlin editor has a <build> project with licensed and annotated Kotlin files
    When the person loads the project's evaluated classpath
    Then Kotlin Quick Fix preserves source headers and editor Undo
    And Organize Kotlin Imports preserves source headers and editor Undo

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-return-type
  Scenario Outline: Review a wider Kotlin return type with <parameters> parameters in <build>
    Given the packaged Kotlin editor has a <build> project with top-level calls and <parameters> target parameters
    When the person loads the project's evaluated classpath
    Then Kotlin Return Type for top-level calls with <parameters> parameters preserves overload bindings and Undo restores the file

    Examples:
      | build  | parameters |
      | Maven  | 0          |
      | Gradle | 0          |
      | Maven  | 1          |
      | Gradle | 1          |

  @native-kotlin-member-return-type
  Scenario Outline: Review a wider Kotlin method return type with <parameters> parameters in <build>
    Given the packaged Kotlin editor has a <build> project with member calls and <parameters> target parameters
    When the person loads the project's evaluated classpath
    Then Kotlin Return Type for member calls with <parameters> parameters preserves overload bindings and Undo restores the file

    Examples:
      | build  | parameters |
      | Maven  | 0          |
      | Gradle | 1          |

  @native-kotlin-extension-return-type
  Scenario Outline: Review a wider Kotlin extension return type with <parameters> parameters in <build>
    Given the packaged Kotlin editor has a <build> project with extension calls and <parameters> target parameters
    When the person loads the project's evaluated classpath
    Then Kotlin Return Type for extension calls with <parameters> parameters preserves overload bindings and Undo restores the file

    Examples:
      | build  | parameters |
      | Maven  | 0          |
      | Gradle | 1          |

  @native-kotlin-safe-call-return-type
  Scenario Outline: Review a wider Kotlin return type at safe calls with <parameters> parameters in <build>
    Given the packaged Kotlin editor has a <build> project with safe calls and <parameters> target parameters
    When the person loads the project's evaluated classpath
    Then Kotlin Return Type for safe calls with <parameters> parameters preserves overload bindings and Undo restores the file

    Examples:
      | build  | parameters |
      | Maven  | 0          |
      | Gradle | 1          |

  @native-kotlin-block-return-type
  Scenario Outline: Review a wider Kotlin return type in a block body with <build>
    Given the packaged Kotlin editor has a <build> project with Kotlin block bodies and <parameters> target parameters
    When the person loads the project's evaluated classpath
    Then Kotlin Return Type in block bodies with <parameters> parameters preserves the return paths and Undo restores the file

    Examples:
      | build  | parameters |
      | Maven  | 0          |
      | Gradle | 1          |

  @native-kotlin-suspend-return-type
  Scenario Outline: Review a wider Kotlin return type on a suspend function with <build>
    Given the packaged Kotlin editor has a <build> project with suspend functions and <parameters> target parameters
    When the person loads the project's evaluated classpath
    Then Kotlin Return Type for suspend functions with <parameters> parameters preserves the caller overload and Undo restores the file

    Examples:
      | build  | parameters |
      | Maven  | 0          |
      | Gradle | 1          |

  @native-kotlin-jvm-name-return-type
  Scenario Outline: Review a wider Kotlin return type on an explicitly named JVM method with <build>
    Given the packaged Kotlin editor has a <build> project with fixed JVM names and <parameters> target parameters
    When the person loads the project's evaluated classpath
    Then Kotlin Return Type for fixed JVM names with <parameters> parameters preserves the annotation and Undo restores the file

    Examples:
      | build  | parameters |
      | Maven  | 0          |
      | Gradle | 1          |

  @native-kotlin-suspend-receiver-return-type
  Scenario Outline: Review a wider Kotlin return type on qualified suspend calls with <build>
    Given the packaged Kotlin editor has a <build> project with suspend receivers and <parameters> target parameters
    When the person loads the project's evaluated classpath
    Then Kotlin Return Type for suspend receivers with <parameters> parameters preserves safe calls and Undo restores the file

    Examples:
      | build  | parameters |
      | Maven  | 0          |
      | Gradle | 1          |

  @native-kotlin-recursive-return-type
  Scenario Outline: Review a wider Kotlin return type on recursive calls with <build>
    Given the packaged Kotlin editor has a <build> project with recursive functions
    When the person loads the project's evaluated classpath
    Then Kotlin Return Type preserves recursive and nested calls and Undo restores the file

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-overloaded-return-type
  Scenario Outline: Review a wider Kotlin return type on an overloaded function with <build>
    Given the packaged Kotlin editor has a <build> project with overloaded functions and <parameters> target parameters
    When the person loads the project's evaluated classpath
    Then Kotlin Return Type for overloaded functions with <parameters> parameters preserves the other overloads and Undo restores the file

    Examples:
      | build  | parameters |
      | Maven  | 0          |
      | Gradle | 1          |

  @native-kotlin-checked-return-type
  Scenario Outline: Review a checked Kotlin return type conversion with <build>
    Given the packaged Kotlin editor has a <build> project with explicit Long results
    When the person loads the project's evaluated classpath
    Then the person reviews a checked Kotlin return conversion to Int and Undo restores the file

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-inferred-return-type
  Scenario Outline: Review a checked conversion of an inferred Kotlin result with <build>
    Given the packaged Kotlin editor has a <build> project with inferred Long results
    When the person loads the project's evaluated classpath
    Then the person reviews a checked conversion of an inferred Kotlin return and Undo restores the signature

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-nullable-return-type
  Scenario Outline: Review a checked conversion of a nullable Kotlin result with <build>
    Given the packaged Kotlin editor has a <build> project with nullable Long results
    When the person loads the project's evaluated classpath
    Then the person reviews a checked conversion that preserves nullable Kotlin returns and can Undo it

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-public-return-type
  Scenario Outline: Review a public Kotlin return type used from Java with <build>
    Given the packaged Kotlin editor has a <build> project with a public Kotlin return used in Java
    When the person loads the project's evaluated classpath
    Then the person approves and reviews the public return type change and can Undo both files

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-public-multifile-return
  Scenario Outline: Widen an inferred public Kotlin return type used from other files with <build>
    Given the packaged Kotlin editor has a <build> project with a public Kotlin return used in other files
    When the person loads the project's evaluated classpath
    Then the person approves the public return type change and can Undo every caller file

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-public-narrow-return
  Scenario Outline: Review checked narrowing of a public Kotlin result with <build>
    Given the packaged Kotlin editor has a <build> project with a public Long result used in other files
    When the person loads the project's evaluated classpath
    Then the person approves checked narrowing and can Undo every caller file

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-public-block-return
  Scenario Outline: Review a public Kotlin block with multiple return targets with <build>
    Given the packaged Kotlin editor has a <build> project with a public Kotlin function and multiple return targets
    When the person loads the project's evaluated classpath
    Then the person reviews the public return type change and preserves the local and labeled returns

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-public-extension-return
  Scenario Outline: Review a public Kotlin extension result used from Kotlin and Java with <build>
    Given the packaged Kotlin editor has a <build> project with a public Kotlin extension called from Kotlin and Java
    When the person loads the project's evaluated classpath
    Then the person reviews the public return type change and preserves the extension receiver and callers

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-public-member-return
  Scenario Outline: Review a public final Kotlin method used from Kotlin and Java with <build>
    Given the packaged Kotlin editor has a <build> project with a public final Kotlin method called from Kotlin and Java
    When the person loads the project's evaluated classpath
    Then the person reviews the public return type change and preserves the other methods and callers

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-public-jvmname-return
  Scenario Outline: Review a public Kotlin result with a different JVM method name with <build>
    Given the packaged Kotlin editor has a <build> project with a public Kotlin function named separately for Java
    When the person loads the project's evaluated classpath
    Then the person reviews the public return type change and preserves both the Kotlin and JVM names

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-public-suspend-return
  Scenario Outline: Review a public Kotlin suspend result with <build>
    Given the packaged Kotlin editor has a <build> project with a public suspend result used in Kotlin
    When the person loads the project's evaluated classpath
    Then the person reviews the public suspend return type change and can Undo both Kotlin files

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-public-nullable-return
  Scenario Outline: Review a nullable public Kotlin result used from Kotlin and Java with <build>
    Given the packaged Kotlin editor has a <build> project with a nullable public Kotlin result used in Kotlin and Java
    When the person loads the project's evaluated classpath
    Then the person reviews the public return type change and preserves nullable callers

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-public-downstream-return
  Scenario Outline: Review a public Kotlin library return type used from the app with <build>
    Given the packaged Kotlin editor has a <build> project with a public library function called from the app
    When the person loads the project's evaluated classpath
    Then the person reviews the public return type change and can Undo the library and app files together

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-public-downstream-nullable-return
  Scenario Outline: Review a nullable Kotlin library result used from the app with <build>
    Given the packaged Kotlin editor has a <build> project with a nullable public library result used in the app
    When the person loads the project's evaluated classpath
    Then the person reviews the nullable conversion and can Undo the library and app files together

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-public-downstream-extension-return
  Scenario Outline: Review a public Kotlin library extension result used from the app with <build>
    Given the packaged Kotlin editor has a <build> project with a public library extension called from the app
    When the person loads the project's evaluated classpath
    Then the person reviews the library extension result and can Undo the library and app files together

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-public-downstream-jvmname-return
  Scenario Outline: Review a Kotlin library result with a separate JVM method name in <build>
    Given the packaged Kotlin editor has a <build> project with a public library function named separately for Java
    When the person loads the project's evaluated classpath
    Then the person reviews the library return type change and preserves both names across modules

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-public-downstream-member-return
  Scenario Outline: Review a public Kotlin library method result used from the app with <build>
    Given the packaged Kotlin editor has a <build> project with a public library method called from the app
    When the person loads the project's evaluated classpath
    Then the person reviews the library method result and can Undo the library and app files together

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-public-downstream-suspend-return
  Scenario Outline: Review a public Kotlin suspend library result used from the app with <build>
    Given the packaged Kotlin editor has a <build> project with a public library suspend function called from the app
    When the person loads the project's evaluated classpath
    Then the person reviews the suspend result and can Undo the library and app Kotlin files together

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-return-from-downstream-call
  Scenario Outline: Review a library return type from its Kotlin call in the app with <build>
    Given the packaged Kotlin editor has a <build> project with a public library function called from the app
    When the person loads the project's evaluated classpath
    Then the person starts the return type review from the app call and can Undo all edits

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-return-with-prerequisites
  Scenario Outline: Review a public Kotlin return type when its library needs an upstream module in <build>
    Given the packaged Kotlin editor has a <build> project where the library needs an upstream module
    When the person loads the project's evaluated classpath
    Then the person reviews the library return type and can Undo while preserving its upstream dependency

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-return-from-java-call
  Scenario Outline: Review a public Kotlin return type from its Java call with <build>
    Given the packaged Kotlin editor has a <build> project to review a Kotlin return type from a Java call
    When the person loads the project's evaluated classpath
    Then the person resolves the Java call and can Apply and Undo the Kotlin return type change

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-downstream-named-return-java
  Scenario Outline: Review a library return type from its annotated JVM name in Java with <build>
    Given the packaged Kotlin editor has a <build> project with a library function named separately for Java
    When the person loads the project's evaluated classpath
    Then the person starts the library return type review at the annotated JVM name in Java

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-return-from-java-jvmname
  Scenario Outline: Review a Kotlin return type from its annotated JVM name in Java with <build>
    Given the packaged Kotlin editor has a <build> project with a public Kotlin function named separately for Java
    When the person loads the project's evaluated classpath
    Then the person starts the Kotlin return type review at the annotated JVM name in Java

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-return-from-transitive-java
  Scenario Outline: Review a Kotlin return type from a Java call in a three-module <build> project
    Given the packaged Kotlin editor has a <build> project to review a Java call through a three-module graph
    When the person loads the project's evaluated classpath
    Then the person resolves the Java call and can Apply and Undo the Kotlin return type change across the graph

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-add-first-parameter
  Scenario Outline: Review the first parameter of a saved Kotlin function in <build>
    Given the packaged Kotlin editor has a <build> project with parameterless Kotlin functions
    When the person loads the project's evaluated classpath
    Then Kotlin Add Parameter inserts the first parameter and Undo restores the file in production and test sources

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-remove-last-parameter
  Scenario Outline: Review removal of the last parameter of a saved Kotlin function in <build>
    Given the packaged Kotlin editor has a <build> project with a single unused Kotlin parameter
    When the person loads the project's evaluated classpath
    Then Kotlin Remove Parameter leaves an empty signature and Undo restores the file in production and test sources

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-test-templates
  Scenario Outline: Expand an available test framework template in <build>
    Given the packaged Kotlin editor has a <build> project with a single test framework
    When the person loads the project's evaluated classpath
    Then Kotlin completion expands that framework's test class only in the owning test sources
    And the test template leaves the saved project sources and outputs intact

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-modified-click
  Scenario Outline: Open a Kotlin overload by modified click in <build>
    Given the packaged Kotlin editor has a <build> project with two overloads in a second file
    When the person loads the evaluated classpath for Kotlin navigation
    Then Ctrl-drag stays in the caller and Ctrl-click opens the exact saved overload
    And Ctrl-click follows the moved declaration in the destination draft without saving

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-usages-discovery
  Scenario Outline: Find usages of a Kotlin overload after project synchronization in <build>
    Given the packaged Kotlin editor has a <build> project with two overloads in a second file
    When the person loads the evaluated classpath for Kotlin navigation
    Then Shift+F12 finds the saved call to the String overload
    And Shift+F12 finds an added String call without saving the draft or including the Int overload

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-structural-navigation-discovery
  Scenario Outline: Navigate Kotlin types and calls after project synchronization in <build>
    Given the packaged Kotlin editor has a <build> project with a Kotlin interface and call chain
    When the person loads the evaluated classpath for Kotlin navigation
    Then Find Implementations and Show Type Hierarchy open the exact implementation
    And Show Call Hierarchy opens the exact callee
    And Go to Type Definition opens the declaration moved in the draft
    And the reciprocal project closes with its Java source intact and no compiled classes

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-script-discovery
  Scenario: Navigate a standalone Kotlin script after opening the editor
    Given the packaged editor has just opened a saved standalone Kotlin script
    When the person opens the saved script declaration with F12
    Then Find Usages opens the shifted call in the script draft and Undo restores the buffer

  @native-kotlin-symbol-discovery
  Scenario Outline: Find declarations in a newly opened Kotlin <source>
    Given the packaged editor has just opened a Kotlin <source> for declaration search
    When the person filters and opens the saved Kotlin declaration with the outline shortcut
    Then the outline shortcut opens the moved declaration in the draft and Undo restores the buffer

    Examples:
      | source  |
      | project |
      | script  |

  @native-kotlin-compiler-cache
  Scenario Outline: Navigate with the Kotlin compiler in a shared Gradle cache and a <launcher> CLI
    Given the packaged Kotlin editor has a RefactorKit daemon and a <launcher> CLI in a Maven project
    When the person loads the Kotlin compiler from a shared repository and saves it in Languages settings
    And the person loads the evaluated classpath for Kotlin navigation
    And the person presses F12 on the saved Kotlin call
    Then the Kotlin editor moves to the exact declaration without changing the source
    And the person reviews a Kotlin rename, applies it, and undoes it using the daemon
    And the editor closes without compiling or modifying the project

    Examples:
      | launcher |
      | missing  |
      | failing  |

  Scenario: Open a saved declaration and withdraw its outline when the call changes
    Given the packaged Kotlin editor has an isolated Maven JVM project and no configured compiler
    When the person loads the Kotlin compiler from a local repository and saves it in Languages settings
    And the person presses F12 on the saved Kotlin call
    Then the Kotlin editor moves to the exact declaration without changing the source
    When the person reads Kotlin Structure and opens the suffix declaration
    Then the Kotlin editor moves to the exact declaration without changing the source
    When the person mistypes the Kotlin call without saving
    Then the saved outline is withdrawn and navigation leaves the unresolved call in place
    When the person saves an unresolved Kotlin call and checks the file
    Then the Kotlin diagnostic identifies its line in the editor and Problems
    And restoring the call clears the diagnostic and preserves the original source

  @native-kotlin-jdk-recovery
  Scenario: Recover Kotlin navigation from an incompatible project JDK
    Given the packaged Kotlin editor has an isolated Maven JVM project with an incompatible selected JDK
    When the person presses F12 on the saved Kotlin call
    Then Kotlin F12 offers Java Project and leaves the caller intact
    When the person opens Java Project from the refusal and selects the supported JDK
    And the person presses F12 on the saved Kotlin call
    Then the Kotlin editor moves to the exact declaration without changing the source
    And the editor closes without compiling or modifying the project

  @native-kotlin-jdk-recovery
  Scenario: Match the evaluated Gradle compiler JDK without changing the Gradle runtime
    Given the packaged Kotlin editor has an isolated Gradle JVM project
    When the person evaluates Gradle with a different project JDK
    Then Java Project offers to edit the mismatched project JDK
    When the person selects the matching project JDK and evaluates Gradle again
    And the person reads Kotlin Structure and opens the suffix declaration
    Then the Kotlin editor moves to the exact declaration without changing the source
    And the editor closes without compiling or modifying the project

  Scenario: Navigate within a Maven project selected below the workspace root
    Given the packaged Kotlin editor has an isolated Maven JVM project in a workspace subdirectory
    When the person presses F12 on a call to the second Kotlin file
    Then the editor opens the exact saved declaration in the second file
    When the person leaves a draft in the destination and retries navigation
    Then the editor keeps the caller open and preserves the destination draft

  @native-kotlin-project-symbol-recovery
  Scenario: Recover project symbol search from missing Kotlin compiler settings in Gradle
    Given the packaged Kotlin editor has an isolated Gradle JVM project and no configured compiler
    When the person evaluates the selected Gradle project
    Then the Kotlin project searches reopen compiler settings and recover after saving

  @native-kotlin-gradle-outline
  Scenario: Read Kotlin Structure against an evaluated Gradle project
    Given the packaged Kotlin editor has an isolated Gradle JVM project
    When the person evaluates the selected Gradle project
    And the person reads Kotlin Structure and opens the suffix declaration
    Then the Kotlin editor moves to the exact declaration without changing the source
    When the person changes the Gradle build script without saving
    Then Kotlin Structure withdraws the result and blocks a new read
    When the person discards the Gradle build draft
    And the person reads Kotlin Structure and opens the suffix declaration
    Then the Kotlin editor moves to the exact declaration without changing the source
    When the person saves a change to the Gradle build script
    Then Kotlin Structure waits for a new project evaluation
    When the person evaluates the selected Gradle project
    And the person reads Kotlin Structure and opens the suffix declaration
    Then the Kotlin editor moves to the exact declaration without changing the source
    And the IDE restores the build script and closes without compiling the Gradle project

  @native-kotlin-reciprocal-outline
  Scenario: Read Kotlin Structure in a reciprocal Maven JVM module
    Given the packaged Kotlin editor has a reciprocal Java and Kotlin Maven project
    When the person reads Kotlin Structure and opens the suffix declaration
    Then the Kotlin editor moves to the exact declaration without changing the source
    And the reciprocal project closes with its Java source intact and no compiled classes

  @native-kotlin-reciprocal-outline
  Scenario: Read Kotlin Structure in a reciprocal Gradle JVM module
    Given the packaged Kotlin editor has a reciprocal Java and Kotlin Gradle project
    When the person evaluates the selected Gradle project
    And the person reads Kotlin Structure and opens the suffix declaration
    Then the Kotlin editor moves to the exact declaration without changing the source
    And the reciprocal project closes with its Java source intact and no compiled classes

  @native-kotlin-draft-outline
  Scenario: Read Kotlin Structure from Kotlin and Java drafts in Maven
    Given the packaged Kotlin editor has a reciprocal Java and Kotlin Maven project
    When the person adds Kotlin declarations that depend on a Java draft
    Then Kotlin Structure opens the current declaration from the draft
    And the IDE discards the outline drafts and closes cleanly

  @native-kotlin-draft-outline
  Scenario: Read Kotlin Structure from Kotlin and Java drafts in Gradle
    Given the packaged Kotlin editor has a reciprocal Java and Kotlin Gradle project
    When the person evaluates the selected Gradle project
    And the person adds Kotlin declarations that depend on a Java draft
    Then Kotlin Structure opens the current declaration from the draft
    And the IDE discards the outline drafts and closes cleanly

  @native-kotlin-diagnostic-priority
  Scenario Outline: Go to Definition takes priority over <check> Kotlin diagnostics in <build>
    Given the packaged Kotlin editor has a reciprocal Java and Kotlin <build> project
    Then Kotlin F12 interrupts the <check> draft check and the check resumes
    And the reciprocal project closes with its Java source intact and no compiled classes

    Examples:
      | build  | check     |
      | Maven  | automatic |
      | Gradle | automatic |
      | Maven  | manual    |
      | Gradle | manual    |

  @native-kotlin-definition-cancellation
  Scenario Outline: Cancel an obsolete <authority> Kotlin definition in <build>
    Given the packaged Kotlin editor has a reciprocal Java and Kotlin <build> project
    Then editing the Kotlin buffer cancels its <authority> definition and the editor opens the current result
    And the reciprocal project closes with its Java source intact and no compiled classes

    Examples:
      | build  | authority |
      | Maven  | draft     |
      | Maven  | saved     |
      | Gradle | draft     |
      | Gradle | saved     |

  @native-kotlin-usages-cancellation
  Scenario Outline: Cancel an obsolete <authority> Kotlin usage search in <build>
    Given the packaged Kotlin editor has a reciprocal Java and Kotlin <build> project
    Then editing the Kotlin buffer cancels its <authority> usage search and the editor opens the current result
    And the reciprocal project closes with its Java source intact and no compiled classes

    Examples:
      | build  | authority |
      | Maven  | draft     |
      | Maven  | saved     |
      | Gradle | draft     |
      | Gradle | saved     |

  @native-kotlin-implementations-cancellation
  Scenario Outline: Cancel an obsolete <authority> Kotlin implementation search in <build>
    Given the packaged Kotlin editor has a reciprocal Java and Kotlin <build> project with a Kotlin interface
    Then editing the Kotlin buffer cancels its <authority> implementation search and the editor opens the current result
    And the reciprocal project closes with its Java source intact and no compiled classes

    Examples:
      | build  | authority |
      | Maven  | draft     |
      | Maven  | saved     |
      | Gradle | draft     |
      | Gradle | saved     |

  @native-kotlin-hierarchy-cancellation
  Scenario Outline: Cancel an obsolete <authority> Kotlin <hierarchy> hierarchy in <build>
    Given the packaged Kotlin editor has a reciprocal Java and Kotlin <build> project with a Kotlin <fixture>
    Then editing the Kotlin buffer cancels its <authority> <hierarchy> hierarchy and the editor opens the current result
    And the reciprocal project closes with its Java source intact and no compiled classes

    Examples:
      | build  | authority | hierarchy | fixture    |
      | Maven  | draft     | type      | interface  |
      | Maven  | saved     | type      | interface  |
      | Gradle | draft     | type      | interface  |
      | Gradle | saved     | type      | interface  |
      | Maven  | draft     | call      | call chain |
      | Maven  | saved     | call      | call chain |
      | Gradle | draft     | call      | call chain |
      | Gradle | saved     | call      | call chain |

  @native-kotlin-script-navigation-cancellation
  Scenario Outline: Cancel obsolete Kotlin script <operation> in a <authority> buffer
    Given the packaged editor has a standalone Kotlin script with "<operation>" at the cursor
    Then the standalone script cancels obsolete <operation> in the <authority> buffer

    Examples:
      | authority | operation      |
      | saved     | completion     |
      | draft     | completion     |
      | saved     | hover          |
      | draft     | hover          |
      | saved     | signature help |
      | draft     | signature help |

  @native-kotlin-script-navigation-cancellation
  Scenario Outline: Cancel a superseded <authority> Kotlin script <operation> while editing
    Given the packaged editor has a standalone Kotlin script for "<operation>"
    Then editing the script cancels its <authority> <operation> and shows the updated buffer

    Examples:
      | authority | operation        |
      | saved     | outline read     |
      | draft     | outline read     |
      | saved     | diagnostic check |
      | draft     | diagnostic check |

  @native-kotlin-script-navigation-cancellation
  Scenario Outline: Cancel a superseded <authority> Kotlin script <operation>
    Given the packaged editor has a standalone Kotlin script for "<operation>"
    Then editing the script cancels its <authority> <operation> and opens the current result

    Examples:
      | authority | operation             |
      | saved     | definition            |
      | draft     | definition            |
      | saved     | usage search          |
      | draft     | usage search          |
      | saved     | implementation search |
      | draft     | implementation search |
      | saved     | type hierarchy        |
      | draft     | type hierarchy        |
      | saved     | call hierarchy        |
      | draft     | call hierarchy        |

  @native-kotlin-test-production-usages
  Scenario Outline: Distinguish production and test usages from a <authority> Kotlin test in a <buildState> <buildTool> project
    Given the packaged Kotlin editor has a <buildState> <buildTool> project with Kotlin production and test sources
    When the person searches for production usages from the <authority> Kotlin test
    Then Find Usages describes the broader scope and opens the exact production and <authority> test calls
    And a test-only search describes the <authority> test scope and preserves the <buildState> project

    Examples:
      | buildTool | authority | buildState |
      | Maven     | saved     | cold       |
      | Maven     | draft     | cold       |
      | Maven     | saved     | warm       |
      | Maven     | draft     | warm       |
      | Gradle    | saved     | cold       |
      | Gradle    | draft     | cold       |
      | Gradle    | saved     | warm       |
      | Gradle    | draft     | warm       |

  @native-kotlin-enum-outline
  Scenario: Open a Java enum reader and a property with a renamed JVM getter before and after saving in Maven
    Given the packaged Kotlin editor has a reciprocal Java and Kotlin Maven project
    When the person adds a Kotlin enum reader and a property with a renamed JVM getter
    Then Kotlin Structure opens those declarations in the draft
    When the person saves those Kotlin declarations
    Then Kotlin Structure opens those declarations in the saved file and the IDE closes without compiling

  @native-kotlin-enum-outline
  Scenario: Open a Java enum reader and a property with a renamed JVM getter before and after saving in Gradle
    Given the packaged Kotlin editor has a reciprocal Java and Kotlin Gradle project
    When the person evaluates the selected Gradle project
    And the person adds a Kotlin enum reader and a property with a renamed JVM getter
    Then Kotlin Structure opens those declarations in the draft
    When the person saves those Kotlin declarations
    Then Kotlin Structure opens those declarations in the saved file and the IDE closes without compiling

  @native-kotlin-legacy-classpath
  Scenario: Explain why an older provider cannot use compiled Java output
    Given the packaged Kotlin editor has a Maven JVM project with compiled Java output
    When the person requests diagnostics for a saved Kotlin call into Java
    Then the editor explains the provider's classpath limitation and preserves the sources
