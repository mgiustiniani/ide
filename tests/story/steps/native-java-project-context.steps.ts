import { matchesNativeArtifactEvidence } from "../support/native-artifact-evidence.js";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { NativeJavaProjectContextSession } from "../support/native-java-project-context.js";
import type { StoryWorld } from "../support/world.js";
const sessions = new WeakMap<StoryWorld, NativeJavaProjectContextSession>();
function legacyReferenceRelease(): 8 | 11 | undefined {
  const configured = process.env.IDE_JAVA_REFERENCE_RELEASE;
  if (configured === undefined || configured === "17") return undefined;
  if (configured === "8") return 8;
  if (configured === "11") return 11;
  throw new Error("The project execution profiles accept IDE_JAVA_REFERENCE_RELEASE=8, 11 or 17.");
}
Given<StoryWorld>(
  "the Maven module rename GUI has a real Maven reference project and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true
    )
      throw new Error("Maven module rename acceptance requires real native GUI evidence");
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      false,
      "maven",
      undefined,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      {
        mavenModuleRenamePreview: true,
      },
    );
  },
);
Given<StoryWorld>(
  "the Java test-template GUI has a real Maven reference project with JUnit 4, Jupiter, TestNG, Mockito, Spring Boot Test and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      this.targetEvidence.packagedApplication !== false
    )
      throw new Error(
        "Java test-template acceptance requires real release/no-bundle native GUI evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, "maven", undefined, false, false, false, false, false, false, false, {
      testTemplateFrameworks: true,
      mockitoSpringTestTemplates: true,
    });
  },
);
Given<StoryWorld>(
  "the daemon has stopped midway through a saved Maven module rename",
  { timeout: 240_000 },
  async function () {
    await session(this).interruptSavedMavenModuleRename();
  },
);
When<StoryWorld>(
  "the person opens the Java Project panel for the interrupted Maven rename",
  { timeout: 90_000 },
  async function () {
    await session(this).launchForProjectContext();
  },
);
When<StoryWorld>(
  "the person reviews saved-file recovery and confirms it after resolving an open draft",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try {
      await value.recoverInterruptedSavedMavenModuleRename();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "the IDE restores the saved Maven project and synchronizes it again",
  { timeout: 20_000 },
  async function () {
    await session(this).assertSavedMavenRecovery();
  },
);
Given<StoryWorld>(
  "the Java test-template GUI has a real Gradle reference project with JUnit 4, Jupiter, TestNG, Mockito, Spring Boot Test and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      this.targetEvidence.packagedApplication !== false
    )
      throw new Error(
        "Java test-template acceptance requires real release/no-bundle native GUI evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      true,
      "gradle",
      "discover",
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      {
        testTemplateFrameworks: true,
        mockitoSpringTestTemplates: true,
      },
    );
  },
);
Given<StoryWorld>(
  "the project debugger GUI has a real Maven reference project and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error(
        "Project debugger acceptance requires matching native desktop artifact evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      true, "maven", undefined, false, true, false, false, false, false, false,
      { javaRelease: legacyReferenceRelease() },
    );
  },
);
Given<StoryWorld>(
  "the project debugger GUI has a real Gradle reference project and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error(
        "Project debugger acceptance requires matching native desktop artifact evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      true, "gradle", undefined, false, true, false, false, false, false, false,
      { javaRelease: legacyReferenceRelease() },
    );
  },
);
Given<StoryWorld>(
  "the project execution GUI has a real Maven reference project and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error(
        "Project execution acceptance requires matching native desktop artifact evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      true, "maven", undefined, false, false, false, false, false, false, false,
      { javaRelease: legacyReferenceRelease() },
    );
  },
);
Given<StoryWorld>(
  "the project execution GUI has a real Maven reference project with custom output directories and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      this.targetEvidence.packagedApplication !== false
    )
      throw new Error(
        "Custom Maven output acceptance requires real release/no-bundle native GUI evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, "maven", "tests", false, false, true);
  },
);
Given<StoryWorld>(
  "the project execution GUI has a real Gradle reference project with custom output directories and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      this.targetEvidence.packagedApplication !== false
    )
      throw new Error(
        "Custom Gradle output acceptance requires real release/no-bundle native GUI evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, "gradle", "tests", false, false, false, true);
  },
);
Given<StoryWorld>(
  "the project execution GUI has a real Gradle custom test source set and a duplicate Test task with an incomplete runtime classpath, using a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      this.targetEvidence.packagedApplication !== false
    )
      throw new Error(
        "Custom Gradle source-set acceptance requires real release/no-bundle native GUI evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, "gradle", undefined, false, true, false, false, false, false, false, {
      customGradleTestSourceSet: true,
    });
  },
);
Given<StoryWorld>(
  "the project debugger GUI has a real Gradle custom test source set and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      this.targetEvidence.packagedApplication !== false
    )
      throw new Error(
        "Custom Gradle debugger acceptance requires real release/no-bundle native GUI evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, "gradle", undefined, false, true, false, false, false, false, false, {
      customGradleTestSourceSet: true,
    });
  },
);
Given<StoryWorld>(
  "the project execution GUI has a real multi-module Gradle Kotlin DSL project and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      this.targetEvidence.packagedApplication !== false
    )
      throw new Error(
        "Gradle Kotlin DSL acceptance requires real release/no-bundle native GUI evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      true,
      "gradle",
      undefined,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      {
        gradleKotlinDslProject: true,
      },
    );
  },
);
Given<StoryWorld>(
  "the project execution GUI has a real Maven reference project with a workspace wrapper and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      this.targetEvidence.packagedApplication !== false
    )
      throw new Error(
        "Maven wrapper acceptance requires real release/no-bundle native GUI evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, "maven", undefined, false, false, false, false, true);
  },
);
Given<StoryWorld>(
  "the project execution GUI has a real Gradle reference project with a workspace wrapper and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      this.targetEvidence.packagedApplication !== false
    )
      throw new Error(
        "Gradle wrapper acceptance requires real release/no-bundle native GUI evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, "gradle", undefined, false, false, false, false, true);
  },
);
Given<StoryWorld>(
  "the project working-directory GUI has a real {word} reference project and a capable daemon",
  { timeout: 40_000 },
  async function (tool: string) {
    if (tool !== "Maven" && tool !== "Gradle") throw new Error("Choose Maven or Gradle.");
    if (this.targetProfile.driver !== "tauri-webdriver" || this.targetEvidence?.nativeGui !== true ||
        this.targetEvidence.e2e !== true || !matchesNativeArtifactEvidence(this.targetEvidence))
      throw new Error("Working-directory qualification requires matching native desktop artifact evidence.");
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, tool === "Maven" ? "maven" : "gradle", undefined, false, false, false, false, false, false, false, { applicationWorkingDirectory: true });
  },
);
function session(world: StoryWorld) {
  const value = sessions.get(world);
  if (!value) throw new Error("native Java project context scenario not prepared");
  return value;
}
Given<StoryWorld>(
  "the project test GUI has a real {word} reference project for {word} and a capable daemon",
  { timeout: 40_000 },
  async function (tool: string, workflow: string) {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error(
        "Project test acceptance requires matching native desktop artifact evidence",
      );
    if (tool !== "maven" && tool !== "gradle") throw new Error(`Unsupported test tool: ${tool}`);
    if (
      workflow !== "discover" &&
      workflow !== "discovery" &&
      workflow !== "coverage" &&
      workflow !== "rerun"
    )
      throw new Error(`Unsupported test workflow: ${workflow}`);
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, tool, workflow === "discovery" ? "discover" : workflow);
  },
);
Given<StoryWorld>(
  "the project test GUI has a real {word} project at the workspace root for coverage",
  { timeout: 40_000 },
  async function (tool: string) {
    if (!matchesNativeArtifactEvidence(this.targetEvidence))
      throw new Error("Workspace-root coverage requires a native desktop artifact");
    if (tool !== "maven" && tool !== "gradle") throw new Error(`Unsupported test tool: ${tool}`);
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, tool, "coverage", false, false, false, false, false, false, false, {
      workspaceRootProject: "basic",
    });
  },
);
When<StoryWorld>(
  "the person synchronizes the workspace-root project and runs tests with coverage",
  { timeout: 120_000 },
  async function () {
    const value = session(this);
    try { await value.runWorkspaceRootCoverage(); }
    catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Open measured source reveals the root project's covered Java code and a disk reload retires its coverage links",
  { timeout: 45_000 },
  async function () {
    const value = session(this);
    try { await value.assertWorkspaceRootCoverageSource(); }
    catch (error) { await value.captureFailure(error); throw error; }
  },
);
Given<StoryWorld>(
  "the native GUI has a real {word} project for selected test debugging",
  { timeout: 40_000 },
  async function (tool: string) {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    ) throw new Error("Selected test debugging requires the native GUI artifact declared by the runner");
    if (tool !== "maven" && tool !== "gradle") throw new Error(`Unsupported test tool: ${tool}`);
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, tool, "tests", false, false, false, false, false, false, false, {
      selectedTestDebugFixture: true,
      javaRelease: process.env.IDE_JAVA_REFERENCE_RELEASE === "27" ? 27 : legacyReferenceRelease(),
    });
  },
);
Given<StoryWorld>(
  "the native GUI has a real {word} project for failed test debugging from {word}",
  { timeout: 40_000 },
  async function (tool: string, origin: string) {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    ) throw new Error("Failed-test debugging requires the native GUI artifact declared by the runner");
    if (tool !== "maven" && tool !== "gradle") throw new Error(`Unsupported test tool: ${tool}`);
    if (origin !== "test" && origin !== "debug-test") throw new Error(`Unsupported test origin: ${origin}`);
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, tool, "tests", false, false, false, false, false, false, false, {
      selectedTestDebugFixture: true,
      failedTestDebugFixture: true,
      failedTestDebugOrigin: origin,
      javaRelease: process.env.IDE_JAVA_REFERENCE_RELEASE === "27" ? 27 : legacyReferenceRelease(),
    });
  },
);
Given<StoryWorld>(
  "the native GUI has a real {word} project for {word} failed test debugging",
  { timeout: 40_000 },
  async function (tool: string, framework: string) {
    if (this.targetProfile.driver !== "tauri-webdriver" || this.targetEvidence?.nativeGui !== true || this.targetEvidence.e2e !== true || !matchesNativeArtifactEvidence(this.targetEvidence)) throw new Error("Framework test debugging requires the native GUI artifact declared by the runner");
    if (tool !== "maven" && tool !== "gradle") throw new Error(`Unsupported test tool: ${tool}`);
    if (framework !== "jupiter" && framework !== "testng") throw new Error(`Unsupported test framework: ${framework}`);
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, tool, "tests", false, false, false, false, false, false, false, { selectedTestDebugFixture: true, failedTestDebugFixture: true, failedTestDebugOrigin: "test", failedTestDebugFramework: framework });
  },
);
Given<StoryWorld>(
  "the native GUI has a real Gradle Jupiter project with an inherited default test method",
  { timeout: 40_000 },
  async function () {
    if (this.targetProfile.driver !== "tauri-webdriver" || this.targetEvidence?.nativeGui !== true || this.targetEvidence.e2e !== true || !matchesNativeArtifactEvidence(this.targetEvidence)) throw new Error("Default test method navigation requires the native GUI artifact declared by the runner");
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, "gradle", "tests", false, false, false, false, false, false, false, {
      selectedTestDebugFixture: true, failedTestDebugFixture: true, failedTestDebugOrigin: "test",
      failedTestDebugFramework: "jupiter", inheritedDefaultTestMethod: true,
    });
  },
);
Given<StoryWorld>(
  /^the native GUI has a Maven (reactor with app and library Failsafe integration-test source roots|reactor whose app integration tests are declared in a profile|Failsafe reactor whose app selects a Java 8 test JVM)$/u,
  { timeout: 40_000 },
  async function (fixture: string) {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error(
        "Maven Failsafe context acceptance requires the native GUI artifact declared by the runner",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    const legacyApp = fixture === "Failsafe reactor whose app selects a Java 8 test JVM";
    if (legacyApp && !process.env.IDE_TEST_JAVA8_HOME) throw new Error("Set IDE_TEST_JAVA8_HOME to a full Java 8 JDK.");
    await value.prepare(true, "maven", "tests", false, false, false, false, false, false, false, {
      customMavenIntegrationTestSourceSet: true,
      mavenFailsafeJava8Fixture: legacyApp,
      mavenFailsafeProfile: fixture === "reactor whose app integration tests are declared in a profile",
      javaRelease: !legacyApp && process.env.IDE_JAVA_REFERENCE_RELEASE === "27" ? 27 : undefined,
    });
  },
);
Given<StoryWorld>(
  "the project test GUI has a real {word} reference project for Jupiter execution and a capable daemon",
  { timeout: 40_000 },
  async function (tool: string) {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error(
        "JUnit Jupiter project-test acceptance requires matching native desktop artifact evidence",
      );
    if (tool !== "maven" && tool !== "gradle") throw new Error(`Unsupported test tool: ${tool}`);
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, tool, "tests", false, false, false, false, false, false, false, {
      junitJupiterProjectTests: true,
    });
  },
);
Given<StoryWorld>(
  "the project test GUI has a real {word} reference project for TestNG execution and a capable daemon",
  { timeout: 40_000 },
  async function (tool: string) {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error(
        "TestNG project-test acceptance requires matching native desktop artifact evidence",
      );
    if (tool !== "maven" && tool !== "gradle") throw new Error(`Unsupported test tool: ${tool}`);
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, tool, "tests", false, false, false, false, false, false, false, {
      testNgProjectTests: true,
    });
  },
);
Given<StoryWorld>(
  "the project test GUI has a real {word} reference project for mixed JUnit execution and a capable daemon",
  { timeout: 40_000 },
  async function (tool: string) {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error(
        "Mixed JUnit engine acceptance requires matching native desktop artifact evidence",
      );
    if (tool !== "maven" && tool !== "gradle") throw new Error(`Unsupported test tool: ${tool}`);
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, tool, "tests", false, false, false, false, false, false, false, {
      mixedJunitProjectTests: true,
    });
  },
);
Given<StoryWorld>(
  "the project test GUI has a real Gradle custom test source set for coverage and a duplicate Test task with an incomplete runtime classpath, using a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error(
        "Custom Gradle coverage acceptance requires matching native desktop artifact evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      true,
      "gradle",
      "coverage",
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      { customGradleTestSourceSet: true },
    );
  },
);
Given<StoryWorld>(
  /^the project test GUI has a real multi-module Gradle Kotlin DSL project for (coverage|build script navigation|build script errors) and a capable daemon$/,
  { timeout: 40_000 },
  async function (workflow: "coverage" | "build script navigation" | "build script errors") {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error(
        "Multi-module Gradle acceptance requires matching native desktop artifact evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      true,
      "gradle",
      workflow === "coverage" ? "coverage" : undefined,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      { gradleKotlinDslProject: true, gradleKotlinBuildScriptNavigation: workflow === "build script navigation" },
    );
  },
);
Given<StoryWorld>(
  "the project execution GUI has a real Gradle reference project and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error(
        "Project execution acceptance requires matching native desktop artifact evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      true, "gradle", undefined, false, false, false, false, false, false, false,
      { javaRelease: legacyReferenceRelease() },
    );
  },
);
Given<StoryWorld>(
  /^the Java Run GUI has a mixed Java and Kotlin (Gradle|Maven) module(?: \((single module|Kotlin in a library)\))? and a capable daemon(?: for Kotlin (field import|import|format|quick fix|project import|binary method import|move|mixed move|safe delete|extract variable|inline variable|inline method|extract method|managed extract method|managed inline method|managed inline method with a callable reference|reorder parameters|reorder constructor parameters|edit constructor parameters|edit member parameters|edit extension parameters|edit suspend parameters|edit @JvmName parameters|add parameter|remove parameter|change parameter type) review| for Kotlin (implementation search|(?:(?:TEST|sealed) )?draft implementation search|(?:(?:TEST|sealed) )?draft type hierarchy|type hierarchy|call hierarchy|(?:TEST )?draft call hierarchy|upstream Java definition(?: from draft)?|(?:direct|transitive) upstream Java definition from draft|standalone script analysis|standalone script formatting|Gradle script syntax|standalone script assistance|standalone script usages|standalone script call hierarchy|standalone script type navigation|standalone script type declarations|extension navigation|suspend navigation|expression type definition|JDK expression type definition|upstream expression type definition|Java expression type definition|upstream Java expression type definition|TEST Java draft type definition|Java method usages|Java method definition|Java @JvmName (?:definition|usages)(?: from draft)?|Java @JvmStatic (?:definition(?: from draft)?|usages)|(?:TEST )?private (?:extension|suspend|@JvmName) function rename|public JVM rename(?: with reciprocal calls)?|public JVM (?:(?:member|extension|named|constructor|suspend(?: member)?) )?parameter rename|public JVM function rename across modules|public JVM (?:member|extension|fixed-name|suspend(?: member)?) function rename|public JVM suspend (?:String|Int) extension rename|public JVM property rename(?: across modules)?|public JVM type rename(?: with constructor argument| with imports| with alias| across modules)?|(?:transitive )?upstream Kotlin saved draft definition|downstream Kotlin draft type usages|source debugger|source stepping|source hotswap|library debugger|included library debugger|transitive library debugger|included library coverage|transitive library coverage|TEST debugger|TEST report source|TEST Jupiter(?: ValueSource(?: Failsafe (?:report source|rerun|coverage)| (?:Gradle|Surefire) coverage| (?:report source|rerun))| report source)|TEST mixed report source|TEST Java calls Kotlin|TEST Java Kotlin cycle|TEST local Java navigation|TEST reciprocal missing import|TEST reciprocal signature help|test source set|test usages|usages from TEST|TEST draft assistance|saved object alias navigation|TEST missing import|TEST structural navigation|TEST rename|TEST lexical rename|(?:TEST )?(?:property rename(?: extensions)?|(?:compound )?primary property rename|standard lazy property rename|member function rename|member parameter rename|extension parameter rename|constructor parameter rename|suspend and @JvmName parameter rename)|TEST safe delete|TEST organize imports|TEST format|TEST extract variable|TEST inline variable|TEST extract method|TEST inline method|TEST inline method with a callable reference|TEST reorder parameters|TEST add parameter|TEST remove parameter|TEST change parameter type|draft diagnostics|TEST draft diagnostics|TEST draft outline|TEST parameter hints|(?:TEST )?draft companion usage search|draft @JvmStatic companion usage search|(?:TEST )?draft (?:(?:member|(?:value class )?type|property|(?:aliased )?delegated property|member property|constructor property|mutable property|mutable constructor property|(?:delegated )?read-write property|read-write constructor property|(?:delegated )?read-write top-level property) )?usage search|multi-file draft|TEST multi-file draft|@JvmStatic companion draft definition|(?:member|companion|(?:value class )?type|property|(?:aliased )?delegated property|member property|constructor property|mutable property|mutable constructor property|(?:delegated )?read-write property|read-write constructor property|mutable top-level property|(?:delegated )?read-write top-level property) draft definition|TEST (?:member|companion|type|property|member property|constructor property|mutable property|mutable constructor property|(?:delegated )?read-write property|read-write constructor property|mutable top-level property|(?:delegated )?read-write top-level property) draft definition|(?:TEST )?Java definition from draft))?$/,
  { timeout: 40_000 },
  async function (buildTool: "Gradle" | "Maven", layout: string | undefined, kotlinFileReview: "import" | "format" | "field import" | "quick fix" | "project import" | "binary method import" | "move" | "mixed move" | "safe delete" | "extract variable" | "inline variable" | "inline method" | "extract method" | "managed extract method" | "managed inline method" | "managed inline method with a callable reference" | "reorder parameters" | "reorder constructor parameters" | "edit constructor parameters" | "edit member parameters" | "edit extension parameters" | "edit suspend parameters" | "edit @JvmName parameters" | "add parameter" | "remove parameter" | "change parameter type" | undefined, kotlinNavigation: "implementation search" | "draft implementation search" | "sealed draft implementation search" | "TEST draft implementation search" | "draft type hierarchy" | "sealed draft type hierarchy" | "TEST draft type hierarchy" | "type hierarchy" | "call hierarchy" | "draft call hierarchy" | "TEST draft call hierarchy" | "upstream Java definition" | "upstream Java definition from draft" | "direct upstream Java definition from draft" | "transitive upstream Java definition from draft" | "standalone script analysis" | "standalone script formatting" | "Gradle script syntax" | "standalone script assistance" | "standalone script usages" | "standalone script call hierarchy" | "standalone script type navigation" | "standalone script type declarations" | "extension navigation" | "suspend navigation" | "expression type definition" | "JDK expression type definition" | "upstream expression type definition" | "Java expression type definition" | "upstream Java expression type definition" | "TEST Java draft type definition" | "Java method usages" | "Java method definition" | "Java @JvmName definition" | "Java @JvmName usages" | "Java @JvmName definition from draft" | "Java @JvmName usages from draft" | "Java @JvmStatic definition" | "Java @JvmStatic definition from draft" | "Java @JvmStatic usages" | "private extension function rename" | "TEST private extension function rename" | "private suspend function rename" | "TEST private suspend function rename" | "private @JvmName function rename" | "TEST private @JvmName function rename" | "public JVM rename" | "public JVM rename with reciprocal calls" | "public JVM function rename across modules" | "public JVM member function rename" | "public JVM parameter rename" | "public JVM member parameter rename" | "public JVM extension parameter rename" | "public JVM named parameter rename" | "public JVM constructor parameter rename" | "public JVM suspend parameter rename" | "public JVM suspend member parameter rename" | "public JVM extension function rename" | "public JVM fixed-name function rename" | "public JVM suspend function rename" | "public JVM suspend member function rename" | "public JVM suspend String extension rename" | "public JVM suspend Int extension rename" | "public JVM property rename" | "public JVM property rename across modules" | "public JVM type rename" | "public JVM type rename with constructor argument" | "public JVM type rename with imports" | "public JVM type rename with alias" | "public JVM type rename across modules" | "upstream Kotlin saved draft definition" | "transitive upstream Kotlin saved draft definition" | "downstream Kotlin draft type usages" | "source debugger" | "source stepping" | "source hotswap" | "library debugger" | "included library debugger" | "transitive library debugger" | "included library coverage" | "transitive library coverage" | "TEST debugger" | "TEST report source" | "TEST Jupiter report source" | "TEST Jupiter ValueSource report source" | "TEST Jupiter ValueSource Failsafe report source" | "TEST Jupiter ValueSource rerun" | "TEST Jupiter ValueSource Failsafe rerun" | "TEST mixed report source" | "TEST Java calls Kotlin" | "TEST Java Kotlin cycle" | "TEST local Java navigation" | "TEST reciprocal missing import" | "TEST reciprocal signature help" | "test source set" | "test usages" | "usages from TEST" | "TEST draft assistance" | "saved object alias navigation" | "TEST missing import" | "TEST structural navigation" | "TEST rename" | "TEST lexical rename" | "property rename" | "TEST property rename" | "property rename extensions" | "TEST property rename extensions" | "primary property rename" | "TEST primary property rename" | "compound primary property rename" | "TEST compound primary property rename" | "standard lazy property rename" | "TEST standard lazy property rename" | "member function rename" | "TEST member function rename" | "member parameter rename" | "TEST member parameter rename" | "extension parameter rename" | "TEST extension parameter rename" | "constructor parameter rename" | "TEST constructor parameter rename" | "suspend and @JvmName parameter rename" | "TEST suspend and @JvmName parameter rename" | "TEST safe delete" | "TEST organize imports" | "TEST format" | "TEST extract variable" | "TEST inline variable" | "TEST extract method" | "TEST inline method" | "TEST inline method with a callable reference" | "TEST reorder parameters" | "TEST add parameter" | "TEST remove parameter" | "TEST change parameter type" | "draft diagnostics" | "TEST draft diagnostics" | "TEST draft outline" | "TEST parameter hints" | "draft usage search" | "TEST draft usage search" | "draft member usage search" | "TEST draft member usage search" | "draft companion usage search" | "draft @JvmStatic companion usage search" | "TEST draft companion usage search" | "draft type usage search" | "draft value class type usage search" | "TEST draft type usage search" | "draft property usage search" | "draft delegated property usage search" | "TEST draft property usage search" | "draft member property usage search" | "TEST draft member property usage search" | "draft constructor property usage search" | "TEST draft constructor property usage search" | "draft mutable property usage search" | "TEST draft mutable property usage search" | "draft mutable constructor property usage search" | "TEST draft mutable constructor property usage search" | "draft read-write property usage search" | "draft delegated read-write property usage search" | "TEST draft read-write property usage search" | "draft read-write constructor property usage search" | "draft read-write top-level property usage search" | "draft delegated read-write top-level property usage search" | "TEST draft read-write constructor property usage search" | "TEST draft read-write top-level property usage search" | "multi-file draft" | "TEST multi-file draft" | "member draft definition" | "TEST member draft definition" | "companion draft definition" | "@JvmStatic companion draft definition" | "TEST companion draft definition" | "type draft definition" | "value class type draft definition" | "TEST type draft definition" | "property draft definition" | "delegated property draft definition" | "aliased delegated property draft definition" | "TEST property draft definition" | "member property draft definition" | "TEST member property draft definition" | "constructor property draft definition" | "TEST constructor property draft definition" | "mutable property draft definition" | "TEST mutable property draft definition" | "mutable constructor property draft definition" | "mutable top-level property draft definition" | "TEST mutable constructor property draft definition" | "TEST mutable top-level property draft definition" | "read-write property draft definition" | "delegated read-write property draft definition" | "TEST read-write property draft definition" | "read-write constructor property draft definition" | "read-write top-level property draft definition" | "delegated read-write top-level property draft definition" | "TEST read-write constructor property draft definition" | "TEST read-write top-level property draft definition" | "Java definition from draft" | "TEST Java definition from draft" | undefined) {
    if (this.targetProfile.driver !== "tauri-webdriver" || !matchesNativeArtifactEvidence(this.targetEvidence))
      throw new Error("Mixed Java and Kotlin acceptance requires the declared native GUI artifact.");
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, buildTool === "Gradle" ? "gradle" : "maven", undefined, false, false, false, false, false, false, false,
      { mixedJvmProject: layout === "Kotlin in a library" ? "cross-module" : true, kotlinFileReview, kotlinNavigation });
  },
);
Given<StoryWorld>(
  /^the Java Run GUI has a mixed Java and Kotlin (Gradle|Maven) project with generated data class members in (MAIN|TEST|TEST to MAIN)$/,
  { timeout: 40_000 },
  async function (buildTool: "Gradle" | "Maven", scope: "MAIN" | "TEST" | "TEST to MAIN") {
    if (this.targetProfile.driver !== "tauri-webdriver" || !matchesNativeArtifactEvidence(this.targetEvidence))
      throw new Error("Generated data class navigation requires the declared native GUI artifact.");
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, buildTool === "Gradle" ? "gradle" : "maven", undefined, false, false, false, false, false, false, false, {
      mixedJvmProject: buildTool === "Gradle" ? "cross-module" : true,
      generatedDataMembers: scope,
      kotlinNavigation: scope !== "MAIN" ? "test source set" : undefined,
    });
  },
);
Given<StoryWorld>(
  /^the Java Run GUI has a mixed Java and Kotlin (Gradle|Maven) project with a generated copy and an explicit overload in (MAIN|TEST)$/,
  { timeout: 40_000 },
  async function (buildTool: "Gradle" | "Maven", scope: "MAIN" | "TEST") {
    if (this.targetProfile.driver !== "tauri-webdriver" || !matchesNativeArtifactEvidence(this.targetEvidence))
      throw new Error("Generated copy usage navigation requires the declared native GUI artifact.");
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, buildTool === "Gradle" ? "gradle" : "maven", undefined, false, false, false, false, false, false, false, {
      mixedJvmProject: buildTool === "Gradle" ? "cross-module" : true,
      generatedDataMembers: scope,
      dataClassCopyArgumentReferences: true,
      kotlinNavigation: scope === "TEST" ? "test source set" : undefined,
    });
  },
);
Given<StoryWorld>(
  /^the Java Run GUI has a mixed Java and Kotlin (Gradle|Maven) module with ValueSource and CsvSource tests$/,
  { timeout: 40_000 },
  async function (buildTool: "Gradle" | "Maven") {
    if (this.targetProfile.driver !== "tauri-webdriver" || !matchesNativeArtifactEvidence(this.targetEvidence))
      throw new Error("Parameterized test discovery requires the declared native GUI artifact.");
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, buildTool === "Gradle" ? "gradle" : "maven", undefined, false, false, false, false, false, false, false,
      { mixedJvmProject: true, kotlinNavigation: "TEST Jupiter ValueSource report source", parameterizedDiscovery: true });
  },
);
Given<StoryWorld>(
  /^the Java Run GUI has a mixed (Maven|Gradle) module with Kotlin type aliases$/,
  { timeout: 40_000 },
  async function (buildTool: "Maven" | "Gradle") {
    if (this.targetProfile.driver !== "tauri-webdriver" || !matchesNativeArtifactEvidence(this.targetEvidence)) {
      throw new Error("Kotlin type alias acceptance requires the declared native GUI artifact.");
    }
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      true, buildTool === "Gradle" ? "gradle" : "maven", undefined, false, false, false, false, false, false, false,
      { mixedJvmProject: true, kotlinNavigation: "public JVM suspend String extension rename", typeAliasNavigation: true },
    );
  },
);
Given<StoryWorld>(
  "the application module has a Kotlin compiler-location fixture",
  async function () {
    await session(this).addKotlinCompilerLocationFixture();
  },
);
Then<StoryWorld>(
  /^Java Run opens the reported Gradle Kotlin script error in (app\/build\.gradle\.kts|settings\.gradle\.kts)$/,
  { timeout: 360_000 },
  async function (script: "app/build.gradle.kts" | "settings.gradle.kts") {
    const value = session(this);
    try {
      await value.navigateGradleKotlinScriptError(script);
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Java Run opens the reported Kotlin line and preserves the repair draft",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try {
      await value.navigateKotlinCompilerLocation();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Given<StoryWorld>(
  "the application module contains a top-level Kotlin main with a custom JVM facade",
  async function () {
    await session(this).addKotlinMainFixture();
  },
);
Given<StoryWorld>(
  "the application has a custom Kotlin facade and another launcher in the same module",
  async function () { await session(this).addKotlinMainFixture(true); },
);
Given<StoryWorld>(
  "the application has a custom Kotlin facade after 100 other launchers in the module catalogue",
  async function () { await session(this).addKotlinMainFixture(false, 100); },
);
Given<StoryWorld>(
  "the isolated RefactorKit distribution is in the standard user installation",
  async function () {
    await session(this).useStandardRefactorKitInstallation();
  },
);
Given<StoryWorld>(
  /^the project execution GUI has a real Gradle composite with an app directory outside the included build root( and another :app project)? and a capable daemon$/,
  { timeout: 40_000 },
  async function (secondApp: string | undefined) {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error(
        "Gradle composite acceptance requires the native GUI artifact declared by the runner",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      true,
      "gradle",
      "discover",
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      { gradleCompositeProject: secondApp ? "same-path-app" : true },
    );
  },
);
Given<StoryWorld>(
  "the project context GUI has a real Maven Java 26 reference project and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      this.targetEvidence.packagedApplication !== false
    )
      throw new Error(
        "Unsupported Java project-context refusal acceptance requires real release/no-bundle native GUI evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      false,
      "maven",
      undefined,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      {
        mavenUnsupportedRelease: 26,
      },
    );
  },
);
Given<StoryWorld>(
  "the project context GUI has a real Maven Java 27 reference project and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      this.targetEvidence.packagedApplication !== false
    )
      throw new Error(
        "Unsupported Java project-context refusal acceptance requires real release/no-bundle native GUI evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      false,
      "maven",
      undefined,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      { mavenUnsupportedRelease: 27 },
    );
  },
);
Given<StoryWorld>(
  "the Java 26 project-context GUI has a real Maven project and the upgraded daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error(
        "Java 26 context acceptance requires native GUI evidence matching the runner artifact",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      false,
      "maven",
      undefined,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      {
        javaRelease: 26,
      },
    );
  },
);
Given<StoryWorld>(
  "the Java 26 project-context GUI has a real Gradle project and the upgraded daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error(
        "Java 26 context acceptance requires native GUI evidence matching the runner artifact",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      false,
      "gradle",
      undefined,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      {
        javaRelease: 26,
      },
    );
  },
);
Given<StoryWorld>(
  /^the Java 27 project-context GUI has a real Maven (project|execution project) and the (isolated candidate daemon|standard user installation)$/,
  { timeout: 40_000 },
  async function (project: string, installation: string) {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error(
        "Java 27 context acceptance requires native GUI evidence matching the runner artifact",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      false,
      "maven",
      undefined,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      {
        javaRelease: 27,
        java27JdtlsDefinition: true,
        java27MavenExecution: project === "execution project",
      },
    );
    if (installation === "standard user installation")
      await value.useStandardRefactorKitInstallation();
  },
);
Given<StoryWorld>(
  "the Java 27 project-context GUI has a real Gradle project and the isolated candidate daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error(
        "Java 27 context acceptance requires native GUI evidence matching the runner artifact",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(true, "gradle", "tests", false, false, false, false, false, false, false, {
      javaRelease: 27,
      java27JdtlsDefinition: true,
    });
  },
);
Given<StoryWorld>(
  "the project context GUI has real Maven and Gradle reference projects and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      this.targetEvidence.packagedApplication !== false
    )
      throw new Error(
        "Project context acceptance requires real release/no-bundle native GUI evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare();
  },
);
Given<StoryWorld>(
  "the project context GUI has a real Gradle JPMS project and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      this.targetEvidence.packagedApplication !== false
    )
      throw new Error(
        "Gradle JPMS context acceptance requires real release/no-bundle native GUI evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      false,
      "gradle",
      undefined,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      { gradleJpmsProject: true },
    );
  },
);
Given<StoryWorld>(
  "the project context GUI has a real Gradle JPMS v5 project and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      this.targetEvidence.packagedApplication !== false
    )
      throw new Error(
        "Gradle JPMS v5 context acceptance requires real release/no-bundle native GUI evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      false,
      "gradle",
      undefined,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      { gradleJpmsV5Project: true },
    );
  },
);
Given<StoryWorld>(
  "the project context GUI has a real Maven JPMS v5 project and a capable daemon",
  { timeout: 180_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      this.targetEvidence.packagedApplication !== false
    )
      throw new Error(
        "Maven JPMS v5 context acceptance requires real release/no-bundle native GUI evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    await value.prepare(
      false,
      "maven",
      undefined,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      { mavenJpmsV5Project: true },
    );
  },
);
Given<StoryWorld>(
  "the project context GUI has a real Gradle preview project and a capable daemon",
  { timeout: 40_000 },
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      this.targetEvidence.e2e !== true ||
      this.targetEvidence.packagedApplication !== false
    )
      throw new Error(
        "Gradle preview acceptance requires real release/no-bundle native GUI evidence",
      );
    const value = new NativeJavaProjectContextSession();
    sessions.set(this, value);
    const configuredRelease = Number(process.env.IDE_JAVA_CONTEXT_GRADLE_PREVIEW_RELEASE ?? "21");
    if (configuredRelease !== 21 && configuredRelease !== 25 && configuredRelease !== 27)
      throw new Error("IDE_JAVA_CONTEXT_GRADLE_PREVIEW_RELEASE must be 21, 25 or 27");
    await value.prepare(
      false,
      "gradle",
      undefined,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      { gradlePreviewProject: true, gradlePreviewRelease: configuredRelease },
    );
  },
);
const actions: readonly [string, (value: NativeJavaProjectContextSession) => Promise<void>][] = [
  [
    "the person verifies Java 26 rename refusal without processor output and explicitly builds the synchronized application",
    (s) => s.buildJava26RefactoringInputs(),
  ],
  [
    "the person applies and undoes the Java 26 cursor rename then applies and rolls back the saved-source class rename",
    (s) => s.applyRollbackJava26ClassRename(),
  ],
  [
    "the person opens the Java Project panel for the Maven project",
    (s) => s.launchForProjectContext(),
  ],
  [
    "the person opens the Java Project panel for the Gradle project",
    (s) => s.launchForProjectContext(),
  ],
  [
    "the person synchronizes the supported Java 26 Maven project context",
    (s) => s.synchronizeJava26ProjectContext(),
  ],
  [
    "the person explicitly evaluates the Java 26 Gradle project context offline",
    (s) => s.synchronizeJava26ProjectContext(),
  ],
  [
    "the person synchronizes the supported Java 27 Maven project context",
    (s) => s.synchronizeJava27ProjectContext(),
  ],

  ["the person builds, runs, tests and debugs the synchronized Java 27 Maven application", (s) => s.qualifyJava27MavenExecution()],  [
    "the person starts Eclipse JDT LS on the qualified JDK 25 runtime for Java 27 and navigates the inherited Maven call",
    (s) => s.navigateJava27DefinitionWithJdtLs(),
  ],
  [
    "the person requests Shift F12 on the Java 27 inherited call",
    (s) => s.navigateJava27ReferencesWithJdtLs(),
  ],
  [
    "the person Control-clicks the Java 27 inherited Maven call",
    (s) => s.ctrlClickJava27MavenDefinition(),
  ],

  ["the editor and Java Intelligence open the Java 27 receiver type and the panel retires results when the cursor moves", (s) => s.assertJava27JdtlsTypeDefinition()],  [
    "the person closes the Java 27 declaration tab before inspecting references",
    (s) => s.closeJava27ReferenceDeclarationTab(),
  ],
  [
    "the person resynchronizes Maven after language-server import and repeats F12",
    (s) => s.refreshJava27MavenContextAfterLanguageImport(),
  ],
  [
    "the person starts Eclipse JDT LS on the qualified JDK 25 runtime for Java 27 and navigates the inherited Gradle call",
    (s) => s.navigateJava27DefinitionWithJdtLs(),
  ],
  [
    "the person reevaluates Gradle after language-server import and repeats F12",
    (s) => s.refreshJava27GradleContextAfterLanguageImport(),
  ],
  [
    "the person explicitly evaluates the Java 27 Gradle project context offline",
    (s) => s.synchronizeJava27ProjectContext(),
  ],
  [
    "the person reevaluates the Java 27 Gradle context after Build",
    (s) => s.refreshJava27GradleProjectContextAfterExecution(),
  ],
  [
    "the person reevaluates the Java 27 Gradle context after Run",
    (s) => s.refreshJava27GradleProjectContextAfterExecution(),
  ],
  [
    "the person opens the Java Project panel for the Java 26 Maven project",
    (s) => s.launchForProjectContext(),
  ],
  [
    "the person opens the Java Project panel for the Java 27 Maven project",
    (s) => s.launchForProjectContext(),
  ],
  [
    "the person synchronizes the Java 26 Maven project context",
    (s) => s.synchronizeUnsupportedReleaseMavenExpectingRefusal(26),
  ],
  [
    "the person synchronizes the Java 27 Maven project context",
    (s) => s.synchronizeUnsupportedReleaseMavenExpectingRefusal(27),
  ],
  [
    "the IDE shows the provider refusal, claims no available context, preserves Maven inputs and creates no build output",
    (s) => s.assertUnsupportedReleaseMavenContextRefusedWithoutBuildOutput(26),
  ],
  [
    "the IDE shows the provider refusal for Java 27, claims no available context, preserves Maven inputs and creates no build output",
    (s) => s.assertUnsupportedReleaseMavenContextRefusedWithoutBuildOutput(27),
  ],
  [
    "the person opens the Java Project panel for the Gradle preview project",
    (s) => s.launchForProjectContext(),
  ],
  [
    "the person prepares JDT LS Gradle import and opens the preview source",
    (s) => s.prepareGradlePreviewImport(),
  ],
  [
    "the person explicitly evaluates and builds the Gradle preview project",
    (s) => s.evaluateGradle(true),
  ],
  ["the person closes the Gradle preview project IDE", (s) => s.close()],
  [
    "the person opens the Java Project panel for the Gradle JPMS project",
    (s) => s.launchForProjectContext(),
  ],
  [
    "the person opens the Java Project panel for the Maven JPMS project",
    (s) => s.launchForProjectContext(),
  ],
  [
    "the person synchronizes the Maven JPMS project with its selected JDK",
    (s) => s.synchronizeMaven(),
  ],
  [
    "the person runs the synchronized Maven JPMS v5 project as a named module",
    (s) => s.runMavenJpmsV5NamedModule(),
  ],
  [
    "the person starts JDI for the Maven JPMS v5 named module",
    (s) => s.startMavenJpmsV5NamedModuleDebug(),
  ],
  [
    "the person continues the Maven JPMS v5 debuggee",
    (s) => s.continueSynchronizedModuleDebugging(),
  ],
  [
    "the person runs the synchronized Gradle JPMS v5 project as a named module",
    (s) => s.runGradleJpmsV5NamedModule(),
  ],
  [
    "the person starts JDI for the Gradle JPMS v5 named module",
    (s) => s.startGradleJpmsV5NamedModuleDebug(),
  ],
  [
    "the person continues the Gradle JPMS v5 debuggee",
    (s) => s.continueSynchronizedModuleDebugging(),
  ],
  [
    "the person saves the edited Java source before Gradle project synchronization when needed",
    (s) => s.saveExecutionDraftBeforeGradleSyncWhenNeeded(),
  ],
  ["the person requests Rebuild for the included Gradle app through the command palette", (s) => s.rebuildGradleCompositeModule()],
  ["composite Rebuild removes the old output, recompiles the app and preserves the library", (s) => s.assertGradleCompositeRebuild()],
  [
    "the person cleans and rebuilds the included Gradle app through the command palette",
    (s) => s.cleanAndRebuildGradleCompositeModule(),
  ],
  [
    "composite Clean targets the external app directory and preserves library outputs and project inputs",
    (s) => s.assertGradleCompositeCleanAndRebuild(),
  ],
  [
    "the person cleans and rebuilds the synchronized application module without running it",
    (s) => s.cleanAndRebuildSynchronizedModule(),
  ],
  [
    "the selected module regenerates compiled and processor outputs without changing project inputs",
    (s) => s.assertSynchronizedCleanAndRebuild(),
  ],
  [
    "the person synchronizes the selected execution project with its full JDK",
    (s) => s.synchronizeExecutionProject(),
  ],
  [
    "the person restores the failed test debug source through native text input and closes the IDE",
    (s) => s.restoreFailedTestDebugSourceAndClose(),
  ],
  [
    "the person reviews the runner selections then repairs and debugs them",
    (s) => s.debugFailedTestsAfterRepair(),
  ],
  [
    "the person debugs a failing test class then repairs and debugs only its failed methods",
    (s) => s.debugFailedTestsAfterRepair(),
  ],
  [
    "the person debugs the selected test then reruns it and stops the test JVM",
    (s) => s.debugSelectedTestRerunAndStop(),
  ],
  [
    "the person discovers tests from the synchronized application module",
    (s) => s.startSynchronizedProjectTests(),
  ],
  [
    "the person discovers tests from Commands for the synchronized application module",
    (s) => s.startSynchronizedProjectTests("commands"),
  ],
  [
    "the person runs tests from Commands for the synchronized application module",
    (s) => s.startSynchronizedProjectTests("commands"),
  ],
  [
    "the person opens the Gradle library source before running coverage",
    (s) => s.openGradleLibrarySourceForCoverage(),
  ],
  [
    "the person runs coverage from Commands for the synchronized application module",
    (s) => s.startSynchronizedProjectTests("commands"),
  ],
  [
    "the person runs coverage for the synchronized application module",
    (s) => s.startSynchronizedProjectTests(),
  ],
  [
    "the person opens the Gradle library source before composite coverage",
    (s) => s.openGradleLibrarySourceForCoverage(),
  ],
  [
    "the person runs coverage for the synchronized included application module",
    (s) => s.startSynchronizedProjectCoverage(),
  ],
  [
    "composite coverage includes covered application and included-library code and opens the dependency source",
    (s) => s.assertCompositeCoverage(),
  ],
  [
    "the person synchronizes and explicitly evaluates the Gradle composite again after coverage",
    (s) => s.refreshGradleContextAfterCompositeExecution(),
  ],
  [
    "the person runs tests for the synchronized application module",
    (s) => s.startSynchronizedProjectTests(),
  ],
  [
    "the person builds the synchronized Gradle integrationTest source set from Java Run",
    (s) => s.startCustomGradleIntegrationBuild(),
  ],
  [
    "the person refreshes the selected Gradle project context after the custom source set is compiled",
    (s) => s.refreshGradleContextAfterCustomSourceExecution(),
  ],
  [
    "the person runs the application from the synchronized Gradle integrationTest source set",
    (s) => s.startCustomGradleIntegrationApplication(),
  ],
  [
    "the person discovers tests from the synchronized Gradle integrationTest source set",
    (s) => s.startCustomGradleIntegrationDiscovery(),
  ],
  [
    "the person runs tests for the synchronized Gradle integrationTest source set from Java Run",
    (s) => s.startCustomGradleIntegrationTests(),
  ],
  [
    "the person runs coverage from the synchronized Gradle integrationTest source set",
    (s) => s.startCustomGradleIntegrationCoverage(),
  ],
  [
    "the multi-module Gradle coverage includes covered application and library code and opens the dependency source",
    (s) => s.assertMultiModuleCoverage(),
  ],
  [
    "the person runs tests for the synchronized Gradle Kotlin DSL project from Java Run",
    (s) => s.startGradleKotlinDslProjectTests(),
  ],
  [
    "the person restarts Eclipse JDT LS with the selected execution JDK",
    (s) => s.startExecutionLanguageService(),
  ],
  [
    "the person enables JDT LS Gradle import for this session when needed",
    (s) => s.authorizeGradleImportForJdtLs(),
  ],
  ["the person opens the reported Java test source", (s) => s.openReportedTestSource()],
  [
    "the person changes visible test settings and runs one discovered module method",
    (s) => s.runCapturedDiscoveredMethod(),
  ],
  [
    "the person filters discovered module methods by name and kind",
    (s) => s.filterDiscoveredModuleMethods(),
  ],
  [
    "the person repairs the failed test in the editor and saves it",
    (s) => s.repairFailedTestInEditor(),
  ],
  [
    "the person synchronizes the project context after saving the repaired test when needed",
    async (s) => { await s.synchronizeContextAfterTestRepairWhenNeeded(); },
  ],
  [
    "the person changes visible test settings and reruns failures from Commands",
    (s) => s.rerunSynchronizedFailedTest("commands"),
  ],
  [
    "the person changes visible test settings and reruns failures",
    (s) => s.rerunSynchronizedFailedTest(),
  ],
  [
    "the person refreshes Maven context after app Failsafe generates build output",
    (s) => s.refreshMavenContextAfterFailsafeExecution(),
  ],
  [
    "the person runs integration tests from the synchronized app Maven source set",
    (s) => s.runSynchronizedMavenFailsafeIntegrationTests("app"),
  ],
  [
    "the person runs integration tests from the synchronized library Maven source set",
    (s) => s.runSynchronizedMavenFailsafeIntegrationTests("library"),
  ],
  ["the person resynchronizes Maven after the app test", (s) => s.resynchronizeMavenAfterExecution()],
  ["the person debugs the Java 8 app integration test and stops its captured rerun", (s) => s.debugMavenFailsafeTest(true)],
  ["the person retries the library test after Maven loses and regains its required toolchain", (s) => s.verifyMavenFailsafeToolchainRecovery()],
  ["the person retries the app test after separately removing and restoring a plugin JAR and its parent POM in the isolated offline Maven cache", (s) => s.verifyMavenFailsafeOfflinePluginRecovery()],
  ["the person measures Failsafe coverage with the Java 8 and JDK 21 test forks", (s) => s.qualifyMavenFailsafeCoverage(true)],
  ["the person measures Failsafe coverage with the selected project JDK", (s) => s.qualifyMavenFailsafeCoverage()],
  ["the person debugs the selected app integration test and stops its captured rerun", (s) => s.debugMavenFailsafeTest()],
  [
    "the person explicitly synchronizes the Gradle execution project with its selected JDK",
    (s) => s.synchronizeGradleForExecution(),
  ],
  [
    "the person synchronizes and explicitly evaluates the Gradle composite again after Run",
    (s) => s.refreshGradleContextAfterCompositeExecution(),
  ],
  [
    "the person synchronizes and explicitly evaluates the Gradle composite again after its selected test",
    (s) => s.refreshGradleContextAfterCompositeExecution(),
  ],
  [
    "the selected project context resolves the included app's provider-qualified build identity",
    (s) => s.assertGradleCompositeProjectContext(),
  ],
  [
    "the person selects and runs the app in the second included build",
    (s) => s.runSecondGradleCompositeApp(),
  ],
  [
    "the person builds the nested app's test source set without running it",
    (s) => s.buildSecondCompositeTests(),
  ],
  [
    "the person discovers the tests of the second app with both Runner sources open",
    (s) => s.discoverSecondCompositeTests(),
  ],
  [
    "running the discovered method with coverage after selecting Plain JDK measures and opens only the second Runner",
    (s) => s.coverSecondCompositeTest(),
  ],
  [
    "Rerun session produces fresh coverage for the same method in the second included build",
    (s) => s.rerunSecondCompositeCoverage(),
  ],
  [
    "the person runs the synchronized application module from Java Run",
    (s) => s.runSynchronizedModule(),
  ],
  [
    "the person builds the synchronized Java 27 Gradle application module",
    (s) => s.startJava27GradleApplicationBuild(),
  ],
  [
    "the Java 27 Gradle build succeeds with the selected compiler JDK",
    (s) => s.assertJava27GradleApplicationBuild(),
  ],
  [
    "the Java 27 Gradle application builds and runs from the metadata-only context with the selected JDK",
    (s) => s.assertJava27GradleApplicationRun(),
  ],
  [
    "the Java 27 Gradle tests pass with the selected JDK and captured test settings",
    (s) => s.assertJava27GradleProjectTests(),
  ],
  [
    "the person measures coverage for the synchronized Java 27 Gradle application",
    (s) => s.qualifyJava27GradleCoverage(),
  ],
  [
    "the person debugs the synchronized Java 27 Gradle application",
    (s) => s.qualifyJava27GradleDebug(),
  ],
  [
    "the person records the synchronized Java 27 application with Flight Recorder",
    (s) => s.qualifyJava27FlightRecorder(),
  ],
  [
    "the person opens a discovered Java 27 test class and runs one selected test",
    (s) => s.qualifyJava27TestDiscovery(),
  ],
  [
    "the person activates the disabled Maven profile and synchronizes it",
    (s) => s.activateMavenFailsafeProfile(),
  ],
  [
    "the person opens the selected Java 27 test source from its result",
    (s) => s.qualifyJava27TestSourceNavigation(),
  ],
  [
    "the person explicitly saves the edited Java source before test debugging",
    (s) => s.saveExecutionDraftBeforeProjectSync(),
  ],
  [
    "the person explicitly saves the edited Java source before Gradle synchronization",
    (s) => s.saveExecutionDraftBeforeProjectSync(),
  ],
  [
    "the person explicitly saves the edited Java source before project synchronization",
    (s) => s.saveExecutionDraftBeforeProjectSync(),
  ],
  [
    "the person sets a source breakpoint in the synchronized app module and requests Debug",
    (s) => s.startSynchronizedModuleDebugging(),
  ],
  [
    "the person sets a source breakpoint in the synchronized app module and requests Debug from Commands",
    (s) => s.startSynchronizedModuleDebugging("commands"),
  ],
  [
    "the person rebinds the saved Runner breakpoint and reruns the captured project debugger to completion",
    (s) => s.restartSynchronizedModuleDebugging(),
  ],
  [
    "the person sets a JDI source breakpoint in the synchronized Gradle integrationTest application and requests Debug",
    (s) => s.startCustomGradleIntegrationDebugging(),
  ],
  [
    "the person continues the synchronized Maven debugger to the source breakpoint",
    (s) => s.continueSynchronizedModuleDebugging(),
  ],
  [
    "the person continues the synchronized Gradle debugger to the source breakpoint",
    (s) => s.continueSynchronizedModuleDebugging(),
  ],
  [
    "the person reloads the synchronized Runner output through HotSwap",
    (s) => s.reloadSynchronizedModuleClassFromProjectOutput(),
  ],
  [
    "the person edits the synchronized Runner method and reviews its changed compiled class before reload",
    (s) => s.reviewSynchronizedModuleClassChanges(),
  ],
  [
    "the person continues the Maven debuggee to completion",
    (s) => s.continueSynchronizedModuleDebugging(),
  ],
  [
    "the person continues the Gradle debuggee to completion",
    (s) => s.continueSynchronizedModuleDebugging(),
  ],
  [
    "the person continues the custom Gradle debugger to the source breakpoint",
    (s) => s.continueSynchronizedModuleDebugging(),
  ],
  [
    "the person continues the custom Gradle debuggee to completion",
    (s) => s.continueSynchronizedModuleDebugging(),
  ],
  [
    "the person restores the saved reference source and closes the project execution IDE",
    (s) => s.restoreSavedExecutionSourceAndClose(),
  ],
  [
    "the person opens and synchronizes the Maven reactor before opening Java source",
    (s) => s.launchAndSynchronizeMavenBeforeJavaOpen(),
  ],
  [
    "the person opens the reference Java source and leaves an unsaved edit",
    (s) => s.launchWithDirtyBuffer(),
  ],
  [
    "the person opens and edits the Java source before the Kotlin symbol search",
    (s) => s.launchWithDirtyBuffer(true, false,
      process.env.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND === "wayland" ? "rendered" : "clipboard"),
  ],
  [
    "the person opens the reference Java source without a Kotlin compiler and leaves an unsaved edit",
    (s) => s.launchWithDirtyBuffer(false, true),
  ],
  [
    "the person opens the reference Java source through Quick Open and leaves an unsaved edit",
    (s) => s.launchWithDirtyBuffer(true),
  ],
  [
    "the person synchronizes the Maven project with its selected full JDK",
    (s) => s.synchronizeMaven(),
  ],
  [
    "the person synchronizes Maven's module catalog with the selected JDK",
    (s) => s.synchronizeMavenForModuleOperations(),
  ],
  [
    "the person verifies the Java type package from the synchronized Maven source root",
    (s) => s.verifyJavaTypePackagePrefillFromMavenSourceRoot(),
  ],
  ["the person synchronizes Maven again with the selected JDK", (s) => s.synchronizeMaven()],
  [
    "the person creates a Java module descriptor from the synchronized library source root",
    (s) => s.createMavenModuleDescriptorFromSourceRoot(),
  ],
  [
    "the person opens Maven rename from the keyboard, corrects a refused destination without synchronizing again and reviews the rename",
    (s) => s.previewMavenModuleRename({ retryDestination: true }),
  ],
  [
    "the person reviews, applies and rolls back a nested Maven module relocation with the original artifact ID",
    (s) => s.relocateMavenModule(),
  ],
  [
    "the Maven module rename review remains available from its provider",
    (s) => s.assertMavenModuleRenameAvailableFromProvider(),
  ],
  [
    "the IDE refuses Apply while preserving the Maven module rename preview",
    (s) => s.assertMavenModuleRenamePreview(),
  ],
  [
    "the person discards the fixture edit, applies the Maven module rename and retries rollback after removing compiled outputs",
    (s) => s.applyAndRollbackMavenModuleRename(),
  ],
  [
    "the IDE restores the original Maven module and build files",
    (s) => s.assertMavenModuleRenameRollback(),
  ],
  [
    "the person requests all resolved test-method, equality assertion, Mockito and Spring Boot templates in the synchronized Maven test source set",
    (s) => s.requestProjectTestTemplates(),
  ],
  [
    "the person requests all resolved test-method, equality assertion, Mockito and Spring Boot templates in the explicitly evaluated Gradle test source set",
    (s) => s.requestProjectTestTemplates(),
  ],
  [
    "the person restores the test-template draft and closes the project context IDE",
    (s) => s.restoreTestTemplateDraftAndClose(),
  ],
  [
    "the person refreshes the selected project context after the custom main output is generated",
    (s) => s.refreshProjectContextAfterCustomOutput(),
  ],
  [
    "the person starts Eclipse JDT LS with the selected Maven JDK",
    (s) => s.startProjectLanguageService(),
  ],
  ["the person refreshes the saved Java source structure", (s) => s.refreshSavedSourceStructure()],
  [
    "the person refreshes the saved Java source structure for Gradle",
    (s) => s.refreshSavedSourceStructure("gradle"),
  ],
  ["the person opens Runner from the project model", (s) => s.openRunnerFromProjectModel()],
  ["the person resolves the secondary main type", (s) => s.inspectSources()],
  [
    "the Maven compiler adds a test output after context synchronization",
    (s) => s.compileMavenTestOutputAfterContext(),
  ],
  [
    "the person reacquires Maven context after a background output change if required and resolves the same-path test type",
    (s) => s.reacquireMavenContextAfterBackgroundCompilation(),
  ],
  ["the Maven descriptor changes outside the IDE", (s) => s.changeDescriptorOutsideTheIDE()],
  [
    "the person synchronizes the Gradle reference project with its selected JDK",
    (s) => s.synchronizeGradle(),
  ],
  ["the person discards the fixture edit and closes the project context IDE", (s) => s.close()],
  ["the person closes the project context IDE", (s) => s.close()],
  [
    "the person explicitly evaluates the Gradle reference project after its build outputs are prepared",
    (s) => s.evaluateGradle(),
  ],
  [
    "the person explicitly evaluates the Gradle JPMS project with its real module-path JAR",
    (s) => s.evaluateGradle(),
  ],
  [
    "the person keeps the unsaved draft synchronizes Maven and navigates the inherited integer call",
    (s) => s.navigateWithMavenContext(),
  ],
  [
    "the person attempts a project SDK change with an unsaved Java edit and requests navigation without resynchronizing",
    (s) => s.changeSdkAndNavigate(),
  ],
];
const assertions: readonly [string, (value: NativeJavaProjectContextSession) => Promise<void>][] = [
  [
    "the Java 26 rename uses qualified SDK analysis and its applied source copy compiles and passes tests",
    (s) => s.assertJava26ManagedRename(),
  ],
  [
    "the effective Maven context reports Java 26 source level and the selected JDK",
    (s) => s.assertJava26ProjectContext(),
  ],
  [
    "the Java 26 context request uses matching snapshot and SDK evidence and preserves Maven inputs",
    (s) => s.assertJava26ProjectContext(),
  ],
  [
    "the effective Gradle context reports Java 26 source level and the selected JDK",
    (s) => s.assertJava26ProjectContext(),
  ],
  [
    "the Java 26 Gradle synchronization attestation matches the project context snapshot and preserves inputs",
    (s) => s.assertJava26ProjectContext(),
  ],
  [
    "the effective Maven context reports Java 27 source level and the selected JDK",
    (s) => s.assertJava27ProjectContext(),
  ],
  [
    "the Java 27 context request uses matching snapshot and SDK evidence and preserves Maven inputs",
    (s) => s.assertJava27ProjectContext(),
  ],
  [
    "the preview candidate resolves Java 27 Maven source ownership with a JDT binding",
    (s) => s.assertJava27PreviewSourceOwnership(),
  ],
  [
    "the v7 candidate resolves Java 27 Maven source-root ownership without semantic analysis",
    (s) => s.assertJava27V7OwnerOnlySourceOwnership(),
  ],
  [
    "the IDE discovers RefactorKit from the standard user installation without provider overrides",
    (s) => s.assertStandardRefactorKitDiscovery(),
  ],
  [
    "the v7 candidate resolves Java 27 Gradle source-root ownership without semantic analysis",
    (s) => s.assertJava27V7GradleOwnerOnlySourceOwnership(),
  ],
  [
    "the IDE opens the exact cross-module declaration through the JDT LS F12 fallback without changing project sources",
    (s) => s.assertJava27JdtLsDefinition(),
  ],
  [
    "the IDE opens the exact call site from guarded JDT LS references after RefactorKit refuses semantic analysis",
    (s) => s.assertJava27JdtLsReferences(),
  ],
  [
    "the IDE opens the exact cross-module declaration through the JDT LS Control-click fallback",
    (s) => s.assertJava27CtrlClickDefinition(),
  ],
  [
    "the effective Gradle context reports Java 27 source level and the selected JDK",
    (s) => s.assertJava27ProjectContext(),
  ],
  [
    "the Java 27 Gradle synchronization attestation matches the project context snapshot and preserves inputs",
    (s) => s.assertJava27ProjectContext(),
  ],
  [
    "the Java Project panel displays the materialized Gradle annotation processor path and generated source root",
    (s) => s.assertJava27GradleAnnotationProcessorContext(),
  ],
  [
    "JDT LS reports the preview-feature mismatch before project-context synchronization",
    (s) => s.assertGradlePreviewErrorBeforeContext(),
  ],
  [
    "the IDE applies Gradle's verified preview option to JDT LS and clears the diagnostic",
    (s) => s.assertGradlePreviewOptionApplied(),
  ],
  [
    "the synchronized Maven context exposes separate app and library integration-test source sets",
    (s) => s.assertSynchronizedMavenIntegrationTestSourceSetAvailable(),
  ],
  [
    "the Java Project panel warns when the app annotation processor context is incomplete",
    (s) => s.assertMavenAnnotationProcessorWarning(),
  ],
  [
    "the Java Project panel shows the provider test JVM facts for each Failsafe source set",
    (s) => s.assertMavenProfileTestJvmDetails(),
  ],
  [
    "the refreshed Maven context keeps separate app and library integration-test source sets",
    (s) => s.assertSynchronizedMavenIntegrationTestSourceSetAvailable(true),
  ],
  [
    "the refreshed app context exposes its materialized processor path and generated source root",
    (s) => s.assertMavenAnnotationProcessorContextAfterFailsafe(),
  ],
  [
    "F12 opens the generated Java method declaration from its call site",
    (s) => s.assertGeneratedJavaMethodDefinition(),
  ],
  [
    "Maven Failsafe reports the app test from its declared report directory",
    (s) => s.assertSynchronizedMavenFailsafeIntegrationTests("app"),
  ],
  [
    "Maven Failsafe reports the library test from its declared report directory",
    (s) => s.assertSynchronizedMavenFailsafeIntegrationTests("library"),
  ],
  ["the Java 8 app test receives the project and IDE options and produces a fresh Failsafe report", (s) => s.assertLegacyMavenFailsafeJvm()],
  ["the JDK 21 library test passes from its declared Failsafe report directory", (s) => s.assertSynchronizedMavenFailsafeIntegrationTests("library", false)],
  [
    "the native check confirms Monaco inserts and compiles the resolved JUnit 4, Jupiter, TestNG, Mockito and Spring Boot templates with the selected JDK against the Maven test classpath while keeping every editor change unsaved",
    (s) => s.assertProjectTestTemplate(),
  ],
  [
    "the native check confirms Monaco inserts and compiles the resolved JUnit 4, Jupiter, TestNG, Mockito and Spring Boot templates in the evaluated Gradle context with the selected JDK against the effective test classpath while keeping every editor change unsaved",
    (s) => s.assertProjectTestTemplate(),
  ],
  [
    "the project debugger starts suspended before application code and saves the edit",
    (s) => s.assertSynchronizedModuleDebugEntry(),
  ],
  [
    "the project debugger starts suspended before application code with the saved edit",
    (s) => s.assertSynchronizedModuleDebugEntry(),
  ],
  [
    "the project debugger suspends at integrationTest entry with the saved project source",
    (s) => s.assertCustomGradleIntegrationDebugEntry(),
  ],
  [
    "JDI stops on the selected module source before its output statement",
    (s) => s.assertSynchronizedModuleDebugBreakpoint(),
  ],
  [
    "JDI applies the synchronized Runner output and remains suspended",
    (s) => s.assertSynchronizedModuleClassReloaded(),
  ],
  [
    "JDI stops in IntegrationRunner main before its output statement",
    (s) => s.assertCustomGradleIntegrationDebugBreakpoint(),
  ],
  [
    "the application reports its effective dependencies and selected JDK and its JVM exits",
    (s) => s.assertSynchronizedModuleDebugCompleted(),
  ],
  [
    "the custom source-set application reports its runtime dependencies and selected JDK and exits",
    (s) => s.assertCustomGradleIntegrationDebugCompleted(),
  ],
  [
    "all selected module methods are discovered without running their bodies",
    (s) => s.assertSynchronizedDiscovery(),
  ],
  [
    "only the selected method runs with the discovery session JDK JVM options and environment",
    (s) => s.assertCapturedDiscoveredMethod(),
  ],
  [
    "the selected module tests pass with the selected JDK and configured test output directory",
    (s) => s.assertSynchronizedTests(),
  ],
  [
    "the selected module runs one JUnit Jupiter test with the captured settings and selected JDK",
    (s) => s.assertSynchronizedJupiterTests(),
  ],
  [
    "the selected module runs one TestNG test with the captured settings and selected JDK",
    (s) => s.assertSynchronizedTestNgTests(),
  ],
  [
    "the selected module runs its JUnit 4 and Jupiter tests through their configured engines",
    (s) => s.assertSynchronizedMixedJunitTests(),
  ],
  [
    "the synchronized Gradle integrationTest source set build runs its mapped classes task",
    (s) => s.assertCustomGradleIntegrationBuild(),
  ],
  [
    "the custom source-set application uses its compiled classes runtime dependencies and selected JDK",
    (s) => s.assertCustomGradleIntegrationApplication(),
  ],
  [
    "discovery reports the integrationTest method without running its body",
    (s) => s.assertCustomGradleIntegrationDiscovery(),
  ],
  [
    "the synchronized Gradle integrationTest source set runs its mapped task and reports one passing test",
    (s) => s.assertCustomGradleIntegrationTests(),
  ],
  [
    "coverage from the synchronized Gradle integrationTest source set measures and opens the module's main Java code with line decoration",
    (s) => s.assertCustomGradleIntegrationCoverage(),
  ],
  [
    "the synchronized Gradle Kotlin DSL project runs its mapped test task and reports one passing test",
    (s) => s.assertGradleKotlinDslProjectTests(),
  ],
  [
    "the module tests pass with the selected JDK and measured application instructions and lines",
    (s) => s.assertSynchronizedCoverage(),
  ],
  [
    "measured source navigation is available only with an available project context",
    (s) => s.openMeasuredCoverageSource(),
  ],
  [
    "the selected module reports one real failure and two passing companion methods",
    (s) => s.assertSynchronizedFailure(),
  ],
  [
    "the Java editor opens the exact test class from the selected module at the failing source line and preserves its source",
    (s) => s.assertReportedTestSource(),
  ],
  [
    "only the failed method runs again with the original JDK JVM options and environment",
    (s) => s.assertSynchronizedRerun(),
  ],
  [
    "the IDE exits cleanly with the repaired test and every other reference input preserved",
    (s) => s.assertFinal(),
  ],
  [
    "the native application uses the selected JDK and runtime dependencies after saving the draft",
    (s) => s.assertSynchronizedRun(),
  ],
  [
    "the Java application calls Kotlin and receives the result of its call back into Java",
    (s) => s.assertMixedJvmRun(),
  ],
  [
    "the included Gradle application runs from its selected build and library project",
    (s) => s.assertGradleCompositeApplicationRun(),
  ],
  [
    "only the second app reports its marker and creates its compiled entry point",
    (s) => s.assertSecondGradleCompositeAppRun(),
  ],
  [
    "the workspace wrapper dispatches to the real build tool and selected-JDK application result is visible",
    (s) => s.assertSynchronizedRun(),
  ],
  [
    "the native application uses the selected JDK runtime dependencies and configured build output directories after saving the draft",
    (s) => s.assertSynchronizedRun(),
  ],
  [
    "the IDE shows and discards a read-only rename preview without changing the Maven workspace",
    (s) => s.assertMavenModuleRenamePreview(),
  ],
  [
    "the native project view shows effective Maven modules generated roots classpath scopes and artifact coordinates",
    (s) => s.assertMaven(),
  ],
  [
    "the project model shows Runner at its engine-reported source location",
    (s) => s.assertRunnerModelLocation(),
  ],
  [
    "the project model shows Gradle Runner at its engine-reported source location",
    (s) => s.assertGradleRunnerModelLocation(),
  ],
  [
    "the editor reveals the reported line and preserves the unsaved draft",
    (s) => s.assertRunnerModelNavigation(),
  ],
  [
    "source ownership identifies the correct main and test files while preserving the editor draft",
    (s) => s.assertOwnership(),
  ],
  [
    "the project watcher retires the context and disables source ownership without saving the draft",
    (s) => s.assertProjectWatchRetirement(),
  ],
  [
    "Gradle is visibly partial with source ownership disabled and no build executed",
    (s) => s.assertPartialGradle(),
  ],
  [
    "the IDE exits cleanly with all reference source and build inputs preserved",
    (s) => s.assertFinal(),
  ],
  [
    "the editor opens the exact cross-module declaration using the selected Maven context",
    (s) => s.assertContextNavigation(),
  ],
  [
    "the IDE preserves the draft while refusing stale navigation, or records that no distinct JDK is installed",
    (s) => s.assertChangedSdkRefusal(),
  ],
  [
    "the editor keeps the generated descriptor as a draft until Save and the saved descriptor compiles with the library sources",
    (s) => s.assertMavenModuleDescriptorSavedAndCompiled(),
  ],
  [
    "Gradle effective modules and source ownership are visible while the Maven draft remains unsaved",
    (s) => s.assertEffectiveGradle(),
  ],
  [
    "the native project view shows partial Gradle JPMS metadata and refuses incomplete source resolution",
    (s) => s.assertGradleJpmsContext(),
  ],
  [
    "the native project view requests complete Gradle JPMS v5 metadata and displays every standard directive",
    (s) => s.assertGradleJpmsV5Context(),
  ],
  [
    "the native project view requests complete Maven JPMS v5 metadata and displays every standard directive",
    (s) => s.assertMavenJpmsV5Context(),
  ],
  [
    "the Maven JPMS v5 Run resolves its dependency module and preserves literal arguments",
    (s) => s.assertMavenJpmsV5NamedModuleRun(),
  ],
  [
    "the Maven JPMS v5 debuggee suspends before application code",
    (s) => s.assertMavenJpmsV5NamedModuleDebugEntry(),
  ],
  [
    "the Maven JPMS v5 Debug resolves its dependency module, preserves literal arguments and exits",
    (s) => s.assertMavenJpmsV5NamedModuleDebugCompleted(),
  ],
  [
    "the Gradle JPMS v5 Run resolves its dependency module and preserves literal arguments",
    (s) => s.assertGradleJpmsV5NamedModuleRun(),
  ],
  [
    "the Gradle JPMS v5 debuggee suspends before application code",
    (s) => s.assertGradleJpmsV5NamedModuleDebugEntry(),
  ],
  [
    "the Gradle JPMS v5 Debug resolves its dependency module, preserves literal arguments and exits",
    (s) => s.assertGradleJpmsV5NamedModuleDebugCompleted(),
  ],
];
for (const [text, run] of actions)
  When<StoryWorld>(
    text,
    {
      timeout:
        (text.includes("debugs the selected test") ||
          text.includes("debugs a failing test class") ||
          text.includes("applies then rolls back the Maven module rename") ||
          text.includes("corrects a refused Maven module destination") ||
          text.includes("rolls back a nested Maven module relocation") ||
          text.endsWith("app integration test and stops its captured rerun") ||
          text.endsWith("Maven loses and regains its required toolchain") ||
          text.endsWith("in the isolated offline Maven cache") ||
          text.includes("measures Failsafe coverage") ||
          text.startsWith("the multi-module Gradle coverage includes") ||
          text.endsWith("application with Flight Recorder") ||
          text.endsWith("activates the disabled Maven profile and synchronizes it") ||
          text.includes("opens a discovered Java 27 test class and runs one selected test") ||
          text.includes("opens the selected Java 27 test source from its result") ||
          text.includes("reviews the runner selections") ||
          /^the Java 27 Gradle (?:build succeeds|application builds and runs|tests pass)/u.test(text) ||
          /the synchronized Java 27 (?:Gradle|Maven) application$/u.test(text)) ? 180_000 :
        text.includes("Java 26 rename refusal") || text.includes("applies and undoes the Java 26")
          ? 240_000
          : text.includes("explicitly evaluates") ||
            text.startsWith("the person reevaluates the Java 27 Gradle context") ||
            text.startsWith("the person reevaluates Gradle after language-server import") ||
            text.includes("builds the nested app's test source set") ||
            text.includes("discovers the tests of the second app")
            ? 240_000
            : text.startsWith("composite coverage includes")
              ? 90_000
            : text.includes("prepares JDT LS Gradle import")
              ? 150_000
              : text.includes("explicitly synchronizes the Gradle execution project")
                ? 240_000
                : text.includes("synchronizes Maven again") || text.includes("synchronizes Maven's module catalog")
                  ? 120_000
                  : text.includes("refreshes Maven context")
                    ? 120_000
                    : text.includes("runs integration tests from")
                      ? 120_000
                      : text.includes("starts Eclipse JDT LS for Java 27")
                        ? 150_000
                        : text.includes("starts Eclipse JDT LS")
                          ? 90_000
                          : text.includes("restarts Eclipse JDT LS")
                            ? 150_000
                            : text.includes("reacquires Maven context")
                              ? 90_000
                              : (text.includes("cleans and rebuilds the synchronized") || text.includes("cleans and rebuilds the included Gradle") || text.includes("requests Rebuild for the included Gradle"))
                                ? 240_000
                              : text.includes("synchronizes the selected execution project")
                                ? 160_000
                                : 40_000,
    },
    async function () {
      const value = session(this);
      try {
        await run(value);
      } catch (error) {
        await value.captureFailure(error);
        throw error;
      }
    },
  );
Then<StoryWorld>(
  /^Kotlin Find Usages navigates current drafts and saved source and rejects a changed draft(?: in (TEST))?(?: for a (?:(@JvmStatic )?(member|companion) overload|(type|property|member property|constructor property|mutable property|mutable constructor property|read-write property|read-write constructor property|read-write top-level property) declaration))?$/,
  { timeout: 420_000 },
  async function (scope?: string, jvmStatic?: string, overload?: "member" | "companion", declarationKind?: "type" | "property" | "member property" | "constructor property" | "mutable property" | "mutable constructor property" | "read-write property" | "read-write constructor property" | "read-write top-level property") {
    const value = session(this);
    try { await value.assertKotlinDraftUsages(scope === "TEST", overload ?? declarationKind ?? "top-level", Boolean(jvmStatic)); } catch (error) { await value.captureFailure(error); throw error; }
  },
);

Then<StoryWorld>(
  "the selected Java test returns its real report and a captured debug rerun stops without executing the test body",
  { timeout: 15_000 },
  async function () { await session(this).assertSelectedTestDebugging(); },
);
Then<StoryWorld>(
  "the failed test debug rerun uses current breakpoints and excludes the previously passing method",
  { timeout: 15_000 },
  async function () { await session(this).assertFailedTestDebugRerun(); },
);
Then<StoryWorld>(
  "the framework debug run follows the displayed method or class scope and preserves captured settings",
  { timeout: 15_000 },
  async function () { await session(this).assertFailedTestDebugRerun(); },
);
for (const [text, run] of [
  ["the person saves the working-directory source before project synchronization", (s: NativeJavaProjectContextSession) => s.saveExecutionDraftBeforeProjectSync()],
  ["the person sends application input and EOF through Run, JFR and captured working-directory Rerun", (s: NativeJavaProjectContextSession) => s.runProfileAndRepeatWithApplicationDirectory()],
  ["the person runs synchronized tests without inheriting application input or its directory", (s: NativeJavaProjectContextSession) => s.testWithApplicationDirectoryUnused()],
  ["the person sends input during synchronized Debug and stops another waiting application", (s: NativeJavaProjectContextSession) => s.debugWithApplicationDirectory()],
] as const)
  When<StoryWorld>(text, { timeout: 90_000 }, async function () {
    const value = session(this);
    try { await run(value); } catch (error) { await value.captureFailure(error); throw error; }
  });
When<StoryWorld>("the person introduces a syntax error and requests Build for the synchronized module", { timeout: 30_000 },
  async function () { const value = session(this); try { await value.breakSynchronizedSourceAndBuild(); } catch (error) { await value.captureFailure(error); throw error; } });
Then<StoryWorld>("the compiler location navigates from the library to the application while preserving its unsaved repair", { timeout: 45_000 },
  async function () { const value = session(this); try { await value.navigateSynchronizedCompilerFailure(); } catch (error) { await value.captureFailure(error); throw error; } });
When<StoryWorld>("the person saves the repair, synchronizes again and leaves a new unsaved source edit", { timeout: 45_000 },
  async function () { const value = session(this); try { await value.saveCompilerRepairAndSynchronize(); } catch (error) { await value.captureFailure(error); throw error; } });
Then<StoryWorld>(
  "JDI stops in the Java callback invoked by Kotlin and resumes execution",
  { timeout: 180_000 },
  async function () {
    const value = session(this);
    try { await value.debugMixedJvmCallback(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Run and Debug launch the configured Kotlin main and JDI opens its saved breakpoint",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinMainRunAndDebug(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin editor shortcuts launch the configured main and resume its saved breakpoint",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertKotlinMainRunAndDebug("shortcuts");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Java Run discovers the Kotlin facade from saved source and uses it for Run and Debug",
  { timeout: 300_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinMainRunAndDebug("panel"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "editor Run and Debug launch only the Kotlin main selected by file or cursor",
  { timeout: 320_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinMainRunAndDebug("editor"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "editor Run and Debug launch the selected Kotlin main beyond the module catalogue limit",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinMainRunAndDebug("editor", true); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "JDI stops at the saved Kotlin breakpoint and then at the Java callback",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.debugMixedJvmKotlinSource(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "keyboard stepping moves between Kotlin and Java and honors the class exclusion",
  { timeout: 300_000 },
  async function () {
    const value = session(this);
    try {
      await value.stepMixedJvmKotlinSource();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "the debugger applies a reviewed Kotlin method body to the suspended application",
  { timeout: 300_000 },
  async function () {
    const value = session(this);
    try {
      await value.reloadMixedJvmKotlinMethodBody();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "JDI stops inside the selected Kotlin test and its Java callback before reporting the result",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.debugMixedJvmKotlinTest(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "the selected Gradle test stops at the breakpoint in the Kotlin library",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.debugKotlinLibraryFromGradleTest(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "discovery opens the Kotlin test class without executing its body",
  { timeout: 180_000 },
  async function () {
    const value = session(this);
    try { await value.discoverAndOpenMixedJvmKotlinTestClass(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "the selected Kotlin method runs and produces a fresh JUnit report",
  { timeout: 120_000 },
  async function () {
    const value = session(this);
    try { await value.runMixedJvmKotlinTest(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "discovery opens the exact Kotlin test method without executing its body",
  { timeout: 90_000 },
  async function () {
    const value = session(this);
    try { await value.openDiscoveredMixedJvmKotlinTestMethod(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
When<StoryWorld>(
  "the person runs that Kotlin method group from discovery",
  { timeout: 120_000 },
  async function () {
    const value = session(this);
    try { await value.runDiscoveredMixedJvmKotlinTest(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "the editor runs and debugs only the Kotlin test at the cursor",
  { timeout: 420_000 },
  async function () {
    const value = session(this);
    try { await value.runAndDebugKotlinTestAtCursor(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Java Run opens Kotlin compiler settings and the editor can then run and debug the selected test",
  { timeout: 420_000 },
  async function () {
    const value = session(this);
    try { await value.runAndDebugKotlinTestAtCursor(false, false, true); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Run and Debug test at cursor select the Kotlin method in the Failsafe report",
  { timeout: 420_000 },
  async function () {
    const value = session(this);
    try { await value.runAndDebugKotlinTestAtCursor(true); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^(Failsafe|Gradle) coverage opens the measured Kotlin line and highlights the covered and missed paths$/,
  { timeout: 180_000 },
  async function (runner: "Failsafe" | "Gradle") {
    const value = session(this);
    try { await value.openKotlinCoverage(runner === "Failsafe"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Run test with coverage at cursor measures the selected Kotlin method with (Failsafe|Gradle|Surefire)$/,
  { timeout: 210_000 },
  async function (runner: "Failsafe" | "Gradle" | "Surefire") {
    const value = session(this);
    try { await value.openKotlinCoverage(runner === "Failsafe", true); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Gradle coverage opens both measured Kotlin files that share a package and filename",
  { timeout: 210_000 },
  async function () {
    const value = session(this);
    try { await value.openGradleKotlinDependencyCoverage(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Failsafe reports only the two Kotlin invocations while Surefire runs the control",
  { timeout: 180_000 },
  async function () {
    const value = session(this);
    try { await value.runParameterizedKotlinFailsafeTest(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^(Rerun|Debug) failed tests reruns the repaired Kotlin method in the (Surefire|Failsafe) report$/,
  { timeout: 360_000 },
  async function (action: "Rerun" | "Debug", phase: "Surefire" | "Failsafe") {
    const value = session(this);
    try { await value.rerunFailedParameterizedKotlinTest(phase, action === "Debug"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^the (Surefire|Failsafe|Gradle) report opens the failed Kotlin invocation at its assertion and the passed invocation at its method$/,
  { timeout: 360_000 },
  async function (runner: "Surefire" | "Failsafe" | "Gradle") {
    const value = session(this);
    try {
      await value.openFailedParameterizedKotlinInvocation(runner === "Failsafe");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  /^the saved Kotlin breakpoints log the first and stop on the second (Surefire|Failsafe|Gradle) invocation$/,
  { timeout: 300_000 },
  async function (runner: "Surefire" | "Failsafe" | "Gradle") {
    const value = session(this);
    try {
      await value.debugKotlinTestWithSavedConditions(runner === "Failsafe");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  /^Run Kotlin to Cursor stops once during the parameterized (Surefire|Failsafe|Gradle) test$/,
  { timeout: 420_000 },
  async function (runner: "Surefire" | "Failsafe" | "Gradle") {
    const value = session(this);
    try { await value.runAndDebugKotlinTestAtCursor(runner === "Failsafe", true); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Open test source reveals the Kotlin declaration for both parameterized results",
  { timeout: 180_000 },
  async function () {
    const value = session(this);
    try { await value.openParameterizedKotlinTestReportSource(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Open test source recovers the Kotlin compiler and opens the method in the existing report",
  { timeout: 200_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTestReportCompilerRecovery(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Open test source reveals the exact Kotlin method from the fresh report",
  { timeout: 90_000 },
  async function () {
    const value = session(this);
    try { await value.openMixedJvmKotlinTestSource(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "F12 explains the unavailable Kotlin destination and opens the Java control declaration",
  { timeout: 120_000 },
  async function () {
    const value = session(this);
    try { await value.assertMixedJvmDefinitionNavigation(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "a Maven output directory change blocks member rename until the project is synchronized again",
  { timeout: 120_000 },
  async function () {
    const value = session(this);
    try { await value.assertMavenMixedJvmMemberRenameAfterResync(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "F12 opens the saved Kotlin type and method declarations from Java",
  { timeout: 150_000 },
  async function () {
    const value = session(this);
    try { await value.assertMixedJvmKotlinDefinitions(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "the Kotlin editor reports no diagnostics and F12 opens the saved Java declaration",
  { timeout: 150_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDiagnosticsAndJavaDefinition(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Find Implementations opens the exact Kotlin type and distinguishes an empty result from unavailable analysis",
  { timeout: 230_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinImplementations(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Find Implementations resolves the Kotlin type without compiled project outputs",
  { timeout: 230_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinImplementations(true); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Type Hierarchy opens transitive relations and distinguishes an isolated type from unavailable analysis",
  { timeout: 230_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTypeHierarchy(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Call Hierarchy opens declarations and call sites and distinguishes a function without calls from unavailable analysis",
  { timeout: 230_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinCallHierarchy(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin TEST resolves MAIN Java and its test dependency without exposing that dependency to MAIN( before the first build)?$/,
  { timeout: 230_000 },
  async function (beforeBuild: string | undefined) {
    const value = session(this);
    try { await value.assertKotlinTestSourceSet(Boolean(beforeBuild)); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "F12 opens the exact upstream Java overload and protects the draft and stale binary",
  { timeout: 210_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinUpstreamJavaDefinition(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin TEST inserts the verified import into the draft and preserves source set isolation",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTestMissingImport(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin TEST navigation verifies exact destinations before and after building MAIN",
  { timeout: 330_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTestStructuralNavigation(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin TEST Rename reviews and undoes only the bound edits before and after building MAIN",
  { timeout: 320_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTestRename(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin TEST Safe Delete protects referenced declarations and restores the exact saved file",
  { timeout: 330_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTestSafeDelete(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin TEST Organize Imports uses the test classpath and restores the exact saved file",
  { timeout: 330_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTestOrganizeImports(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Organize Imports preserves the Java draft and Undo restores the Kotlin imports",
  { timeout: 880_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDraftOrganizeImports(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin TEST Format Document uses the verified formatter and restores the exact saved file",
  { timeout: 330_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTestFormat(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin TEST (extract variable|inline variable) preserves evaluation order and restores the exact saved file$/,
  { timeout: 380_000 },
  async function (operation: "extract variable" | "inline variable") {
    const value = session(this);
    try { await value.assertKotlinTestLocalVariable(operation); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin TEST (extract|inline) method applies and restores a verified edit before and after building MAIN$/,
  { timeout: 400_000 },
  async function (operation: "extract" | "inline") {
    const value = session(this);
    try { await value.assertKotlinManagedMethod(operation, true); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin Inline Method preserves the unrelated callable reference in (MAIN|TEST)$/,
  { timeout: 400_000 },
  async function (scope: "MAIN" | "TEST") {
    const value = session(this);
    try { await value.assertKotlinManagedMethod("inline", scope === "TEST", true); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin TEST offers completion hover and signature help without saving the draft",
  { timeout: 550_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTestDraftAssistance(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Find Usages from a Kotlin test declaration or call opens only the verified usage in the selected test source set",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinUsagesFromTest(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Find Usages opens the matching Kotlin test call and preserves the verified MAIN calls",
  { timeout: process.env.IDE_KOTLIN_TEST_FRIEND_ANCHOR === "1" ? 430_000 : 230_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinUsagesRevealTestConsumer(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin F12 follows imports, signature types and constructor calls and preserves an unsaved destination",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinUpstreamTypeDefinition(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin draft diagnostics follow changes in the dependent library buffer",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinCrossModuleDraftDiagnostics(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin draft completion follows member changes in the library without saving either buffer",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinCrossModuleDraftCompletion(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin draft completion follows member changes through the intermediate module",
  { timeout: 330_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinCrossModuleDraftCompletion(true); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Hover and Signature Help follow the changed library signature while the application draft stays unchanged",
  { timeout: 330_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinCrossModuleDraftCallAssistance(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Add Missing Import follows the library draft and changes only the application buffer(?: through an intermediate (Kotlin|Java) module)?$/,
  { timeout: 330_000 },
  async function (dependency?: string) {
    const value = session(this);
    const mode = dependency === "Java" ? "transitive-java" : dependency === "Kotlin" ? "transitive-kotlin" : "direct";
    try { await value.assertKotlinCrossModuleDraftImport(mode); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Add Missing Import resolves both a parameter type and a constructor call from the library draft",
  { timeout: 600_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertKotlinCrossModuleDraftImport("transitive-kotlin", "parameter");
      await value.assertKotlinCrossModuleDraftImport("transitive-kotlin", "constructor");
    } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Add Missing Import resolves the applicable top-level function from the library draft",
  { timeout: 330_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinCrossModuleDraftImport("transitive-kotlin", "function"); }
    catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Add Missing Import resolves the extension overload on the nullable receiver",
  { timeout: 330_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinCrossModuleDraftImport("transitive-kotlin", "extension"); }
    catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Add Missing Import resolves calls with explicit type arguments and trailing lambdas",
  { timeout: 600_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertKotlinCrossModuleDraftImport("transitive-kotlin", "explicit-type");
      await value.assertKotlinCrossModuleDraftImport("transitive-kotlin", "trailing-lambda");
    } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Add Missing Import resolves the applicable function of the Kotlin (object|companion)$/,
  { timeout: 360_000 },
  async function (owner: string) {
    const value = session(this);
    try {
      await value.assertKotlinCrossModuleDraftImport(
        "transitive-kotlin", owner === "companion" ? "companion-function" : "object-function",
      );
    }
    catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Add Missing Import resolves the applicable Java static method",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinCrossModuleDraftImport("transitive-java", "java-static-function"); }
    catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin Show Call Hierarchy opens caller and callee declarations and call sites in drafts and saved source(?: in (TEST))?$/,
  { timeout: 240_000 },
  async function (scope?: string) {
    const value = session(this);
    try { await value.assertKotlinDraftCallHierarchy(scope === "TEST"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin (Find Implementations navigates direct implementations|Show Type Hierarchy navigates related types) in drafts and saved source(?: in (TEST))?$/,
  { timeout: 240_000 },
  async function (action: string, scope?: string) {
    const value = session(this);
    try { await value.assertKotlinDraftStructuralNavigation(scope === "TEST", action.startsWith("Show Type Hierarchy")); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Find Usages opens verified references in the library draft and the directly dependent application",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDownstreamDraftTypeUsages(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin F12 opens the exact declaration in the current unsaved library buffer",
  { timeout: 210_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinCrossModuleDraftDefinition(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin F12 through (a direct dependency|an intermediate module) opens the saved library declaration and follows changes in its draft$/,
  { timeout: 240_000 },
  async function (route: string) {
    const value = session(this);
    try { await value.assertKotlinCrossModuleDraftDefinition(true, route === "an intermediate module"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin F12 from a draft import, type annotation and constructor opens the upstream class",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDraftUpstreamTypeDefinition(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Find Usages opens Java and Kotlin references across verified dependent modules",
  { timeout: 180_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTransitiveTypeUsages(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Find Usages and F12 resolve public Kotlin overloads across saved sources and Java drafts",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTransitiveFunctionUsages(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Find Usages follows the selected overload with one or more production drafts across modules",
  { timeout: 300_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTransitiveDraftFunctionUsages(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Find Usages reflects edits in a transitive Kotlin draft",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTransitiveDraftTypeUsages(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin F12 follows definitions in the current draft and a companion draft in the same source set( in TEST)?$/,
  { timeout: 480_000 },
  async function (testScope?: string) {
    const value = session(this);
    try { await value.assertKotlinSameSourceSetDraftDefinition(Boolean(testScope)); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin F12 opens the saved declaration from a draft and follows changes in the destination draft( in TEST)?$/,
  { timeout: 480_000 },
  async function (testScope?: string) {
    const value = session(this);
    try { await value.assertKotlinDraftToSavedDefinition(Boolean(testScope)); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin F12 opens the exact (@JvmStatic )?companion function overload from a draft( in TEST)?$/,
  { timeout: 480_000 },
  async function (jvmStatic?: string, testScope?: string) {
    const value = session(this);
    try { await value.assertKotlinDraftToSavedDefinition(Boolean(testScope), "companion", Boolean(jvmStatic)); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin F12 opens the exact class method overload from a draft( in TEST)?$/,
  { timeout: 480_000 },
  async function (testScope?: string) {
    const value = session(this);
    try { await value.assertKotlinDraftToSavedDefinition(Boolean(testScope), "member"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin navigates the type aliases, renames a private alias and safely deletes an unused alias with Undo",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTypeAliasUsages(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin F12 opens the class or constructor property from an exact generated member call in (MAIN|TEST|TEST to MAIN)$/,
  { timeout: 480_000 },
  async function (scope: "MAIN" | "TEST" | "TEST to MAIN") {
    const value = session(this);
    try { await value.assertKotlinGeneratedDataMemberDefinition(scope); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin Find Usages shows property reads and verified generated copy arguments in (MAIN|TEST)$/,
  { timeout: 480_000 },
  async function (scope: "MAIN" | "TEST") {
    const value = session(this);
    try { await value.assertKotlinDataClassCopyArgumentReferences(scope); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin F12 opens the exact type alias from saved and unsaved type annotations",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTypeAliasDefinition(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin F12 opens the exact class declaration from type and constructor uses in a draft( in TEST)?$/,
  { timeout: 480_000 },
  async function (testScope?: string) {
    const value = session(this);
    try { await value.assertKotlinDraftToSavedDefinition(Boolean(testScope), "type"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin navigation follows the imported property and reveals its aliased reads and writes",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertAliasedKotlinPropertyNavigation();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  /^Kotlin F12 opens a saved (?:(class|constructor|mutable|mutable constructor|mutable top-level) )?property, follows a moved property draft and rejects removal( in TEST)?$/,
  { timeout: 300_000 },
  async function (owner?: "class" | "constructor" | "mutable" | "mutable constructor" | "mutable top-level", testScope?: string) {
    const value = session(this);
    const propertyKind = {
      class: "member property",
      constructor: "constructor property",
      mutable: "mutable property",
      "mutable constructor": "mutable constructor property",
      "mutable top-level": "mutable top-level property",
    } as const;
    try {
      await value.assertKotlinDraftToSavedDefinition(Boolean(testScope), owner ? propertyKind[owner] : "property");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  /^Kotlin F12 follows a (?:(constructor|top-level) )?property from compound updates and rejects a renamed declaration( in TEST)?$/,
  { timeout: 420_000 },
  async function (owner?: "constructor" | "top-level", testScope?: string) {
    const value = session(this);
    try {
      await value.assertKotlinDraftToSavedDefinition(Boolean(testScope), owner === "constructor" ? "read-write constructor property"
        : owner === "top-level" ? "read-write top-level property" : "read-write property");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Find JVM usages at the Java declaration follows Kotlin draft calls",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try { await value.assertJavaMethodUsagesInEditor("java-draft"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Find JVM usages at the Java declaration includes saved Kotlin calls",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try { await value.assertJavaMethodUsagesInEditor("java-saved"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Find Usages opens the Java draft call and retires it after an edit",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try { await value.assertJavaMethodUsagesInEditor("kotlin-draft"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin F12 follows the Java declaration as it moves in its draft",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDraftToJavaDefinition("overlay"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin F12 and Find Usages resolve Java TEST methods before and after compilation",
  { timeout: 600_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinOwningTestJavaNavigation(); }
    catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin F12 and Find Usages follow both calls as a Java draft changes the Kotlin overload",
  { timeout: 600_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinOwningTestJavaNavigation("overloads"); }
    catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin F12 and Find Usages follow both calls in the captured Java and Kotlin TEST drafts",
  { timeout: 600_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinOwningTestJavaNavigation("mixed-drafts"); }
    catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Java F12 and Find JVM usages resolve mixed TEST sources before and after compilation",
  { timeout: 600_000 },
  async function () {
    const value = session(this);
    try { await value.assertJavaOwningTestKotlinNavigation(); }
    catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin TEST Signature Help browses both Java overloads before and after executing the test",
  { timeout: 600_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinReciprocalTestSignatureHelp(); }
    catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin TEST Quick Fix adds and undoes imports from reciprocal Java sources",
  { timeout: 600_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinReciprocalTestMissingImport(); }
    catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin TEST diagnostics follow the Java draft before and after executing the test",
  { timeout: 600_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinReciprocalTestDiagnostics(); }
    catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin F12 opens the saved Java method from a draft and protects a modified Java destination( in TEST)?$/,
  { timeout: 480_000 },
  async function (testScope?: string) {
    const value = session(this);
    try { await value.assertKotlinDraftToJavaDefinition(testScope ? "test" : "main"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin F12 opens the exact saved upstream Java overload and protects a modified destination",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDraftToJavaDefinition("upstream"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin diagnostics resolve saved (Java|Kotlin) dependencies and clear the repaired draft marker$/,
  { timeout: 420_000 },
  async function (language: "Java" | "Kotlin") {
    const value = session(this);
    try { await value.assertKotlinDiagnosticsWithSavedDependencies(language); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin hover and Signature Help follow the visible (Java|Kotlin) dependency$/,
  { timeout: 480_000 },
  async function (language: "Java" | "Kotlin") {
    const value = session(this);
    try { await value.assertKotlinCallAssistanceWithUpstreamDraft(language); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin diagnostics follow changes in the (Java|Kotlin) dependency draft$/,
  { timeout: 420_000 },
  async function (language: "Java" | "Kotlin") {
    const value = session(this);
    try { await value.assertKotlinDiagnosticsWithUpstreamDraft(language); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Find Usages follows the selected Java overload across the production dependency graph",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try { await value.assertDownstreamJavaMethodUsages(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Control-click opens the Java definition at the clicked token in the unsaved buffer",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDraftToJavaDefinition("gesture"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Find Usages opens the verified Kotlin and Java references in the dependent module",
  { timeout: 150_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinUsagesInDependentModule(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Find Usages from Kotlin opens the verified Java call and identifies the results as partial",
  { timeout: 75_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinUsagesRevealJavaConsumer(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Quick Fix adds the unique import to the buffer and refuses an ambiguous type",
  { timeout: 200_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinMissingImport(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Quick Fix imports visible dependency and workspace types and preserves the buffer on refusal",
  { timeout: 200_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinMissingImport(true); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Quick Fix imports static methods from the JDK and dependency JAR",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinBinaryMethodMissingImport(); }
    catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "the Java application runs the Kotlin entry point",
  { timeout: 150_000 },
  async function () { await session(this).assertMixedJvmRun(); },
);
Then<StoryWorld>(
  "Kotlin Move updates the caller and restores both open files with Undo",
  { timeout: 230_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinMove(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Safe Delete refuses a used property and restores an unused property with Undo",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinSafeDelete(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Extract Variable preserves evaluation order and restores the source with Undo",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinExtractVariable(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Extract Variable is unavailable when the runtime lacks saved selection support",
  { timeout: 120_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinExtractVariable(false); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Inline Variable replaces verified reads and preserves evaluation order through Undo",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinInlineVariable(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Inline Method shows a read-only proposal and refuses a helper with two calls",
  { timeout: 195_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinInlineMethodProposal(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Extract Method applies a verified plan and preserves the result before Undo",
  { timeout: 350_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinManagedMethod("extract"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Inline Method applies a verified plan and preserves the result before Undo",
  { timeout: 350_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinManagedMethod("inline"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin resolves declarations across unsaved buffers and refreshes diagnostics when a companion changes( in TEST)?$/,
  { timeout: 780_000 },
  async function (testScope: string | undefined) {
    const value = session(this);
    try { await value.assertKotlinMultiFileDraft(Boolean(testScope)); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin shows signature help and offers an import from another draft( in TEST)?$/,
  { timeout: 420_000 },
  async function (testScope: string | undefined) {
    const value = session(this);
    try { await value.assertKotlinMultiFileDraftActions(Boolean(testScope)); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin offers the import from the Java draft and rejects two matching Java types",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinImportFromJavaDraft(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Completion, Hover and Signature Help follow the Java draft",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinCallAssistanceFromJavaDraft(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin diagnostics follow the Java draft while the Kotlin buffer stays clean",
  { timeout: 300_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDiagnosticsFromJavaDraft(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Problems retains saved Kotlin diagnostics across tabs, checks the saved file on request and resumes after synchronization",
  { timeout: 540_000 },
  async function () {
    const value = session(this);
    try { await value.assertAutomaticSavedKotlinDiagnostics(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin diagnoses the unsaved buffer and clears the diagnostic after a correction( in TEST)?$/,
  { timeout: 550_000 },
  async function (testScope: string | undefined) {
    const value = session(this);
    try { await value.assertKotlinDraftDiagnostics(Boolean(testScope)); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "the person creates and saves Kotlin sources in MAIN and TEST and compiles them in a project copy",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinFileCreation(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Go to Type Definition opens the inferred Kotlin type in saved and draft MAIN and TEST files",
  { timeout: 420_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinExpressionTypeDefinition(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Go to Type Definition opens the saved Kotlin library type from a saved caller and then from its draft",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinExpressionTypeDefinition("upstream"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Go to Type Definition follows a changed library type while the Kotlin caller stays unchanged",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinExpressionTypeDefinition("upstream-draft"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Go to Type Definition opens saved Java types from Kotlin MAIN and TEST and a captured Java type from Kotlin MAIN",
  { timeout: 420_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinExpressionTypeDefinition("java"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Go to Type Definition opens the Java library class and record from Kotlin MAIN and TEST",
  { timeout: 420_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinExpressionTypeDefinition("java-upstream"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Go to Type Definition opens the captured Java TEST record from an unchanged Kotlin TEST caller",
  { timeout: 180_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinExpressionTypeDefinition("java-test-draft"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Structure follows the active Java and Kotlin files and Navigation offers both views under one activity",
  { timeout: 90_000 },
  async function () {
    const value = session(this);
    try { await value.assertJvmActivityLayout(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Search Everywhere and Go to Kotlin Symbol in Project open a saved Kotlin test declaration without compiling the project",
  { timeout: 180_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinWorkspaceSymbols(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin updates viewport hints for overloads and applies independent argument and type hint preferences",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinParameterHints(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Go to Kotlin Symbol in File filters and opens the unsaved test declaration before and after compiling production sources",
  { timeout: 550_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTestDraftOutline(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin Change Signature widens an Int parameter and verifies the arithmetic and Undo( in TEST)?$/,
  { timeout: 540_000 },
  async function (testScope: string | undefined) {
    const value = session(this);
    try { await value.assertKotlinChangeParameterType(Boolean(testScope)); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin Change Signature removes an unused Int parameter and verifies the result before Undo( in TEST)?$/,
  { timeout: 540_000 },
  async function (testScope: string | undefined) {
    const value = session(this);
    try { await value.assertKotlinRemoveParameter(Boolean(testScope)); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin Change Signature adds an Int argument to existing calls and verifies the result before Undo( in TEST)?$/,
  { timeout: 540_000 },
  async function (testScope: string | undefined) {
    const value = session(this);
    try { await value.assertKotlinAddParameter(Boolean(testScope)); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Change Signature adds a constructor parameter, removes an unused parameter and undoes both edits",
  { timeout: 420_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinConstructorAddAndRemove(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Change Signature reviews three edits to the selected secondary constructor and undoes each edit",
  { timeout: 600_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinSecondaryConstructorEdits(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin Change Signature reviews edits to the selected private (member|extension|suspend|@JvmName) overload and undoes each edit$/,
  { timeout: 720_000 },
  async function (kind: "member" | "extension" | "suspend" | "@JvmName") {
    const value = session(this);
    try { await value.assertKotlinPrivateCallableParameterEdits(kind); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Change Signature reorders a primary constructor and restores it on Undo",
  { timeout: 230_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinConstructorReorder(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin Change Signature reads the declared order and verifies the reordered result before Undo( in TEST)?$/,
  { timeout: 540_000 },
  async function (testScope: string | undefined) {
    const value = session(this);
    try { await value.assertKotlinReorderParameters(Boolean(testScope)); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Extract Method shows a read-only proposal and refuses a partial expression",
  { timeout: 195_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinExtractMethodProposal(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Inline Method shows the provider outcome after compilation",
  { timeout: 150_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinInlineMethodAfterBuild(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Given<StoryWorld>("a saved Java class declares overloads with different parameter types", async function () {
  await session(this).addJavaSignatureGapFixture();
});
Then<StoryWorld>(
  "the Kotlin editor completes and explains the unsaved call without saving it",
  { timeout: 330_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDraftAssistance(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin signature help selects parameters in variadic, Java and constructor calls",
  { timeout: 330_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDraftCallForms(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin signature help shows each Java overload proved for a missing argument",
  { timeout: 120_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDraftJavaMissingArguments(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Given<StoryWorld>(
  "a compiled Kotlin dependency has a local source attachment",
  { timeout: 120_000 },
  async function () { await session(this).addKotlinDependencySourceFixture(); },
);
Then<StoryWorld>(
  "F12 opens exact attached declarations read-only from saved and unsaved Kotlin",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDependencySourceDefinition(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Given<StoryWorld>(
  "a compiled dependency has attached Kotlin and Java types",
  { timeout: 120_000 },
  async function () { await session(this).addKotlinDependencySourceFixture("expressionType"); },
);
When<StoryWorld>(
  "the person selects an alternate RefactorKit runtime, verifies Kotlin navigation, and restores automatic discovery",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try { await value.selectRefactorKitRuntimeForKotlin(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Go to Type Definition opens JDK sources read-only from saved and unsaved Kotlin expressions",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinPlatformExpressionTypeDefinition(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Go to Type Definition opens attached types read-only from saved and unsaved Kotlin expressions",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDependencySourceDefinition("expressionType"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Given<StoryWorld>(
  "a compiled JVM dependency has attached Kotlin properties and Java accessors",
  { timeout: 120_000 },
  async function () { await session(this).addKotlinDependencySourceFixture("properties"); },
);
Then<StoryWorld>(
  "editing the Kotlin caller cancels an attached-source lookup and F12 can open the current overload",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDependencySourceDefinition("cancellation"); }
    catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "F12 follows the Kotlin property or Java accessor selected by the saved or draft caller",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDependencySourceDefinition("properties"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Given<StoryWorld>(
  "a compiled Kotlin dependency has attached suspend overloads",
  { timeout: 120_000 },
  async function () { await session(this).addKotlinDependencySourceFixture("suspend"); },
);
Then<StoryWorld>(
  "F12 and Signature Help follow the suspend overload selected in Kotlin",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDependencySourceDefinition("suspend"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Given<StoryWorld>(
  "a compiled Kotlin dependency has an attached generic class and a reified function",
  { timeout: 120_000 },
  async function () { await session(this).addKotlinDependencySourceFixture("genericReceiver"); },
);
Then<StoryWorld>(
  "Signature Help shows the receiver type and F12 opens the original Kotlin declaration",
  { timeout: 300_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDependencySourceDefinition("genericReceiver"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin hover shows typed Kotlin declarations and calls and the verified Java descriptor",
  { timeout: 300_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTypedHover(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin hover shows resolved types for properties, local variables and parameters",
  { timeout: 300_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinValueHover(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin F12 and Find Usages resolve an object member imported under an alias",
  { timeout: 300_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinObjectAliasNavigation(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin F12 and Find Usages resolve a saved object-member alias",
  { timeout: 300_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinSavedObjectAliasNavigation(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin completion inserts a compiler-resolved property or method in the current buffer",
  { timeout: 300_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinReceiverCompletion(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin completion inserts the visible property, local variable, parameter or function",
  { timeout: 300_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinLexicalCompletion(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin completion replaces only the selected name in a string or integer expression",
  { timeout: 300_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinExpressionCompletion(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^Kotlin completion replaces only the selected field name on the (left|right) of an arithmetic operator$/u,
  { timeout: 240_000 },
  async function (side: "left" | "right") {
    const value = session(this);
    try { await value.assertKotlinArithmeticCompletion(side); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin completion inserts the compatible Long, Float or Double field in arithmetic",
  { timeout: 240_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTypedArithmeticCompletion(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin completion inserts the alias for a property or function",
  { timeout: 450_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinLexicalCompletion(true); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin completion inserts the label of a compiler-resolved argument",
  { timeout: 420_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinArgumentNameCompletion(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin completion inserts labels in inferred and aliased constructor calls",
  { timeout: 420_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinArgumentNameCompletion("aliases"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin completion inserts labels for calls into compiled dependencies",
  { timeout: 420_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinArgumentNameCompletion("dependency"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Signature Help shows workspace generic declarations and the receiver's types",
  { timeout: 300_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinWorkspaceGenericSignatures(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin signature help follows named arguments to compiled declarations in production and tests",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinCompiledSignatures(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin signature help highlights the named parameter in each overload",
  { timeout: 120_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDraftNamedOverloads(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin signature help preserves the arguments after a missing positional value",
  { timeout: 120_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinDraftPositionalGap(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "the Kotlin editor helps with an open call, completes a receiver member and describes the Java binding",
  { timeout: 180_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinExpandedDraftAssistance(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "F2 reviews and applies a saved private Kotlin function rename and Undo restores the exact source",
  { timeout: 150_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinRenameAndUndo(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin Commands format selected lines and organize imports without saving the draft",
  { timeout: 150_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinSelectionFormatting(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin formatting waits for saved style and preserves the comment and raw string",
  { timeout: 340_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinFormatReview(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "the runtime allows Kotlin import and format reviews and leaves move and safe delete unavailable",
  { timeout: 230_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinImportReview(true); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "Kotlin import review preserves comments and applies and undoes the supported project layout",
  { timeout: 340_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinImportReview(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "F2 renames a private Kotlin parameter and local variables without touching their homonyms",
  { timeout: 420_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinLexicalRenames(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^the person reviews the public Kotlin suspend extension on (String|Int) and undoes it as one edit$/,
  { timeout: 500_000 },
  async function (receiver: "String" | "Int") {
    const value = session(this);
    try {
      await value.assertPublicKotlinJvmRename(receiver === "String" ? "suspend String extension" : "suspend Int extension");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  /^the person reviews the public Kotlin suspend (function|method) rename and undoes it as one edit$/,
  { timeout: 500_000 },
  async function (target: "function" | "method") {
    const value = session(this);
    try {
      await value.assertPublicKotlinJvmRename(target === "method" ? "suspend method" : "suspend function");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  /^F2 reviews the public (dependency function|fixed-name function|imported type|aliased type) rename across Kotlin and Java and undoes it as one edit$/,
  { timeout: 380_000 },
  async function (target: "dependency function" | "fixed-name function" | "imported type" | "aliased type") {
    const value = session(this);
    try { await value.assertPublicKotlinJvmRename(target); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "the Java call opens the Kotlin function rename review and the person undoes it as one edit",
  { timeout: 380_000 },
  async function () {
    const value = session(this);
    try { await value.assertPublicKotlinJvmRename("function"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^the Java call opens the Kotlin (member function|extension function) rename review and the person undoes it as one edit$/,
  { timeout: 380_000 },
  async function (target: "member function" | "extension function") {
    const value = session(this);
    try { await value.assertPublicKotlinJvmRename(target); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "the Java constructor opens the Kotlin class rename review and the person undoes it as one edit",
  { timeout: 380_000 },
  async function () {
    const value = session(this);
    try { await value.assertPublicKotlinJvmRename("type"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "the Java reference opens the Kotlin library class rename review and the person undoes it as one edit",
  { timeout: 380_000 },
  async function () {
    const value = session(this);
    try { await value.assertPublicKotlinJvmRename("dependency type"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "the Java accessors open the Kotlin property rename reviews and the person undoes each rename as one edit",
  { timeout: 540_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertPublicKotlinJvmRename("val property");
      await value.synchronizeExecutionProject();
      await value.assertPublicKotlinJvmRename("var property");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "F2 renames a public library property and its accessors in a direct dependent module",
  { timeout: 620_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertPublicKotlinJvmRename("dependency val property");
      await value.synchronizeExecutionProject();
      await value.assertPublicKotlinJvmRename("dependency var property");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "F12 and Find Usages navigate the public library properties and their verified reads and writes",
  { timeout: 500_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertKotlinDependencyPropertyNavigation();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Format Document and Format Selection format both Kotlin script buffers without running or saving them",
  { timeout: 250_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertKotlinScriptBufferFormatting();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "F12 and Find Usages follow evaluated Gradle project and included-build references",
  { timeout: 150_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertGradleKotlinBuildScriptNavigation();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Problems follows saved and unsaved Gradle script syntax without running Gradle",
  { timeout: 220_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertGradleKotlinScriptSyntax();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "the editor checks the saved Kotlin script and opens the selected local overload without executing it",
  { timeout: 250_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertSavedStandaloneKotlinScript();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "the editor checks a standalone Kotlin script draft and opens its local overload without saving",
  { timeout: 220_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertStandaloneKotlinScriptDraft();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "the Kotlin structure and hover follow the saved and draft standalone script",
  { timeout: 250_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertStandaloneKotlinScriptOutlineAndHover();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Kotlin shows script overload hints and applies independent argument and type hint preferences",
  { timeout: 120_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertStandaloneKotlinScriptParameterHints();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "completion and signature help follow the resolved overloads in saved and draft standalone scripts",
  { timeout: 250_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertStandaloneKotlinScriptCompletionAndSignature();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Find Usages lists references to the selected declaration in saved and draft Kotlin scripts",
  { timeout: 250_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertStandaloneKotlinScriptUsages();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Call Hierarchy lists the callers, callees and call sites of the selected Kotlin script overload",
  { timeout: 250_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertStandaloneKotlinScriptCallHierarchy();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Type Hierarchy and Find Implementations follow the verified types in the saved and draft script",
  { timeout: 250_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertStandaloneKotlinScriptTypeNavigation();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Kotlin Structure and F12 open the class and interface declarations in the saved and draft script",
  { timeout: 260_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertStandaloneKotlinScriptTypeDeclarations();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "F12 and Find Usages follow the resolved suspend overload with its Kotlin source name",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinSuspendNavigation(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "F12 and Find Usages follow the receiver-specific Kotlin extension in saved and draft source",
  { timeout: 260_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertKotlinExtensionNavigation();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  /^Java F12 (follows the JVM static bridge to the saved Kotlin companion declaration|opens the saved Kotlin declaration by its explicit JVM name)$/,
  { timeout: 480_000 },
  async function (navigation: string) {
    const value = session(this);
    try {
      await value.assertJavaDefinitionOfKotlinFunction(navigation.startsWith("opens"));
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Java F12 follows the current draft through the JVM static bridge to saved Kotlin",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertJavaDraftDefinitionOfKotlinFunction();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  /^Java F12 opens the bound (@JvmName )?overload in the current Kotlin draft$/,
  { timeout: 480_000 },
  async function (named: string | undefined) {
    const value = session(this);
    try {
      await value.assertJavaDraftDefinitionOfKotlinFunction(true, Boolean(named));
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Java draft Find JVM usages selects saved Kotlin calls using both Java buffers",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertJvmStaticUsagesWithJavaDrafts();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Find Usages from saved Kotlin follows the overload in the current Java drafts",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertJvmStaticUsagesWithJavaDrafts("savedKotlin");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Find Usages follows separate overload changes in Kotlin and Java drafts",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertJvmStaticUsagesWithJavaDrafts("mixedDrafts");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Find JVM usages at the Java cursor follows changes in both languages",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertJvmStaticUsagesWithJavaDrafts("javaMixedDrafts");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Find JVM usages opens the exact Kotlin call to the selected Java overload",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertJavaKotlinMethodUsages();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Kotlin Find Usages follows the Java overload across captured Java and Kotlin buffers",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertJavaKotlinMethodUsages(true);
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Kotlin F12 opens the bound overload in the saved Java source or draft",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertKotlinJavaMethodDefinition();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  /^Find JVM usages resolves the same (companion calls|calls to a function with an explicit JVM name) from Java and Kotlin$/,
  { timeout: 480_000 },
  async function (target: string) {
    const value = session(this);
    try {
      await value.assertSavedKotlinFunctionUsagesAcrossJavaAndKotlin(target !== "companion calls");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Find JVM usages follows the bound @JvmName overload in Java and Kotlin drafts",
  { timeout: 360_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertNamedFunctionUsagesAcrossDrafts();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Kotlin draft Find Usages keeps the verified saved Java call after an overload edit",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertSavedJavaUsagesFromKotlinDraft();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "Java F12 navigates generated accessors to the saved Kotlin library property",
  { timeout: 310_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertJavaDefinitionOfKotlinDependencyProperty();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "F2 renames only the bound TEST parameter and locals before and after building MAIN",
  { timeout: 480_000 },
  async function () {
    const value = session(this);
    try { await value.assertKotlinTestLexicalRenames(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^F2 renames and restores private top-level properties(?: in (TEST) before and after building MAIN)?$/,
  { timeout: 480_000 },
  async function (testScope?: string) {
    const value = session(this);
    try { await value.assertKotlinPropertyRenames(Boolean(testScope)); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^F2 renames and restores private member properties and a top-level property with compound updates(?: in (TEST) before and after building MAIN)?$/,
  { timeout: 600_000 },
  async function (testScope?: string) {
    const value = session(this);
    try { await value.assertKotlinPropertyRenames(Boolean(testScope), "extensions"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^F2 renames and restores private constructor properties and a member with compound updates(?: in (TEST) before and after building MAIN)?$/,
  { timeout: 660_000 },
  async function (testScope?: string) {
    const value = session(this);
    try { await value.assertKotlinPropertyRenames(Boolean(testScope), "primary"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^F2 renames only the selected private Kotlin member function overload(?: in (TEST))?$/,
  { timeout: 620_000 },
  async function (testScope: "TEST" | undefined) {
    const value = session(this);
    try {
      await value.assertKotlinPrivateMemberFunctionRename(testScope === "TEST");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  /^F2 renames only the selected private Kotlin (member|extension) parameter(?: in (TEST))?$/,
  { timeout: 620_000 },
  async function (kind: "member" | "extension", testScope: "TEST" | undefined) {
    const value = session(this);
    try {
      await value.assertKotlinPrivateParameterRename(kind, testScope === "TEST");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  /^F2 renames only the selected ordinary Kotlin constructor parameter(?: in (TEST))?$/,
  { timeout: 620_000 },
  async function (testScope: "TEST" | undefined) {
    const value = session(this);
    try {
      await value.assertKotlinPrivateConstructorParameterRename(testScope === "TEST");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  /^F2 renames the selected parameter of a private suspend or @JvmName function(?: in (TEST))?$/,
  { timeout: 620_000 },
  async function (testScope: "TEST" | undefined) {
    const value = session(this);
    try {
      await value.assertKotlinSuspendOrJvmNameParameterRename(testScope === "TEST");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  "F2 renames a public Kotlin parameter with consent and restores the original sources",
  { timeout: 500_000 },
  async function () {
    const value = session(this);
    try {
      await value.assertKotlinPublicParameterRename();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  /^F2 renames the public Kotlin (primary|secondary) constructor parameter and restores the original sources$/,
  { timeout: 500_000 },
  async function (constructor: "primary" | "secondary") {
    const value = session(this);
    try {
      await value.assertKotlinPublicParameterRename(constructor);
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  /^F2 renames and restores only the private Kotlin extension with the selected receiver(?: in (TEST) before and after building MAIN)?$/,
  { timeout: 620_000 },
  async function (testScope: "TEST" | undefined) {
    const value = session(this);
    try {
      await value.assertKotlinPrivateExtensionFunctionRename(testScope === "TEST");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  /^F2 renames and restores only the selected private (?:suspend|@JvmName) overload(?: in (TEST) before and after building MAIN)?$/,
  { timeout: 620_000 },
  async function (testScope: "TEST" | undefined) {
    const value = session(this);
    try {
      await value.assertKotlinPrivateSuspendFunctionRename(testScope === "TEST");
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
Then<StoryWorld>(
  /^F2 renames and restores a primary constructor property with compound updates(?: in (TEST) before and after building MAIN)?$/,
  { timeout: 360_000 },
  async function (testScope?: string) {
    const value = session(this);
    try { await value.assertKotlinPropertyRenames(Boolean(testScope), "compound-primary"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  /^F2 renames and restores a Kotlin property delegated to standard lazy(?: in (TEST) before and after building MAIN)?$/,
  { timeout: 360_000 },
  async function (testScope?: string) {
    const value = session(this);
    try { await value.assertKotlinPropertyRenames(Boolean(testScope), "lazy"); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "F12 rejects changed Kotlin source until a rebuild produces matching class files",
  { timeout: 150_000 },
  async function () {
    const value = session(this);
    try { await value.assertMixedJvmKotlinBinaryDriftAndRebuild(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "the IDE refuses member rename when Kotlin consumers cannot be verified",
  { timeout: 120_000 },
  async function () {
    const value = session(this);
    try { await value.assertMixedJvmMemberRenameRefused(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "debugging the rediscovered method after selecting the first app stops in the second Runner and completes only that test",
  { timeout: 180_000 },
  async function () {
    const value = session(this);
    try {
      await value.debugSecondCompositeTest();
    } catch (error) {
      await value.captureFailure(error);
      throw error;
    }
  },
);
When<StoryWorld>(
  "the person sets breakpoints in both Greeter sources and debugs the first included app",
  { timeout: 180_000 },
  async function () {
    const value = session(this);
    try { await value.debugCompositeLibrary(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
Then<StoryWorld>(
  "JDI stops in the library loaded from its project JAR and excludes the other Greeter breakpoint",
  { timeout: 90_000 },
  async function () {
    const value = session(this);
    try { await value.assertCompositeLibraryBreakpoint(); } catch (error) { await value.captureFailure(error); throw error; }
  },
);
for (const [text, run] of assertions)
  Then<StoryWorld>(
    text,
    {
      timeout: text.includes("project debugger starts suspended") || text.startsWith("F12 opens the generated Java")
        ? 150_000
        : text.includes("applies Gradle's verified preview option")
          ? 90_000
          : text.startsWith("coverage from the synchronized Gradle integrationTest source set") ||
              text.includes("measured application instructions and lines") ||
              text.includes("external JDT LS opens the exact cross-module declaration") ||
              text.includes("JDT LS F12 fallback") ||
              text.includes("JDT LS Control-click fallback") ||
              text.includes("guarded JDT LS references")
            ? 90_000
            : 30_000,
    },
    async function () {
      const value = session(this);
      try {
        await run(value);
      } catch (error) {
        await value.captureFailure(error);
        throw error;
      }
    },
  );
After<StoryWorld>(
  { tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001", timeout: 20_000 },
  async function () {
    const value = sessions.get(this);
    if (!value) return;
    sessions.delete(this);
    try {
      await value.dispose();
    } finally {
      await this.attach(JSON.stringify(value.evidence()), "application/json");
      const diagnostic = value.diagnostics();
      if (diagnostic) await this.attach(diagnostic, "text/plain");
    }
  },
);

When<StoryWorld>("the person requests main-class discovery with an unsaved Java draft", { timeout: 30_000 }, async function () {
  const value = session(this); try { await value.rejectDirtyMainDiscovery(); } catch(error) { await value.captureFailure(error); throw error; }
});
When<StoryWorld>("the person saves the Java draft, builds, synchronizes again and selects a provider-owned main class", { timeout: 90_000 }, async function () {
  const value = session(this); try { await value.discoverSavedMainAndSelect(); } catch(error) { await value.captureFailure(error); throw error; }
});
When<StoryWorld>("the person runs the chosen main from the Java editor action", { timeout: 30_000 }, async function () {
  const value = session(this); try { await value.runDiscoveredMain(); } catch(error) { await value.captureFailure(error); throw error; }
});

When<StoryWorld>("the person synchronizes again, debugs the file main from the editor, stops on a source line and continues to completion", { timeout: 150_000 }, async function () {
 const value=session(this);try {await value.debugDiscoveredMainAndComplete();}catch(error){await value.captureFailure(error);throw error;}
});

When<StoryWorld>("the person synchronizes, rejects a sibling without main and runs the type at the cursor", {timeout:120_000}, async function(){const value=session(this);try{await value.runCursorMainAndRejectSibling();}catch(error){await value.captureFailure(error);throw error;}});
When<StoryWorld>("the person synchronizes and debugs the enclosing type at the cursor to completion", {timeout:150_000}, async function(){const value=session(this);try{await value.debugDiscoveredMainAndComplete("cursor");}catch(error){await value.captureFailure(error);throw error;}});

Given<StoryWorld>("the Java Git branch GUI has a real Maven reactor and a branch with an additional module", { timeout: 40000 }, async function () {
  if (this.targetProfile.driver !== "tauri-webdriver" || this.targetEvidence?.nativeGui !== true || this.targetEvidence.packagedApplication !== false)
    throw new Error("Java Git branch acceptance requires the real release/no-bundle desktop");
  const value = new NativeJavaProjectContextSession(); sessions.set(this, value);
  await value.prepare(true, "maven", "tests", false, false, true);
  await value.prepareGitBranchWorkflow();
});
When<StoryWorld>("the person switches, merges and aborts Java project branches, resynchronizes and runs their tests", { timeout: 150000 }, async function () {
  const value = session(this);
  try { await value.exerciseGitBranchWorkflow(); }
  catch (error) { await value.captureFailure(error); throw error; }
});
Then<StoryWorld>("each branch and merge has its own current module catalog and source buffers and the selected tests pass", async function () {
  const proof = session(this).evidence().javaGitBranchWorkflow;
  if (!proof || Object.values(proof).some(value => value !== true)) throw new Error("The Java Git branch workflow has incomplete native evidence");
});


Given<StoryWorld>("the Java Git branch GUI has a real Gradle build and a branch with an additional project", { timeout: 40000 }, async function () {
  if (this.targetProfile.driver !== "tauri-webdriver" || this.targetEvidence?.nativeGui !== true || this.targetEvidence.packagedApplication !== false)
    throw new Error("Gradle Git branch acceptance requires the real release/no-bundle desktop");
  const value = new NativeJavaProjectContextSession(); sessions.set(this, value);
  await value.prepare(true, "gradle", "tests", false, false, false, true);
  await value.prepareGitBranchWorkflow();
});
When<StoryWorld>("the person explicitly synchronizes the Gradle Git branch project", { timeout: 150000 }, async function () {
  const value = session(this);
  try { await value.synchronizeGitBranchProject(); }
  catch (error) { await value.captureFailure(error); throw error; }
});
Then<StoryWorld>("Gradle branch switching, merging and abort send no implicit project evaluation request", async function () {
  const checks = session(this).evidence().javaGitBranchGradleEvaluations;
  if (!checks || checks.length !== 7 || checks.some((check, index) => check.before <= 0 || check.before !== check.after || (index > 0 && check.before <= checks[index - 1]!.after)))
    throw new Error("Gradle branch and merge operations must retain explicit evaluation boundaries");
});

When<StoryWorld>("the person aborts a Java rebase, resolves it again and resynchronizes before running tests", { timeout: 150000 }, async function () {
  const value=session(this); try { await value.exerciseGitRebaseWorkflow(); } catch(error) { await value.captureFailure(error); throw error; }
});
Then<StoryWorld>("rebase abort and continuation retire Java context and the rewritten project passes its tests", async function () {
  const proof=session(this).evidence().javaGitRebaseWorkflow;
  if (!proof || Object.values(proof).some(value => value !== true)) throw Error("Java rebase context evidence is incomplete");
});
Then<StoryWorld>("Gradle rebase operations send no implicit project evaluation request", async function () {
  const checks=session(this).evidence().javaGitRebaseGradleEvaluations;
  if (!checks || checks.length!==6 || checks.some(check => check.before<=0 || check.before!==check.after)) throw Error("Rebase added an implicit Gradle evaluation");
});
