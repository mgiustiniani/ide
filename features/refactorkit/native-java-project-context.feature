@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 @desktop @native-gui @functional-requirement @partial
Business Need: Develop Java modules using the selected SDK and effective project context
  A Java developer needs module, source-set, generated-root and dependency evidence from RefactorKit with an explicit JDK.
  Context qualification uses real reference project inputs and a daemon providing the versioned project.context contract.
  Synchronization preserves editor drafts; execution saves them explicitly before compiling the selected module.
  Gradle metadata evaluation requires explicit authorization; installers require separate acceptance.
  The native SDK-switch check requires two distinct installed JDK homes; a single-JDK environment records that check as unavailable.

  @native-java-dependency-cycles
  Scenario: Inspect recorded dependency cycles in an effective Maven reactor
    Given the isolated dependency-cycle AppImage opens the Maven project
    When the person synchronizes the dependency-cycle build model
    Then Java Project reports no recorded compile cycles
    And the read-only cycle queries preserve the project files and the IDE exits cleanly

  @native-java-dependency-cycles
  Scenario: Inspect a Gradle compile cycle after a saved build change
    Given the isolated dependency-cycle AppImage opens the Gradle project
    Then dependency-cycle inspection requires an evaluated Gradle model
    When the person synchronizes the dependency-cycle build model
    Then Java Project reports no recorded compile cycles
    When the saved Gradle build adds a compile-only return edge and retires the old inspection
    And the person synchronizes the dependency-cycle build model
    Then Java Project shows a single cycle group containing :api and :service
    And the read-only cycle queries preserve the project files and the IDE exits cleanly

  @native-java-dependency-cycle-cancel
  Scenario Outline: Cancel a dependency-cycle inspection and retry on the same saved project
    Given the isolated dependency-cycle AppImage opens the <build tool> project with the first inspection held
    When the person synchronizes the dependency-cycle build model
    And the person cancels the held dependency-cycle inspection
    Then Java Project <result>
    And the read-only cycle queries preserve the project files and the IDE exits cleanly

    Examples:
      | build tool | result                                            |
      | Maven      | reports no recorded compile cycles                |
      | Gradle     | shows a single cycle group containing :api and :service |

  @native-java-module-relationships
  Scenario: Follow relationships by source set in an effective Maven reactor
    Given the isolated module-relationships AppImage opens the Maven project
    When the person synchronizes the module-relationships project
    Then Java Project follows Maven dependencies and returns to the exact referring source set
    And browsing relationships preserves the saved project and the IDE exits cleanly

  @native-java-module-relationships
  Scenario: Follow composite dependencies across Gradle build boundaries
    Given the isolated module-relationships AppImage opens the Gradle composite project
    Then relationship navigation requires explicit Gradle evaluation
    When the person synchronizes the module-relationships project
    Then Java Project follows resolved composite dependencies and distinguishes the two app modules
    When a saved composite dependency is removed and the old relationships retire
    And the person synchronizes the module-relationships project
    Then the evaluated relationship list reflects the removed dependency
    And browsing relationships preserves the saved project and the IDE exits cleanly

  @native-java-project-scaffold
  Scenario: Create Java Maven and Gradle starters, including a tested Spring Boot MVC endpoint
    Given the Maven scaffold GUI has an empty isolated workspace
    When the person opens the Java Project panel and Maven project wizard
    And the person creates Maven Java 8 and 27, Gradle Groovy DSL, Gradle Kotlin DSL, and Spring Boot MVC Maven and Gradle starters and attempts to reuse the Maven and Groovy project folders
    And the person creates Java 27 Gradle Groovy and Kotlin DSL starters
    Then the native workspace contains the starter sources, pinned build wrappers and visible project folder
    And all generated projects have no build output and require an explicitly selected JDK for synchronization
    And the refused duplicates leave the Maven and Groovy projects unchanged
    When the harness builds, tests, and launches the generated Java 8 Maven and Java 21 Gradle starters offline
    And the harness builds, tests, and launches the generated Java 27 Maven starter offline with JDK 27
    And the harness builds, tests, and launches the generated Java 27 Gradle Groovy and Kotlin DSL starters offline with JDK 27
    Then the Maven, Gradle and Spring Boot starter builds pass their generated tests, print greetings and verify the HTTP endpoint
    And the Java 27 Maven starter passes its JUnit test and emits Java 27 class files
    And the Java 27 Gradle starters pass their JUnit tests and emit Java 27 class files
    When the person closes the Maven scaffold IDE
    Then the native window exits cleanly and the scenario environment is restored

  @native-kotlin-jvm-scaffold
  Scenario: Create and run Kotlin JVM applications using Maven or Gradle
    Given the Maven scaffold GUI has an empty isolated workspace
    When the person creates single-module and multi-module Kotlin JVM starters for Maven and both Gradle DSLs
    Then all six generated Kotlin starters pass their tests and run their application on JDK 21
    When the person closes the Maven scaffold IDE
    Then the native window exits cleanly and the scenario environment is restored

  @native-kotlin-jvm-scaffold-run
  Scenario: Discover, run and test the generated Kotlin JVM starters in Java Run
    Given the Maven scaffold GUI has an empty isolated workspace
    When the person creates Kotlin JVM Maven and Gradle starters for Java Run
    Then Java Run discovers the Kotlin main before compilation and runs the generated applications and tests
    When the person closes the Maven scaffold IDE
    Then the native window exits cleanly and the scenario environment is restored

  @native-java-project-scaffold @native-java26-scaffold
  Scenario: Create Java 26 Maven and Gradle starters without compiling them
    Given the Maven scaffold GUI has an empty isolated workspace
    When the person opens the Java Project panel and Maven project wizard
    And the person creates Java 26 Maven and Gradle starters without building them
    Then the native workspace contains Java 26 Maven and Gradle starters with no build output
    When the person closes the Maven scaffold IDE
    Then the native window exits cleanly and the scenario environment is restored

  @native-java-project-scaffold @native-java-spring-boot-starter
  Scenario: Create a Maven Spring Boot starter and run it from Java Run
    Given the Maven scaffold GUI has an empty isolated workspace
    When the person opens the Maven project wizard with a capable RefactorKit daemon
    And the person creates a Maven Spring Boot MVC starter without compiling it
    Then the person tests, runs and stops the generated Spring Boot application from Java Run
    When the person closes the Maven scaffold IDE
    Then the native window exits cleanly and the scenario environment is restored

  @native-java-project-scaffold @native-java-spring-boot-gradle-starter
  Scenario Outline: Create a Gradle Spring Boot starter and run it from Java Run with <DSL> DSL
    Given the Maven scaffold GUI has an empty isolated workspace
    When the person opens the Gradle project wizard with a capable RefactorKit daemon
    And the person creates a Gradle Spring Boot MVC starter using "<DSL>" without compiling it
    Then the person tests, runs and stops the generated "<DSL>" Spring Boot application from Java Run
    When the person closes the Maven scaffold IDE
    Then the native window exits cleanly and the scenario environment is restored

    Examples:
      | DSL    |
      | groovy |
      | kotlin |

  @native-java26-scaffold-build
  Scenario: Explicitly build and run Java 26 Maven and Gradle starters with JDK 26
    Given the Maven scaffold GUI has an empty isolated workspace
    When the person opens the Java Project panel and Maven project wizard
    And the person creates Java 26 Maven and Gradle starters without building them
    Then the native workspace contains Java 26 Maven and Gradle starters with no build output
    When the harness explicitly builds, tests, and runs the generated Java 26 Maven and Gradle starters offline with JDK 26
    Then both Java 26 starters pass their tests, run, and emit Java 26 class files
    When the person closes the Maven scaffold IDE
    Then the native window exits cleanly and the scenario environment is restored

  @native-java26-scaffold-wrapper-build
  Scenario: Bootstrap the pinned wrappers for Java 26 Maven and Gradle starters
    Given the Maven scaffold GUI has an empty isolated workspace
    When the person opens the Java Project panel and Maven project wizard
    And the person creates Java 26 Maven and Gradle starters without building them
    Then the native workspace contains Java 26 Maven and Gradle starters with no build output
    When the harness bootstraps both pinned wrappers into empty caches and builds, tests, and runs the starters with JDK 26
    Then both Java 26 starters pass their tests, run, and emit Java 26 class files
    When the person closes the Maven scaffold IDE
    Then the native window exits cleanly and the scenario environment is restored

  @native-java27-scaffold-wrapper-build
  Scenario: Build Java 27 Maven and Gradle Groovy and Kotlin starters from their pinned wrappers
    Given the Maven scaffold GUI has an empty isolated workspace
    When the person opens the Java Project panel and Maven project wizard
    And the person creates Java 27 Maven and both Gradle DSL starters without building them
    When the harness bootstraps the pinned distributions and builds, tests, and runs all three starters through their wrappers with JDK 27
    Then the Java 27 Maven starter passes its JUnit test and emits Java 27 class files
    And the Java 27 Gradle starters pass their JUnit tests and emit Java 27 class files
    When the person closes the Maven scaffold IDE
    Then the native window exits cleanly and the scenario environment is restored

  @native-java-unsupported-release-context
  Scenario: Refuse Maven context synchronization when RefactorKit does not support Java 26
    Given the project context GUI has a real Maven Java 26 reference project and a capable daemon
    When the person opens the Java Project panel for the Java 26 Maven project
    And the person synchronizes the Java 26 Maven project context
    Then the IDE shows the provider refusal, claims no available context, preserves Maven inputs and creates no build output
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-unsupported-release-context
  Scenario: Refuse Maven context synchronization when RefactorKit does not support Java 27
    Given the project context GUI has a real Maven Java 27 reference project and a capable daemon
    When the person opens the Java Project panel for the Java 27 Maven project
    And the person synchronizes the Java 27 Maven project context
    Then the IDE shows the provider refusal for Java 27, claims no available context, preserves Maven inputs and creates no build output
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java26-supported-context @native-java26-maven-context
  Scenario: Synchronize Maven Java 26 context with the selected full JDK
    Given the Java 26 project-context GUI has a real Maven project and the upgraded daemon
    When the person opens the Java Project panel for the Maven project
    And the person synchronizes the supported Java 26 Maven project context
    Then the effective Maven context reports Java 26 source level and the selected JDK
    And the Java 26 context request uses matching snapshot and SDK evidence and preserves Maven inputs
    When the person verifies Java 26 rename refusal without processor output and explicitly builds the synchronized application
    And the person applies and undoes the Java 26 cursor rename then applies and rolls back the saved-source class rename
    Then the Java 26 rename uses qualified SDK analysis and its applied source copy compiles and passes tests
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java26-supported-context @native-java26-gradle-context
  Scenario: Synchronize Gradle Java 26 context with the selected full JDK
    Given the Java 26 project-context GUI has a real Gradle project and the upgraded daemon
    When the person opens the Java Project panel for the Gradle project
    And the person explicitly evaluates the Java 26 Gradle project context offline
    Then the effective Gradle context reports Java 26 source level and the selected JDK
    And the Java 26 Gradle synchronization attestation matches the project context snapshot and preserves inputs
    When the person verifies Java 26 rename refusal without processor output and explicitly builds the synchronized application
    And the person applies and undoes the Java 26 cursor rename then applies and rolls back the saved-source class rename
    Then the Java 26 rename uses qualified SDK analysis and its applied source copy compiles and passes tests
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java27-supported-context @native-java27-maven-context
  Scenario: Build, run, test and debug Maven Java 27 with the selected full JDK
    Given the Java 27 project-context GUI has a real Maven execution project and the isolated candidate daemon
    When the person opens the Java Project panel for the Maven project
    And the person synchronizes the supported Java 27 Maven project context
    Then the effective Maven context reports Java 27 source level and the selected JDK
    And the Java 27 context request uses matching snapshot and SDK evidence and preserves Maven inputs
    When the person builds, runs, tests and debugs the synchronized Java 27 Maven application
    And the person records the synchronized Java 27 application with Flight Recorder
    And the person opens a discovered Java 27 test class and runs one selected test
    And the person opens the selected Java 27 test source from its result
    And the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java27-preview-source-ownership
  Scenario: Resolve Java 27 Maven source ownership with a JDT preview candidate
    Given the Java 27 project-context GUI has a real Maven project and the isolated candidate daemon
    When the person opens the Java Project panel for the Maven project
    And the person synchronizes the supported Java 27 Maven project context
    Then the preview candidate resolves Java 27 Maven source ownership with a JDT binding
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java27-v7-owner-only-source-ownership
  Scenario: Resolve Java 27 Maven file ownership without claiming symbol analysis
    Given the Java 27 project-context GUI has a real Maven project and the isolated candidate daemon
    When the person opens the Java Project panel for the Maven project
    And the person synchronizes the supported Java 27 Maven project context
    Then the v7 candidate resolves Java 27 Maven source-root ownership without semantic analysis
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java27-v7-jdtls-definition
  Scenario: Use JDT LS for Java 27 cross-module definition navigation after v7 source ownership
    Given the Java 27 project-context GUI has a real Maven project and the standard user installation
    When the person opens the Java Project panel for the Maven project
    Then the IDE discovers RefactorKit from the standard user installation without provider overrides
    When the person synchronizes the supported Java 27 Maven project context
    Then the v7 candidate resolves Java 27 Maven source-root ownership without semantic analysis
    When the person starts Eclipse JDT LS on the qualified JDK 25 runtime for Java 27 and navigates the inherited Maven call
    And the person resynchronizes Maven after language-server import and repeats F12
    Then the IDE opens the exact cross-module declaration through the JDT LS F12 fallback without changing project sources
    When the person closes the Java 27 declaration tab before inspecting references
    And the person requests Shift F12 on the Java 27 inherited call
    Then the IDE opens the exact call site from guarded JDT LS references after RefactorKit refuses semantic analysis
    When the person Control-clicks the Java 27 inherited Maven call
    Then the IDE opens the exact cross-module declaration through the JDT LS Control-click fallback
    And the editor and Java Intelligence open the Java 27 receiver type and the panel retires results when the cursor moves
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java27-supported-context @native-java27-gradle-context
  Scenario: Synchronize Gradle Java 27 context with the selected full JDK
    Given the Java 27 project-context GUI has a real Gradle project and the isolated candidate daemon
    When the person opens the Java Project panel for the Gradle project
    And the person explicitly evaluates the Java 27 Gradle project context offline
    Then the effective Gradle context reports Java 27 source level and the selected JDK
    And the Java 27 Gradle synchronization attestation matches the project context snapshot and preserves inputs
    And the v7 candidate resolves Java 27 Gradle source-root ownership without semantic analysis
    When the person builds the synchronized Java 27 Gradle application module
    Then the Java 27 Gradle build succeeds with the selected compiler JDK
    When the person reevaluates the Java 27 Gradle context after Build
    Then the effective Gradle context reports Java 27 source level and the selected JDK
    And the Java 27 Gradle synchronization attestation matches the project context snapshot and preserves inputs
    And the Java Project panel displays the materialized Gradle annotation processor path and generated source root
    When the person runs the synchronized application module from Java Run
    Then the Java 27 Gradle application builds and runs from the metadata-only context with the selected JDK
    When the person reevaluates the Java 27 Gradle context after Run
    Then the effective Gradle context reports Java 27 source level and the selected JDK
    And the Java 27 Gradle synchronization attestation matches the project context snapshot and preserves inputs
    When the person runs tests for the synchronized application module
    Then the Java 27 Gradle tests pass with the selected JDK and captured test settings
    When the person measures coverage for the synchronized Java 27 Gradle application
    And the person debugs the synchronized Java 27 Gradle application
    And the person records the synchronized Java 27 application with Flight Recorder
    When the person enables JDT LS Gradle import for this session when needed
    And the person opens a discovered Java 27 test class and runs one selected test
    When the person starts Eclipse JDT LS on the qualified JDK 25 runtime for Java 27 and navigates the inherited Gradle call
    And the person reevaluates Gradle after language-server import and repeats F12
    Then the IDE opens the exact cross-module declaration through the JDT LS F12 fallback without changing project sources
    When the person requests Shift F12 on the Java 27 inherited call
    Then the IDE opens the exact call site from guarded JDT LS references after RefactorKit refuses semantic analysis
    And the person opens the selected Java 27 test source from its result
    And F12 opens the generated Java method declaration from its call site
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-text-search
  Scenario: Search Java source and project text in the selected project and open a result
    Given the Java text search GUI has an isolated project workspace
    When the person searches the selected Java project for saved source and resource text
    Then Find in Java results show exact columns for all matches, including repeated matches on one line, open in the editor and omit unsupported files
    When the person searches while the Java resource editor has an unsaved text change
    Then the resource draft replaces its saved results without changing the file on disk
    When the person searches while the Java editor has an unsaved draft
    Then the draft replaces its saved version in the results and preserves project files
    When the person closes the Java text search IDE
    Then the text search window exits cleanly and the scenario environment is restored

  @native-java-gradle-diagnostics @resilience
  Scenario Outline: Recover from a real Gradle <cause> failure through an explicit cache correction
    Given the native Gradle diagnostic GUI has a real project and a <cause> cache failure
    When the person explicitly evaluates Gradle and receives a bounded cause without an effective context
    And the person selects a complete writable cache and explicitly evaluates Gradle again
    Then the Gradle diagnostic window closes with inputs unchanged and no implicit compilation

    Examples:
      | cause      |
      | permission |
      | offline    |
      | plugin     |

  @native-java-gradle-diagnostics @resilience
  Scenario: Prepare Gradle dependencies from Java Run with an initially empty cache
    Given the native Gradle diagnostic GUI has a real project and a prepare cache failure
    When the person explicitly evaluates Gradle and receives a bounded cause without an effective context
    And the person prepares the same Gradle cache from Java Run and evaluates offline with the repository stopped
    Then the Gradle diagnostic window closes with inputs unchanged and no implicit compilation

  @native-java-gradle-diagnostics @resilience
  Scenario: Prepare Gradle TestNG dependencies from Java Run with an initially empty cache
    Given the native Gradle diagnostic GUI has a real project and a testng cache failure
    When the person explicitly evaluates Gradle and receives a bounded cause without an effective context
    And the person sees preparation fail during a repository outage then retries and evaluates offline
    Then the Gradle diagnostic window closes with inputs unchanged and no implicit compilation

  @native-java-gradle-diagnostics @resilience
  Scenario: Prepare Gradle dependencies for a Java project in a nested included build
    Given the native Gradle diagnostic GUI has a real project and a composite cache failure
    When the person explicitly evaluates Gradle and receives a bounded cause without an effective context
    And the person prepares the same Gradle cache from Java Run and evaluates offline with the repository stopped
    Then the Gradle diagnostic window closes with inputs unchanged and no implicit compilation

  @native-java-maven-preparation
  Scenario: Verify a Maven reactor before synchronization with an initially empty repository
    Given the native Java IDE has a two-module Maven reactor and an empty local repository
    When the person verifies Maven from Java Run and synchronizes with the mirror removed
    Then the Maven verification window closes with source and build inputs unchanged

  @native-java-maven-preparation
  Scenario: Diagnose incomplete Maven compiler options with an explicitly selected JDK
    Given the native Java IDE has a Maven reactor with source and target and an implicit compiler plugin
    When the person sees compiler configuration guidance and resynchronizes with an explicit Java release
    Then the Maven verification window closes with source and build inputs unchanged

  @native-java-maven-preparation
  Scenario: Synchronize an implicit compiler from a local Maven distribution
    Given the native Java IDE has a Maven reactor with an implicit compiler and a local Maven distribution
    When Java Run builds with the compiler plugin shown during Maven synchronization
    Then the Maven verification window closes with source and build inputs unchanged

  @native-java-project-working-directory
  Scenario Outline: Use application input and separate build directories in synchronized <tool> execution
    Given the project working-directory GUI has a real <tool> reference project and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person saves the working-directory source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person sends application input and EOF through Run, JFR and captured working-directory Rerun
    And the person runs synchronized tests without inheriting application input or its directory
    And the person sends input during synchronized Debug and stops another waiting application
    And the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-java-project-execution
  Scenario: Save and execute the selected Maven module with synchronized dependencies and JDK
    Given the project execution GUI has a real Maven reference project and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person synchronizes the Maven project with its selected full JDK
    When the person introduces a syntax error and requests Build for the synchronized module
    Then the compiler location navigates from the library to the application while preserving its unsaved repair
    When the person saves the repair, synchronizes again and leaves a new unsaved source edit
    And the person runs the synchronized application module from Java Run
    Then the native application uses the selected JDK and runtime dependencies after saving the draft
    When the person cleans and rebuilds the synchronized application module without running it
    Then the selected module regenerates compiled and processor outputs without changing project inputs
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-project-wrapper
  Scenario: Execute the Maven module through its workspace wrapper
    Given the project execution GUI has a real Maven reference project with a workspace wrapper and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person synchronizes the Maven project with its selected full JDK
    And the person runs the synchronized application module from Java Run
    Then the workspace wrapper dispatches to the real build tool and selected-JDK application result is visible
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-project-wrapper
  Scenario: Execute the Gradle module through its workspace wrapper
    Given the project execution GUI has a real Gradle reference project with a workspace wrapper and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before Gradle synchronization
    And the person explicitly synchronizes the Gradle execution project with its selected JDK
    And the person runs the synchronized application module from Java Run
    Then the workspace wrapper dispatches to the real build tool and selected-JDK application result is visible
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-project-custom-output
  Scenario: Run a Maven module from its configured custom output directories
    Given the project execution GUI has a real Maven reference project with custom output directories and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person synchronizes the Maven project with its selected full JDK
    And the person runs the synchronized application module from Java Run
    Then the native application uses the selected JDK runtime dependencies and configured build output directories after saving the draft
    When the person refreshes the selected project context after the custom main output is generated
    When the person runs tests for the synchronized application module
    Then the selected module tests pass with the selected JDK and configured test output directory
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-project-custom-output
  Scenario: Run a Gradle module from its configured custom output directories
    Given the project execution GUI has a real Gradle reference project with custom output directories and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before Gradle synchronization
    And the person explicitly synchronizes the Gradle execution project with its selected JDK
    And the person runs the synchronized application module from Java Run
    Then the native application uses the selected JDK runtime dependencies and configured build output directories after saving the draft
    When the person refreshes the selected project context after the custom main output is generated
    And the person runs tests for the synchronized application module
    Then the selected module tests pass with the selected JDK and configured test output directory
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-gradle-project-execution
  Scenario: Save and execute the selected Gradle module with synchronized dependencies and JDK
    Given the project execution GUI has a real Gradle reference project and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly synchronizes the Gradle execution project with its selected JDK
    When the person introduces a syntax error and requests Build for the synchronized module
    Then the compiler location navigates from the library to the application while preserving its unsaved repair
    When the person saves the repair, synchronizes again and leaves a new unsaved source edit
    And the person runs the synchronized application module from Java Run
    Then the native application uses the selected JDK and runtime dependencies after saving the draft
    When the person cleans and rebuilds the synchronized application module without running it
    Then the selected module regenerates compiled and processor outputs without changing project inputs
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-gradle-mixed-jvm
  Scenario: Run and debug a Java application that calls Kotlin in the same Gradle module
    Given the Java Run GUI has a mixed Java and Kotlin Gradle module and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person runs the synchronized application module from Java Run
    Then the Java application calls Kotlin and receives the result of its call back into Java
    And F12 explains the unavailable Kotlin destination and opens the Java control declaration
    And the IDE refuses member rename when Kotlin consumers cannot be verified
    And JDI stops in the Java callback invoked by Kotlin and resumes execution
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-compiler-locations
  Scenario Outline: Open a Kotlin compiler error and repair the source with <build>
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon
    And the application module has a Kotlin compiler-location fixture
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Java Run opens the reported Kotlin line and preserves the repair draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-main-launch
  Scenario Outline: Run and debug a Kotlin top-level main through its configured JVM facade
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon
    And the application module contains a top-level Kotlin main with a custom JVM facade
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Run and Debug launch the configured Kotlin main and JDI opens its saved breakpoint
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-editor-execution-shortcuts
  Scenario Outline: Run and debug the configured JVM facade from the Kotlin editor with <build>
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon
    And the application module contains a top-level Kotlin main with a custom JVM facade
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin editor shortcuts launch the configured main and resume its saved breakpoint
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-main-discovery
  Scenario Outline: Discover a Kotlin main and launch its compiler-verified JVM facade
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon
    And the application module contains a top-level Kotlin main with a custom JVM facade
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Java Run discovers the Kotlin facade from saved source and uses it for Run and Debug
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-editor-source-launch
  Scenario Outline: Run from a saved Kotlin file and Debug from its main declaration
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon
    And the application has a custom Kotlin facade and another launcher in the same module
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then editor Run and Debug launch only the Kotlin main selected by file or cursor
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-editor-source-scope
  Scenario Outline: Run and debug a Kotlin main beyond the module catalogue limit
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon
    And the application has a custom Kotlin facade after 100 other launchers in the module catalogue
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then editor Run and Debug launch the selected Kotlin main beyond the module catalogue limit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-source-debugger
  Scenario Outline: Stop at a saved Kotlin breakpoint in a synchronized mixed JVM module
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin source debugger
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then JDI stops at the saved Kotlin breakpoint and then at the Java callback
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    @native-kotlin-source-debugger-maven
    Examples:
      | build  |
      | Maven  |

    Examples:
      | build  |
      | Gradle |

  @native-kotlin-source-stepping
  Scenario Outline: Step between Kotlin and Java from the editor with <build>
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin source stepping
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then keyboard stepping moves between Kotlin and Java and honors the class exclusion
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-hotswap
  Scenario Outline: Review and reload a Kotlin method body in a suspended mixed JVM application
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin source hotswap
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the debugger applies a reviewed Kotlin method body to the suspended application
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-test-debugger
  Scenario Outline: Debug one Kotlin test in a synchronized mixed JVM module
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin TEST debugger
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then JDI stops inside the selected Kotlin test and its Java callback before reporting the result
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-test-source
  Scenario Outline: Open and run a Kotlin test method from <build> discovery
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin TEST report source
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then discovery opens the Kotlin test class without executing its body
    And discovery opens the exact Kotlin test method without executing its body
    When the person runs that Kotlin method group from discovery
    And Open test source reveals the exact Kotlin method from the fresh report
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-test-source
  Scenario Outline: Open and run a parameterized Kotlin test method from <build> discovery
    Given the Java Run GUI has a mixed Java and Kotlin <build> module with ValueSource and CsvSource tests
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then discovery opens the Kotlin test class without executing its body
    And discovery opens the exact Kotlin test method without executing its body
    When the person runs that Kotlin method group from discovery
    And Open test source reveals the Kotlin declaration for both parameterized results
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-test-report-compiler-recovery
  Scenario Outline: Recover Kotlin navigation from an existing <build> test report
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin TEST report source
    When the person opens the reference Java source without a Kotlin compiler and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Open test source recovers the Kotlin compiler and opens the method in the existing report
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  Scenario Outline: Run and debug only the saved Kotlin test selected in the editor
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin <test scope>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the editor runs and debugs only the Kotlin test at the cursor
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    @native-kotlin-test-at-cursor
    Examples:
      | build  | test scope         |
      | Maven  | TEST report source |
      | Gradle | TEST report source |

    @native-kotlin-jupiter-at-cursor
    Examples:
      | build  | test scope                 |
      | Maven  | TEST Jupiter report source |
      | Gradle | TEST Jupiter report source |

    @native-kotlin-value-source-at-cursor
    Examples:
      | build  | test scope                             |
      | Maven  | TEST Jupiter ValueSource report source |
      | Gradle | TEST Jupiter ValueSource report source |

    @native-kotlin-mixed-test-at-cursor
    Examples:
      | build  | test scope             |
      | Maven  | TEST Java Kotlin cycle |
      | Gradle | TEST Java Kotlin cycle |

  @native-kotlin-test-at-cursor-compiler-recovery
  Scenario Outline: Configure the Kotlin compiler from Java Run and retry the selected <build> test
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin TEST report source
    When the person opens the reference Java source without a Kotlin compiler and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Java Run opens Kotlin compiler settings and the editor can then run and debug the selected test
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  Scenario Outline: Open a Kotlin declaration from two parameterized <build> results
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin TEST Jupiter ValueSource report source
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the editor runs and debugs only the Kotlin test at the cursor
    And Open test source reveals the Kotlin declaration for both parameterized results
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    @native-kotlin-parameterized-test-report
    Examples:
      | build  |
      | Gradle |

    @native-kotlin-maven-parameterized-test-report
    Examples:
      | build |
      | Maven |

  @native-kotlin-failsafe-parameterized-test-report
  Scenario: Open a Kotlin declaration from a Failsafe run that also runs Surefire
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin TEST Jupiter ValueSource Failsafe report source
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Failsafe reports only the two Kotlin invocations while Surefire runs the control
    And Open test source reveals the Kotlin declaration for both parameterized results
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-failsafe-coverage
  Scenario: Open and highlight measured Kotlin lines from Failsafe coverage
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin TEST Jupiter ValueSource Failsafe coverage
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Failsafe coverage opens the measured Kotlin line and highlights the covered and missed paths
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-gradle-coverage
  Scenario: Open and highlight measured Kotlin lines in a custom Gradle source directory
    Given the Java Run GUI has a mixed Java and Kotlin Gradle module and a capable daemon for Kotlin TEST Jupiter ValueSource Gradle coverage
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Gradle coverage opens the measured Kotlin line and highlights the covered and missed paths
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-test-coverage-at-cursor
  Scenario Outline: Measure a Kotlin parameterized test from its declaration with <runner>
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin TEST Jupiter ValueSource <runner> coverage
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Run test with coverage at cursor measures the selected Kotlin method with <runner>
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  | runner   |
      | Maven  | Surefire |
      | Maven  | Failsafe |
      | Gradle | Gradle   |

  @native-kotlin-failsafe-test-at-cursor
  Scenario: Run and debug a parameterized Kotlin integration test from its declaration
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin TEST Jupiter ValueSource Failsafe report source
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Run and Debug test at cursor select the Kotlin method in the Failsafe report
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-test-run-to-cursor
  Scenario Outline: Resume the parameterized Kotlin test to a source line with <runner>
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin <fixture>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Run Kotlin to Cursor stops once during the parameterized <runner> test
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  | runner   | fixture                                        |
      | Maven  | Surefire | TEST Jupiter ValueSource report source         |
      | Maven  | Failsafe | TEST Jupiter ValueSource Failsafe report source |
      | Gradle | Gradle   | TEST Jupiter ValueSource report source         |

  @native-kotlin-test-failure-location
  Scenario Outline: Open a failing Kotlin invocation at its reported line with <runner>
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin <fixture>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the <runner> report opens the failed Kotlin invocation at its assertion and the passed invocation at its method
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  | runner   | fixture                                 |
      | Maven  | Surefire | TEST Jupiter ValueSource rerun          |
      | Maven  | Failsafe | TEST Jupiter ValueSource Failsafe rerun |
      | Gradle | Gradle   | TEST Jupiter ValueSource rerun          |

  @native-kotlin-test-breakpoint-conditions
  Scenario Outline: Use a saved Kotlin logpoint and a conditional stop with <runner>
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin <fixture>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the saved Kotlin breakpoints log the first and stop on the second <runner> invocation
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  | runner   | fixture                                        |
      | Maven  | Surefire | TEST Jupiter ValueSource report source         |
      | Maven  | Failsafe | TEST Jupiter ValueSource Failsafe report source |
      | Gradle | Gradle   | TEST Jupiter ValueSource report source         |

  Scenario Outline: <action> the failed Kotlin parameterized method with <phase>
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin <fixture>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then <action> failed tests reruns the repaired Kotlin method in the <phase> report
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    @native-kotlin-parameterized-test-rerun
    Examples:
      | action | phase    | fixture                                 |
      | Rerun  | Surefire | TEST Jupiter ValueSource rerun          |
      | Rerun  | Failsafe | TEST Jupiter ValueSource Failsafe rerun |

    @native-kotlin-parameterized-test-debug-failed
    Examples:
      | action | phase    | fixture                                 |
      | Debug  | Surefire | TEST Jupiter ValueSource rerun          |
      | Debug  | Failsafe | TEST Jupiter ValueSource Failsafe rerun |

  Scenario Outline: Open a Kotlin test class and method when Java shares its test source set
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin <test scope>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then discovery opens the Kotlin test class without executing its body
    And the selected Kotlin method runs and produces a fresh JUnit report
    And Open test source reveals the exact Kotlin method from the fresh report
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    @native-kotlin-mixed-test-source
    Examples:
      | build  | test scope               |
      | Maven  | TEST mixed report source |
      | Gradle | TEST mixed report source |

    @native-kotlin-java-calls-kotlin-test-source
    Examples:
      | build  | test scope            |
      | Maven  | TEST Java calls Kotlin |
      | Gradle | TEST Java calls Kotlin |

    @native-kotlin-java-kotlin-test-cycle
    Examples:
      | build  | test scope             |
      | Maven  | TEST Java Kotlin cycle |
      | Gradle | TEST Java Kotlin cycle |

  @native-kotlin-owning-test-java-navigation
  Scenario Outline: Navigate a Java test method from reciprocal Kotlin test sources
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin TEST local Java navigation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 and Find Usages resolve Java TEST methods before and after compilation
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-mixed-test-overload-navigation
  Scenario Outline: Follow Kotlin and Java overload bindings in a mixed test source set
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin TEST local Java navigation
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    Then the IDE discovers RefactorKit from the standard user installation without provider overrides
    When the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 and Find Usages follow both calls as a Java draft changes the Kotlin overload
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-reciprocal-test-draft-navigation
  Scenario Outline: Follow nested test calls when both Java and Kotlin have unsaved edits
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin TEST local Java navigation
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    Then the IDE discovers RefactorKit from the standard user installation without provider overrides
    When the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 and Find Usages follow both calls in the captured Java and Kotlin TEST drafts
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-java-owning-test-kotlin-navigation
  Scenario Outline: Navigate reciprocal Java and Kotlin tests from a Java cursor
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin TEST local Java navigation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Java F12 and Find JVM usages resolve mixed TEST sources before and after compilation
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-reciprocal-test-diagnostics
  Scenario Outline: Check Kotlin tests that share a source set with Java
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin TEST local Java navigation
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    Then the IDE discovers RefactorKit from the standard user installation without provider overrides
    When the person synchronizes the selected execution project with its full JDK
    Then Kotlin TEST diagnostics follow the Java draft before and after executing the test
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-reciprocal-test-missing-import
  Scenario Outline: Add and undo a Java method import in a reciprocal Kotlin test
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin TEST reciprocal missing import
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    Then the IDE discovers RefactorKit from the standard user installation without provider overrides
    When the person synchronizes the selected execution project with its full JDK
    Then Kotlin TEST Quick Fix adds and undoes imports from reciprocal Java sources
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-reciprocal-test-signature-help
  Scenario Outline: Browse Java overloads at a missing argument in a reciprocal Kotlin test
    Given the Java Run GUI has a mixed Java and Kotlin <build> module and a capable daemon for Kotlin TEST reciprocal signature help
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    Then the IDE discovers RefactorKit from the standard user installation without provider overrides
    When the person synchronizes the selected execution project with its full JDK
    Then Kotlin TEST Signature Help browses both Java overloads before and after executing the test
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-library-test-debugger
  Scenario: Stop in a Kotlin library used by a Gradle test worker
    Given the Java Run GUI has a mixed Java and Kotlin Gradle module (Kotlin in a library) and a capable daemon for Kotlin library debugger
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the selected Gradle test stops at the breakpoint in the Kotlin library
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-included-library-test-debugger
  Scenario Outline: Stop in a Kotlin library in an included build used by a Gradle test worker
    Given the Java Run GUI has a mixed Java and Kotlin Gradle module (Kotlin in a library) and a capable daemon for Kotlin <layout>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the selected Gradle test stops at the breakpoint in the Kotlin library
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | layout                      |
      | included library debugger   |
      | transitive library debugger |

  @native-kotlin-gradle-dependency-coverage
  Scenario Outline: Open distinct coverage sources in the app and a <dependency> included Gradle build
    Given the Java Run GUI has a mixed Java and Kotlin Gradle module (Kotlin in a library) and a capable daemon for Kotlin <fixture>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Gradle coverage opens both measured Kotlin files that share a package and filename
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | dependency | fixture                     |
      | direct     | included library coverage   |
      | transitive | transitive library coverage |

  @native-java-gradle-kotlin-definition
  Scenario Outline: Open saved Kotlin declarations from Java after a Gradle build
    Given the Java Run GUI has a mixed Java and Kotlin Gradle module (<layout>) and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person runs the synchronized application module from Java Run
    Then the Java application calls Kotlin and receives the result of its call back into Java
    And F12 opens the saved Kotlin type and method declarations from Java
    And F12 rejects changed Kotlin source until a rebuild produces matching class files
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | layout              |
      | single module       |
      | Kotlin in a library |

  @native-kotlin-gradle-reads
  Scenario: Check saved Kotlin and open its Java dependency in a Gradle library
    Given the Java Run GUI has a mixed Java and Kotlin Gradle module (Kotlin in a library) and a capable daemon
    And a saved Java class declares overloads with different parameter types
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And Kotlin signature help shows each Java overload proved for a missing argument
    And the person runs the synchronized application module from Java Run
    Then the Java application calls Kotlin and receives the result of its call back into Java
    And the Kotlin editor reports no diagnostics and F12 opens the saved Java declaration
    And Find Usages from Kotlin opens the verified Java call and identifies the results as partial
    And the Kotlin editor completes and explains the unsaved call without saving it
    And Kotlin signature help selects parameters in variadic, Java and constructor calls
    And Kotlin signature help highlights the named parameter in each overload
    And Kotlin signature help preserves the arguments after a missing positional value
    And the Kotlin editor helps with an open call, completes a receiver member and describes the Java binding
    And F2 reviews and applies a saved private Kotlin function rename and Undo restores the exact source
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-maven-reads
  Scenario: Check saved Kotlin and open its Java dependency in a Maven reactor
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon
    And a saved Java class declares overloads with different parameter types
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And Kotlin signature help shows each Java overload proved for a missing argument
    And the person runs the synchronized application module from Java Run
    Then the Java application calls Kotlin and receives the result of its call back into Java
    And the Kotlin editor reports no diagnostics and F12 opens the saved Java declaration
    And Find Usages from Kotlin opens the verified Java call and identifies the results as partial
    And the Kotlin editor completes and explains the unsaved call without saving it
    And Kotlin signature help selects parameters in variadic, Java and constructor calls
    And Kotlin signature help highlights the named parameter in each overload
    And Kotlin signature help preserves the arguments after a missing positional value
    And the Kotlin editor helps with an open call, completes a receiver member and describes the Java binding
    And F2 reviews and applies a saved private Kotlin function rename and Undo restores the exact source
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-dependency-source
  Scenario Outline: Open a Kotlin dependency declaration as a read-only editor tab
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    And a compiled Kotlin dependency has a local source attachment
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F12 opens exact attached declarations read-only from saved and unsaved Kotlin
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-attached-expression-type-definition
  Scenario Outline: Open the inferred type of a Kotlin expression from an attached source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    And a compiled dependency has attached Kotlin and Java types
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Go to Type Definition opens attached types read-only from saved and unsaved Kotlin expressions
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-refactorkit-runtime-selection
  Scenario: Select a RefactorKit distribution for Kotlin editing from Settings
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin JDK expression type definition
    And the isolated RefactorKit distribution is in the standard user installation
    When the person selects an alternate RefactorKit runtime, verifies Kotlin navigation, and restores automatic discovery
    And the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-platform-expression-type-definition
  Scenario Outline: Open the inferred type of a Kotlin expression in the selected JDK source archive
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin JDK expression type definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Go to Type Definition opens JDK sources read-only from saved and unsaved Kotlin expressions
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-dependency-source-cancellation
  Scenario Outline: Cancel a superseded F12 lookup of attached Kotlin sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    And a compiled Kotlin dependency has a local source attachment
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then editing the Kotlin caller cancels an attached-source lookup and F12 can open the current overload
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-dependency-property
  Scenario Outline: Open the exact Kotlin property from a dependency
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    And a compiled JVM dependency has attached Kotlin properties and Java accessors
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F12 follows the Kotlin property or Java accessor selected by the saved or draft caller
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-dependency-suspend
  Scenario Outline: Open the exact suspend overload from a Kotlin dependency
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    And a compiled Kotlin dependency has attached suspend overloads
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F12 and Signature Help follow the suspend overload selected in Kotlin
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-dependency-generic-receiver
  Scenario Outline: Follow Kotlin dependency members through a generic receiver
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    And a compiled Kotlin dependency has an attached generic class and a reified function
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Signature Help shows the receiver type and F12 opens the original Kotlin declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-typed-hover
  Scenario Outline: Show the verified Kotlin signature at declarations and calls
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    And a compiled Kotlin dependency has attached suspend overloads
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin hover shows typed Kotlin declarations and calls and the verified Java descriptor
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-value-hover
  Scenario Outline: Show the resolved type of a Kotlin value
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin hover shows resolved types for properties, local variables and parameters
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-receiver-completion
  Scenario Outline: Complete members of a generic Kotlin receiver
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin completion inserts a compiler-resolved property or method in the current buffer
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-argument-name-completion
  Scenario Outline: Complete an argument label in an overloaded Kotlin call
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin completion inserts the label of a compiler-resolved argument
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-constructor-inference-completion
  Scenario Outline: Complete arguments in inferred and aliased Kotlin constructors
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin completion inserts labels in inferred and aliased constructor calls
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-dependency-argument-completion
  Scenario Outline: Complete argument labels from compiled Kotlin dependencies
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin completion inserts labels for calls into compiled dependencies
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-lexical-completion
  Scenario Outline: Complete lexical names and receiver members in Kotlin
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin completion inserts the visible property, local variable, parameter or function
    And Kotlin completion replaces only the selected name in a string or integer expression
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-arithmetic-completion
  Scenario Outline: Complete a Java integer field in Kotlin arithmetic
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    Then the IDE discovers RefactorKit from the standard user installation without provider overrides
    When the person synchronizes the selected execution project with its full JDK
    Then Kotlin completion replaces only the selected field name on the left of an arithmetic operator
    And Kotlin completion replaces only the selected field name on the right of an arithmetic operator
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-typed-arithmetic-completion
  Scenario Outline: Complete Java Long, Float and Double fields in Kotlin arithmetic
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    Then the IDE discovers RefactorKit from the standard user installation without provider overrides
    When the person synchronizes the selected execution project with its full JDK
    Then Kotlin completion inserts the compatible Long, Float or Double field in arithmetic
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-alias-completion
  Scenario Outline: Complete a Kotlin import alias
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin completion inserts the alias for a property or function
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-object-alias-navigation
  Scenario Outline: Navigate to the original declaration and usages of a Kotlin object-member alias
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 and Find Usages resolve an object member imported under an alias
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-saved-object-alias-navigation
  Scenario Outline: Navigate from a saved Kotlin object-member alias
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin saved object alias navigation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 and Find Usages resolve a saved object-member alias
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-workspace-generic-signature
  Scenario Outline: Show generic signatures from the current Kotlin workspace buffer
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Signature Help shows workspace generic declarations and the receiver's types
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-binary-signature
  Scenario Outline: Follow named arguments to compiled Kotlin signatures in unsaved buffers
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin signature help follows named arguments to compiled declarations in production and tests
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-implementations
  Scenario Outline: Navigate to direct Kotlin implementations in a saved source set
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin implementation search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person runs the synchronized application module from Java Run
    Then the Java application runs the Kotlin entry point
    And Find Implementations opens the exact Kotlin type and distinguishes an empty result from unavailable analysis
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-implementations-before-build
  Scenario Outline: Navigate to direct Kotlin implementations before the first build
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin implementation search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Find Implementations resolves the Kotlin type without compiled project outputs
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-type-hierarchy
  Scenario Outline: Navigate a saved Kotlin type hierarchy before the first build
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin type hierarchy
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Type Hierarchy opens transitive relations and distinguishes an isolated type from unavailable analysis
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-call-hierarchy
  Scenario Outline: Navigate saved Kotlin callers, callees and call sites before the first build
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin call hierarchy
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Call Hierarchy opens declarations and call sites and distinguishes a function without calls from unavailable analysis
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-source-set
  Scenario Outline: Check saved Kotlin tests and navigate to production Java after compiling the main sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin test source set
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin TEST resolves MAIN Java and its test dependency without exposing that dependency to MAIN
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-source-set-before-build
  Scenario Outline: Check saved Kotlin tests and navigate to production Java without compiled project outputs
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin test source set
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin TEST resolves MAIN Java and its test dependency without exposing that dependency to MAIN before the first build
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-usages
  Scenario Outline: Find a Kotlin test caller from a production declaration before the first build
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin test usages
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Find Usages opens the matching Kotlin test call and preserves the verified MAIN calls
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-owned-test-usages
  Scenario Outline: Find usages from a saved Kotlin test declaration or call
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin usages from TEST
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Find Usages from a Kotlin test declaration or call opens only the verified usage in the selected test source set
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-draft-assist
  Scenario Outline: Use unsaved Kotlin editor assistance in the test source set
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft assistance
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin TEST offers completion hover and signature help without saving the draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-draft-import
  Scenario Outline: Add and undo an import from the Kotlin test classpath in an unsaved file
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST missing import
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin TEST inserts the verified import into the draft and preserves source set isolation
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-structural
  Scenario Outline: Navigate Kotlin implementations and hierarchies within the owning test source set
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST structural navigation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin TEST navigation verifies exact destinations before and after building MAIN
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-rename
  Scenario Outline: Rename a private Kotlin function without changing other declarations in the test or main sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST rename
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin TEST Rename reviews and undoes only the bound edits before and after building MAIN
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-lexical-rename
  Scenario Outline: Rename a Kotlin test parameter and locals without changing their homonyms
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST lexical rename
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames only the bound TEST parameter and locals before and after building MAIN
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-property-rename
  Scenario Outline: Rename private Kotlin production properties without changing their homonyms
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin property rename
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames and restores private top-level properties
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-property-rename
  Scenario Outline: Rename private Kotlin test properties without changing their homonyms
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST property rename
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames and restores private top-level properties in TEST before and after building MAIN
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-property-rename-extensions
  Scenario Outline: Rename private Kotlin production properties with member references and primitive compound updates
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin property rename extensions
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames and restores private member properties and a top-level property with compound updates
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-property-rename-extensions
  Scenario Outline: Rename private Kotlin test properties with member references and primitive compound updates
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST property rename extensions
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames and restores private member properties and a top-level property with compound updates in TEST before and after building MAIN
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-constructor-property-rename
  Scenario Outline: Rename private Kotlin production properties in primary constructors and compound member updates
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin primary property rename
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames and restores private constructor properties and a member with compound updates
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-constructor-property-rename
  Scenario Outline: Rename private Kotlin test properties in primary constructors and compound member updates
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST primary property rename
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames and restores private constructor properties and a member with compound updates in TEST before and after building MAIN
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-compound-constructor-property-rename
  Scenario Outline: Rename a private Kotlin production constructor property from a callable reference or named argument
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin compound primary property rename
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames and restores a primary constructor property with compound updates
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-compound-constructor-property-rename
  Scenario Outline: Rename a private Kotlin test constructor property from a callable reference or named argument
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST compound primary property rename
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames and restores a primary constructor property with compound updates in TEST before and after building MAIN
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-standard-lazy-property-rename
  Scenario Outline: Rename and restore a private lazy Kotlin property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin standard lazy property rename
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames and restores a Kotlin property delegated to standard lazy
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-standard-lazy-property-rename
  Scenario Outline: Rename and restore a private lazy Kotlin test property before and after building MAIN
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST standard lazy property rename
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames and restores a Kotlin property delegated to standard lazy in TEST before and after building MAIN
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-member-function-rename
  Scenario Outline: Rename a private Kotlin member function overload and restore it with Undo
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin member function rename
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames only the selected private Kotlin member function overload
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-member-function-rename
  Scenario Outline: Rename a private Kotlin test member function before and after building production sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST member function rename
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames only the selected private Kotlin member function overload in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-member-parameter-rename
  Scenario Outline: Rename a private Kotlin member parameter and restore it with Undo
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin member parameter rename
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames only the selected private Kotlin member parameter
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-member-parameter-rename
  Scenario Outline: Rename a private Kotlin test member parameter before and after building production sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST member parameter rename
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames only the selected private Kotlin member parameter in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-extension-parameter-rename
  Scenario Outline: Rename a private Kotlin extension parameter and restore it with Undo
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin extension parameter rename
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames only the selected private Kotlin extension parameter
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-extension-parameter-rename
  Scenario Outline: Rename a private Kotlin test extension parameter before and after building production sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST extension parameter rename
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames only the selected private Kotlin extension parameter in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-constructor-parameter-rename
  Scenario Outline: Rename an ordinary Kotlin constructor parameter and restore it with Undo
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin constructor parameter rename
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames only the selected ordinary Kotlin constructor parameter
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-constructor-parameter-rename
  Scenario Outline: Rename an ordinary Kotlin constructor parameter in tests before and after building production sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST constructor parameter rename
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames only the selected ordinary Kotlin constructor parameter in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-suspend-jvmname-parameter-rename
  Scenario Outline: Rename a parameter of a private suspend or @JvmName function and restore it with Undo
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin suspend and @JvmName parameter rename
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames the selected parameter of a private suspend or @JvmName function
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-suspend-jvmname-parameter-rename
  Scenario Outline: Rename a parameter of a private suspend or @JvmName test function before and after building production sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST suspend and @JvmName parameter rename
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames the selected parameter of a private suspend or @JvmName function in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-public-parameter-rename
  Scenario Outline: Rename a parameter of a public Kotlin <function> and preserve Java callers
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin <fixture>
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames a public Kotlin parameter with consent and restores the original sources
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                       | function                     | fixture                               |
      | Maven module                  | top-level function           | public JVM parameter rename           |
      | Gradle module (single module) | top-level function           | public JVM parameter rename           |
      | Maven module                  | method                       | public JVM member parameter rename    |
      | Gradle module (single module) | method                       | public JVM member parameter rename    |
      | Maven module                  | extension function           | public JVM extension parameter rename |
      | Gradle module (single module) | extension function           | public JVM extension parameter rename |
      | Maven module                  | function with a JVM name     | public JVM named parameter rename     |
      | Gradle module (single module) | function with a JVM name     | public JVM named parameter rename     |

  @native-kotlin-public-suspend-parameter-rename
  Scenario Outline: Rename a parameter of a public Kotlin suspend <callable> and preserve Java callers
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin <fixture>
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames a public Kotlin parameter with consent and restores the original sources
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                       | callable | fixture                                    |
      | Maven module                  | function | public JVM suspend parameter rename        |
      | Gradle module (single module) | function | public JVM suspend parameter rename        |
      | Maven module                  | method   | public JVM suspend member parameter rename |
      | Gradle module (single module) | method   | public JVM suspend member parameter rename |

  @native-kotlin-public-constructor-parameter-rename
  Scenario Outline: Rename public Kotlin constructor parameters and preserve overloads and Java callers
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin public JVM constructor parameter rename
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames the public Kotlin primary constructor parameter and restores the original sources
    When the person synchronizes the selected execution project with its full JDK
    Then F2 renames the public Kotlin secondary constructor parameter and restores the original sources
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                       |
      | Maven module                  |
      | Gradle module (single module) |

  @native-kotlin-private-extension-function-rename
  Scenario Outline: Rename one private Kotlin extension overload and restore it with Undo
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin private extension function rename
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames and restores only the private Kotlin extension with the selected receiver
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-private-extension-function-rename
  Scenario Outline: Rename one private extension in Kotlin test sources before and after building production
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin TEST private extension function rename
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames and restores only the private Kotlin extension with the selected receiver in TEST before and after building MAIN
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-private-suspend-function-rename
  Scenario Outline: Rename one private suspend function overload and restore it with Undo
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin private suspend function rename
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames and restores only the selected private suspend overload
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-private-suspend-function-rename
  Scenario Outline: Rename one private suspend function in Kotlin test sources before and after building production
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin TEST private suspend function rename
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames and restores only the selected private suspend overload in TEST before and after building MAIN
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-private-jvmname-function-rename
  Scenario Outline: Rename a private suspend overload while preserving its explicit JVM name
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin private @JvmName function rename
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames and restores only the selected private @JvmName overload
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-private-jvmname-function-rename
  Scenario Outline: Rename a private overload with an explicit JVM name in Kotlin test sources before and after building production
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin TEST private @JvmName function rename
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames and restores only the selected private @JvmName overload in TEST before and after building MAIN
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-test-safe-delete
  Scenario Outline: Safely delete an unused private Kotlin property in its test source set
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST safe delete
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin TEST Safe Delete protects referenced declarations and restores the exact saved file
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-organize-imports
  Scenario Outline: Organize saved Kotlin test imports while preserving aliases to Java test code
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST organize imports
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin TEST Organize Imports uses the test classpath and restores the exact saved file
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-organize-imports
  Scenario Outline: Organize imports in production and test buffers without saving
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST organize imports
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Organize Imports preserves the Java draft and Undo restores the Kotlin imports
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-format
  Scenario Outline: Format a saved Kotlin test file while preserving comments, raw strings and Java calls
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST format
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin TEST Format Document uses the verified formatter and restores the exact saved file
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-local-variable
  Scenario Outline: Review <operation> in a saved Kotlin test and preserve evaluation order
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST <operation>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin TEST <operation> preserves evaluation order and restores the exact saved file
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            | operation        |
      | Maven module                       | extract variable |
      | Maven module                       | inline variable  |
      | Gradle module (Kotlin in a library) | extract variable |
      | Gradle module (Kotlin in a library) | inline variable  |

  @native-kotlin-test-managed-methods
  Scenario Outline: Apply <operation> to a saved Kotlin test and preserve its result
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST <operation>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin TEST <operation> applies and restores a verified edit before and after building MAIN
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            | operation      |
      | Maven module                       | extract method |
      | Maven module                       | inline method  |
      | Gradle module (Kotlin in a library) | extract method |
      | Gradle module (Kotlin in a library) | inline method  |

  @native-kotlin-inline-callable-binding
  Scenario Outline: Inline a Kotlin helper while preserving a callable reference to another function
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin <fixture>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Inline Method preserves the unrelated callable reference in <scope>
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            | fixture                                               | scope |
      | Maven module                       | managed inline method with a callable reference review | MAIN  |
      | Gradle module (Kotlin in a library) | TEST inline method with a callable reference           | TEST  |

  @native-kotlin-upstream-java-definition
  Scenario Outline: Follow Kotlin F12 to a Java overload in an upstream module before compilation
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin upstream Java definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F12 opens the exact upstream Java overload and protects the draft and stale binary
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-public-jvm-rename
  Scenario Outline: Rename a public Kotlin function with Kotlin and Java callers
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin <layout>
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the Java call opens the Kotlin function rename review and the person undoes it as one edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | layout                                  |
      | Maven  | public JVM rename                       |
      | Gradle | public JVM rename                       |

    @native-kotlin-public-jvm-rename-reciprocal
    Examples:
      | tool   | layout                                  |
      | Maven  | public JVM rename with reciprocal calls |
      | Gradle | public JVM rename with reciprocal calls |

  @native-kotlin-public-jvm-dependency-function-rename
  Scenario Outline: Review a Kotlin library function rename from a Java call
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin public JVM function rename across modules
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 reviews the public dependency function rename across Kotlin and Java and undoes it as one edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-public-jvm-member-function-rename
  Scenario Outline: Rename one public Kotlin member overload with Kotlin and Java callers
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin public JVM member function rename
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the Java call opens the Kotlin member function rename review and the person undoes it as one edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-public-jvm-extension-function-rename
  Scenario Outline: Rename one public Kotlin extension overload with Kotlin and Java callers
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin public JVM extension function rename
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the Java call opens the Kotlin extension function rename review and the person undoes it as one edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-public-jvm-suspend-extension-rename
  Scenario Outline: Rename the saved public suspend extension on <receiver> and its Kotlin and Java calls
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin public JVM suspend <receiver> extension rename
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the person reviews the public Kotlin suspend extension on <receiver> and undoes it as one edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | receiver |
      | Maven  | String   |
      | Gradle | String   |
      | Maven  | Int      |
      | Gradle | Int      |

  @native-kotlin-generated-data-member-definition
  Scenario Outline: Open generated data class member declarations in the <source set> source set of a mixed <build> project
    Given the Java Run GUI has a mixed Java and Kotlin <build> project with generated data class members in <source set>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the class or constructor property from an exact generated member call in <source set>
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  | source set |
      | Maven  | MAIN       |
      | Gradle | MAIN       |
      | Maven  | TEST       |
      | Gradle | TEST       |

  @native-kotlin-test-to-main-generated-data-member-definition
  Scenario Outline: Open a saved or draft MAIN data class and its constructor property from Kotlin TEST in <build>
    Given the Java Run GUI has a mixed Java and Kotlin <build> project with generated data class members in TEST to MAIN
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the class or constructor property from an exact generated member call in TEST to MAIN
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  |
      | Maven  |
      | Gradle |

  @native-kotlin-data-class-copy-argument-references
  Scenario Outline: Find uses of a data class property and filter generated copy arguments in <build> <scope>
    Given the Java Run GUI has a mixed Java and Kotlin <build> project with a generated copy and an explicit overload in <scope>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages shows property reads and verified generated copy arguments in <scope>
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | build  | scope |
      | Maven  | MAIN  |
      | Gradle | TEST  |

  @native-kotlin-type-alias-definition
  Scenario Outline: Open a Kotlin type alias from saved and unsaved annotations
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin public JVM suspend String extension rename
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the exact type alias from saved and unsaved type annotations
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-type-alias-usages
  Scenario Outline: Navigate, rename and safely delete Kotlin type aliases
    Given the Java Run GUI has a mixed <tool> module with Kotlin type aliases
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin navigates the type aliases, renames a private alias and safely deletes an unused alias with Undo
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-public-jvm-suspend-function-rename
  Scenario Outline: Rename a public Kotlin suspend <target> and its Kotlin and Java calls
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin <fixture>
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the person reviews the public Kotlin suspend <target> rename and undoes it as one edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | target   | fixture                                   |
      | Maven  | function | public JVM suspend function rename        |
      | Gradle | function | public JVM suspend function rename        |
      | Maven  | method   | public JVM suspend member function rename |
      | Gradle | method   | public JVM suspend member function rename |

  @native-kotlin-public-jvm-fixed-name-function-rename
  Scenario Outline: Rename a public Kotlin overload while keeping its explicit JVM name
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin public JVM fixed-name function rename
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 reviews the public fixed-name function rename across Kotlin and Java and undoes it as one edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-public-jvm-type-rename
  Scenario Outline: Rename a public Kotlin type with Kotlin and Java callers
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin <layout>
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the Java constructor opens the Kotlin class rename review and the person undoes it as one edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | layout                                  |
      | Maven  | public JVM type rename                  |
      | Gradle | public JVM type rename                  |

    @native-kotlin-public-jvm-type-rename-constructor-argument
    Examples:
      | tool   | layout                                           |
      | Maven  | public JVM type rename with constructor argument |
      | Gradle | public JVM type rename with constructor argument |

  @native-kotlin-public-jvm-property-rename
  Scenario Outline: Rename a public Kotlin property with Kotlin and Java callers
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin <layout>
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the Java accessors open the Kotlin property rename reviews and the person undoes each rename as one edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | layout                                  |
      | Maven  | public JVM property rename              |
      | Gradle | public JVM property rename              |

  @native-kotlin-public-jvm-dependency-property-rename
  Scenario Outline: Review a Kotlin library property rename from its Java getter or setter
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin <layout>
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 renames a public library property and its accessors in a direct dependent module
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | layout                                  |
      | Maven  | public JVM property rename across modules |
      | Gradle | public JVM property rename across modules |

  @native-kotlin-public-jvm-dependency-property-navigation
  Scenario Outline: Navigate saved Kotlin library properties and Java accessors from a direct dependent module
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin public JVM property rename across modules
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F12 and Find Usages navigate the public library properties and their verified reads and writes
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-script-format
  Scenario: Format standalone and Gradle Kotlin script drafts in the editor
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin standalone script formatting
    When the person opens the Java Project panel for the Maven project
    Then Format Document and Format Selection format both Kotlin script buffers without running or saving them
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-gradle-kotlin-build-script-navigation
  Scenario: Navigate Gradle project dependencies and composite settings inclusions
    Given the project test GUI has a real multi-module Gradle Kotlin DSL project for build script navigation and a capable daemon
    When the person opens the Java Project panel for the Gradle project
    Then F12 and Find Usages follow evaluated Gradle project and included-build references
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-gradle-kotlin-script-build-locations
  Scenario Outline: Open a Gradle compilation error in <script> from Java Run
    Given the project test GUI has a real multi-module Gradle Kotlin DSL project for build script errors and a capable daemon
    When the person opens the Java Project panel for the Gradle project
    Then Java Run opens the reported Gradle Kotlin script error in <script>
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | script               |
      | app/build.gradle.kts |
      | settings.gradle.kts  |

  @native-gradle-kotlin-script-syntax
  Scenario: Check saved and unsaved Gradle Kotlin DSL syntax
    The editor identifies the result as syntax diagnostics. A syntactically valid but unresolved build DSL name remains for Gradle evaluation.
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin Gradle script syntax
    When the person opens the Java Project panel for the Maven project
    Then Problems follows saved and unsaved Gradle script syntax without running Gradle
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-standalone-script
  Scenario: Analyze a saved standalone Kotlin script outside the selected build project
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin standalone script analysis
    When the person opens the Java Project panel for the Maven project
    And the person synchronizes the Maven project with its selected full JDK
    Then the editor checks the saved Kotlin script and opens the selected local overload without executing it
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-standalone-script-draft
  Scenario: Analyze one standalone Kotlin script draft without saving it
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin standalone script analysis
    When the person opens the Java Project panel for the Maven project
    And the person synchronizes the Maven project with its selected full JDK
    Then the editor checks a standalone Kotlin script draft and opens its local overload without saving
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-standalone-script-outline-hover
  Scenario: Browse declarations and hover on the selected overload in a standalone Kotlin script
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin standalone script analysis
    When the person opens the Java Project panel for the Maven project
    And the person synchronizes the Maven project with its selected full JDK
    Then the Kotlin structure and hover follow the saved and draft standalone script
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-standalone-script-assistance
  Scenario: Complete a local call and show its parameters in a standalone Kotlin script
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin standalone script assistance
    When the person opens the Java Project panel for the Maven project
    And the person synchronizes the Maven project with its selected full JDK
    Then Kotlin shows script overload hints and applies independent argument and type hint preferences
    Then completion and signature help follow the resolved overloads in saved and draft standalone scripts
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-standalone-script-usages
  Scenario: Find usages of local overloads, properties and types in a standalone Kotlin script
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin standalone script usages
    When the person opens the Java Project panel for the Maven project
    And the person synchronizes the Maven project with its selected full JDK
    Then Find Usages lists references to the selected declaration in saved and draft Kotlin scripts
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-standalone-script-call-hierarchy
  Scenario: Show direct callers and callees of a standalone Kotlin script overload
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin standalone script call hierarchy
    When the person opens the Java Project panel for the Maven project
    And the person synchronizes the Maven project with its selected full JDK
    Then Call Hierarchy lists the callers, callees and call sites of the selected Kotlin script overload
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-standalone-script-type-navigation
  Scenario: Find direct implementations and traverse the type hierarchy in a standalone Kotlin script
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin standalone script type navigation
    When the person opens the Java Project panel for the Maven project
    And the person synchronizes the Maven project with its selected full JDK
    Then Type Hierarchy and Find Implementations follow the verified types in the saved and draft script
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-standalone-script-type-declarations
  Scenario: Outline and open class and interface declarations in a standalone Kotlin script
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin standalone script type declarations
    When the person opens the Java Project panel for the Maven project
    And the person synchronizes the Maven project with its selected full JDK
    Then Kotlin Structure and F12 open the class and interface declarations in the saved and draft script
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-extension-navigation
  Scenario Outline: Navigate receiver-specific extension functions in a mixed Kotlin JVM source set
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin extension navigation
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F12 and Find Usages follow the receiver-specific Kotlin extension in saved and draft source
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-suspend-navigation
  Scenario Outline: Navigate a suspend overload whose JVM name differs from its Kotlin name
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin suspend navigation
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F12 and Find Usages follow the resolved suspend overload with its Kotlin source name
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-java-kotlin-dependency-property-definition
  Scenario Outline: Navigate from Java accessors to a Kotlin property in a direct library dependency
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin public JVM property rename across modules
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Java F12 navigates generated accessors to the saved Kotlin library property
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-java-kotlin-jvm-static-definition
  Scenario Outline: Navigate from a Java static call to its Kotlin companion declaration
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin Java @JvmStatic definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Java F12 follows the JVM static bridge to the saved Kotlin companion declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-java-kotlin-jvm-name-definition
  Scenario Outline: Navigate from Java to the Kotlin declaration with an explicit JVM name
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin Java @JvmName definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Java F12 opens the saved Kotlin declaration by its explicit JVM name
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-java-kotlin-jvm-static-usages
  Scenario Outline: Find calls through a Kotlin companion and its Java bridge
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin Java @JvmStatic usages
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Find JVM usages resolves the same companion calls from Java and Kotlin
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-java-kotlin-jvm-name-usages
  Scenario Outline: Find calls to a Kotlin function with an explicit JVM name
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin Java @JvmName usages
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Find JVM usages resolves the same calls to a function with an explicit JVM name from Java and Kotlin
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-java-kotlin-jvm-name-draft-usages
  Scenario Outline: Find Java and Kotlin calls across drafts for a function with an explicit JVM name
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin Java @JvmName usages from draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Find JVM usages follows the bound @JvmName overload in Java and Kotlin drafts
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-draft-saved-java-jvm-static-usages
  Scenario Outline: Find saved Java calls while editing Kotlin callers of a JVM static companion function
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin Java @JvmStatic usages
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin draft Find Usages keeps the verified saved Java call after an overload edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-java-kotlin-jvm-static-draft-definition
  Scenario Outline: Navigate from unsaved Java buffers to the bound Kotlin companion declaration
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin Java @JvmStatic definition from draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Java F12 follows the current draft through the JVM static bridge to saved Kotlin
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-java-kotlin-jvm-static-mixed-draft-definition
  Scenario Outline: Open the JVM static companion declaration in a Kotlin draft from Java
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin Java @JvmStatic definition from draft
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Java F12 opens the bound overload in the current Kotlin draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-java-kotlin-jvm-name-draft-definition
  Scenario Outline: Open the Kotlin overload with an explicit JVM name from an unsaved Java call
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin Java @JvmName definition from draft
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Java F12 opens the bound @JvmName overload in the current Kotlin draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-java-draft-kotlin-jvm-static-usages
  Scenario Outline: Find saved Kotlin calls using the overload selected by unsaved Java buffers
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin Java @JvmStatic definition from draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Java draft Find JVM usages selects saved Kotlin calls using both Java buffers
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-saved-java-draft-jvm-static-usages
  Scenario Outline: Find current Java draft calls from a saved Kotlin companion overload
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin Java @JvmStatic definition from draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Find Usages from saved Kotlin follows the overload in the current Java drafts
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-java-mixed-draft-jvm-static-usages
  Scenario Outline: Find JVM static usages across simultaneous Kotlin and Java drafts
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin Java @JvmStatic definition from draft
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Find Usages follows separate overload changes in Kotlin and Java drafts
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-java-mixed-draft-kotlin-jvm-static-usages
  Scenario Outline: Find JVM static usages across editor drafts from a Java call
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin Java @JvmStatic definition from draft
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Find JVM usages at the Java cursor follows changes in both languages
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-java-kotlin-method-usages
  Scenario Outline: Find Java and Kotlin calls to an instance overload before and after compilation
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin Java method usages
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Find JVM usages opens the exact Kotlin call to the selected Java overload
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-java-method-usages
  Scenario Outline: Find the same instance overload from saved Kotlin and from captured buffers
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin Java method usages
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages follows the Java overload across captured Java and Kotlin buffers
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-java-method-definition
  Scenario Outline: Open the selected Java overload from Kotlin before and after compilation
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin Java method definition
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the bound overload in the saved Java source or draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-public-jvm-imported-type-rename
  Scenario Outline: Rename an imported public Kotlin type used in Kotlin and Java signatures
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin <layout>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 reviews the public imported type rename across Kotlin and Java and undoes it as one edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | layout                                  |
      | Maven  | public JVM type rename with imports     |
      | Gradle | public JVM type rename with imports     |

  @native-kotlin-public-jvm-dependency-type-rename
  Scenario Outline: Review a Kotlin library class rename from a Java type or constructor reference
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin <layout>
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the Java reference opens the Kotlin library class rename review and the person undoes it as one edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | layout                                  |
      | Maven  | public JVM type rename across modules     |
      | Gradle | public JVM type rename across modules     |

  @native-kotlin-public-jvm-dependency-type-usages
  Scenario Outline: Find Kotlin and Java usages of a library Kotlin type in a dependent module
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin <layout>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Find Usages opens the verified Kotlin and Java references in the dependent module
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | layout                                  |
      | Maven  | public JVM type rename across modules     |
      | Gradle | public JVM type rename across modules     |

  @native-kotlin-upstream-kotlin-type-definition
  Scenario Outline: Navigate from Kotlin production references to a library class
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin <layout>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 follows imports, signature types and constructor calls and preserves an unsaved destination
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | layout                                  |
      | Maven  | public JVM type rename across modules     |
      | Gradle | public JVM type rename across modules     |

  @native-kotlin-cross-module-draft-diagnostics
  Scenario Outline: Check an application Kotlin draft against a library draft
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin <layout>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin draft diagnostics follow changes in the dependent library buffer
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | layout                                  |
      | Maven  | public JVM type rename across modules     |
      | Gradle | public JVM type rename across modules     |

  @native-kotlin-cross-module-draft-completion
  Scenario Outline: Complete a Kotlin receiver member declared in a library draft
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin <layout>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin draft completion follows member changes in the library without saving either buffer
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | layout                                  |
      | Maven  | public JVM type rename across modules     |
      | Gradle | public JVM type rename across modules     |

  @native-kotlin-cross-module-draft-call-assistance
  Scenario Outline: Inspect a Kotlin receiver call into a library draft
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin <layout>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Hover and Signature Help follow the changed library signature while the application draft stays unchanged
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | layout                                  |
      | Maven  | public JVM type rename across modules     |
      | Gradle | public JVM type rename across modules     |

  @native-kotlin-cross-module-draft-import
  Scenario Outline: Import a Kotlin type from a direct library draft
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin <layout>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Add Missing Import follows the library draft and changes only the application buffer
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | layout                                  |
      | Maven  | public JVM type rename across modules     |
      | Gradle | public JVM type rename across modules     |

  @native-kotlin-draft-implementations
  Scenario Outline: Find direct Kotlin implementations in production drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin <fixture>
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Implementations navigates direct implementations in drafts and saved source
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                             | fixture                            |
      | Maven module                        | draft implementation search        |
      | Gradle module (Kotlin in a library) | draft implementation search        |
      | Maven module                        | sealed draft implementation search |
      | Gradle module (Kotlin in a library) | sealed draft implementation search |

  @native-kotlin-draft-implementations
  Scenario Outline: Find direct Kotlin implementations in test drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft implementation search
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Implementations navigates direct implementations in drafts and saved source in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-type-hierarchy
  Scenario Outline: Show Kotlin type hierarchy in production drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin <fixture>
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Show Type Hierarchy navigates related types in drafts and saved source
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                             | fixture                     |
      | Maven module                        | draft type hierarchy        |
      | Gradle module (Kotlin in a library) | draft type hierarchy        |
      | Maven module                        | sealed draft type hierarchy |
      | Gradle module (Kotlin in a library) | sealed draft type hierarchy |

  @native-kotlin-draft-type-hierarchy
  Scenario Outline: Show Kotlin type hierarchy in test drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft type hierarchy
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Show Type Hierarchy navigates related types in drafts and saved source in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-call-hierarchy
  Scenario Outline: Show Kotlin production call hierarchy when a Java draft changes the overload
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft call hierarchy
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Show Call Hierarchy opens caller and callee declarations and call sites in drafts and saved source
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-call-hierarchy
  Scenario Outline: Show Kotlin test call hierarchy when a Java draft changes the overload
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft call hierarchy
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Show Call Hierarchy opens caller and callee declarations and call sites in drafts and saved source in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-downstream-type-usages
  Scenario Outline: Find usages of a Kotlin library type in the drafts and saved sources of its direct consumer
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin downstream Kotlin draft type usages
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages opens verified references in the library draft and the directly dependent application
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-cross-module-draft-definition
  Scenario Outline: Follow F12 to a declaration that exists in a library draft
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin <layout>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the exact declaration in the current unsaved library buffer
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | layout                                  |
      | Maven  | public JVM type rename across modules     |
      | Gradle | public JVM type rename across modules     |

  @native-kotlin-draft-to-saved-upstream-definition
  Scenario Outline: Open a Kotlin dependency function through an import alias
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin <layout>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 <route> opens the saved library declaration and follows changes in its draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | layout                                           | route                          |
      | Maven  | upstream Kotlin saved draft definition            | through a direct dependency    |
      | Gradle | upstream Kotlin saved draft definition            | through a direct dependency    |
      | Maven  | transitive upstream Kotlin saved draft definition | through an intermediate module |
      | Gradle | transitive upstream Kotlin saved draft definition | through an intermediate module |

  @native-kotlin-draft-upstream-type-definition
  Scenario Outline: Open a Kotlin class from a draft through an intermediate module
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin transitive upstream Kotlin saved draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 from a draft import, type annotation and constructor opens the upstream class
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-transitive-type-usages
  Scenario Outline: Find usages of a Kotlin class through an intermediate module
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin transitive upstream Kotlin saved draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages opens Java and Kotlin references across verified dependent modules
    And Find Usages and F12 resolve public Kotlin overloads across saved sources and Java drafts
    And Kotlin Find Usages follows the selected overload with one or more production drafts across modules
    And Kotlin Find Usages reflects edits in a transitive Kotlin draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-public-jvm-aliased-type-rename
  Scenario Outline: Rename a public Kotlin type while preserving its Kotlin import alias
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin <layout>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then F2 reviews the public aliased type rename across Kotlin and Java and undoes it as one edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | layout                                  |
      | Maven  | public JVM type rename with alias     |
      | Gradle | public JVM type rename with alias     |

  @native-kotlin-lexical-rename
  Scenario Outline: Rename a saved Kotlin parameter and local variables by their bindings
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person runs the synchronized application module from Java Run
    Then the Java application calls Kotlin and receives the result of its call back into Java
    And F2 renames a private Kotlin parameter and local variables without touching their homonyms
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  Scenario Outline: Organize saved Kotlin imports with the project layout and undo the edit
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin <review> review
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person runs the synchronized application module from Java Run
    Then the Java application calls Kotlin and receives the result of its call back into Java
    And Kotlin import review preserves comments and applies and undoes the supported project layout
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    @native-kotlin-organize-imports
    Examples:
      | project                            | review |
      | Maven module                       | import |
      | Gradle module (Kotlin in a library) | import |

    @native-kotlin-external-field-imports
    Examples:
      | project                            | review       |
      | Maven module                       | field import |
      | Gradle module (Kotlin in a library) | field import |

  @native-kotlin-review-capabilities
  Scenario: Offer only the Kotlin reviews advertised by the selected runtime
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin import review
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person runs the synchronized application module from Java Run
    Then the Java application calls Kotlin and receives the result of its call back into Java
    And the runtime allows Kotlin import and format reviews and leaves move and safe delete unavailable
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-format-document
  Scenario Outline: Format a saved Kotlin document with project style and undo byte for byte
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin format review
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person runs the synchronized application module from Java Run
    Then the Java application calls Kotlin and receives the result of its call back into Java
    And Kotlin formatting waits for saved style and preserves the comment and raw string
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-format-selection
  Scenario Outline: Format Kotlin selections and organize imports from Commands
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin format review
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person runs the synchronized application module from Java Run
    Then the Java application calls Kotlin and receives the result of its call back into Java
    And Kotlin Commands format selected lines and organize imports without saving the draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-add-missing-import
  Scenario Outline: Add a missing import to a Kotlin buffer using the compiler
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin quick fix review
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person runs the synchronized application module from Java Run
    Then the Java application calls Kotlin and receives the result of its call back into Java
    And Kotlin Quick Fix adds the unique import to the buffer and refuses an ambiguous type
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-import-binary-static-functions
  Scenario Outline: Import static methods from the JDK and a dependency into a Kotlin draft
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin binary method import review
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Quick Fix imports static methods from the JDK and dependency JAR
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-project-imports
  Scenario Outline: Add an import from the Kotlin source set's visible dependencies
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin project import review
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person runs the synchronized application module from Java Run
    Then the Java application calls Kotlin and receives the result of its call back into Java
    And Kotlin Quick Fix imports visible dependency and workspace types and preserves the buffer on refusal
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  Scenario Outline: Move a saved Kotlin function and undo the provider transaction
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin <review> review
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person runs the synchronized application module from Java Run
    Then the Java application runs the Kotlin entry point
    And Kotlin Move updates the caller and restores both open files with Undo
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    @native-kotlin-move
    Examples:
      | project                            | review |
      | Maven module                       | move   |
      | Gradle module (Kotlin in a library) | move   |

    @native-kotlin-move-mixed
    Examples:
      | project                            | review     |
      | Maven module                       | mixed move |
      | Gradle module (Kotlin in a library) | mixed move |

  @native-kotlin-safe-delete
  Scenario Outline: Safely delete an unused Kotlin property and undo the transaction
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin safe delete review
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person runs the synchronized application module from Java Run
    Then the Java application runs the Kotlin entry point
    And Kotlin Safe Delete refuses a used property and restores an unused property with Undo
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  Scenario Outline: Review extraction of a Kotlin expression with the selected runtime
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin extract variable review
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person runs the synchronized application module from Java Run
    Then the Java application runs the Kotlin entry point
    And Kotlin Extract Variable <outcome>
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    @native-kotlin-extract-variable
    Examples:
      | project                            | outcome                                             |
      | Maven module                       | preserves evaluation order and restores the source with Undo |
      | Gradle module (Kotlin in a library) | preserves evaluation order and restores the source with Undo |

    @native-kotlin-extract-variable-unavailable
    Examples:
      | project      | outcome                                              |
      | Maven module | is unavailable when the runtime lacks saved selection support |

  @native-kotlin-inline-variable
  Scenario Outline: Inline a Kotlin variable at all verified reads and undo the transaction
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin inline variable review
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person runs the synchronized application module from Java Run
    Then the Java application runs the Kotlin entry point
    And Kotlin Inline Variable replaces verified reads and preserves evaluation order through Undo
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-inline-method-proposal
  Scenario Outline: Review a read-only Kotlin Inline Method proposal
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin inline method review
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Inline Method shows a read-only proposal and refuses a helper with two calls
    When the person runs the synchronized application module from Java Run
    Then the Java application runs the Kotlin entry point
    And Kotlin Inline Method shows the provider outcome after compilation
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-extract-method-proposal
  Scenario Outline: Review a read-only Kotlin Extract Method proposal
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin extract method review
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Extract Method shows a read-only proposal and refuses a partial expression
    When the person runs the synchronized application module from Java Run
    Then the Java application runs the Kotlin entry point
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-managed-extract-method
  Scenario Outline: Apply Kotlin Extract Method and restore the saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin managed extract method review
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Extract Method applies a verified plan and preserves the result before Undo
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-managed-inline-method
  Scenario Outline: Apply Kotlin Inline Method and restore the saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin managed inline method review
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Inline Method applies a verified plan and preserves the result before Undo
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-reorder-parameters
  Scenario Outline: Move a Kotlin parameter to the front and preserve argument bindings
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin reorder parameters review
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Change Signature reads the declared order and verifies the reordered result before Undo
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-constructor-reorder
  Scenario Outline: Reorder a Kotlin primary constructor and preserve call evaluation order
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin reorder constructor parameters review
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Change Signature reorders a primary constructor and restores it on Undo
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-constructor-add-remove
  Scenario Outline: Add and remove a Kotlin primary constructor parameter
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin edit constructor parameters review
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Change Signature adds a constructor parameter, removes an unused parameter and undoes both edits
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-secondary-constructor-edits
  Scenario Outline: Edit a Kotlin secondary constructor and preserve other overloads
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin edit constructor parameters review
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Change Signature reviews three edits to the selected secondary constructor and undoes each edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-member-parameter-edits
  Scenario Outline: Edit a Kotlin private member signature and preserve other overloads
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin edit member parameters review
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Change Signature reviews edits to the selected private member overload and undoes each edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-extension-parameter-edits
  Scenario Outline: Edit a Kotlin private extension signature and preserve other overloads
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin edit extension parameters review
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Change Signature reviews edits to the selected private extension overload and undoes each edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-suspend-parameter-edits
  Scenario Outline: Edit a Kotlin private suspend signature and preserve other overloads
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin edit suspend parameters review
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Change Signature reviews edits to the selected private suspend overload and undoes each edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-private-jvmname-parameter-edits
  Scenario Outline: Edit a Kotlin private @JvmName signature and preserve other overloads
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin edit @JvmName parameters review
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Change Signature reviews edits to the selected private @JvmName overload and undoes each edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-add-parameter
  Scenario Outline: Append a Kotlin Int parameter while preserving defaults and nested calls
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin add parameter review
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Change Signature adds an Int argument to existing calls and verifies the result before Undo
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-remove-parameter
  Scenario Outline: Remove an unused Kotlin Int parameter while retaining defaults and effectful arguments
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin remove parameter review
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Change Signature removes an unused Int parameter and verifies the result before Undo
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-change-parameter-type
  Scenario Outline: Widen a Kotlin parameter and preserve the verified arithmetic
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin change parameter type review
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Change Signature widens an Int parameter and verifies the arithmetic and Undo
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-same-source-set-draft-definition
  Scenario Outline: Follow F12 within a Kotlin production source set before saving
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin multi-file draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 follows definitions in the current draft and a companion draft in the same source set
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-same-source-set-draft-definition @native-kotlin-test-draft-definition
  Scenario Outline: Follow an unsaved Kotlin test declaration before and after building production sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST multi-file draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 follows definitions in the current draft and a companion draft in the same source set in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-to-saved-definition
  Scenario Outline: Open a saved production definition from a Kotlin draft
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin multi-file draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the saved declaration from a draft and follows changes in the destination draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-to-saved-definition
  Scenario Outline: Open a saved test definition from a Kotlin draft before and after building production sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST multi-file draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the saved declaration from a draft and follows changes in the destination draft in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-member-definition
  Scenario Outline: Open the exact Kotlin class method overload from an unsaved production call
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin member draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the exact class method overload from a draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-companion-definition
  Scenario Outline: Open the exact Kotlin companion function overload from an unsaved production call
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin companion draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the exact companion function overload from a draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-jvm-static-companion-definition
  Scenario Outline: Open the exact Kotlin @JvmStatic companion function overload from an unsaved production call
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin @JvmStatic companion draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the exact @JvmStatic companion function overload from a draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-companion-definition
  Scenario Outline: Open the exact Kotlin companion function overload from an unsaved test call
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST companion draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the exact companion function overload from a draft in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-member-definition
  Scenario Outline: Open the exact Kotlin test overload before and after building production sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST member draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the exact class method overload from a draft in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-mutable-delegated-property-navigation
  Scenario Outline: Navigate from an update in a Kotlin production draft to a mutable delegated property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin delegated read-write top-level property draft definition
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 follows a top-level property from compound updates and rejects a renamed declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-mutable-delegated-property-navigation
  Scenario Outline: Find reads, assignments and updates of a mutable delegated Kotlin property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft delegated read-write top-level property usage search
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft for a read-write top-level property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-delegated-member-navigation
  Scenario Outline: Navigate from a Kotlin draft to a mutable delegated class property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin delegated read-write property draft definition
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 follows a property from compound updates and rejects a renamed declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-delegated-member-navigation
  Scenario Outline: Find reads and updates of a mutable delegated Kotlin class property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft delegated read-write property usage search
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft for a read-write property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-property-import-alias
  Scenario Outline: Navigate to and find usages of an aliased Kotlin property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin aliased delegated property draft definition
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin navigation follows the imported property and reveals its aliased reads and writes
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-delegated-property-navigation
  Scenario Outline: Navigate to a delegated Kotlin property from a production draft
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin delegated property draft definition
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens a saved property, follows a moved property draft and rejects removal
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-delegated-property-navigation
  Scenario Outline: Find usages of a delegated Kotlin property across production drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft delegated property usage search
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft for a property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-property-definition
  Scenario Outline: Navigate from a Kotlin production draft to a saved or drafted property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens a saved property, follows a moved property draft and rejects removal
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-property-definition
  Scenario Outline: Navigate from a Kotlin test draft to a saved or drafted property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens a saved property, follows a moved property draft and rejects removal in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-member-property-definition
  Scenario Outline: Navigate from a Kotlin production draft to a saved or drafted class property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin member property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens a saved class property, follows a moved property draft and rejects removal
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-member-property-definition
  Scenario Outline: Navigate from a Kotlin test draft to a saved or drafted class property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST member property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens a saved class property, follows a moved property draft and rejects removal in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-constructor-property-definition
  Scenario Outline: Navigate from a Kotlin production draft to a saved or drafted primary constructor property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin constructor property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens a saved constructor property, follows a moved property draft and rejects removal
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-constructor-property-definition
  Scenario Outline: Navigate from a Kotlin test draft to a saved or drafted primary constructor property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST constructor property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens a saved constructor property, follows a moved property draft and rejects removal in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-mutable-property-definition
  Scenario Outline: Navigate from a Kotlin production draft to a saved or drafted mutable class property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin mutable property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens a saved mutable property, follows a moved property draft and rejects removal
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-mutable-property-definition
  Scenario Outline: Navigate from a Kotlin test draft to a saved or drafted mutable class property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST mutable property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens a saved mutable property, follows a moved property draft and rejects removal in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-mutable-constructor-property-definition
  Scenario Outline: Navigate from a Kotlin production draft to a saved or drafted mutable primary constructor property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin mutable constructor property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens a saved mutable constructor property, follows a moved property draft and rejects removal
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-mutable-constructor-property-definition
  Scenario Outline: Navigate from a Kotlin test draft to a saved or drafted mutable primary constructor property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST mutable constructor property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens a saved mutable constructor property, follows a moved property draft and rejects removal in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-mutable-top-level-property-definition
  Scenario Outline: Navigate from a Kotlin production draft to a saved or drafted mutable top-level property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin mutable top-level property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens a saved mutable top-level property, follows a moved property draft and rejects removal
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-mutable-top-level-property-definition
  Scenario Outline: Navigate from a Kotlin test draft to a saved or drafted mutable top-level property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST mutable top-level property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens a saved mutable top-level property, follows a moved property draft and rejects removal in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-read-write-property-definition
  Scenario Outline: Navigate from a Kotlin production draft to a saved or drafted compound update of a class property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin read-write property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 follows a property from compound updates and rejects a renamed declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-read-write-property-definition
  Scenario Outline: Navigate from a Kotlin test draft to a saved or drafted compound update of a class property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST read-write property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 follows a property from compound updates and rejects a renamed declaration in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-read-write-constructor-property-definition
  Scenario Outline: Navigate from a compound update in a Kotlin production draft to a primary constructor property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin read-write constructor property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 follows a constructor property from compound updates and rejects a renamed declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-read-write-constructor-property-definition
  Scenario Outline: Navigate from a compound update in a Kotlin test draft to a primary constructor property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST read-write constructor property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 follows a constructor property from compound updates and rejects a renamed declaration in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-read-write-top-level-property-definition
  Scenario Outline: Navigate from a compound update in a Kotlin production draft to a top-level property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin read-write top-level property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 follows a top-level property from compound updates and rejects a renamed declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-read-write-top-level-property-definition
  Scenario Outline: Navigate from a compound update in a Kotlin test draft to a top-level property
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST read-write top-level property draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 follows a top-level property from compound updates and rejects a renamed declaration in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-type-definition
  Scenario Outline: Open a Kotlin production class from a draft type use or constructor call
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin <fixture>
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the exact class declaration from type and constructor uses in a draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                             | fixture                           |
      | Maven module                        | type draft definition             |
      | Gradle module (Kotlin in a library) | type draft definition             |
      | Maven module                        | value class type draft definition |
      | Gradle module (Kotlin in a library) | value class type draft definition |

  @native-kotlin-draft-type-definition
  Scenario Outline: Open a Kotlin test class from a draft before and after building production sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST type draft definition
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the exact class declaration from type and constructor uses in a draft in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-java-definition
  Scenario Outline: Open the exact saved Java method from an unsaved Kotlin call
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin Java definition from draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the saved Java method from a draft and protects a modified Java destination
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-java-overlay-definition
  Scenario Outline: Open the Java declaration in the current editor buffer from Kotlin
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin Java definition from draft
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 follows the Java declaration as it moves in its draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-java-overlay-usages
  Scenario Outline: Find Java and Kotlin calls to a Java method from Kotlin
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin Java definition from draft
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages opens the Java draft call and retires it after an edit
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-java-draft-java-method-usages
  Scenario Outline: Find Java and Kotlin calls from a Java method declaration
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin Java definition from draft
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Find JVM usages at the Java declaration follows Kotlin draft calls
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-java-saved-java-method-usages
  Scenario Outline: Find Java and Kotlin calls from a saved Java declaration
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin Java definition from draft
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Find JVM usages at the Java declaration includes saved Kotlin calls
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-control-click-definition
  Scenario: Open the Java declaration at a modified click in a Kotlin draft
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon for Kotlin Java definition from draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Control-click opens the Java definition at the clicked token in the unsaved buffer
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-kotlin-draft-test-to-main-java-definition
  Scenario Outline: Open a saved Java production method from a Kotlin test draft
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST Java definition from draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the saved Java method from a draft and protects a modified Java destination in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-to-saved-upstream-java-definition
  Scenario Outline: Open an exact <method> overload in a <dependency> Java dependency from Kotlin
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin <dependency> upstream Java definition from draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin F12 opens the exact saved upstream Java overload and protects a modified destination
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            | dependency | method   |
      | Maven module                       | direct     | static   |
      | Gradle module (Kotlin in a library) | direct     | static   |
      | Maven module                       | transitive | instance |
      | Gradle module (Kotlin in a library) | transitive | instance |

  @native-jvm-downstream-java-method-usages
  Scenario Outline: Find the callers of a Java overload in dependent production modules
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin transitive upstream Java definition from draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Find Usages follows the selected Java overload across the production dependency graph
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-java-dependency-diagnostics
  Scenario Outline: Check Kotlin diagnostics with saved Java production dependencies
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin transitive upstream Java definition from draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin diagnostics resolve saved Java dependencies and clear the repaired draft marker
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-kotlin-dependency-diagnostics
  Scenario Outline: Check Kotlin diagnostics with saved Kotlin production dependencies
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin transitive upstream Kotlin saved draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin diagnostics resolve saved Kotlin dependencies and clear the repaired draft marker
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-upstream-draft-diagnostics
  Scenario Outline: Check an unchanged Kotlin consumer after editing a transitive dependency
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin transitive upstream Kotlin saved draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin diagnostics follow changes in the Kotlin dependency draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-upstream-java-draft-diagnostics
  Scenario Outline: Check an unchanged Kotlin consumer after editing a Java dependency
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin direct upstream Java definition from draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin diagnostics follow changes in the Java dependency draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-import-call-shapes
  Scenario Outline: Import extensions used with explicit type arguments and trailing lambdas
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin transitive upstream Kotlin saved draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Add Missing Import resolves calls with explicit type arguments and trailing lambdas
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-import-object-functions
  Scenario Outline: Import a function of an object declared in a Kotlin library draft
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin transitive upstream Kotlin saved draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Add Missing Import resolves the applicable function of the Kotlin object
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-import-companion-functions
  Scenario Outline: Import a companion function declared in a Kotlin library draft
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin transitive upstream Kotlin saved draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Add Missing Import resolves the applicable function of the Kotlin companion
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-import-extension-functions
  Scenario Outline: Import an applicable extension for a safe call into a transitive library draft
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin transitive upstream Kotlin saved draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Add Missing Import resolves the extension overload on the nullable receiver
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-import-top-level-functions
  Scenario Outline: Import an applicable top-level function from a transitive library draft
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin transitive upstream Kotlin saved draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Add Missing Import resolves the applicable top-level function from the library draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-import-reference-sites
  Scenario Outline: Import types from parameter declarations and constructor calls
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin transitive upstream Kotlin saved draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Add Missing Import resolves both a parameter type and a constructor call from the library draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-workspace-dependency-import
  Scenario Outline: Import a Kotlin type from a transitive library draft
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin transitive upstream Kotlin saved draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Add Missing Import follows the library draft and changes only the application buffer through an intermediate Kotlin module
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-workspace-dependency-java-import
  Scenario Outline: Import a Java type from a transitive library draft into Kotlin
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin transitive upstream Java definition from draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Add Missing Import follows the library draft and changes only the application buffer through an intermediate Java module
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-import-java-static-functions
  Scenario Outline: Import a static Java method from a transitive library draft into Kotlin
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin transitive upstream Java definition from draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Add Missing Import resolves the applicable Java static method
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-workspace-dependency-completion
  Scenario Outline: Complete a Kotlin receiver member through an intermediate module
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin transitive upstream Kotlin saved draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin draft completion follows member changes through the intermediate module
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-upstream-call-assistance
  Scenario Outline: Show the signature of a Kotlin call through an intermediate module
    Given the Java Run GUI has a mixed Java and Kotlin <tool> module and a capable daemon for Kotlin transitive upstream Kotlin saved draft definition
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin hover and Signature Help follow the visible Kotlin dependency
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | Maven  |
      | Gradle |

  @native-kotlin-upstream-java-call-assistance
  Scenario Outline: Show the signature of a Java dependency call from Kotlin
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin direct upstream Java definition from draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin hover and Signature Help follow the visible Java dependency
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-usages
  Scenario Outline: Find Kotlin usages across production drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-draft-usages
  Scenario Outline: Find Kotlin usages across test drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-member-usages
  Scenario Outline: Find usages of the exact Kotlin member overload across production drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft member usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft for a member overload
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-companion-usages
  Scenario Outline: Find usages of the exact Kotlin companion overload across production drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft companion usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft for a companion overload
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-jvm-static-companion-usages
  Scenario Outline: Find usages of the exact Kotlin @JvmStatic companion overload across production drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft @JvmStatic companion usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft for a @JvmStatic companion overload
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-companion-usages
  Scenario Outline: Find usages of the exact Kotlin companion overload across test drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft companion usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft in TEST for a companion overload
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-member-usages
  Scenario Outline: Find usages of the exact Kotlin member overload across test drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft member usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft in TEST for a member overload
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-type-usages
  Scenario Outline: Find usages of a Kotlin class across production drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin <fixture>
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft for a type declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                             | fixture                             |
      | Maven module                        | draft type usage search             |
      | Gradle module (Kotlin in a library) | draft type usage search             |
      | Maven module                        | draft value class type usage search |
      | Gradle module (Kotlin in a library) | draft value class type usage search |

  @native-kotlin-draft-type-usages
  Scenario Outline: Find usages of a Kotlin class across test drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft type usage search
    When the person opens the reference Java source through Quick Open and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft in TEST for a type declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-property-usages
  Scenario Outline: Find usages of a Kotlin top-level property across production drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft property usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft for a property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-property-usages
  Scenario Outline: Find usages of a Kotlin top-level property across test drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft property usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft in TEST for a property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-member-property-usages
  Scenario Outline: Find usages of a Kotlin class property across production drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft member property usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft for a member property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-member-property-usages
  Scenario Outline: Find usages of a Kotlin class property across test drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft member property usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft in TEST for a member property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-constructor-property-usages
  Scenario Outline: Find usages of a Kotlin primary constructor property across production drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft constructor property usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft for a constructor property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-constructor-property-usages
  Scenario Outline: Find usages of a Kotlin primary constructor property across test drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft constructor property usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft in TEST for a constructor property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-mutable-property-usages
  Scenario Outline: Find usages of a Kotlin mutable class property across production drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft mutable property usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft for a mutable property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-mutable-property-usages
  Scenario Outline: Find usages of a Kotlin mutable class property across test drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft mutable property usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft in TEST for a mutable property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-mutable-constructor-property-usages
  Scenario Outline: Find usages of a Kotlin mutable primary constructor property across production drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft mutable constructor property usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft for a mutable constructor property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-mutable-constructor-property-usages
  Scenario Outline: Find usages of a Kotlin mutable primary constructor property across test drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft mutable constructor property usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft in TEST for a mutable constructor property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-read-write-property-usages
  Scenario Outline: Find usages of a Kotlin compound update of a class property across production drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft read-write property usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft for a read-write property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-read-write-property-usages
  Scenario Outline: Find usages of a Kotlin compound update of a class property across test drafts and saved source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft read-write property usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft in TEST for a read-write property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-read-write-constructor-property-usages
  Scenario Outline: Find reads and compound updates of a primary constructor property in Kotlin production sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft read-write constructor property usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft for a read-write constructor property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-read-write-constructor-property-usages
  Scenario Outline: Find reads and compound updates of a primary constructor property in Kotlin test sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft read-write constructor property usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft in TEST for a read-write constructor property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-read-write-top-level-property-usages
  Scenario Outline: Find reads and compound updates of a top-level property in Kotlin production sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft read-write top-level property usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft for a read-write top-level property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-read-write-top-level-property-usages
  Scenario Outline: Find reads and compound updates of a top-level property in Kotlin test sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft read-write top-level property usage search
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft in TEST for a read-write top-level property declaration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-multi-file-draft
  Scenario Outline: Resolve and diagnose a Kotlin draft with another unsaved main source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin multi-file draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin resolves declarations across unsaved buffers and refreshes diagnostics when a companion changes
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-multi-file-draft
  Scenario Outline: Resolve Kotlin test drafts and refuse a mixed source-set overlay
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST multi-file draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin resolves declarations across unsaved buffers and refreshes diagnostics when a companion changes in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-multi-file-draft-actions
  Scenario Outline: Use signature help and import a type declared in another unsaved Kotlin source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin multi-file draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin shows signature help and offers an import from another draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-multi-file-draft-actions
  Scenario Outline: Use signature help and import a type declared in another unsaved Kotlin test source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST multi-file draft
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin shows signature help and offers an import from another draft in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-mixed-draft-diagnostics
  Scenario Outline: Diagnose a Kotlin call after editing a Java buffer
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft diagnostics
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin diagnostics follow the Java draft while the Kotlin buffer stays clean
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-java-draft-import
  Scenario Outline: Import a type from an unsaved Java source into Kotlin
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft diagnostics
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin offers the import from the Java draft and rejects two matching Java types
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-mixed-draft-call-assistance
  Scenario Outline: Inspect a Kotlin call while editing its Java declaration
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft diagnostics
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Completion, Hover and Signature Help follow the Java draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-automatic-saved-diagnostics
  Scenario Outline: Keep checked Kotlin problems across tabs and resume after a build configuration change
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft diagnostics
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Problems retains saved Kotlin diagnostics across tabs, checks the saved file on request and resumes after synchronization
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-diagnostics
  Scenario Outline: Diagnose and correct an unsaved Kotlin source
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin draft diagnostics
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin diagnoses the unsaved buffer and clears the diagnostic after a correction
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-draft-diagnostics
  Scenario Outline: Diagnose an unsaved Kotlin test with an isolated test classpath
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft diagnostics
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin diagnoses the unsaved buffer and clears the diagnostic after a correction in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-draft-outline
  Scenario Outline: Open a Kotlin test declaration that uses a Java draft before and after compiling production sources
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft outline
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Go to Kotlin Symbol in File filters and opens the unsaved test declaration before and after compiling production sources
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-project-symbols
  Scenario Outline: Open a saved Kotlin declaration from a project-wide search started in Java
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft diagnostics
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens and edits the Java source before the Kotlin symbol search
    And the person explicitly saves the edited Java source before project synchronization
    Then the IDE discovers RefactorKit from the standard user installation without provider overrides
    When the person synchronizes the selected execution project with its full JDK
    Then Structure follows the active Java and Kotlin files and Navigation offers both views under one activity
    Then Search Everywhere and Go to Kotlin Symbol in Project open a saved Kotlin test declaration without compiling the project
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-parameter-hints
  Scenario Outline: Show compiler-verified parameter names when scrolling a large Kotlin file
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST parameter hints
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin updates viewport hints for overloads and applies independent argument and type hint preferences
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-expression-type-definition
  Scenario Outline: Open the inferred Kotlin type from saved and unsaved expressions
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin expression type definition
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    Then the IDE discovers RefactorKit from the standard user installation without provider overrides
    When the person synchronizes the selected execution project with its full JDK
    Then Go to Type Definition opens the inferred Kotlin type in saved and draft MAIN and TEST files
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-upstream-expression-type-definition
  Scenario Outline: Open a saved Kotlin library type from an application expression
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin upstream expression type definition
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    Then the IDE discovers RefactorKit from the standard user installation without provider overrides
    When the person synchronizes the selected execution project with its full JDK
    Then Go to Type Definition opens the saved Kotlin library type from a saved caller and then from its draft
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                       |
      | Maven module                  |
      | Gradle module (single module) |

  @native-kotlin-draft-upstream-expression-type-definition
  Scenario Outline: Open a Kotlin library type changed only in an editor buffer
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin upstream expression type definition
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    Then the IDE discovers RefactorKit from the standard user installation without provider overrides
    When the person synchronizes the selected execution project with its full JDK
    Then Go to Type Definition follows a changed library type while the Kotlin caller stays unchanged
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                       |
      | Maven module                  |
      | Gradle module (single module) |

  @native-kotlin-java-expression-type-definition
  Scenario Outline: Open a saved Java type inferred in Kotlin
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin Java expression type definition
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    Then the IDE discovers RefactorKit from the standard user installation without provider overrides
    When the person synchronizes the selected execution project with its full JDK
    Then Go to Type Definition opens saved Java types from Kotlin MAIN and TEST and a captured Java type from Kotlin MAIN
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                       |
      | Maven module                  |
      | Gradle module (single module) |

  @native-kotlin-upstream-java-expression-type-definition
  Scenario Outline: Open a Java library type inferred in Kotlin
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin upstream Java expression type definition
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    Then the IDE discovers RefactorKit from the standard user installation without provider overrides
    When the person synchronizes the selected execution project with its full JDK
    Then Go to Type Definition opens the Java library class and record from Kotlin MAIN and TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                       |
      | Maven module                  |
      | Gradle module (single module) |

  @native-kotlin-test-java-draft-type-definition
  Scenario Outline: Open a captured Java TEST type inferred in Kotlin
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST Java draft type definition
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    Then the IDE discovers RefactorKit from the standard user installation without provider overrides
    When the person synchronizes the selected execution project with its full JDK
    Then Go to Type Definition opens the captured Java TEST record from an unchanged Kotlin TEST caller
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                       |
      | Maven module                  |
      | Gradle module (single module) |

  @native-kotlin-file-creation
  Scenario Outline: Create Kotlin production and test declarations from the file explorer
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST draft diagnostics
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the person creates and saves Kotlin sources in MAIN and TEST and compiles them in a project copy
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-change-parameter-type
  Scenario Outline: Widen a Kotlin test parameter with an isolated test classpath
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST change parameter type
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Change Signature widens an Int parameter and verifies the arithmetic and Undo in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-remove-parameter
  Scenario Outline: Remove an unused Kotlin test parameter with an isolated test classpath
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST remove parameter
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Change Signature removes an unused Int parameter and verifies the result before Undo in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-add-parameter
  Scenario Outline: Append a Kotlin test parameter while preserving defaults in an isolated test classpath
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST add parameter
    And the isolated RefactorKit distribution is in the standard user installation
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Change Signature adds an Int argument to existing calls and verifies the result before Undo in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-kotlin-test-reorder-parameters
  Scenario Outline: Move a Kotlin test parameter to the front with an isolated test classpath
    Given the Java Run GUI has a mixed Java and Kotlin <project> and a capable daemon for Kotlin TEST reorder parameters
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then Kotlin Change Signature reads the declared order and verifies the reordered result before Undo in TEST
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | project                            |
      | Maven module                       |
      | Gradle module (Kotlin in a library) |

  @native-java-maven-mixed-jvm
  Scenario: Run and debug a Java application that calls Kotlin in the same Maven module
    Given the Java Run GUI has a mixed Java and Kotlin Maven module and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before project synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person runs the synchronized application module from Java Run
    Then the Java application calls Kotlin and receives the result of its call back into Java
    And a Maven output directory change blocks member rename until the project is synchronized again
    And JDI stops in the Java callback invoked by Kotlin and resumes execution
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-gradle-composite
  Scenario: Select, run and debug an included Gradle project with its provider-qualified build identity
    Given the project execution GUI has a real Gradle composite with an app directory outside the included build root and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before Gradle synchronization
    And the person synchronizes the selected execution project with its full JDK
    Then the selected project context resolves the included app's provider-qualified build identity
    When the person runs the synchronized application module from Java Run
    Then the included Gradle application runs from its selected build and library project
    And the person synchronizes and explicitly evaluates the Gradle composite again after Run
    And the person discovers tests from the synchronized application module
    Then all selected module methods are discovered without running their bodies
    When the person changes visible test settings and runs one discovered module method
    Then only the selected method runs with the discovery session JDK JVM options and environment
    And the person synchronizes and explicitly evaluates the Gradle composite again after its selected test
    And the person opens the Gradle library source before composite coverage
    And the person runs coverage for the synchronized included application module
    Then composite coverage includes covered application and included-library code and opens the dependency source
    And the person synchronizes and explicitly evaluates the Gradle composite again after coverage
    When the person sets a source breakpoint in the synchronized app module and requests Debug
    Then the project debugger starts suspended before application code with the saved edit
    When the person continues the synchronized Gradle debugger to the source breakpoint
    Then JDI stops on the selected module source before its output statement
    When the person continues the Gradle debuggee to completion
    Then the application reports its effective dependencies and selected JDK and its JVM exits
    When the person cleans and rebuilds the included Gradle app through the command palette
    Then composite Clean targets the external app directory and preserves library outputs and project inputs
    When the person requests Rebuild for the included Gradle app through the command palette
    Then composite Rebuild removes the old output, recompiles the app and preserves the library
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-gradle-composite
  Scenario: Run Gradle apps with the same project path and resolve a substituted dependency in the nested app
    Given the project execution GUI has a real Gradle composite with an app directory outside the included build root and another :app project and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before Gradle synchronization
    And the person synchronizes the selected execution project with its full JDK
    And the person selects and runs the app in the second included build
    Then only the second app reports its marker and creates its compiled entry point
    When the person synchronizes and explicitly evaluates the Gradle composite again after Run
    And the person runs the synchronized application module from Java Run
    Then the included Gradle application runs from its selected build and library project
    When the person builds the nested app's test source set without running it
    When the person discovers the tests of the second app with both Runner sources open
    Then running the discovered method with coverage after selecting Plain JDK measures and opens only the second Runner
    And Rerun session produces fresh coverage for the same method in the second included build
    And debugging the rediscovered method after selecting the first app stops in the second Runner and completes only that test
    When the person sets breakpoints in both Greeter sources and debugs the first included app
    Then JDI stops in the library loaded from its project JAR and excludes the other Greeter breakpoint
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-maven-failsafe-context @native-java-maven-test-jvm-selection
  Scenario: Run Java 8 and JDK 21 Failsafe forks and debug the Java 8 test
    Given the native GUI has a Maven Failsafe reactor whose app selects a Java 8 test JVM
    When the person opens and synchronizes the Maven reactor before opening Java source
    And the person runs integration tests from the synchronized app Maven source set
    Then the Java 8 app test receives the project and IDE options and produces a fresh Failsafe report
    When the person retries the app test after separately removing and restoring a plugin JAR and its parent POM in the isolated offline Maven cache
    When the person resynchronizes Maven after the app test
    And the person runs integration tests from the synchronized library Maven source set
    Then the JDK 21 library test passes from its declared Failsafe report directory
    When the person retries the library test after Maven loses and regains its required toolchain
    And the person measures Failsafe coverage with the Java 8 and JDK 21 test forks
    When the person debugs the Java 8 app integration test and stops its captured rerun
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-gradle-custom-source-set
  Scenario: Build, run and test a Gradle custom source set when a duplicate task has the wrong runtime
    Given the project execution GUI has a real Gradle custom test source set and a duplicate Test task with an incomplete runtime classpath, using a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before Gradle synchronization
    And the person explicitly synchronizes the Gradle execution project with its selected JDK
    And the person builds the synchronized Gradle integrationTest source set from Java Run
    Then the synchronized Gradle integrationTest source set build runs its mapped classes task
    And the person refreshes the selected Gradle project context after the custom source set is compiled
    When the person runs the application from the synchronized Gradle integrationTest source set
    Then the custom source-set application uses its compiled classes runtime dependencies and selected JDK
    And the person refreshes the selected Gradle project context after the custom source set is compiled
    And the person discovers tests from the synchronized Gradle integrationTest source set
    Then discovery reports the integrationTest method without running its body
    And the person refreshes the selected Gradle project context after the custom source set is compiled
    And the person runs tests for the synchronized Gradle integrationTest source set from Java Run
    Then the synchronized Gradle integrationTest source set runs its mapped task and reports one passing test
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-maven-failsafe-context
  Scenario: Select and run independent Failsafe source sets in a synchronized Maven reactor
    Given the native GUI has a Maven reactor with app and library Failsafe integration-test source roots
    When the person opens and synchronizes the Maven reactor before opening Java source
    Then the Java Project panel warns when the app annotation processor context is incomplete
    When the person opens the reference Java source and leaves an unsaved edit
    And the person synchronizes the selected execution project with its full JDK
    Then the synchronized Maven context exposes separate app and library integration-test source sets
    When the person runs integration tests from the synchronized app Maven source set
    Then Maven Failsafe reports the app test from its declared report directory
    When the person refreshes Maven context after app Failsafe generates build output
    Then the refreshed Maven context keeps separate app and library integration-test source sets
    And the refreshed app context exposes its materialized processor path and generated source root
    When the person runs integration tests from the synchronized library Maven source set
    Then Maven Failsafe reports the library test from its declared report directory
    When the person measures Failsafe coverage with the selected project JDK
    When the person debugs the selected app integration test and stops its captured rerun
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-maven-failsafe-context @native-java-maven-failsafe-profile
  Scenario: Activate a Maven Failsafe profile and resolve generated source roots
    Given the native GUI has a Maven reactor whose app integration tests are declared in a profile
    When the person opens and synchronizes the Maven reactor before opening Java source
    Then the Java Project panel warns when the app annotation processor context is incomplete
    When the person activates the disabled Maven profile and synchronizes it
    Then the Java Project panel shows the provider test JVM facts for each Failsafe source set
    And the person opens the reference Java source and leaves an unsaved edit
    And the person synchronizes the selected execution project with its full JDK
    Then the synchronized Maven context exposes separate app and library integration-test source sets
    When the person runs integration tests from the synchronized app Maven source set
    Then Maven Failsafe reports the app test from its declared report directory
    When the person refreshes Maven context after app Failsafe generates build output
    Then the refreshed app context exposes its materialized processor path and generated source root
    And F12 opens the generated Java method declaration from its call site
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-gradle-custom-source-set
  Scenario: Debug an application class from a synchronized Gradle custom source set
    Given the project debugger GUI has a real Gradle custom test source set and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before Gradle synchronization
    And the person explicitly synchronizes the Gradle execution project with its selected JDK
    And the person sets a JDI source breakpoint in the synchronized Gradle integrationTest application and requests Debug
    Then the project debugger suspends at integrationTest entry with the saved project source
    When the person continues the custom Gradle debugger to the source breakpoint
    Then JDI stops in IntegrationRunner main before its output statement
    When the person continues the custom Gradle debuggee to completion
    Then the custom source-set application reports its runtime dependencies and selected JDK and exits
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-gradle-custom-source-set-coverage @native-java-project-coverage
  Scenario: Measure production coverage when duplicate Gradle tasks share custom-source-set outputs
    Given the project test GUI has a real Gradle custom test source set for coverage and a duplicate Test task with an incomplete runtime classpath, using a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before Gradle synchronization
    And the person explicitly synchronizes the Gradle execution project with its selected JDK
    And the person runs coverage from the synchronized Gradle integrationTest source set
    Then coverage from the synchronized Gradle integrationTest source set measures and opens the module's main Java code with line decoration
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-gradle-kotlin-dsl
  Scenario: Run Java tests in a multi-module Gradle Kotlin DSL project
    Given the project execution GUI has a real multi-module Gradle Kotlin DSL project and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before Gradle synchronization
    And the person explicitly synchronizes the Gradle execution project with its selected JDK
    And the person runs tests for the synchronized Gradle Kotlin DSL project from Java Run
    Then the synchronized Gradle Kotlin DSL project runs its mapped test task and reports one passing test
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-project-coverage @native-java-gradle-multimodule-coverage
  Scenario: Measure application and project dependency coverage in Gradle Kotlin DSL
    Given the project test GUI has a real multi-module Gradle Kotlin DSL project for coverage and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before Gradle synchronization
    And the person explicitly synchronizes the Gradle execution project with its selected JDK
    And the person opens the Gradle library source before running coverage
    And the person runs coverage from Commands for the synchronized application module
    Then the multi-module Gradle coverage includes covered application and library code and opens the dependency source
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-project-debugger
  Scenario: Debug the synchronized Maven module with JDI and effective project dependencies
    Given the project debugger GUI has a real Maven reference project and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person synchronizes the Maven project with its selected full JDK
    And the person sets a source breakpoint in the synchronized app module and requests Debug from Commands
    Then the project debugger starts suspended before application code and saves the edit
    When the person continues the synchronized Maven debugger to the source breakpoint
    Then JDI stops on the selected module source before its output statement
    When the person reloads the synchronized Runner output through HotSwap
    Then JDI applies the synchronized Runner output and remains suspended
    When the person edits the synchronized Runner method and reviews its changed compiled class before reload
    When the person continues the Maven debuggee to completion
    Then the application reports its effective dependencies and selected JDK and its JVM exits
    When the person rebinds the saved Runner breakpoint and reruns the captured project debugger to completion
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-project-debugger
  Scenario: Debug the synchronized Gradle module with JDI and effective project dependencies
    Given the project debugger GUI has a real Gradle reference project and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before Gradle synchronization
    And the person explicitly synchronizes the Gradle execution project with its selected JDK
    And the person sets a source breakpoint in the synchronized app module and requests Debug from Commands
    Then the project debugger starts suspended before application code with the saved edit
    When the person continues the synchronized Gradle debugger to the source breakpoint
    Then JDI stops on the selected module source before its output statement
    When the person reloads the synchronized Runner output through HotSwap
    Then JDI applies the synchronized Runner output and remains suspended
    When the person edits the synchronized Runner method and reviews its changed compiled class before reload
    When the person continues the Gradle debuggee to completion
    Then the application reports its effective dependencies and selected JDK and its JVM exits
    When the person rebinds the saved Runner breakpoint and reruns the captured project debugger to completion
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-project-context-inspection
  Scenario: Inspect Maven source ownership, refuse obsolete evidence and present Gradle as partial
    Given the project context GUI has real Maven and Gradle reference projects and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person starts Eclipse JDT LS with the selected Maven JDK
    And the person synchronizes the Maven project with its selected full JDK
    And the person verifies the Java type package from the synchronized Maven source root
    Then the native project view shows effective Maven modules generated roots classpath scopes and artifact coordinates
    When the person refreshes the saved Java source structure
    Then the project model shows Runner at its engine-reported source location
    When the person opens Runner from the project model
    Then the editor reveals the reported line and preserves the unsaved draft
    When the person resolves the secondary main type
    And the Maven compiler adds a test output after context synchronization
    And the person reacquires Maven context after a background output change if required and resolves the same-path test type
    Then source ownership identifies the correct main and test files while preserving the editor draft
    When the Maven descriptor changes outside the IDE
    Then the project watcher retires the context and disables source ownership without saving the draft
    When the person synchronizes the Gradle reference project with its selected JDK
    Then Gradle is visibly partial with source ownership disabled and no build executed
    When the person explicitly evaluates the Gradle reference project after its build outputs are prepared
    Then Gradle effective modules and source ownership are visible while the Maven draft remains unsaved
    When the person refreshes the saved Java source structure for Gradle
    Then the project model shows Gradle Runner at its engine-reported source location
    When the person keeps the unsaved draft synchronizes Maven and navigates the inherited integer call
    Then the editor opens the exact cross-module declaration using the selected Maven context
    When the person attempts a project SDK change with an unsaved Java edit and requests navigation without resynchronizing
    Then the IDE preserves the draft while refusing stale navigation, or records that no distinct JDK is installed
    When the person synchronizes Maven again with the selected JDK
    And the person creates a Java module descriptor from the synchronized library source root
    Then the editor keeps the generated descriptor as a draft until Save and the saved descriptor compiles with the library sources
    When the person discards the fixture edit and closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-gradle-project-model
  Scenario: Present Gradle source locations from the RefactorKit project model
    Given the project context GUI has real Maven and Gradle reference projects and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person synchronizes the Gradle reference project with its selected JDK
    Then Gradle is visibly partial with source ownership disabled and no build executed
    When the person explicitly evaluates the Gradle reference project after its build outputs are prepared
    Then Gradle effective modules and source ownership are visible while the Maven draft remains unsaved
    When the person refreshes the saved Java source structure for Gradle
    Then the project model shows Gradle Runner at its engine-reported source location
    When the person discards the fixture edit and closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-gradle-project-model
  Scenario: Display partial Gradle JPMS metadata and refuse incomplete source resolution
    Given the project context GUI has a real Gradle JPMS project and a capable daemon
    When the person opens the Java Project panel for the Gradle JPMS project
    And the person synchronizes the Gradle reference project with its selected JDK
    And the person explicitly evaluates the Gradle JPMS project with its real module-path JAR
    Then the native project view shows partial Gradle JPMS metadata and refuses incomplete source resolution
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-gradle-jpms-v5
  Scenario: Request complete Gradle JPMS v5 metadata and run and debug the named module
    Given the project context GUI has a real Gradle JPMS v5 project and a capable daemon
    When the person opens the Java Project panel for the Gradle JPMS project
    And the person synchronizes the Gradle reference project with its selected JDK
    And the person explicitly evaluates the Gradle JPMS project with its real module-path JAR
    Then the native project view requests complete Gradle JPMS v5 metadata and displays every standard directive
    When the person runs the synchronized Gradle JPMS v5 project as a named module
    Then the Gradle JPMS v5 Run resolves its dependency module and preserves literal arguments
    When the person starts JDI for the Gradle JPMS v5 named module
    Then the Gradle JPMS v5 debuggee suspends before application code
    When the person continues the Gradle JPMS v5 debuggee
    Then the Gradle JPMS v5 Debug resolves its dependency module, preserves literal arguments and exits
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-maven-jpms-v5
  Scenario: Request complete Maven JPMS v5 metadata and run and debug the named module
    Given the project context GUI has a real Maven JPMS v5 project and a capable daemon
    When the person opens the Java Project panel for the Maven JPMS project
    And the person synchronizes the Maven JPMS project with its selected JDK
    Then the native project view requests complete Maven JPMS v5 metadata and displays every standard directive
    When the person runs the synchronized Maven JPMS v5 project as a named module
    Then the Maven JPMS v5 Run resolves its dependency module and preserves literal arguments
    When the person starts JDI for the Maven JPMS v5 named module
    Then the Maven JPMS v5 debuggee suspends before application code
    When the person continues the Maven JPMS v5 debuggee
    Then the Maven JPMS v5 Debug resolves its dependency module, preserves literal arguments and exits
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-gradle-preview
  Scenario: Apply verified Gradle preview settings to JDT LS
    Given the project context GUI has a real Gradle preview project and a capable daemon
    When the person opens the Java Project panel for the Gradle preview project
    And the person prepares JDT LS Gradle import and opens the preview source
    Then JDT LS reports the preview-feature mismatch before project-context synchronization
    When the person explicitly evaluates and builds the Gradle preview project
    Then the IDE applies Gradle's verified preview option to JDT LS and clears the diagnostic
    When the person closes the Gradle preview project IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-maven-module-rename
  Scenario: Apply and roll back a reviewed Maven module rename
    Given the Maven module rename GUI has a real Maven reference project and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person synchronizes Maven's module catalog with the selected JDK
    Then the Maven module rename review remains available from its provider
    When the person opens Maven rename from the keyboard, corrects a refused destination without synchronizing again and reviews the rename
    Then the IDE refuses Apply while preserving the Maven module rename preview
    When the person discards the fixture edit, applies the Maven module rename and retries rollback after removing compiled outputs
    Then the IDE restores the original Maven module and build files
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-maven-module-rename
  Scenario: Relocate a Maven module to a nested reactor directory while preserving its coordinates
    Given the Maven module rename GUI has a real Maven reference project and a capable daemon
    When the person reviews, applies and rolls back a nested Maven module relocation with the original artifact ID
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-maven-module-rename
  Scenario: Recover a saved Maven module rename interrupted between source moves
    Given the Maven module rename GUI has a real Maven reference project and a capable daemon
    And the daemon has stopped midway through a saved Maven module rename
    When the person opens the Java Project panel for the interrupted Maven rename
    And the person reviews saved-file recovery and confirms it after resolving an open draft
    Then the IDE restores the saved Maven project and synchronizes it again
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-project-tests @native-java-project-discovery
  Scenario Outline: Discover compiled module tests and execute one method with captured settings
    Given the project test GUI has a real <tool> reference project for discovery and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person saves the edited Java source before Gradle project synchronization when needed
    And the person synchronizes the selected execution project with its full JDK
    And the person discovers tests from Commands for the synchronized application module
    Then all selected module methods are discovered without running their bodies
    When the person filters discovered module methods by name and kind
    And the person changes visible test settings and runs one discovered module method
    Then only the selected method runs with the discovery session JDK JVM options and environment
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    @native-java-maven-project-test-scope
    Examples: Maven
      | tool  |
      | maven |

    Examples: Gradle
      | tool   |
      | gradle |

  @native-java-project-tests @native-java-project-jupiter-tests
  Scenario Outline: Run a JUnit Jupiter test in the synchronized Maven or Gradle module
    Given the project test GUI has a real <tool> reference project for Jupiter execution and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person saves the edited Java source before Gradle project synchronization when needed
    And the person synchronizes the selected execution project with its full JDK
    And the person runs tests for the synchronized application module
    Then the selected module runs one JUnit Jupiter test with the captured settings and selected JDK
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | maven  |
      | gradle |

  @native-java-project-tests @native-java-project-testng-tests
  Scenario Outline: Run a TestNG test in the synchronized Maven or Gradle module
    Given the project test GUI has a real <tool> reference project for TestNG execution and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person saves the edited Java source before Gradle project synchronization when needed
    And the person synchronizes the selected execution project with its full JDK
    And the person runs tests for the synchronized application module
    Then the selected module runs one TestNG test with the captured settings and selected JDK
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | maven  |
      | gradle |

  @native-java-project-tests @native-java-project-mixed-engines
  Scenario Outline: Run JUnit 4 and Jupiter tests through the synchronized Maven or Gradle module
    Given the project test GUI has a real <tool> reference project for mixed JUnit execution and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person saves the edited Java source before Gradle project synchronization when needed
    And the person synchronizes the selected execution project with its full JDK
    And the person runs tests for the synchronized application module
    Then the selected module runs its JUnit 4 and Jupiter tests through their configured engines
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | maven  |
      | gradle |

  @native-java-project-tests @native-java-project-coverage
  Scenario Outline: Measure application coverage from tests in the synchronized module
    Given the project test GUI has a real <tool> reference project for coverage and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person saves the edited Java source before Gradle project synchronization when needed
    And the person synchronizes the selected execution project with its full JDK
    And the person runs coverage from Commands for the synchronized application module
    Then the module tests pass with the selected JDK and measured application instructions and lines
    And measured source navigation is available only with an available project context
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    @native-java-maven-project-test-scope
    Examples: Maven
      | tool  |
      | maven |

    Examples: Gradle
      | tool   |
      | gradle |

  @native-java-project-coverage
  Scenario Outline: Open a measured source in a workspace-root <tool> project
    Given the project test GUI has a real <tool> project at the workspace root for coverage
    When the person synchronizes the workspace-root project and runs tests with coverage
    Then Open measured source reveals the root project's covered Java code and a disk reload retires its coverage links
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | maven  |
      | gradle |

  @native-java-project-tests @native-java-project-test-rerun
  Scenario Outline: Navigate a failure from a named JVM class loader and rerun only the repaired method
    Given the project test GUI has a real <tool> reference project for rerun and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person saves the edited Java source before Gradle project synchronization when needed
    And the person synchronizes the selected execution project with its full JDK
    And the person runs tests from Commands for the synchronized application module
    Then the selected module reports one real failure and two passing companion methods
    When the person enables JDT LS Gradle import for this session when needed
    And the person restarts Eclipse JDT LS with the selected execution JDK
    And the person opens the reported Java test source
    Then the Java editor opens the exact test class from the selected module at the failing source line and preserves its source
    When the person repairs the failed test in the editor and saves it
    And the person synchronizes the project context after saving the repaired test when needed
    And the person changes visible test settings and reruns failures from Commands
    Then only the failed method runs again with the original JDK JVM options and environment
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with the repaired test and every other reference input preserved

    @native-java-maven-project-test-scope
    Examples: Maven
      | tool  |
      | maven |

    Examples: Gradle
      | tool   |
      | gradle |

  @native-java-test-templates
  Scenario: Offer JUnit, Mockito and Spring Boot templates from the resolved Maven test classpath
    Given the Java test-template GUI has a real Maven reference project with JUnit 4, Jupiter, TestNG, Mockito, Spring Boot Test and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person synchronizes the Maven project with its selected full JDK
    And the person requests all resolved test-method, equality assertion, Mockito and Spring Boot templates in the synchronized Maven test source set
    Then the native check confirms Monaco inserts and compiles the resolved JUnit 4, Jupiter, TestNG, Mockito and Spring Boot templates with the selected JDK against the Maven test classpath while keeping every editor change unsaved
    When the person restores the test-template draft and closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-test-templates-gradle
  Scenario: Offer JUnit, Mockito and Spring Boot templates from the resolved Gradle test classpath after explicit evaluation
    Given the Java test-template GUI has a real Gradle reference project with JUnit 4, Jupiter, TestNG, Mockito, Spring Boot Test and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person synchronizes the Gradle reference project with its selected JDK
    And the person explicitly evaluates the Gradle reference project after its build outputs are prepared
    And the person requests all resolved test-method, equality assertion, Mockito and Spring Boot templates in the explicitly evaluated Gradle test source set
    Then the native check confirms Monaco inserts and compiles the resolved JUnit 4, Jupiter, TestNG, Mockito and Spring Boot templates in the evaluated Gradle context with the selected JDK against the effective test classpath while keeping every editor change unsaved
    When the person restores the test-template draft and closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-selected-test-debugger
  Scenario Outline: Debug a selected test and stop its captured rerun with <tool>
    Given the native GUI has a real <tool> project for selected test debugging
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before test debugging
    And the person synchronizes the selected execution project with its full JDK
    And the person debugs the selected test then reruns it and stops the test JVM
    Then the selected Java test returns its real report and a captured debug rerun stops without executing the test body
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   |
      | maven  |
      | gradle |

  @native-java-failed-test-debugger
  Scenario Outline: Debug repaired failures with current saved breakpoints in a synchronized project
    Given the native GUI has a real <tool> project for failed test debugging from <origin>
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before test debugging
    And the person synchronizes the selected execution project with its full JDK
    And the person debugs a failing test class then repairs and debugs only its failed methods
    Then the failed test debug rerun uses current breakpoints and excludes the previously passing method
    When the person restores the failed test debug source through native text input and closes the IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    @native-java-maven-failed-test-debugger
    Examples: Maven
      | tool  | origin     |
      | maven | debug-test |
      | maven | test       |

    Examples: Gradle
      | tool   | origin     |
      | gradle | debug-test |
      | gradle | test       |

  @native-java-framework-test-debugger
  Scenario Outline: Debug framework failures with an explicit report-derived selection scope
    Given the native GUI has a real <tool> project for <framework> failed test debugging
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before test debugging
    And the person synchronizes the selected execution project with its full JDK
    And the person reviews the runner selections then repairs and debugs them
    Then the framework debug run follows the displayed method or class scope and preserves captured settings
    When the person restores the failed test debug source through native text input and closes the IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

    Examples:
      | tool   | framework |
      | gradle | jupiter   |
      | maven  | testng    |

  @native-java-framework-test-debugger
  Scenario: Navigate to an inherited interface default test and debug only failed tests
    Given the native GUI has a real Gradle Jupiter project with an inherited default test method
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly saves the edited Java source before test debugging
    And the person synchronizes the selected execution project with its full JDK
    And the person reviews the runner selections then repairs and debugs them
    Then the framework debug run follows the displayed method or class scope and preserves captured settings
    When the person restores the failed test debug source through native text input and closes the IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-declared-project @native-java-declared-project-tests
  Scenario Outline: Execute and discover <framework> tests in an explicitly declared two-module Java project
    Given the plain Java <framework> GUI has explicit sources and framework libraries
    When the person creates a plain Java declaration through the project form
    And the plain Java form has declared separate test roots and dependencies
    And the person synchronizes and selects the declared JDK source set
    Then the person builds each declared module in dependency order
    When the person runs one declared test method and reviews fresh results
    And the person discovers declared tests without execution and runs a captured method
    When the person closes the plain Java IDE
    Then the plain Java inputs are preserved and the IDE exits cleanly

    Examples:
      | framework |
      | JUnit     |
      | TestNG    |

  @native-java-entry-points @native-java-declared-project
  Scenario: Declare a plain Java project and launch its provider-owned main
    Given the plain Java GUI has explicit sources and a dependency JAR
    When the person creates a plain Java declaration through the project form
    And the person synchronizes and selects the declared JDK source set
    Then Build compiles only the declared sources into the chosen output directory
    When the person runs the declared main from the source file action
    And the person debugs the declared main at the cursor through a source breakpoint
    When the person closes the plain Java IDE
    Then the plain Java inputs are preserved and the IDE exits cleanly

  @native-java-entry-points
  Scenario: Discover and execute a saved main in the synchronized Maven module
    Given the project execution GUI has a real Maven reference project and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person synchronizes the Maven project with its selected full JDK
    When the person requests main-class discovery with an unsaved Java draft
    And the person saves the Java draft, builds, synchronizes again and selects a provider-owned main class
    And the person runs the chosen main from the Java editor action
    Then the native application uses the selected JDK and runtime dependencies after saving the draft
    When the person synchronizes again, debugs the file main from the editor, stops on a source line and continues to completion
    When the person synchronizes, rejects a sibling without main and runs the type at the cursor
    And the person synchronizes and debugs the enclosing type at the cursor to completion
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-entry-points
  Scenario: Discover and execute a saved main in the synchronized Gradle module
    Given the project execution GUI has a real Gradle reference project and a capable daemon
    When the person opens the reference Java source and leaves an unsaved edit
    And the person explicitly synchronizes the Gradle execution project with its selected JDK
    When the person requests main-class discovery with an unsaved Java draft
    And the person saves the Java draft, builds, synchronizes again and selects a provider-owned main class
    And the person runs the chosen main from the Java editor action
    Then the native application uses the selected JDK and runtime dependencies after saving the draft
    When the person synchronizes again, debugs the file main from the editor, stops on a source line and continues to completion
    When the person synchronizes, rejects a sibling without main and runs the type at the cursor
    And the person synchronizes and debugs the enclosing type at the cursor to completion
    When the person restores the saved reference source and closes the project execution IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-editor-diagnostics
  Scenario Outline: Check unsaved Java compiler errors under Maven <profile>
    Given the Java compiler-check GUI has a Maven project using "<profile>"
    When the person opens the compiler-check IDE and synchronizes its selected JDK
    And the person changes the Java caller and companion without saving
    Then the compiler-check command shows SDK-aware errors, companion markers, and saved-source navigation
    When the person enables automatic Java compiler checks and repairs the companion
    Then the compiler-check results retire on edits and retain the expected SDK restriction
    When the person discards the Java drafts and closes the compiler-check IDE
    Then the compiler-check inputs remain unchanged and the native window exits cleanly

    Examples:
      | profile         |
      | source/target 8 |
      | release 8       |

  @native-java-editor-sdk26-diagnostics
  Scenario Outline: Check Java 26 editor drafts with the selected SDK compiler under Maven <profile>
    Given the Java compiler-check GUI has a Maven project using "<profile>"
    When the person opens the compiler-check IDE and synchronizes its selected JDK
    And the person changes the Java caller and companion without saving
    Then the compiler-check command shows SDK-aware errors, companion markers, and saved-source navigation
    When the person enables automatic Java compiler checks and repairs the companion
    Then the compiler-check results retire on edits and retain the expected SDK restriction
    When the person discards the Java drafts and closes the compiler-check IDE
    Then the compiler-check inputs remain unchanged and the native window exits cleanly

    Examples:
      | profile          |
      | source/target 26 |
      | release 26       |

  @native-java-editor-sdk26-diagnostics @native-java-editor-sdk26-test-diagnostics
  Scenario Outline: Keep Java 26 Maven main and JUnit test compiler classpaths separate under <profile>
    Given the Java compiler-check GUI has a Maven project with JUnit test sources using "<profile>"
    When the person opens the compiler-check IDE and synchronizes its selected JDK
    And the person changes the Java caller and companion without saving
    Then the compiler-check command shows SDK-aware errors, companion markers, and saved-source navigation
    When the person enables automatic Java compiler checks and repairs the companion
    Then the test dependency resolves only in test sources and repairs keep the classpaths separate
    Then the compiler-check results retire on edits and retain the expected SDK restriction
    When the person discards the Java drafts and closes the compiler-check IDE
    Then the compiler-check inputs remain unchanged and the native window exits cleanly

    Examples:
      | profile          |
      | source/target 26 |
      | release 26       |

  @native-java-editor-diagnostics @native-java-editor-gradle-diagnostics
  Scenario Outline: Check unsaved Java compiler errors under evaluated Gradle <profile>
    Given the Java compiler-check GUI has a Gradle project using "<profile>"
    When the person opens the compiler-check IDE and synchronizes its selected JDK
    And the person changes the Java caller and companion without saving
    Then the compiler-check command shows SDK-aware errors, companion markers, and saved-source navigation
    When the person enables automatic Java compiler checks and repairs the companion
    Then the compiler-check results retire on edits and retain the expected SDK restriction
    When the person discards the Java drafts and closes the compiler-check IDE
    Then the compiler-check inputs remain unchanged and the native window exits cleanly

    Examples:
      | profile         |
      | source/target 8 |
      | release 8       |

  @native-java-editor-diagnostics @native-java-editor-multi-module-diagnostics
  Scenario: Check unsaved Java compiler errors across dependent Maven reactor modules
    Given the Java compiler-check GUI has a Maven reactor using "source/target 8"
    When the person opens the compiler-check IDE and synchronizes its selected JDK
    And the person changes the Java caller and companion without saving
    Then the compiler-check command shows SDK-aware errors, companion markers, and saved-source navigation
    When the person enables automatic Java compiler checks and repairs the companion
    Then the changed library signature invalidates the caller and its unsaved repair resolves the error
    Then the compiler-check results retire on edits and retain the expected SDK restriction
    When the person discards the Java drafts and closes the compiler-check IDE
    Then the compiler-check inputs remain unchanged and the native window exits cleanly

  @native-java-editor-diagnostics @native-java-editor-multi-module-diagnostics
  Scenario: Check unsaved Java compiler errors across dependent Gradle multi-project modules
    Given the Java compiler-check GUI has a Gradle multi-project using "source/target 8"
    When the person opens the compiler-check IDE and synchronizes its selected JDK
    And the person changes the Java caller and companion without saving
    Then the compiler-check command shows SDK-aware errors, companion markers, and saved-source navigation
    When the person enables automatic Java compiler checks and repairs the companion
    Then the changed library signature invalidates the caller and its unsaved repair resolves the error
    Then the compiler-check results retire on edits and retain the expected SDK restriction
    When the person discards the Java drafts and closes the compiler-check IDE
    Then the compiler-check inputs remain unchanged and the native window exits cleanly

  @native-java-editor-diagnostics @native-java-editor-test-source-diagnostics
  Scenario: Check unsaved JUnit Java sources with separate Maven main and test classpaths
    Given the Java compiler-check GUI has a Maven project with JUnit test sources using "source/target 8"
    When the person opens the compiler-check IDE and synchronizes its selected JDK
    And the person changes the Java caller and companion without saving
    Then the compiler-check command shows SDK-aware errors, companion markers, and saved-source navigation
    When the person enables automatic Java compiler checks and repairs the companion
    Then the test dependency resolves only in test sources and repairs keep the classpaths separate
    Then the compiler-check results retire on edits and retain the expected SDK restriction
    When the person discards the Java drafts and closes the compiler-check IDE
    Then the compiler-check inputs remain unchanged and the native window exits cleanly

  @native-java-editor-diagnostics @native-java-editor-test-source-diagnostics
  Scenario: Check unsaved JUnit Java sources with separate Gradle main and test classpaths
    Given the Java compiler-check GUI has a Gradle project with JUnit test sources using "source/target 8"
    When the person opens the compiler-check IDE and synchronizes its selected JDK
    And the person changes the Java caller and companion without saving
    Then the compiler-check command shows SDK-aware errors, companion markers, and saved-source navigation
    When the person enables automatic Java compiler checks and repairs the companion
    Then the test dependency resolves only in test sources and repairs keep the classpaths separate
    Then the compiler-check results retire on edits and retain the expected SDK restriction
    When the person discards the Java drafts and closes the compiler-check IDE
    Then the compiler-check inputs remain unchanged and the native window exits cleanly

  @native-java-editor-diagnostics @native-java-editor-metadata-only-diagnostics
  Scenario: Keep compiler checks unavailable for metadata-only Java 27 without retiring build context
    Given the Java compiler-check GUI has a metadata-only Java 27 project
    When the person opens the compiler-check IDE and synchronizes its selected JDK
    Then the compiler-check commands keep metadata-only Java analysis unavailable without losing the draft
    When the person pauses checks, discards the metadata-only draft and closes the IDE
    Then the metadata-only compiler-check inputs remain unchanged and the window exits normally

  @native-java-editor-diagnostics @native-java-editor-external-source-diagnostics
  Scenario: Refresh automatic Java compiler checks after an external source change in Maven
    Given the Java compiler-check GUI has a Maven project for external-source changes
    When the person opens the compiler-check IDE and synchronizes its selected JDK
    And the person changes the Java caller and companion without saving
    Then automatic compiler checks recover from an external source change without saving drafts or evaluating the build
    When the person restores the external fixture, discards drafts and closes the compiler-check IDE
    Then the external-source compiler-check inputs remain unchanged and the window exits normally

  @native-java-editor-diagnostics @native-java-editor-external-source-diagnostics
  Scenario: Refresh automatic Java compiler checks after an external source change in Gradle
    Given the Java compiler-check GUI has a Gradle project for external-source changes
    When the person opens the compiler-check IDE and synchronizes its selected JDK
    And the person changes the Java caller and companion without saving
    Then automatic compiler checks recover from an external source change without saving drafts or evaluating the build
    When the person restores the external fixture, discards drafts and closes the compiler-check IDE
    Then the external-source compiler-check inputs remain unchanged and the window exits normally

  @native-java-git-branch-context
  Scenario: Retire and rebuild Maven context when an IDE branch switch changes the reactor
    Given the Java Git branch GUI has a real Maven reactor and a branch with an additional module
    When the person opens the Java Project panel for the Maven project
    And the person synchronizes the Maven project with its selected full JDK
    When the person switches, merges and aborts Java project branches, resynchronizes and runs their tests
    Then each branch and merge has its own current module catalog and source buffers and the selected tests pass
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved


  @native-java-git-branch-context @native-gradle-git-branch-context
  Scenario: Explicitly reevaluate Gradle context after an IDE branch switch changes its projects
    Given the Java Git branch GUI has a real Gradle build and a branch with an additional project
    When the person opens the Java Project panel for the Gradle project
    And the person explicitly synchronizes the Gradle Git branch project
    When the person switches, merges and aborts Java project branches, resynchronizes and runs their tests
    Then each branch and merge has its own current module catalog and source buffers and the selected tests pass
    And Gradle branch switching, merging and abort send no implicit project evaluation request
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-git-rebase-context
  Scenario: Retire Maven context through a conflicted rebase, abort and continuation
    Given the Java Git branch GUI has a real Maven reactor and a branch with an additional module
    When the person opens the Java Project panel for the Maven project
    And the person synchronizes the Maven project with its selected full JDK
    When the person aborts a Java rebase, resolves it again and resynchronizes before running tests
    Then rebase abort and continuation retire Java context and the rewritten project passes its tests
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-git-rebase-context @native-gradle-git-rebase-context
  Scenario: Explicitly rebuild Gradle context through a conflicted rebase, abort and continuation
    Given the Java Git branch GUI has a real Gradle build and a branch with an additional project
    When the person opens the Java Project panel for the Gradle project
    And the person explicitly synchronizes the Gradle Git branch project
    When the person aborts a Java rebase, resolves it again and resynchronizes before running tests
    Then rebase abort and continuation retire Java context and the rewritten project passes its tests
    And Gradle rebase operations send no implicit project evaluation request
    When the person closes the project context IDE
    Then the IDE exits cleanly with all reference source and build inputs preserved

  @native-java-reference-backend
  Scenario: Develop a real Spring MVC and JDBC backend through the native Java IDE
    Given the native Java IDE has an isolated Spring MVC and JDBC reference backend
    When the person imports the backend, applies a Java rename and reopens its applied review
    Then the backend context and original rollback authority remain available after closing the review
    When the person builds and tests the renamed backend from Java Run
    When the person runs the backend and exercises shared live state through the IDE HTTP and database tools
    When the person debugs an IDE HTTP request at its saved Java source breakpoint
    Then build, JUnit, HTTP, JDBC and JDI use the real backend while preserving the developer draft
    When the person cleans backend outputs, reopens Rollback and closes the native Java IDE
    Then the original backend sources are restored and all owned application JVMs have exited

  @native-java-compact-source
  Scenario: Create, discover and execute a compact Java 25 source with explicit launcher rules
    Given an isolated native Maven workspace targets Java 21 and has a selected JDK 25
    When the person synchronizes the project and attempts a compact source below Java 25
    Then the incompatible compact-source request preserves files, editor tabs and the form
    When the person upgrades the Maven release to 25 and creates a compact source beside another unsaved draft
    Then the captured compact draft compiles without saving it or the unrelated draft
    When the person saves, builds and manually runs the compact instance main through Java Run
    Then the real JDK 25 launches the compiled compact source and preserves its inputs
    When the person discovers the compact instance main with Java 25 launcher rules and runs the selected candidate
    Then the provider-owned compact class replaces the incorrect launch class and completes successfully
    When the person runs the compact main from its saved editor file using Java 25 launcher rules
    Then the editor file action executes the provider-owned compact class with the selected JDK
    When the person debugs the compact instance main at its saved source breakpoint
    Then JDI exposes the compact receiver and local value before the instance main completes
    When the person selects the inherited-main profile and runs the provider-owned child class
    Then the inherited profile omits the compact instance main and the real JVM launches the child
    When the person requests main launch inside a dormant inner type and then debugs the inheriting child at the cursor
    Then the inner type starts no session and JDI exposes the parent main before the child launch completes
    When the person checks and repairs a compact Java 25 draft through language-service and SDK compiler diagnostics
    Then both diagnostic providers track the compact draft without saving sources or rebuilding the project
    When the person closes the compact-source native IDE
    Then the compact source and Maven inputs remain saved and all owned JVMs exit

  @native-java-compact-source @native-java-compact-source-gradle
  Scenario: Create, discover and execute a compact Java 25 source in an evaluated Gradle project
    Given an isolated native Gradle workspace targets Java 21 and has a selected JDK 25
    When the person synchronizes the project and attempts a compact source below Java 25
    Then the incompatible compact-source request preserves files, editor tabs and the form
    When the person upgrades the Gradle release to 25 and creates a compact source beside another unsaved draft
    Then the captured compact draft compiles without saving it or the unrelated draft
    When the person saves, builds and manually runs the compact instance main through Java Run
    Then the real JDK 25 launches the compiled compact source and preserves its inputs
    When the person discovers the compact instance main with Java 25 launcher rules and runs the selected candidate
    Then the provider-owned compact class replaces the incorrect launch class and completes successfully
    When the person runs the compact main from its saved editor file using Java 25 launcher rules
    Then the editor file action executes the provider-owned compact class with the selected JDK
    When the person debugs the compact instance main at its saved source breakpoint
    Then JDI exposes the compact receiver and local value before the instance main completes
    When the person selects the inherited-main profile and runs the provider-owned child class
    Then the inherited profile omits the compact instance main and the real JVM launches the child
    When the person requests main launch inside a dormant inner type and then debugs the inheriting child at the cursor
    Then the inner type starts no session and JDI exposes the parent main before the child launch completes
    When the person checks and repairs a compact Java 25 draft through language-service and SDK compiler diagnostics
    Then both diagnostic providers track the compact draft without saving sources or rebuilding the project
    When the person closes the compact-source native IDE
    Then the compact source and Gradle inputs remain saved and all owned JVMs exit

  @native-java-modular-source-creation
  Scenario Outline: Create only compatible source drafts in a named <tool> module
    Given an isolated native <tool> project declares a named Java 25 module
    When the person synchronizes its module details and keeps an unrelated notes draft
    Then the source wizard has provider-qualified named-module metadata
    When the person attempts compact and unnamed-package types then creates a packaged type
    Then the incompatible requests create no files or tabs and the packaged type is an unsaved draft
    When the captured packaged draft is checked by the selected JDK and only the new type is saved
    Then the generated type belongs to a resolvable named module while notes and original inputs remain unchanged
    When the person inspects nested declarations and overloads in an unsaved project source
    Then the project outline navigates to the exact overload and preserves every source and notes draft
    When the person discards the unrelated draft and closes the modular-source IDE
    Then the modular source inputs remain intact and the native window closes normally

    Examples:
      | tool   |
      | Maven  |
      | Gradle |
